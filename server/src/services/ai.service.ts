import {
  HumanMessage,
  AIMessage,
  SystemMessage,
  BaseMessage,
} from "@langchain/core/messages";
import {
  ChatMessageModel,
  MessageRole,
  MessageStatus,
  ImageAttachment,
} from "../models/chat.model";
import { imageStorageService } from "./image-storage.service";
import { contextService } from "./context.service";
import { deriveLayerDecisions } from "./context.service.layer-analyzer";
import { memoryService, MemoryType, MemoryCategory } from "./memory.service";
import { memoryEncoderService, MemoryEncoderService } from "./memory-encoder.service";
import { InteractionSignal } from "../models/procedural-pattern.model";
import { companionThinkingService } from "./companion-thinking.service";
import { planService } from "./plan.service";

import { v4 as uuidv4 } from "uuid";
import MessageModel from "../models/message.model";
import { chatSessionManager } from "./chat-session.service";
import { sessionService } from "./session.service";
import { ISession } from "../models/session.model";
import { modelService, LLMProvider, AIParameters } from "./model.service";
import { auditCallbackHandler } from "./ai-audit-callback.handler";

import { IActivity } from "../models/activity.model";
import { modelEnum } from "../constants/models";
import { tokenTrackingService } from "./token-tracking.service";
import { TokenUsageFamily } from "../models/token-usage.model";
import { userStateService } from "./user-state.service";
import { getLocalHour, getLocalDayOfWeek } from "../utils/time-context";

// Hard ceiling for any single AI provider call. Prevents the POST from
// hanging indefinitely when the provider stalls (was the root cause of the
// "message stuck" reports). Surfaces as a thrown error → controller's error
// path emits an ERROR messageUpdate so the client shows a clear failure.
const AI_CALL_TIMEOUT_MS = 90_000;

// Simple logger class
class Logger {
  info(message: string, ...args: any[]): void {
    console.log(`[INFO] ${message}`, ...args);
  }

  debug(message: string, ...args: any[]): void {
    console.debug(`[DEBUG] ${message}`, ...args);
  }

  warn(message: string, ...args: any[]): void {
    console.warn(`[WARN] ${message}`, ...args);
  }

  error(message: string, ...args: any[]): void {
    console.error(`[ERROR] ${message}`, ...args);
  }
}

export interface AIUsageTrackingContext {
  family: TokenUsageFamily;
  feature: string;
  userId?: string;
  sessionId?: string;
  messageId?: string;
  activityId?: string;
  sourceService?: string;
  /** UUID tying every LLM call within one user-message turn together. */
  turnId?: string;
  /** Parent trace ID when this call is a sub-call of another traced LLM call. */
  parentTraceId?: string;
  /** True when this call runs in an async tail (e.g., post-response thinking). */
  async?: boolean;
  /** Context-layer inclusion map captured from buildSystemPromptForAI. */
  layerDecisions?: Array<{
    name: string;
    included: boolean;
    tokens?: number;
    reason?: string;
  }>;
  metadata?: Record<string, unknown>;
}

class AIService {
  private logger: Logger = new Logger();
  private userSettings: Map<string, AIParameters> = new Map();

  private historyTokenLimit: number = 1000;

  // --- Feature Flags ---
  private enableInsightExtraction: boolean =
    process.env.ENABLE_INSIGHT_EXTRACTION !== "false";
  // --- End Feature Flags ---

  constructor() {
    this.logger.info("[AIService] Initialized.");
    this.logger.info(
      `Insight Extraction Enabled: ${this.enableInsightExtraction}`
    );
  }

  /**
   * Get the default parameters for a user (delegates default model selection to ModelService).
   * Note: ModelService now handles default *model names*. AIService handles default *parameters* like temp.
   */
  private getDefaultParameters(userId?: string): AIParameters {
    return {
      model: modelEnum.sth,
      temperature: 1.2,
      max_tokens: 1000,
    };
  }

  /**
   * Get parameters for a specific user, merging with defaults.
   */
  getParameters(userId?: string): AIParameters {
    const defaults = this.getDefaultParameters(userId);
    if (userId && this.userSettings.has(userId)) {
      return { ...defaults, ...this.userSettings.get(userId)! };
    }
    return defaults;
  }

  /**
   * Set parameters for a specific user.
   */
  setParameters(
    userId: string,
    parameters: Partial<AIParameters>
  ): AIParameters {
    const currentSettings = this.getParameters(userId);
    const updatedSettings = { ...currentSettings, ...parameters };
    this.userSettings.set(userId, updatedSettings);
    this.logger.info(
      `[AIService] Updated AI parameters for user ${userId}:`,
      updatedSettings
    );
    return updatedSettings;
  }

