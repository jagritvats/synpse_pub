/**
 * Minimal subset of the OpenAI Chat Completions API contract that the provider
 * shim implements. We only model what AIRI's xsAI client (and a raw OpenAI SDK
 * / curl) actually send and expect. Synapse owns cognition, so most knobs
 * (system prompt, history, model) are intentionally ignored — see README.
 */

export type OpenAIContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface OpenAIChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | OpenAIContentPart[] | null;
  name?: string;
}

export interface OpenAIChatCompletionRequest {
  model?: string;
  messages: OpenAIChatMessage[];
  stream?: boolean;
  /** OpenAI's per-request end-user identifier — used for identity resolution. */
  user?: string;
  temperature?: number;
  max_tokens?: number;
}

export interface OpenAIUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

export interface OpenAIChatCompletionChoice {
  index: number;
  message: { role: "assistant"; content: string };
  finish_reason: "stop" | "length" | null;
}

export interface OpenAIChatCompletion {
  id: string;
  object: "chat.completion";
  created: number;
  model: string;
  choices: OpenAIChatCompletionChoice[];
  usage: OpenAIUsage;
}

export interface OpenAIChatCompletionChunk {
  id: string;
  object: "chat.completion.chunk";
  created: number;
  model: string;
  choices: Array<{
    index: number;
    delta: { role?: "assistant"; content?: string };
    finish_reason: "stop" | "length" | null;
  }>;
  usage?: OpenAIUsage;
}

/** Extract plain text from an OpenAI message content (string or parts array). */
export function extractText(content: OpenAIChatMessage["content"]): string {
  if (content == null) return "";
  if (typeof content === "string") return content;
  return content
    .filter((p): p is Extract<OpenAIContentPart, { type: "text" }> => p.type === "text")
    .map((p) => p.text)
    .join("\n");
}

/** The newest user message is the turn to run — Synapse already holds history. */
export function lastUserText(messages: OpenAIChatMessage[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user") return extractText(messages[i].content);
  }
  // Fallback: last message of any role.
  return messages.length ? extractText(messages[messages.length - 1].content) : "";
}

/** Image URLs (data: or http) on the newest user message — the turn's vision. */
export function lastUserImageUrls(messages: OpenAIChatMessage[]): string[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "user") continue;
    if (!Array.isArray(m.content)) return [];
    return m.content
      .filter((p): p is Extract<OpenAIContentPart, { type: "image_url" }> => p.type === "image_url")
      .map((p) => p.image_url.url)
      .filter(Boolean);
  }
  return [];
}

/** Char-based token estimate (~4 chars/token), matching Synapse's own heuristic. */
export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil((text || "").length / 4));
}
