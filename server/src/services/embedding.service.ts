import { GoogleGenerativeAIEmbeddings } from "@langchain/google-genai";
import { loggerFactory } from "../utils/logger.service";
import { createHash } from "crypto";

const logger = loggerFactory.getLogger("EmbeddingService");

const GOOGLE_EMBEDDING_MODEL = "gemini-embedding-001";
const OLLAMA_EMBEDDING_MODEL = "nomic-embed-text";
const EMBEDDING_DIMENSION = 3072;
const CACHE_MAX_SIZE = 500;

// Fail-fast + circuit-breaker defaults (env-tunable). A doomed provider (e.g.
// 429 quota/billing) must never stall the message critical path, which embeds
// the retrieval query inside buildSystemPromptForAI.
const DEFAULT_EMBED_TIMEOUT_MS = 4000; // hard cap per Google call
const DEFAULT_CB_THRESHOLD = 3; // consecutive failures before opening
const DEFAULT_CB_COOLDOWN_MS = 60_000; // skip Google for this long once open

class EmbeddingService {
  private googleEmbeddings: GoogleGenerativeAIEmbeddings | null = null;
  private ollamaBaseUrl: string;
  private ollamaDisabled: boolean;
  private preferOllama: boolean;
  private initialized = false;
  private cache: Map<string, number[]> = new Map();

  // Circuit breaker for the Google embedding provider. Without this, a
  // persistent 429 (quota/billing) makes every embedding retry with backoff and
  // adds minutes of latency per message. Once open, Google calls are skipped
  // entirely until a cooldown elapses, then a single probe re-checks health.
  private failureCount = 0;
  private circuitOpenUntil = 0;
  private probing = false;
  private readonly embedTimeoutMs: number;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;

  constructor() {
    this.ollamaDisabled = process.env.DISABLE_OLLAMA === "true";
    this.preferOllama = process.env.EMBEDDING_PROVIDER === "ollama";
    this.ollamaBaseUrl =
      process.env.OLLAMA_BASE_URL || "http://localhost:11434";
    this.embedTimeoutMs =
      Number(process.env.EMBEDDING_TIMEOUT_MS) || DEFAULT_EMBED_TIMEOUT_MS;
    this.failureThreshold =
      Number(process.env.EMBEDDING_CB_THRESHOLD) || DEFAULT_CB_THRESHOLD;
    this.cooldownMs =
      Number(process.env.EMBEDDING_CB_COOLDOWN_MS) || DEFAULT_CB_COOLDOWN_MS;
  }

  /**
   * Lazy initialization — called on first use.
   */
  private initialize(): void {
    if (this.initialized) return;
    this.initialized = true;

    if (process.env.GOOGLE_API_KEY) {
      try {
        this.googleEmbeddings = new GoogleGenerativeAIEmbeddings({
          apiKey: process.env.GOOGLE_API_KEY,
          model: GOOGLE_EMBEDDING_MODEL,
          // Fail fast: do not retry with exponential backoff. A dead/over-quota
          // provider should error immediately and let the circuit breaker take
          // over, rather than blocking the request for tens of seconds.
          maxRetries: 0,
        });
        logger.info(
          `Google embeddings initialized (model: ${GOOGLE_EMBEDDING_MODEL})`
        );
      } catch (err) {
        logger.warn("Failed to initialize Google embeddings:", err);
        this.googleEmbeddings = null;
      }
    } else {
      logger.warn(
        "GOOGLE_API_KEY not set — Google embeddings unavailable"
      );
    }

    if (this.ollamaDisabled) {
      logger.info("DISABLE_OLLAMA=true — Ollama fallback disabled, Google-only mode");
    } else if (this.preferOllama) {
      logger.info("EMBEDDING_PROVIDER=ollama — using nomic-embed-text first");
    }
  }