  /**
   * Generate a response using the conversation stream approach.
   * Delegates model retrieval to ModelService.
   */
  async generateResponse(
    formattedMessages: Array<{ role: string; content: string | any[] }>,
    parameters: AIParameters,
    systemPrompt?: string,
    userId?: string,
    onToken?: (token: string) => void,
    sessionId?: string,
    tracking?: AIUsageTrackingContext
  ): Promise<{
    text: string;
    provider: LLMProvider;
    usage?: {
      promptTokens: number;
      completionTokens: number;
      totalTokens: number;
      usageSource: "actual" | "estimated";
    };
  }> {
    const provider =
      parameters.provider ||
      modelService.getProviderFromModel(parameters.model);
    const effectiveParams = { ...parameters, provider };

    this.logger.info("[AIService] Generate response called with:", {
      messageCount: formattedMessages.length,
      hasUserId: !!userId,
      hasSystemPrompt: !!systemPrompt,
      provider: effectiveParams.provider,
      model: effectiveParams.model,
    });

    try {
      const chatModel = modelService.getChatModel(effectiveParams);

      // Build LangChain message array — unified for all providers
      const messages: BaseMessage[] = [];
      if (systemPrompt) {
        messages.push(new SystemMessage(systemPrompt));
      }
      for (const message of formattedMessages) {
        if (message.role === "system" && systemPrompt) continue;
        if (message.role === "user") {
          // Supports both plain string and multimodal content arrays (image_url format)
          messages.push(new HumanMessage({ content: message.content as any }));
        } else if (message.role === "assistant") {
          messages.push(new AIMessage(typeof message.content === "string" ? message.content : JSON.stringify(message.content)));
        } else if (message.role === "system") {
          messages.push(new SystemMessage(typeof message.content === "string" ? message.content : JSON.stringify(message.content)));
        }
      }

      this.logger.debug(
        `[AIService] Sending ${messages.length} messages to ${effectiveParams.provider} model ${effectiveParams.model}:`,
        JSON.stringify(
          messages.map((m) => ({
            role: m._getType(),
            content:
              typeof m.content === "string"
                ? m.content.slice(0, 200)
                : "[multimodal content]",
          })),
          null,
          2
        )
      );

      let responseText: string;
      let usageMeta: any;

      if (onToken) {
        // Streaming path — yields tokens via callback
        const auditMeta = {
          userId,
          sessionId,
          source: tracking?.family || "chat",
          feature: tracking?.feature || "chat-response",
          model: effectiveParams.model,
          provider: effectiveParams.provider,
          messageId: (tracking as any)?.messageId,
          sourceService: (tracking as any)?.sourceService,
          turnId: (tracking as any)?.turnId,
          parentTraceId: (tracking as any)?.parentTraceId,
          async: (tracking as any)?.async,
          layerDecisions: (tracking as any)?.layerDecisions,
        };
        const ac = new AbortController();
        const timer = setTimeout(
          () =>
            ac.abort(
              new Error(`AI call exceeded ${AI_CALL_TIMEOUT_MS}ms timeout`)
            ),
          AI_CALL_TIMEOUT_MS
        );
        let fullText = "";
        let lastChunk: any = null;

        try {
          const stream = await chatModel.stream(messages, {
            callbacks: [auditCallbackHandler],
            metadata: auditMeta,
            signal: ac.signal,
          });
          for await (const chunk of stream) {
            const text = typeof chunk.content === "string" ? chunk.content : "";
            if (text) {
              fullText += text;
              onToken(text);
            }
            lastChunk = chunk;
          }
        } catch (streamError) {
          // On stream interruption, use whatever we accumulated. If the abort
          // fired before any tokens arrived, propagate so the controller can
          // surface a clean error to the client.
          this.logger.warn(
            `[AIService] Stream interrupted after ${fullText.length} chars: ${streamError}`
          );
          if (!fullText) throw streamError;
        } finally {
          clearTimeout(timer);
        }

        responseText = fullText;
        usageMeta = lastChunk?.usage_metadata;
      } else {
        // Non-streaming path — single invoke
        const auditMeta = {
          userId,
          sessionId,
          source: tracking?.family || "chat",
          feature: tracking?.feature || "chat-response",
          model: effectiveParams.model,
          provider: effectiveParams.provider,
          messageId: (tracking as any)?.messageId,
          sourceService: (tracking as any)?.sourceService,
          turnId: (tracking as any)?.turnId,
          parentTraceId: (tracking as any)?.parentTraceId,
          async: (tracking as any)?.async,
          layerDecisions: (tracking as any)?.layerDecisions,
        };
        const ac = new AbortController();
        const timer = setTimeout(
          () =>
            ac.abort(
              new Error(`AI call exceeded ${AI_CALL_TIMEOUT_MS}ms timeout`)
            ),
          AI_CALL_TIMEOUT_MS
        );
        let response: any;
        try {
          response = await chatModel.invoke(messages, {
            callbacks: [auditCallbackHandler],
            metadata: auditMeta,
            signal: ac.signal,
          });
        } finally {
          clearTimeout(timer);
        }
        if (!response) {
          throw new Error(`Empty response from ${effectiveParams.provider} model`);
        }
        responseText = String(response.content || "");
        usageMeta = (response as any).usage_metadata;
      }

      this.logger.debug(
        `[AIService] Received ${effectiveParams.provider} response:`,
        responseText.slice(0, 100) + "..."
      );

      // Token tracking — v1 models return usage_metadata when available
      let usage:
        | {
            promptTokens: number;
            completionTokens: number;
            totalTokens: number;
            usageSource: "actual" | "estimated";
          }
        | undefined;
      if (usageMeta && (usageMeta.input_tokens || usageMeta.output_tokens)) {
        usage = {
          promptTokens: usageMeta.input_tokens || 0,
          completionTokens: usageMeta.output_tokens || 0,
          totalTokens: usageMeta.total_tokens || (usageMeta.input_tokens || 0) + (usageMeta.output_tokens || 0),
          usageSource: "actual",
        };
      } else {
        const inputText = messages.map((m) => String(m.content)).join(" ");
        const promptTokens = tokenTrackingService.estimateTokens(inputText);
        const completionTokens = tokenTrackingService.estimateTokens(responseText);
        usage = {
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
          usageSource: "estimated",
        };
      }

      const usageTracking: AIUsageTrackingContext | undefined =
        tracking || (userId ? {
          family: "auxiliary",
          feature: "generate-response",
          userId,
          sessionId,
          sourceService: "AIService",
        } : undefined);

      if (usage && usageTracking?.userId) {
        tokenTrackingService.recordUsageNonBlocking({
          userId: usageTracking.userId,
          sessionId: usageTracking.sessionId || sessionId,
          messageId: usageTracking.messageId,
          activityId: usageTracking.activityId,
          model: effectiveParams.model,
          provider: String(effectiveParams.provider),
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
          family: usageTracking.family,
          feature: usageTracking.feature,
          usageSource: usage.usageSource,
          sourceService: usageTracking.sourceService || "AIService",
          metadata: usageTracking.metadata,
        });
      } else if (usageTracking && !usageTracking.userId) {
        this.logger.warn(
          `[AIService] Skipping token tracking for ${usageTracking.family}/${usageTracking.feature} because userId is missing`
        );
      }

      return {
        text: responseText,
        provider: effectiveParams.provider!,
        usage,
      };
    } catch (error: any) {
      this.logger.error(
        `[AIService] Error generating AI response with ${effectiveParams.provider} (${effectiveParams.model}):`,
        error
      );
      throw error;
    }
  }

