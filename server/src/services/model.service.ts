import { ChatOllama } from "@langchain/ollama";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";
import { ChatXAI } from "@langchain/xai";
import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { OpenAI } from "openai";

// Hard timeout for AI provider HTTP requests. Belt-and-suspenders alongside
// the AbortController in ai.service.ts — covers cases where the LangChain
// signal plumbing doesn't reach the underlying client (e.g., stream stalls).
const AI_CALL_TIMEOUT_MS = 90_000;

export enum LLMProvider {
  OLLAMA = "ollama",
  GOOGLE = "google",
  OPENAI = "openai",
  XAI = "xai",
  CUSTOM = "custom",
}

export interface AIParameters {
  model: string;
  temperature?: number;
  max_tokens?: number;
  top_p?: number;
  frequency_penalty?: number;
  presence_penalty?: number;
  stop_sequences?: string[];
  provider?: LLMProvider;
  endpointUrl?: string;
  apiKey?: string;
}

interface DefaultModels {
  [LLMProvider.OLLAMA]: string;
  [LLMProvider.GOOGLE]: string;
  [LLMProvider.OPENAI]: string;
  [LLMProvider.XAI]: string;
}

/**
 * Service responsible for initializing, configuring, and providing LLM instances.
 * All 4 providers (Ollama, Google, OpenAI, xAI) are unified under BaseChatModel.
 */
class ModelService {
  private ollamaModel: BaseChatModel | null = null;
  private googleModel: BaseChatModel | null = null;
  private openaiModel: BaseChatModel | null = null;
  private xaiModel: BaseChatModel | null = null;
  // Raw OpenAI-compatible client for xAI image generation (images.generate API)
  private xaiRawClient: OpenAI | null = null;

  private defaultModels: DefaultModels = {
    [LLMProvider.OLLAMA]: "dmuse",
    [LLMProvider.GOOGLE]: "gemini-pro",
    [LLMProvider.OPENAI]: "gpt-3.5-turbo",
    [LLMProvider.XAI]: process.env.XAI_CHAT_MODEL || "grok-4-1-fast-non-reasoning",
  };

  constructor() {
    console.log("[ModelService] Initializing...");
    if (process.env.DISABLE_OLLAMA === "true") {
      console.log("[ModelService] DISABLE_OLLAMA=true, skipping Ollama initialization");
    } else {
      this.initializeOllamaModel();
    }
    this.initializeGoogleModel();
    this.initializeOpenAIModel();
    this.initializeXAIModel();
    console.log("[ModelService] Initialized.");
  }

  private initializeOllamaModel(): void {
    try {
      this.ollamaModel = new ChatOllama({
        baseUrl: process.env.OLLAMA_BASE_URL || "http://localhost:11434",
        model: this.defaultModels[LLMProvider.OLLAMA],
        temperature: 0.7,
        // ChatOllama doesn't accept `timeout` directly; relies on AbortSignal
        // passed at invocation time (see ai.service.ts).
      });
      console.log("[ModelService] Default Ollama model initialized");
    } catch (error) {
      console.error("[ModelService] Failed to initialize default Ollama model:", error);
      this.ollamaModel = null;
    }
  }

  private initializeGoogleModel(): void {
    if (process.env.GOOGLE_API_KEY) {
      try {
        this.googleModel = new ChatGoogleGenerativeAI({
          apiKey: process.env.GOOGLE_API_KEY,
          model: this.defaultModels[LLMProvider.GOOGLE],
          temperature: 0.7,
          maxOutputTokens: 1000,
          maxRetries: 2,
        });
        console.log("[ModelService] Default Google AI model initialized");
      } catch (error) {
        console.error("[ModelService] Failed to initialize default Google AI model:", error);
        this.googleModel = null;
      }
    } else {
      console.warn("[ModelService] Google API Key not found, skipping Google model initialization.");
    }
  }

  private initializeOpenAIModel(): void {
    if (process.env.OPENAI_API_KEY) {
      try {
        this.openaiModel = new ChatOpenAI({
          apiKey: process.env.OPENAI_API_KEY,
          model: this.defaultModels[LLMProvider.OPENAI],
          temperature: 0.7,
          timeout: AI_CALL_TIMEOUT_MS,
          maxRetries: 2,
        });
        console.log("[ModelService] OpenAI model initialized");
      } catch (error) {
        console.error("[ModelService] Failed to initialize OpenAI model:", error);
        this.openaiModel = null;
      }
    } else {
      console.warn("[ModelService] OpenAI API Key not found, OpenAI provider unavailable.");
    }
  }

