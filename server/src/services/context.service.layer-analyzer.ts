import type { ILayerDecision } from "../models/ai-session-trace.model";

interface LayerDef {
  name: string;
  markers: string[]; // any one match → included
}

const LAYERS: LayerDef[] = [
  { name: "base-persona", markers: ["## Instructions & Persona"] },
  { name: "user-global-prompt", markers: ["## What your companion wants from you"] },
  { name: "communication-profile", markers: ["## How This Person Communicates & Connects"] },
  { name: "demographics", markers: ["## About This Person"] },
  { name: "user-core-expectations", markers: ["## User's Core Expectations"] },
  { name: "current-context", markers: ["## Current Context"] },
  { name: "user-summary", markers: ["## User Background Summary"] },
  { name: "identity-narrative", markers: ["## Identity Narrative", "Identity & Self-Understanding"] },
  { name: "user-interests", markers: ["## User Interests"] },
  { name: "ai-interests", markers: ["## Your Interests"] },
  { name: "social-graph", markers: ["## Social Network"] },
  { name: "artifacts", markers: ["## Saved Items"] },
  { name: "journal", markers: ["## User's Personal Reflections"] },
  { name: "emotions", markers: ["## Current Emotional State"] },
  { name: "folder-context", markers: ["## Conversation Folder Context"] },
  { name: "memories", markers: ["## Relevant Memories", "## From your journal & notes", "## Episodic Memories", "## Semantic Knowledge", "## Emotional Memories"] },
  { name: "procedural-patterns", markers: ["## Patterns I've noticed", "## Procedural Patterns"] },
  { name: "companion-thoughts", markers: ["## What's on your mind"] },
  { name: "goals", markers: ["## Goals & Focus"] },
  { name: "meta-thinking", markers: ["## AI Companion's Understanding", "## Your Intention for This Interaction"] },
  { name: "activity", markers: ["## Current Activity:"] },
  { name: "actions", markers: ["## Actions You Can Trigger"] },
];

// Approximate token count (1 token ≈ 4 chars; matches the project's chararcter-based estimator).
function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

/**
 * Analyze the final assembled system prompt and infer which layers were
 * included (by section-header detection) and approximate their token cost.
 *
 * This is a *post-hoc* analyzer — it does not see the conditional checks
 * the prompt builder used, so the `reason` field is best-effort ("not in
 * prompt"). For v1 it's good enough to give admins a clear inclusion map;
 * deeper instrumentation can land later.
 */
export function deriveLayerDecisions(prompt: string): ILayerDecision[] {
  if (!prompt) return [];
  const decisions: ILayerDecision[] = [];

  // Find each layer's header offset (or -1).
  const offsets = LAYERS.map((layer) => {
    let idx = -1;
    for (const m of layer.markers) {
      const i = prompt.indexOf(m);
      if (i !== -1 && (idx === -1 || i < idx)) idx = i;
    }
    return { layer, idx };
  });

  // Sort included layers by offset to slice each section's text.
  const included = offsets
    .filter((o) => o.idx !== -1)
    .sort((a, b) => a.idx - b.idx);

  for (let i = 0; i < included.length; i++) {
    const start = included[i].idx;
    const end = i + 1 < included.length ? included[i + 1].idx : prompt.length;
    const section = prompt.slice(start, end);
    decisions.push({
      name: included[i].layer.name,
      included: true,
      tokens: estimateTokens(section),
    });
  }

  for (const o of offsets) {
    if (o.idx === -1) {
      decisions.push({
        name: o.layer.name,
        included: false,
        reason: skipReason(o.layer.name, prompt),
      });
    }
  }

  // Stable order: keep LAYERS' declared order.
  const order = new Map(LAYERS.map((l, i) => [l.name, i]));
  decisions.sort(
    (a, b) => (order.get(a.name) ?? 99) - (order.get(b.name) ?? 99)
  );

  return decisions;
}

function skipReason(layer: string, prompt: string): string {
  // Lightweight heuristics — refine as needed.
  switch (layer) {
    case "memories":
      return prompt.length < 2000 ? "no memory query" : "no relevant memories";
    case "activity":
      return "no active activity";
    case "social-graph":
      return "no relevant connections or social level off";
    case "identity-narrative":
      return "no identity narrative yet";
    case "meta-thinking":
      return "no recent thinking record";
    case "folder-context":
      return "session not in a folder";
    case "user-core-expectations":
      return "no stated user desires";
    case "demographics":
      return "no demographic data";
    case "emotions":
      return "no emotional context";
    case "user-global-prompt":
      return "no global prompt set";
    case "user-summary":
      return "no user summary";
    case "artifacts":
      return "no pinned artifacts";
    case "journal":
      return "no recent journal";
    case "procedural-patterns":
      return "no active patterns";
    case "companion-thoughts":
      return "no recent high-priority thoughts";
    case "goals":
      return "no goals defined";
    case "actions":
      return "no actions registered";
    default:
      return "not in prompt";
  }
}
