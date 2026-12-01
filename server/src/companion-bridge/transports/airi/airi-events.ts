/**
 * Minimal vendored subset of AIRI's WebSocket channel protocol, transcribed
 * from the real source (cloned at external/airi) so we don't depend on the
 * pnpm-workspace packages at runtime:
 *   - @proj-airi/plugin-protocol → packages/plugin-protocol/src/types/events.ts
 *   - @proj-airi/server-sdk      → packages/server-sdk/src/client.ts
 *
 * Types ONLY (no runtime). Keep aligned with external/airi if the protocol
 * changes; swap for the real `@proj-airi/server-shared/types` once it is
 * installable.
 */

/** Stable plugin identifier (shared across instances). */
export interface PluginIdentity {
  id: string;
  version?: string;
  labels?: Record<string, string>;
}

/** Per-instance module identity carried in every event's metadata.source. */
export interface ModuleIdentity {
  id: string;
  kind: "plugin";
  plugin: PluginIdentity;
  labels?: Record<string, string>;
}

/** input:text — the user said something to the avatar (typed). */
export interface WebSocketEventInputText {
  text: string;
  textRaw?: string;
  overrides?: { sessionId?: string; messagePrefix?: string };
}

/** input:text:voice — transcribed speech input. */
export interface WebSocketEventInputTextVoice {
  transcription: string;
  textRaw?: string;
  overrides?: { sessionId?: string; messagePrefix?: string };
}

/**
 * AssistantMessage as AIRI's gen-ai output events carry it. AIRI accepts a
 * plain string `content` (xsai/shared-chat compatible); we use string content.
 */
export interface AiriAssistantMessage {
  role: "assistant";
  content: string;
}

/** output:gen-ai:chat:message — a chunk/whole of the brain's reply. */
export interface OutputGenAiChatMessageEvent {
  message: AiriAssistantMessage;
}

/** output:gen-ai:chat:complete — final reply + usage. */
export interface OutputGenAiChatCompleteEvent {
  message: AiriAssistantMessage;
  toolCalls: unknown[];
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    source: "provider-based" | "estimate-based";
  };
}

/** The protocol event map we touch (extend as we wire more events). */
export interface AiriEventMap {
  "input:text": WebSocketEventInputText;
  "input:text:voice": WebSocketEventInputTextVoice;
  "output:gen-ai:chat:message": OutputGenAiChatMessageEvent;
  "output:gen-ai:chat:complete": OutputGenAiChatCompleteEvent;
}