  // _callOllamaVision removed — @langchain/ollama@1.x ChatOllama handles multimodal natively

  /**
   * Generate a response for auxiliary tasks like insight extraction or summarization.
   * Uses ModelService to get the appropriate model based on options.
   */
  public async generateAuxiliaryResponse(
    prompt: string,
    options: {
      temperature?: number;
      max_tokens?: number;
      model?: string; // e.g., "gemma3:4b", "gemini-pro"
      provider?: LLMProvider;
    } = {},
    systemPrompt?: string,
    userId?: string,
    tracking?: AIUsageTrackingContext
  ): Promise<{
    text: string;
    usage?: {
      promptTokens: number;
      completionTokens: number;
      totalTokens: number;
      usageSource: "actual" | "estimated";
    };
  }> {
    // Determine model and parameters
    const modelName = options.model || modelEnum.gemma3o4b; // Default small model for auxiliary tasks
    const auxParams: AIParameters = {
      model: modelName,
      temperature: options.temperature ?? 0.5,
      max_tokens: options.max_tokens ?? 150,
      provider: options.provider, // Pass provider hint if available
    };

    this.logger.info(
      `[AIService] Generating auxiliary response with model ${modelName}`
    );

    try {
      // Unified path — all providers go through BaseChatModel.invoke()
      const auxChatModel = modelService.getChatModel(auxParams);
      const messages: BaseMessage[] = [
        new SystemMessage(
          systemPrompt ||
            "You are a helpful assistant performing a specific text analysis task."
        ),
        new HumanMessage(prompt),
      ];
      const auditMeta = {
        userId,
        sessionId: tracking?.sessionId,
        source: tracking?.family || "auxiliary",
        feature: tracking?.feature || "auxiliary-response",
        model: modelName,
        provider: auxParams.provider,
      };
      const response = await auxChatModel.invoke(messages, { callbacks: [auditCallbackHandler], metadata: auditMeta });
      const responseText = String(response.content || "");
      const usageMeta = (response as any).usage_metadata;

      let usage:
        | {
            promptTokens: number;
            completionTokens: number;
            totalTokens: number;
            usageSource: "actual" | "estimated";
          }
        | undefined;

      if (usageMeta && (usageMeta.input_tokens || usageMeta.output_tokens)) {
        usage = {
          promptTokens: usageMeta.input_tokens || 0,
          completionTokens: usageMeta.output_tokens || 0,
          totalTokens:
            usageMeta.total_tokens ||
            (usageMeta.input_tokens || 0) + (usageMeta.output_tokens || 0),
          usageSource: "actual",
        };
      } else {
        const promptTokens = tokenTrackingService.estimateTokens(
          `${systemPrompt || ""} ${prompt}`.trim()
        );
        const completionTokens = tokenTrackingService.estimateTokens(responseText);
        usage = {
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
          usageSource: "estimated",
        };
      }

      const usageTracking = tracking || {
        family: "auxiliary" as const,
        feature: "auxiliary-response",
        userId,
        sourceService: "AIService",
      };

      if (usage && usageTracking.userId) {
        tokenTrackingService.recordUsageNonBlocking({
          userId: usageTracking.userId,
          sessionId: usageTracking.sessionId,
          messageId: usageTracking.messageId,
          activityId: usageTracking.activityId,
          model: modelName,
          provider: String(auxParams.provider || modelService.getProviderFromModel(modelName)),
          promptTokens: usage.promptTokens,
          completionTokens: usage.completionTokens,
          family: usageTracking.family,
          feature: usageTracking.feature,
          usageSource: usage.usageSource,
          sourceService: usageTracking.sourceService || "AIService",
          metadata: usageTracking.metadata,
        });
      } else if (tracking && !usageTracking.userId) {
        this.logger.warn(
          `[AIService] Skipping token tracking for ${usageTracking.family}/${usageTracking.feature} because userId is missing`
        );
      }

      this.logger.info(
        `[AIService] Auxiliary response generated (${responseText.length} chars).`
      );
      return { text: responseText, usage };
    } catch (error) {
      this.logger.error(
        `[AIService] Error generating auxiliary response with ${modelName}:`,
        error
      );
      return { text: "[Error generating auxiliary response]" };
    }
  }

  /**
   * Transcribe an audio recording to text using Gemini (the only configured
   * provider that accepts audio input). Used for voice-note journal entries.
   *
   * Unlike generateAuxiliaryResponse, this builds a multimodal HumanMessage
   * with an inline audio "media" block. Throws on failure (no API key, model
   * error) so callers can mark the note as failed while still keeping the audio.
   */
  public async transcribeAudio(
    audioBase64: string,
    mimeType: string,
    userId?: string,
    tracking?: AIUsageTrackingContext
  ): Promise<{ text: string; usage?: any }> {
    if (!process.env.GOOGLE_API_KEY) {
      throw new Error(
        "Audio transcription requires GOOGLE_API_KEY (Gemini)."
      );
    }

    const modelName = modelEnum.transcription;
    const chatModel = modelService.getChatModel({
      model: modelName,
      provider: LLMProvider.GOOGLE,
      temperature: 0,
    });

    const messages: BaseMessage[] = [
      new SystemMessage(
        "You are a precise speech-to-text transcriber. Output only the spoken words, verbatim, with natural punctuation. No commentary, no timestamps, no speaker labels."
      ),
      new HumanMessage({
        content: [
          {
            type: "text",
            text: "Transcribe this audio recording.",
          },
          // LangChain `media` block for inline base64 audio (Gemini).
          { type: "media", mimeType, data: audioBase64 } as any,
        ],
      }),
    ];

    const auditMeta = {
      userId,
      sessionId: tracking?.sessionId,
      source: tracking?.family || "auxiliary",
      feature: tracking?.feature || "audio-transcription",
      model: modelName,
      provider: LLMProvider.GOOGLE,
    };

    const response = await chatModel.invoke(messages, {
      callbacks: [auditCallbackHandler],
      metadata: auditMeta,
    });
    const text = String(response.content || "").trim();
    const usageMeta = (response as any).usage_metadata;

    let usage:
      | { promptTokens: number; completionTokens: number; totalTokens: number; usageSource: "actual" | "estimated" }
      | undefined;
    if (usageMeta && (usageMeta.input_tokens || usageMeta.output_tokens)) {
      usage = {
        promptTokens: usageMeta.input_tokens || 0,
        completionTokens: usageMeta.output_tokens || 0,
        totalTokens:
          usageMeta.total_tokens ||
          (usageMeta.input_tokens || 0) + (usageMeta.output_tokens || 0),
        usageSource: "actual",
      };
    }

    const usageTracking = tracking || {
      family: "auxiliary" as const,
      feature: "audio-transcription",
      userId,
      sourceService: "AIService",
    };
    if (usage && usageTracking.userId) {
      tokenTrackingService.recordUsageNonBlocking({
        userId: usageTracking.userId,
        sessionId: usageTracking.sessionId,
        model: modelName,
        provider: String(LLMProvider.GOOGLE),
        promptTokens: usage.promptTokens,
        completionTokens: usage.completionTokens,
        family: usageTracking.family,
        feature: usageTracking.feature,
        usageSource: usage.usageSource,
        sourceService: usageTracking.sourceService || "AIService",
        metadata: usageTracking.metadata,
      });
    }

    this.logger.info(
      `[AIService] Transcribed audio (${mimeType}) → ${text.length} chars.`
    );
    return { text, usage };
  }

