import {
  IJournalingPrefs,
  ICommunicationProfile,
  JournalPov,
  JournalTone,
  JournalLength,
} from "../models/user-state.model";

/**
 * Composes the POV / tone / length pieces of a journaling prompt from a user's
 * IJournalingPrefs, so every generator in artifact.service speaks in the voice
 * the user chose instead of a hardcoded one.
 */

const POV_INSTRUCTION: Record<JournalPov, string> = {
  first_person_companion:
    'Write in the first person as the companion ("I noticed…", "I keep thinking about…"). This is your own private diary — refer to the user by name or as "they/them".',
  third_person:
    'Write in the third person as a quiet narrator. Refer to the user by name or "they", and to yourself as "the companion".',
  second_person:
    'Write in the second person, addressing the user directly ("You seemed to find your footing today…"). Warm and present, like speaking gently to them.',
  letter:
    'Write as a short, personal letter to the user — open with a warm salutation using their name (e.g., "Dear …,") and close warmly with a sign-off. Sincere and intimate, never formal.',
  dialogue:
    'Write as a brief two-voice exchange: a short reflection from you (the companion) addressed to the user, then an open invitation for them to respond — end with a gentle question that leaves room for their turn.',
};

interface ToneSpec {
  clause: string;
  temperature: number;
}

const TONE: Record<JournalTone, ToneSpec> = {
  warm: {
    clause: "Warm and contemplative — present and caring without being saccharine.",
    temperature: 0.85,
  },
  reflective: {
    clause: "Quiet and introspective — unhurried, turning things over.",
    temperature: 0.85,
  },
  candid: {
    clause: "Candid and honest — direct, unvarnished, willing to name the hard thing.",
    temperature: 0.8,
  },
  poetic: {
    clause: "Poetic and lyrical — vivid imagery and rhythm, but never purple.",
    temperature: 0.9,
  },
  analytical: {
    clause: "Clear-eyed and analytical — observe patterns and name them plainly.",
    temperature: 0.7,
  },
  playful: {
    clause: "Light and playful — wry, a little humor, easy energy.",
    temperature: 0.9,
  },
};

interface LengthSpec {
  wordRange: string;
  maxTokens: number;
}

const LENGTH: Record<JournalLength, LengthSpec> = {
  brief: { wordRange: "80-130 words", maxTokens: 250 },
  medium: { wordRange: "150-280 words", maxTokens: 500 },
  expansive: { wordRange: "300-500 words", maxTokens: 800 },
};

export interface JournalStyle {
  /** Appended to the system prompt to set voice + tone. */
  systemStyle: string;
  /** Appended to the user prompt as explicit voice + length directives. */
  promptStyle: string;
  /** Tone-derived sampling temperature. */
  temperature: number;
  /** Length-derived max output tokens. */
  maxTokens: number;
}

type StylePrefs = Pick<IJournalingPrefs, "pov" | "tone" | "length">;

/**
 * Build the reusable style pieces for a generation call.
 * `lengthOverride` lets callers (e.g. the weekly digest) force a longer entry.
 */
export function buildJournalStyle(
  prefs: Partial<StylePrefs> | undefined,
  lengthOverride?: JournalLength
): JournalStyle {
  const pov = POV_INSTRUCTION[prefs?.pov ?? "first_person_companion"];
  const tone = TONE[prefs?.tone ?? "warm"];
  const length = LENGTH[lengthOverride ?? prefs?.length ?? "medium"];

  return {
    systemStyle: `${pov} ${tone.clause}`,
    promptStyle: `Voice: ${pov}\nTone: ${tone.clause}\nLength: ${length.wordRange}.`,
    temperature: tone.temperature,
    maxTokens: length.maxTokens,
  };
}

/** Bump a length one step longer (used by the weekly digest). */
export function bumpLength(length: JournalLength): JournalLength {
  if (length === "brief") return "medium";
  if (length === "medium") return "expansive";
  return "expansive";
}

/**
 * Derive a sensible default journaling tone from the onboarding personality
 * survey, so a new user's journals match how they asked to be spoken to.
 */
export function defaultToneFromProfile(
  profile?: ICommunicationProfile | null
): JournalTone {
  if (!profile) return "warm";
  if (profile.emotionalStyle === "analytical") return "analytical";
  if (profile.humorStyle === "absurd" || profile.formality === "casual")
    return "playful";
  if (profile.formality === "formal") return "reflective";
  if (profile.emotionalStyle === "validating") return "warm";
  return "warm";
}
