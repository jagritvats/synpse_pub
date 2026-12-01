import { CompanionEmotion } from "../models/companion-state.model";

/**
 * Maps Synapse's 10 CompanionEmotion values onto Project AIRI's avatar emotion
 * vocabulary and emits the exact control token AIRI's streaming pipeline parses.
 *
 * AIRI parses `<|ACT {...}|>` tokens out of the LLM's streamed text (provider-
 * agnostic — confirmed in AIRI's `pipelines-audio` streaming-control parser),
 * strips them from spoken/displayed text, and drives the Live2D/VRM/Spine
 * expression + motion. Since Synapse is the brain (and its model isn't prompted
 * to emit these), we synthesize the token from Synapse's own emotional state.
 *
 * Source of truth (cloned at external/airi):
 *   - emotion values: packages/pipelines-audio/src/llm-streaming-control/payloads.ts
 *   - ACT token format: packages/pipelines-audio/src/llm-streaming-control/parsers/act.ts
 *   - emotion→expression maps: packages/stage-ui/src/constants/emotions.ts
 */

/** AIRI's supported emotion names (the only values its avatar understands). */
export type AiriEmotion =
  | "happy"
  | "sad"
  | "angry"
  | "think"
  | "surprised"
  | "awkward"
  | "question"
  | "curious"
  | "neutral";

const EMOTION_TO_AIRI: Record<CompanionEmotion, AiriEmotion> = {
  [CompanionEmotion.NEUTRAL]: "neutral",
  [CompanionEmotion.HAPPY]: "happy",
  [CompanionEmotion.CURIOUS]: "curious",
  [CompanionEmotion.CONCERNED]: "sad",
  [CompanionEmotion.THOUGHTFUL]: "think",
  [CompanionEmotion.EXCITED]: "surprised",
  [CompanionEmotion.CONFUSED]: "question",
  [CompanionEmotion.EMPATHETIC]: "happy",
  [CompanionEmotion.DETERMINED]: "think",
  [CompanionEmotion.AMUSED]: "happy",
};

/** Map a Synapse emotion to AIRI's emotion name (defaults to "neutral"). */
export function toAiriEmotion(emotion: CompanionEmotion): AiriEmotion {
  return EMOTION_TO_AIRI[emotion] ?? "neutral";
}

/**
 * Build the `<|ACT {...}|>` control token AIRI's stage parses from streamed
 * text. Intensity (Synapse 1-10) is normalized to AIRI's 0-1 scale. An optional
 * motion (Live2D motion group, e.g. "nod") can be attached.
 *
 * Before: emotion=HAPPY, intensity=8
 * After:  `<|ACT {"emotion":{"name":"happy","intensity":0.8}}|>`
 */
export function toActToken(
  emotion: CompanionEmotion,
  intensity = 5,
  motion?: string
): string {
  const name = toAiriEmotion(emotion);
  const clamped = Math.min(1, Math.max(0, intensity / 10));
  const payload: Record<string, unknown> = {
    emotion: { name, intensity: Number(clamped.toFixed(2)) },
  };
  if (motion) payload.motion = motion;
  return `<|ACT ${JSON.stringify(payload)}|>`;
}