  /**
   * Get the best available model for insight extraction.
   * Prefers local Ollama (free) with Gemini fallback.
   */
  private getInsightModelParams(): {
    model: string;
    temperature: number;
    max_tokens: number;
    provider?: LLMProvider;
  } {
    // Uses the same model as all auxiliary tasks — controlled by AI_PROVIDER env var
    return {
      model: modelEnum.gemma3o4b,
      temperature: 0.3,
      max_tokens: 500,
    };
  }

  /**
   * Map insight type string to MemoryCategory enum.
   */
  private mapInsightCategory(type: string): MemoryCategory {
    const map: Record<string, MemoryCategory> = {
      FACT: MemoryCategory.FACT,
      PREFERENCE: MemoryCategory.PREFERENCE,
      INTEREST: MemoryCategory.INTEREST,
      BEHAVIOR: MemoryCategory.BEHAVIOR,
      GOAL: MemoryCategory.GOAL,
    };
    return map[type?.toUpperCase()] || MemoryCategory.FACT;
  }

  /**
   * Map insight duration string to MemoryType enum.
   */
  private mapInsightDuration(duration: string): MemoryType {
    const map: Record<string, MemoryType> = {
      SHORT_TERM: MemoryType.SHORT_TERM,
      MEDIUM_TERM: MemoryType.MEDIUM_TERM,
      LONG_TERM: MemoryType.LONG_TERM,
      PERMANENT: MemoryType.PERMANENT,
    };
    return map[duration?.toUpperCase()] || MemoryType.MEDIUM_TERM;
  }

  /**
   * Extracts insights from both user message and AI response, classifies them,
   * and stores as memories with deduplication.
   */
  private async _extractAndStoreInsights(
    userId: string,
    userMessageText: string,
    responseText: string,
    parameters: AIParameters,
    activityId?: string,
    recentMessages: Array<{ role: string; content: string }> = [],
    turnId?: string,
    sessionId?: string
  ): Promise<void> {
    if (!this.enableInsightExtraction) {
      this.logger.debug("Insight extraction disabled, skipping.");
      return;
    }
    this.logger.debug(`Extracting insights for user ${userId}...`);

    // Build conversation context: include recent history for pattern recognition
    let conversationBlock = "";
    if (recentMessages.length > 0) {
      // Include last 10 messages for context, truncate each to avoid prompt bloat
      const recentSlice = recentMessages.slice(-10);
      conversationBlock = recentSlice
        .map((m) => `${m.role.toUpperCase()}: ${m.content.substring(0, 300)}`)
        .join("\n");
    } else {
      conversationBlock = `USER: ${userMessageText}\nAI: ${responseText}`;
    }

    const insightPrompt = `Extract key insights about the user from this conversation. Focus ONLY on durable, reusable knowledge:
- Personal facts (job, relationships, location, life events)
- Stable preferences and opinions
- Recurring interests or hobbies
- Behavioral patterns (how they communicate, what they avoid)
- Goals they're working toward

Do NOT extract: greetings, questions, transient mood, what they said in this specific message, timestamps, or anything only relevant right now.

--- CONVERSATION ---
${conversationBlock}
--- END ---

Respond ONLY with a valid JSON array (no markdown, no explanation). Each element must have:
- "text": the insight (string, 15-120 chars, written as a reusable fact)
- "type": one of FACT, PREFERENCE, INTEREST, BEHAVIOR, GOAL
- "importance": 1-10 (10 = critical life fact like job/family, 1 = trivial)
- "duration": one of SHORT_TERM, MEDIUM_TERM, LONG_TERM, PERMANENT

If no durable insights found, respond with: []

Example: [{"text": "Works as a software engineer at a startup", "type": "FACT", "importance": 8, "duration": "PERMANENT"}]`;

    try {
      const insightParams = this.getInsightModelParams();
      const insightApiResponse = await this.generateAuxiliaryResponse(
        insightPrompt,
        insightParams,
        "You are a precise insight extraction system. You ONLY output valid JSON arrays. No markdown, no explanation, no code fences.",
        userId,
        {
          family: "auxiliary",
          feature: "insight-extraction",
          userId,
          sessionId,
          sourceService: "AIService",
          turnId,
          async: true,
        }
      );

      const rawText = insightApiResponse.text;
      if (!rawText || rawText === "[Error generating auxiliary response]") {
        this.logger.warn(`Insight generation failed for user ${userId}.`);
        return;
      }

      // Parse structured insights (JSON), fall back to line-by-line
      let insights: Array<{
        text: string;
        type: string;
        importance: number;
        duration: string;
      }> = [];

      try {
        // Strip markdown code fences if present
        const cleaned = rawText.replace(/```json?\s*/g, "").replace(/```/g, "").trim();
        const parsed = JSON.parse(cleaned);
        if (Array.isArray(parsed)) {
          insights = parsed.filter(
            (i: any) =>
              i.text &&
              typeof i.text === "string" &&
              i.text.length >= 15 &&
              i.text.length <= 150 &&
              i.importance >= 3 // Skip trivial insights
          );
        }
      } catch {
        // Fallback: parse as line-separated text
        this.logger.debug("JSON parsing failed, falling back to line parsing");
        const lines = rawText
          .split("\n")
          .map((line) => line.trim().replace(/^- /, ""))
          .filter(
            (line) =>
              line &&
              line.toLowerCase() !== "no insights found." &&
              line.length > 10
          );
        insights = lines.map((line) => ({
          text: line,
          type: "FACT",
          importance: 7,
          duration: "MEDIUM_TERM",
        }));
      }

      if (insights.length === 0) {
        this.logger.debug(`No insights found for user ${userId}.`);
        return;
      }

      this.logger.info(
        `Found ${insights.length} insights for user ${userId}.`
      );

      // Store with dedup
      let stored = 0;
      let skipped = 0;

      for (const insight of insights) {
        // Dedup: check if a very similar memory already exists
        try {
          const { mongoVectorDbService } = await import("./mongo-vector-db.service");
          const similar = await mongoVectorDbService.searchSimilar(
            userId,
            insight.text,
            "memory",
            1
          );
          if (similar.length > 0 && similar[0].score > 0.85) {
            this.logger.debug(
              `Skipping duplicate insight (score=${similar[0].score.toFixed(2)}): "${insight.text.slice(0, 50)}..."`
            );
            skipped++;
            continue;
          }
        } catch {
          // If dedup check fails, store anyway
        }

        // Fetch companion emotion for tagging
        const emotionalTags = await this._getCompanionEmotionalTag(userId);
        const companionEmotion = emotionalTags.length > 0
          ? { emotion: emotionalTags[0].emotion, intensity: emotionalTags[0].intensity }
          : undefined;

        // Route through MemoryEncoderService
        await memoryEncoderService.encodeInsight(
          userId,
          {
            text: insight.text,
            type: insight.type,
            importance: insight.importance || 7,
            duration: insight.duration || "LONG_TERM",
          },
          {
            activityId,
            companionEmotion,
          }
        );
        stored++;
      }

      this.logger.info(
        `[AIService] Stored ${stored} insights, skipped ${skipped} duplicates for user ${userId}.`
      );
    } catch (insightError) {
      this.logger.error(
        `[AIService] Error during insight extraction for user ${userId}:`,
        insightError
      );
    }
  }