  private initializeXAIModel(): void {
    if (process.env.XAI_API_KEY) {
      try {
        this.xaiModel = new ChatXAI({
          apiKey: process.env.XAI_API_KEY,
          model: this.defaultModels[LLMProvider.XAI],
          temperature: 0.7,
          maxRetries: 2,
          // ChatXAIInput doesn't expose a `timeout` field; the hard cutoff is
          // enforced via the AbortController in ai.service.ts.
        });
        // Raw client kept for image generation (xaiClient.images.generate)
        this.xaiRawClient = new OpenAI({
          apiKey: process.env.XAI_API_KEY,
          baseURL: "https://api.x.ai/v1",
          timeout: AI_CALL_TIMEOUT_MS,
        });
        console.log("[ModelService] xAI (Grok) model initialized");
      } catch (error) {
        console.error("[ModelService] Failed to initialize xAI model:", error);
        this.xaiModel = null;
        this.xaiRawClient = null;
      }
    } else {
      console.warn("[ModelService] XAI_API_KEY not found, xAI provider unavailable.");
    }
  }

  /**
   * Raw OpenAI-compatible client for xAI — only used for image generation
   * (images.generate API is not available through BaseChatModel).
   */
  public getXAIRawClient(): OpenAI | null {
    return this.xaiRawClient;
  }

  /**
   * Check if a specific provider is enabled and has an initialized model.
   */
  public isProviderEnabled(provider: LLMProvider): boolean {
    switch (provider) {
      case LLMProvider.OLLAMA:
        return !!this.ollamaModel;
      case LLMProvider.GOOGLE:
        return !!this.googleModel;
      case LLMProvider.OPENAI:
        return !!this.openaiModel;
      case LLMProvider.XAI:
        return !!this.xaiModel;
      default:
        return false;
    }
  }

  // Backwards-compatible aliases used by image-generation.service.ts
  public isXAIEnabled(): boolean {
    return this.isProviderEnabled(LLMProvider.XAI);
  }

  public getXAIClient(): OpenAI | null {
    return this.xaiRawClient;
  }

  /**
   * Determine the provider from the model name if not specified.
   */
  public getProviderFromModel(model: string): LLMProvider {
    if (model.startsWith("gemini")) return LLMProvider.GOOGLE;
    if (model.startsWith("gpt")) return LLMProvider.OPENAI;
    if (model.startsWith("grok")) return LLMProvider.XAI;
    return LLMProvider.OLLAMA;
  }

  /**
   * Get the appropriate chat model based on parameters.
   * Returns BaseChatModel for ALL providers (Ollama, Google, OpenAI, xAI).
   */
  public getChatModel(parameters: AIParameters): BaseChatModel {
    const provider =
      parameters.provider || this.getProviderFromModel(parameters.model);
    const modelName = parameters.model;

    // Check if default singleton can be used (no custom params, matching model)
    const isDefault =
      modelName === this.defaultModels[provider as keyof DefaultModels];
    const hasCustomParams =
      parameters.temperature !== undefined ||
      parameters.max_tokens !== undefined ||
      parameters.top_p !== undefined ||
      parameters.frequency_penalty !== undefined ||
      parameters.presence_penalty !== undefined;

    if (isDefault && !hasCustomParams) {
      const singleton = this.getDefaultModel(provider);
      if (singleton) return singleton;
    }

    // Create a custom instance
    console.log(`[ModelService] Creating custom model instance for ${provider} - ${modelName}`);
    return this.createCustomChatModel(parameters);
  }

  private getDefaultModel(provider: LLMProvider): BaseChatModel | null {
    switch (provider) {
      case LLMProvider.OLLAMA:
        return this.ollamaModel;
      case LLMProvider.GOOGLE:
        return this.googleModel;
      case LLMProvider.OPENAI:
        return this.openaiModel;
      case LLMProvider.XAI:
        return this.xaiModel;
      default:
        return null;
    }
  }