  /**
   * Generate an embedding for a single text string.
   * Returns null if all providers fail (callers must handle gracefully).
   */
  async embedText(text: string): Promise<number[] | null> {
    this.initialize();

    const cacheKey = this.hashText(text);
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    // Local-first: EMBEDDING_PROVIDER=ollama skips the Google hop so a
    // companion turn never waits on a 4s cloud timeout.
    if (this.preferOllama && !this.ollamaDisabled) {
      try {
        const embedding = await this.embedViaOllama(text);
        if (embedding) {
          this.addToCache(cacheKey, embedding);
          return embedding;
        }
      } catch (err) {
        logger.warn("Ollama embedding failed, trying Google:", err);
        this._logEmbeddingFailure(text, "ollama", err);
      }
    }

    // Try Google first (unless the circuit breaker is open)
    if (this.googleEmbeddings && !this.isCircuitOpen()) {
      try {
        const embedding = await this.withTimeout(
          this.googleEmbeddings.embedQuery(text),
          "Google embedQuery"
        );
        this.recordSuccess();
        this.addToCache(cacheKey, embedding);
        return embedding;
      } catch (err) {
        this.recordFailure();
        logger.warn(
          this.ollamaDisabled
            ? "Google embedding failed (Ollama disabled, no fallback):"
            : "Google embedding failed, trying Ollama fallback:",
          err
        );
        this._logEmbeddingFailure(text, "google", err);
      }
    }

    // Fallback to Ollama (only if not disabled and not already preferred above)
    if (!this.ollamaDisabled && !this.preferOllama) {
      try {
        const embedding = await this.embedViaOllama(text);
        if (embedding) {
          this.addToCache(cacheKey, embedding);
          return embedding;
        }
      } catch (err) {
        logger.warn("Ollama embedding failed:", err);
        this._logEmbeddingFailure(text, "ollama", err);
      }
    }

    logger.error("All embedding providers failed for text (truncated):", text.slice(0, 80));
    this._logEmbeddingFailure(text, "ALL", "all providers exhausted");
    return null;
  }

  /**
   * Generate embeddings for multiple texts.
   * Uses Google batch API when available, otherwise sequential.
   */
  async embedTexts(texts: string[]): Promise<(number[] | null)[]> {
    this.initialize();

    // Try Google batch first (unless the circuit breaker is open)
    if (this.googleEmbeddings && !this.isCircuitOpen()) {
      try {
        const uncachedIndices: number[] = [];
        const results: (number[] | null)[] = new Array(texts.length);

        // Check cache first
        for (let i = 0; i < texts.length; i++) {
          const cacheKey = this.hashText(texts[i]);
          const cached = this.cache.get(cacheKey);
          if (cached) {
            results[i] = cached;
          } else {
            uncachedIndices.push(i);
          }
        }

        if (uncachedIndices.length > 0) {
          const uncachedTexts = uncachedIndices.map((i) => texts[i]);
          const embeddings = await this.withTimeout(
            this.googleEmbeddings.embedDocuments(uncachedTexts),
            "Google embedDocuments",
            // Scale the cap with batch size, but keep it bounded.
            Math.min(this.embedTimeoutMs * uncachedTexts.length, 30_000)
          );
          for (let j = 0; j < uncachedIndices.length; j++) {
            const idx = uncachedIndices[j];
            results[idx] = embeddings[j];
            this.addToCache(this.hashText(texts[idx]), embeddings[j]);
          }
        }

        this.recordSuccess();
        return results;
      } catch (err) {
        this.recordFailure();
        logger.warn("Google batch embedding failed, falling back to sequential:", err);
      }
    }

    // Sequential fallback
    return Promise.all(texts.map((t) => this.embedText(t)));
  }

  getEmbeddingDimension(): number {
    return EMBEDDING_DIMENSION;
  }

  /**
   * Returns the name of the active embedding provider.
   * Used as metadata when storing embeddingProvider on VectorDocument.
   */
  getProviderName(): "google" | "ollama" {
    this.initialize();
    if (this.preferOllama && !this.ollamaDisabled) return "ollama";
    return this.googleEmbeddings ? "google" : "ollama";
  }