  /**
   * Process a user message text within a given session context,
   * generate an AI response, handle persistence FOR THE ASSISTANT MESSAGE,
   * and manage memory addition FOR THE ASSISTANT MESSAGE.
   * Assumes the user message is already handled (added/saved) by the caller.
   */
  async processUserMessage(
    userId: string,
    sessionId: string,
    messageText: string, // Keep receiving the raw text for context/memory
    clientMessageId?: string, // ID of the already added user message
    activeActivity?: IActivity | null, // Pass the active activity
    attachments?: ImageAttachment[],
    onPhase?: (phase: string) => void,
    onStreamStart?: (messageId: string) => void,
    onToken?: (token: string) => void,
    folderContext?: { folderId: string; name: string; description: string; isIsolated: boolean } | null,
    turnId?: string
  ): Promise<{
    assistantMessage: ChatMessageModel;
  }> {
    this.logger.info(
      `AI Processing for session ${sessionId}, user ${userId}. User msg ID: ${clientMessageId}`
    );

    const session = chatSessionManager.getSession(sessionId);
    if (!session) {
      this.logger.error(
        `Session ${sessionId} not found in ChatSessionManager during AIService.processUserMessage`
      );
      throw new Error(
        `Session ${sessionId} not found in ChatSessionManager. Ensure EnhancedChatService prepares the session.`
      );
    }

    // ---- REMOVED User Message Creation/Addition Block ----
    // const userMessage = new ChatMessageModel({ ... });
    // chatSessionManager.addMessage(sessionId, userMessage);
    // this.logger.debug(`Added user message ${userMessage.id}`);
    // ---- END REMOVED Block ----

    let aiResponseContent: string;
    let responseProvider: LLMProvider;
    let assistantMessageStatus = MessageStatus.PROCESSING;
    let aiError: Error | null = null;
    const assistantMessageId = uuidv4();

    const parameters = this.getParameters(userId);

    try {
      const startTime = Date.now();

      // Fetch history directly from the session manager (which should include the user message added by caller)
      const fullHistoryForPrompt = session.chatHistory;

      // Instead of processing thinking synchronously, we'll inject the latest thinking
      // (if available) and just get the basic context for now

      // Ensure AI thinking is injected before building the prompt
      if (companionThinkingService.isEnabled()) {
        // No need to await this, just get existing thinking if available
        await companionThinkingService.injectLatestThinking(userId, sessionId);
        this.logger.debug(
          `Latest AI thinking injected for user ${userId}, session ${sessionId}`
        );
      }

      // Build memory query using the provided messageText and recent history
      let memoryQuery = messageText;
      if (fullHistoryForPrompt.length > 1) {
        const recentSnippet = fullHistoryForPrompt
          .slice(-3)
          .map((m) => `${m.role}: ${m.content}`)
          .join("\n");
        memoryQuery = `${messageText}\n\nRecent Context:\n${recentSnippet}`;
      }

      let systemPrompt = await contextService.buildSystemPromptForAI(
        userId,
        undefined,
        memoryQuery,
        activeActivity,
        folderContext
      );
      let layerDecisions: ReturnType<typeof deriveLayerDecisions> = [];
      try {
        layerDecisions = deriveLayerDecisions(systemPrompt);
      } catch (e: any) {
        this.logger.warn(`Layer analyzer failed: ${e?.message || e}`);
      }

      // Activity context (header, goals, state, thinking) is already injected by
      // buildSystemPromptForAI via context.service.ts (lines 1751-1798 for activity state,
      // lines 1569-1607 for thinking/strategy). No duplicate injection needed here.

      // Format history for the model
      const formattedHistory = contextService.formatMessageHistory(
        fullHistoryForPrompt, // Use the history from chatSessionManager
        this.historyTokenLimit
      );

      // Patch the last user message with reply context (messageText may include
      // a [User replying to ...] prefix injected by EnhancedChatService)
      const lastUserIdx = formattedHistory.map(m => m.role).lastIndexOf("user");
      if (lastUserIdx >= 0 && messageText !== formattedHistory[lastUserIdx].content) {
        formattedHistory[lastUserIdx] = { ...formattedHistory[lastUserIdx], content: messageText };
      }

      // Emit SSE phase: AI generation starting
      onPhase?.("composing");

      // Emit streamStart so client can upgrade PENDING placeholder to real message ID
      // Must fire unconditionally (not gated on onToken) so vision requests also resolve the placeholder
      onStreamStart?.(assistantMessageId);

      // If attachments present, route to vision-capable model
      let aiResult: { text: string; provider: LLMProvider; usage?: any };

      if (attachments && attachments.length > 0) {
        this.logger.info(`[AIService] Processing ${attachments.length} image attachment(s) for vision`);

        const visionModel = modelEnum.vision;
        const visionProvider = modelService.getProviderFromModel(visionModel);
        this.logger.info(`[AIService] Using vision model: ${visionModel} (${visionProvider})`);

        // Build multimodal content for the last user message — works for all providers via LangChain v1
        const visionParams = { ...parameters, model: visionModel, provider: visionProvider };
        const lastUserIdx = formattedHistory.map(m => m.role).lastIndexOf("user");
        const finalHistory: Array<{ role: string; content: string | any[] }> = [...formattedHistory];

        if (lastUserIdx >= 0) {
          const multimodalContent: any[] = [
            { type: "text", text: formattedHistory[lastUserIdx].content }
          ];
          for (const attachment of attachments) {
            try {
              const base64DataUri = await imageStorageService.getImageAsBase64(attachment.url);
              multimodalContent.push({
                type: "image_url",
                image_url: { url: base64DataUri },
              });
            } catch (err) {
              this.logger.warn(`[AIService] Failed to load image ${attachment.id}: ${err}`);
            }
          }
          finalHistory[lastUserIdx] = { role: "user", content: multimodalContent };
        }

        aiResult = await this.generateResponse(
          finalHistory,
          visionParams,
          systemPrompt,
          userId,
          undefined,
          sessionId,
          {
            family: "chat",
            feature: "chat-response",
            userId,
            sessionId,
            messageId: assistantMessageId,
            sourceService: "AIService",
            turnId,
            layerDecisions,
          }
        );
      } else {
        // Normal text-only flow — stream if callback provided
        aiResult = await this.generateResponse(
          formattedHistory,
          parameters,
          systemPrompt,
          userId,
          onToken,
          sessionId,
          {
            family: "chat",
            feature: "chat-response",
            userId,
            sessionId,
            messageId: assistantMessageId,
            sourceService: "AIService",
            turnId,
            layerDecisions,
          }
        );
      }
      const endTime = Date.now();
      this.logger.info(
        `AI response generated in ${endTime - startTime}ms using ${aiResult.provider}.`
      );

      aiResponseContent = aiResult.text;
      responseProvider = aiResult.provider;
      assistantMessageStatus = MessageStatus.COMPLETED;

    } catch (error: any) {
      this.logger.error("Error during AI processing pipeline:", error);
      aiError = error;
      aiResponseContent =
        "Sorry, I encountered an issue generating a response.";
      responseProvider =
        parameters.provider ||
        modelService.getProviderFromModel(parameters.model) ||
        LLMProvider.OLLAMA;
      assistantMessageStatus = MessageStatus.ERROR;
    }

    // Create the final assistant message
    const finalAssistantContent =
      typeof aiResponseContent === "string" && aiResponseContent.trim()
        ? aiResponseContent
        : "Sorry, I couldn't generate a valid response.";
    const assistantMessage = new ChatMessageModel({
      id: assistantMessageId,
      sessionId,
      role: MessageRole.ASSISTANT,
      content: finalAssistantContent,
      status: assistantMessageStatus,
      metadata: {
        provider: responseProvider,
        error: aiError ? true : undefined,
        errorMessage: aiError ? aiError.message : undefined,
        userMessageId: clientMessageId, // Link back to the user message if ID was provided
      },
      timestamp: new Date().toISOString(),
      folderId: folderContext?.folderId ?? null,
    });

    // Add the assistant message to memory here (if completed)
    if (assistantMessage.status === MessageStatus.COMPLETED) {
      this.addMessageToMemory(
        userId,
        sessionId,
        assistantMessage,
        activeActivity,
        folderContext?.folderId
      );
    }

    // Process companion thinking asynchronously AFTER returning the message
    // This way, the message can be sent to the frontend immediately
    if (
      companionThinkingService.isEnabled() &&
      assistantMessage.status === MessageStatus.COMPLETED
    ) {
      // Format history for thinking service
      const formattedHistoryForThinking = session.chatHistory.map((msg) => ({
        role: msg.role,
        content: msg.content,
      }));

      // Run thinking processes in the background
      setTimeout(async () => {
        try {
          // The background thinking loop (3+ LLM calls per run) is its own
          // plan add-on; signal collection + insight extraction below still
          // run for every plan that can chat.
          if (await planService.userHasFeature(userId, "thinking")) {
            await companionThinkingService.processThinking(
              userId,
              sessionId,
              messageText,
              clientMessageId,
              formattedHistoryForThinking,
              activeActivity,
              turnId
            );

            this.logger.debug(
              `Async companion thinking completed for user ${userId}, session ${sessionId}`
            );
          }

          // Collect interaction signal for procedural pattern detection
          this._collectInteractionSignal(
            userId,
            sessionId,
            messageText,
            assistantMessage,
            session
          ).catch((err) =>
            this.logger.debug(`Signal collection failed: ${err}`)
          );

          // Process insights extraction asynchronously too
          if (this.enableInsightExtraction) {
            await this._extractAndStoreInsights(
              userId,
              messageText,
              assistantMessage.content,
              parameters,
              activeActivity?.id,
              formattedHistoryForThinking,
              turnId,
              sessionId
            );
            this.logger.debug(
              `Async insight extraction completed for user ${userId}`
            );
          }
        } catch (err) {
          this.logger.error(
            `Error in async companion thinking processing: ${err}`
          );
        }
      }, 0);
    }

    // Return ONLY the assistant message
    return {
      assistantMessage,
    };
  }