  /**
   * Creates a specific instance of a chat model with custom parameters.
   */
  private createCustomChatModel(parameters: AIParameters): BaseChatModel {
    const provider =
      parameters.provider || this.getProviderFromModel(parameters.model);
    const modelName = parameters.model;

    try {
      switch (provider) {
        case LLMProvider.OLLAMA:
          return new ChatOllama({
            baseUrl: process.env.OLLAMA_BASE_URL || "http://localhost:11434",
            model: modelName,
            temperature: parameters.temperature,
          });

        case LLMProvider.GOOGLE:
          if (!process.env.GOOGLE_API_KEY) {
            throw new Error("Google API Key not found for custom Google model.");
          }
          return new ChatGoogleGenerativeAI({
            apiKey: process.env.GOOGLE_API_KEY,
            model: modelName,
            temperature: parameters.temperature,
            maxOutputTokens: parameters.max_tokens,
            topP: parameters.top_p,
            maxRetries: 2,
          });

        case LLMProvider.OPENAI:
          if (!process.env.OPENAI_API_KEY) {
            throw new Error("OpenAI API Key not found for custom OpenAI model.");
          }
          return new ChatOpenAI({
            apiKey: process.env.OPENAI_API_KEY,
            model: modelName,
            temperature: parameters.temperature,
            maxTokens: parameters.max_tokens,
            topP: parameters.top_p,
            frequencyPenalty: parameters.frequency_penalty,
            presencePenalty: parameters.presence_penalty,
            stop: parameters.stop_sequences,
            timeout: AI_CALL_TIMEOUT_MS,
            maxRetries: 2,
          });

        case LLMProvider.XAI:
          if (!process.env.XAI_API_KEY) {
            throw new Error("XAI_API_KEY not found for custom xAI model.");
          }
          return new ChatXAI({
            apiKey: process.env.XAI_API_KEY,
            model: modelName,
            temperature: parameters.temperature,
            maxTokens: parameters.max_tokens,
            maxRetries: 2,
          });

        default:
          console.warn(
            `[ModelService] Unsupported provider: ${provider}.`
          );
          if (process.env.DISABLE_OLLAMA !== "true" && this.ollamaModel) {
            console.warn("[ModelService] Falling back to Ollama.");
            return this.ollamaModel;
          }
          if (this.xaiModel) {
            console.warn("[ModelService] Falling back to xAI.");
            return this.xaiModel;
          }
          if (this.googleModel) {
            console.warn("[ModelService] Falling back to Google.");
            return this.googleModel;
          }
          throw new Error(`[ModelService] No model available for provider: ${provider}`);
      }
    } catch (error) {
      console.error(
        `[ModelService] Error creating custom ${provider} model ${modelName}:`,
        error
      );
      // Fallback chain: try any available provider
      if (provider === LLMProvider.OLLAMA && this.googleModel) {
        console.warn("[ModelService] Falling back to default Google model.");
        return this.googleModel;
      }
      if (provider === LLMProvider.OLLAMA && this.xaiModel) {
        console.warn("[ModelService] Falling back to default xAI model.");
        return this.xaiModel;
      }
      if (provider !== LLMProvider.OLLAMA) {
        if (process.env.DISABLE_OLLAMA !== "true" && this.ollamaModel) {
          console.warn("[ModelService] Falling back to default Ollama model.");
          return this.ollamaModel;
        }
        if (this.xaiModel && provider !== LLMProvider.XAI) {
          console.warn("[ModelService] Falling back to default xAI model.");
          return this.xaiModel;
        }
        if (this.googleModel && provider !== LLMProvider.GOOGLE) {
          console.warn("[ModelService] Falling back to default Google model.");
          return this.googleModel;
        }
      }
      if (process.env.DISABLE_OLLAMA !== "true") {
        console.error("[ModelService] Critical: Creating fallback Ollama.");
        return new ChatOllama({
          baseUrl: process.env.OLLAMA_BASE_URL || "http://localhost:11434",
          model: this.defaultModels[LLMProvider.OLLAMA],
          temperature: 0.7,
        });
      }
      throw new Error("[ModelService] Critical: No models available and Ollama is disabled.");
    }
  }
}

export const modelService = new ModelService();