  isAvailable(): boolean {
    this.initialize();
    if (this.googleEmbeddings) return true;
    if (this.ollamaDisabled) return false;
    return !!process.env.OLLAMA_BASE_URL?.trim();
  }

  /**
   * Embed text via Ollama's /api/embeddings endpoint.
   */
  private async embedViaOllama(text: string): Promise<number[] | null> {
    const url = `${this.ollamaBaseUrl}/api/embeddings`;
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: OLLAMA_EMBEDDING_MODEL, prompt: text }),
    });

    if (!response.ok) {
      logger.warn(`Ollama embedding request failed: ${response.status} ${response.statusText}`);
      return null;
    }

    const data = await response.json();
    if (data.embedding && Array.isArray(data.embedding)) {
      return data.embedding;
    }

    logger.warn("Ollama returned unexpected embedding format:", data);
    return null;
  }

  private hashText(text: string): string {
    return createHash("md5").update(text).digest("hex");
  }

  private addToCache(key: string, embedding: number[]): void {
    if (this.cache.size >= CACHE_MAX_SIZE) {
      // Evict oldest entry
      const firstKey = this.cache.keys().next().value;
      if (firstKey) this.cache.delete(firstKey);
    }
    this.cache.set(key, embedding);
  }
  /**
   * Circuit breaker — returns true if Google calls should be skipped.
   * When the cooldown has elapsed, allows a single probe (half-open state).
   */
  private isCircuitOpen(): boolean {
    if (this.circuitOpenUntil === 0) return false;
    if (Date.now() >= this.circuitOpenUntil) {
      // Cooldown elapsed — let one call through to probe provider health.
      this.circuitOpenUntil = 0;
      this.probing = true;
      logger.info("Embedding circuit half-open — probing Google provider");
      return false;
    }
    return true;
  }

  private recordSuccess(): void {
    if (this.probing || this.failureCount > 0) {
      logger.info("Embedding circuit closed — Google provider healthy");
    }
    this.probing = false;
    this.failureCount = 0;
    this.circuitOpenUntil = 0;
  }

  private recordFailure(): void {
    if (this.probing) {
      // Probe failed — re-open immediately for another cooldown.
      this.probing = false;
      this.circuitOpenUntil = Date.now() + this.cooldownMs;
      logger.warn(
        `Embedding circuit re-OPEN — probe failed, skipping Google for ${Math.round(this.cooldownMs / 1000)}s`
      );
      return;
    }
    this.failureCount++;
    if (this.failureCount >= this.failureThreshold && this.circuitOpenUntil === 0) {
      this.circuitOpenUntil = Date.now() + this.cooldownMs;
      logger.warn(
        `Embedding circuit OPEN — ${this.failureCount} consecutive failures, skipping Google for ${Math.round(this.cooldownMs / 1000)}s`
      );
    }
  }

  /**
   * Races a promise against a hard timeout so a hung/slow provider can't block
   * the caller. Note: this does not cancel the underlying request; combined with
   * maxRetries:0 the request fails fast anyway, and the dangling result is ignored.
   */
  private async withTimeout<T>(
    p: Promise<T>,
    label: string,
    ms: number = this.embedTimeoutMs
  ): Promise<T> {
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${label} timed out after ${ms}ms`)),
        ms
      );
    });
    try {
      return await Promise.race([p, timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private _logEmbeddingFailure(text: string, provider: string, error: any): void {
    const truncated = text.substring(0, 100);
    logger.error(`EMBEDDING_FAILURE [${provider}] "${truncated}..." — ${error?.message || error}`);

    // Persistent audit log
    import("fs/promises")
      .then((fs) => {
        const logLine = `${new Date().toISOString()} | ${provider} | FAILED | ${truncated}\n`;
        return fs.appendFile("logs/embedding-failures.log", logLine);
      })
      .catch(() => {
        // Logging failure itself is non-critical
      });
  }
}

export const embeddingService = new EmbeddingService();