  // Helper to save message (async, non-blocking)
  private saveMessageToDB(message: ChatMessageModel) {
    if (!message || !message.sessionId || !message.id) {
      this.logger.warn(
        "[AIService] Attempted to save invalid message object:",
        message
      );
      return;
    }

    const session = chatSessionManager.getSession(message.sessionId);
    if (!session) {
      this.logger.warn(
        `[AIService] Session ${message.sessionId} not found when saving message ${message.id}`
      );
      return;
    }

    const messageData = {
      ...message,
      _id: message.id,
      userId: session.userId,
      timestamp: new Date(message.timestamp),
    };

    MessageModel.create(messageData)
      .then(() => {
        this.logger.debug(`Saved message ${message.id} to DB.`);
      })
      .catch((err) => {
        this.logger.warn(
          `[AIService] Failed to save message ${message.id} to DB:`,
          err.message
        );
      });
  }

  // Helper to add message to memory via MemoryEncoderService (async, non-blocking)
  private addMessageToMemory(
    userId: string,
    sessionId: string,
    message: ChatMessageModel,
    activeActivity?: IActivity | null,
    folderId?: string | null
  ) {
    if (
      !message ||
      typeof message.content !== "string" ||
      !message.content.trim()
    ) {
      this.logger.debug(
        `Skipping memory add for invalid message object or empty content: ${message?.id}`
      );
      return;
    }

    if (
      message.status !== MessageStatus.COMPLETED &&
      message.role !== MessageRole.USER
    ) {
      this.logger.debug(
        `[AIService] Skipping memory add for message ${message.id} with status ${message.status}`
      );
      return;
    }

    // Selective assistant message encoding — only store meaningful companion statements
    if ((message.role as string) === MessageRole.ASSISTANT) {
      const assistantDepth = MemoryEncoderService.classifyAssistantDepth(message.content);
      if (assistantDepth === "shallow") {
        this.logger.debug(
          `[AIService] Skipping shallow assistant message ${message.id}`
        );
        return;
      }
      this.logger.debug(
        `[AIService] Encoding ${assistantDepth} assistant message ${message.id} as companion self-memory`
      );
      // Fall through to encode — encodeMessage will handle role-specific logic
    }

    // Build dialogue context — what the other party said (for conversation pairing)
    let dialogueContext: string | undefined;
    try {
      const session = chatSessionManager.getSession(sessionId);
      const history = session?.chatHistory || [];
      if ((message.role as string) === MessageRole.USER) {
        // Find what companion said BEFORE this user message
        for (let i = history.length - 1; i >= 0; i--) {
          if (history[i].role === "assistant" && history[i].id !== message.id) {
            dialogueContext = history[i].content.substring(0, 150);
            break;
          }
        }
      } else if ((message.role as string) === MessageRole.ASSISTANT) {
        // Find the user message this responds to
        for (let i = history.length - 1; i >= 0; i--) {
          if (history[i].role === "user") {
            dialogueContext = history[i].content.substring(0, 150);
            break;
          }
        }
      }
    } catch {
      // Non-critical
    }

    // Route through MemoryEncoderService for depth-of-processing classification
    this._getCompanionEmotionalTag(userId)
      .then((emotionalTags) => {
        const companionEmotion = emotionalTags.length > 0
          ? { emotion: emotionalTags[0].emotion, intensity: emotionalTags[0].intensity }
          : undefined;

        return memoryEncoderService.encodeMessage(
          userId,
          {
            role: message.role,
            content: message.content,
            id: message.id,
          },
          sessionId,
          {
            companionEmotion,
            dialogueContext,
            activeActivity: activeActivity
              ? { id: activeActivity.id, type: activeActivity.type, name: activeActivity.name }
              : undefined,
            folderId: folderId ?? undefined,
          }
        );
      })
      .then(() => {
        this.logger.debug(
          `Added message ${message.id} to memory via encoder.`
        );
      })
      .catch((err) => {
        this.logger.error(
          `[AIService] Failed to add message ${message.id} to memory:`,
          err
        );
      });
  }

