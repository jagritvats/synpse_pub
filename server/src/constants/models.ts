/**
 * AI_PROVIDER env var controls which provider is used globally.
 * Set AI_PROVIDER=xai in .env to switch all AI calls to Grok.
 * Default (unset or "ollama") uses local Ollama models.
 */
const provider = process.env.AI_PROVIDER?.toLowerCase();
const useGrok = provider === "xai";

/**
 * XAI_CHAT_MODEL controls the xAI model used for primary chat + auxiliary
 * tasks. Defaults to the non-reasoning variant — reasoning models spend the
 * long latency in a "think" phase before emitting any tokens, which streaming
 * cannot mask. Set XAI_CHAT_MODEL=grok-4-1-fast-reasoning to opt back in.
 */
const xaiChatModel = process.env.XAI_CHAT_MODEL || "grok-4-1-fast-non-reasoning";

/**
 * VISION_PROVIDER controls which provider handles image understanding.
 * Default: "ollama" (local gemma3:4b). Set to "xai" for Grok Vision.
 * VISION_MODEL overrides the specific model name.
 */
const visionProvider = process.env.VISION_PROVIDER?.toLowerCase() || "ollama";
const useGrokVision = visionProvider === "xai";

export const modelEnum = {
  // Primary chat model
  sth: useGrok ? xaiChatModel : "dmuse",
  // Small/fast model for auxiliary tasks (thinking, summaries, extraction)
  gemma3o4b: useGrok ? xaiChatModel : "dmuse", // dmuse // dolphin3:8b-llama3.1-q4_K_M
  actualGemma3o4b: "gemma4:e4b", // for direct use when needed
  // Explicit Grok model references (for direct use)
  grokFast: "grok-4-1-fast-non-reasoning",
  grok4: "grok-4-1-fast-reasoning",
  grokReasoning: "grok-4-1-fast-reasoning",
  // Vision model — default: Ollama gemma3:4b (local). Alt: Grok Vision.
  vision: process.env.VISION_MODEL || (useGrokVision ? "grok-2-vision-1212" : "gemma4:e4b"),
  // Audio transcription model — Gemini (the only configured provider that
  // accepts audio input). Requires GOOGLE_API_KEY.
  transcription: process.env.GOOGLE_TRANSCRIPTION_MODEL || "gemini-2.0-flash",
  // Embedding models (unaffected by provider switch)
  googleEmbedding: "gemini-embedding-001",
  ollamaEmbedding: "nomic-embed-text",
};