  /**
   * Fetch the companion's current emotional state as an IEmotionalTag array.
   * Best-effort: returns empty array on failure.
   */
  private async _getCompanionEmotionalTag(
    userId: string
  ): Promise<Array<{ emotion: string; intensity: number; source: "companion"; encodedAt: Date }>> {
    try {
      const { companionStateService } = await import(
        "./companion-state.service"
      );
      const state = await companionStateService.getOrCreateCompanionState(
        userId
      );
      if (state?.currentEmotion?.emotion) {
        return [
          {
            emotion: state.currentEmotion.emotion,
            intensity: state.currentEmotion.intensity || 5,
            source: "companion" as const,
            encodedAt: new Date(),
          },
        ];
      }
    } catch {
      // Best-effort; don't block memory creation
    }
    return [];
  }

  /**
   * Check if a message contains important insights to be remembered
   */
  private messageContainsInsight(text: string): boolean {
    if (!text || typeof text !== "string") return false;

    const lowerText = text.toLowerCase();

    const insightPhrases = [
      "i notice that you",
      "i've noticed that you",
      "i observed that",
      "it seems you",
      "you seem to",
      "you mentioned that",
      "you've shared that",
      "you told me",
      "based on what you've said",
      "from our conversation",
      "your preference for",
      "you prefer",
      "you enjoy",
      "you like",
      "you dislike",
      "you don't like",
      "you previously said",
      "you generally",
      "i remember you said",
      "remember that i",
      "don't forget that i",
      "my name is",
      "i live in",
      "my job is",
      "i am feeling",
      "my goal is",
      "i need help with",
    ];

    const memoryKeywords = [
      "remember",
      "recall",
      "memory",
      "remind me",
      "note that",
    ];

    return (
      insightPhrases.some((phrase) => lowerText.includes(phrase)) ||
      memoryKeywords.some((keyword) => lowerText.includes(keyword))
    );
  }

  // -----------------------------------------------------------------------
  // Interaction signal collection (Phase 6 — procedural pattern detection)
  // -----------------------------------------------------------------------

  private async _collectInteractionSignal(
    userId: string,
    sessionId: string,
    messageText: string,
    assistantMessage: any,
    session: any
  ): Promise<void> {
    const now = new Date();
    const userTimezone = await userStateService.getUserTimezone(userId);
    const history = session?.chatHistory || [];

    // Compute response latency: time between previous assistant msg and this user msg
    let userResponseLatencyMs: number | null = null;
    for (let i = history.length - 1; i >= 0; i--) {
      const msg = history[i];
      if (msg.role === "assistant" && msg.id !== assistantMessage.id) {
        userResponseLatencyMs =
          now.getTime() - new Date(msg.timestamp).getTime();
        break;
      }
    }

    // Encoding depth via static heuristic (no memory creation)
    const encodingDepth = MemoryEncoderService.classifyMessageDepth(
      messageText,
      "user"
    );

    // Quick sentiment from keywords
    const sentiment = this._quickSentiment(messageText);

    // Topics from thinking cache (if available)
    let topicsDiscussed: string[] = [];
    try {
      const thinkingRecord = await (
        await import("./companion-thinking.service")
      ).companionThinkingService.getRecentThinkingRecord(sessionId);
      if (thinkingRecord?.topics) {
        topicsDiscussed = thinkingRecord.topics;
      }
    } catch {
      // Non-critical
    }

    // Emotional tags from message content
    const emotionalTags: Array<{ emotion: string; intensity: number }> = [];
    const emotionPatterns: Array<[RegExp, string, number]> = [
      [/\b(happy|excited|great|amazing|awesome)\b/i, "happy", 6],
      [/\b(sad|down|depressed|miserable)\b/i, "sad", 6],
      [/\b(angry|furious|pissed|mad)\b/i, "angry", 7],
      [/\b(anxious|worried|nervous|stressed)\b/i, "anxious", 6],
      [/\b(frustrated|annoyed|irritated)\b/i, "frustrated", 5],
      [/\b(tired|exhausted|drained)\b/i, "tired", 4],
    ];
    for (const [re, emotion, intensity] of emotionPatterns) {
      if (re.test(messageText)) {
        emotionalTags.push({ emotion, intensity });
      }
    }

    // Check if first message of day
    let isFirstMessageOfDay = true;
    try {
      const lastSignal = await InteractionSignal.findOne({ userId })
        .sort({ timestamp: -1 })
        .lean();
      if (lastSignal) {
        const hoursSince =
          (now.getTime() - new Date(lastSignal.timestamp).getTime()) /
          (1000 * 60 * 60);
        isFirstMessageOfDay = hoursSince > 8;
      }
    } catch {
      // Non-critical
    }

    // Engagement score
    const engagementScore = this._computeEngagementScore(
      messageText,
      assistantMessage.content?.length || 0,
      userResponseLatencyMs,
      encodingDepth
    );

    await new InteractionSignal({
      userId,
      sessionId,
      timestamp: now,
      userMessageLength: messageText.length,
      assistantMessageLength: assistantMessage.content?.length || 0,
      userResponseLatencyMs,
      encodingDepth,
      sentiment,
      topicsDiscussed,
      emotionalTags,
      hourOfDay: getLocalHour(now, userTimezone),
      dayOfWeek: getLocalDayOfWeek(now, userTimezone),
      isFirstMessageOfDay,
      conversationTurnNumber: Math.floor(history.length / 2),
      engagementScore,
    }).save();
  }

  private _quickSentiment(
    text: string
  ): "positive" | "negative" | "neutral" {
    const lower = text.toLowerCase();
    const negatives = [
      "sad",
      "frustrated",
      "angry",
      "stressed",
      "tired",
      "ugh",
      "hate",
      "annoyed",
      "worried",
      "anxious",
    ];
    const positives = [
      "happy",
      "excited",
      "great",
      "awesome",
      "love",
      "amazing",
      "thanks",
      "perfect",
      "haha",
      "lol",
    ];
    const negCount = negatives.filter((w) => lower.includes(w)).length;
    const posCount = positives.filter((w) => lower.includes(w)).length;
    if (negCount > posCount) return "negative";
    if (posCount > negCount) return "positive";
    return "neutral";
  }

  private _computeEngagementScore(
    messageText: string,
    assistantLength: number,
    _latencyMs: number | null,
    depth: "shallow" | "moderate" | "deep"
  ): number {
    let score = 0.5;

    // Positive signals
    if (depth === "deep") score += 0.15;
    if (depth === "moderate") score += 0.05;
    if (
      /\b(yeah|exactly|omg yes|so true|right|for real|totally|100%|yesss|fr fr|real)\b/i.test(
        messageText
      )
    )
      score += 0.15;
    if (messageText.length > 100) score += 0.1;

    // Negative signals (weighted heavier)
    if (messageText.length < 15 && assistantLength > 200) score -= 0.2;
    if (
      /\b(no[,.]|that's not|you don't understand|not what i (meant|said)|actually[,.])\b/i.test(
        messageText
      )
    )
      score -= 0.25;
    if (
      /\b(ugh|whatever|nvm|forget it|i'm done|never ?mind|sigh|ffs|bruh)\b/i.test(
        messageText
      )
    )
      score -= 0.3;

    return Math.max(0, Math.min(1, score));
  }
}

export const aiService = new AIService();
