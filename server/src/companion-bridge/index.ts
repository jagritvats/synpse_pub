import { Router } from "express";
import { loggerFactory } from "../utils/logger.service";
import { companionBridgeConfig } from "./companion-bridge.config";
import { companionBridge } from "./companion-bridge";
import { createOpenAIShimRouter } from "./transports/openai/openai-shim.router";
import { AiriPeerTransport } from "./transports/airi/airi-peer.transport";

const logger = loggerFactory.getLogger("CompanionBridge");

let started = false;

/**
 * Build the Express router for the companion bridge (the OpenAI-compatible
 * provider shim + senses + diagnostics). Returns null when the feature flag is
 * off so callers can skip mounting entirely.
 *
 * Mount this BOTH at top-level `/` (so OpenAI clients can use base URL
 * `http://localhost:5000/v1`) and under `/api/companion-bridge` (to honor the
 * repo's `/api` convention). Access is restricted to loopback at the app layer
 * (see bridgeGuard) — that's how we stay "local-first" while reusing the shared
 * PORT=5000 server instead of opening a second listener.
 */
export function getCompanionBridgeRouter(): Router | null {
  if (!companionBridgeConfig.enabled) return null;
  return createOpenAIShimRouter();
}

/**
 * Start the bridge core + push-style transports (AIRI peer). Call AFTER the
 * MongoDB connection is confirmed — identity resolution and turns touch the DB.
 * Idempotent and a no-op when the feature flag is off.
 */
export async function startCompanionBridge(): Promise<void> {
  if (!companionBridgeConfig.enabled) {
    logger.info("Companion bridge disabled (COMPANION_BRIDGE_ENABLED=false).");
    return;
  }
  if (started) return;
  started = true;

  // Seam 2 — AIRI brain peer (scaffold; inert unless enabled + SDK present).
  companionBridge.registerTransport(new AiriPeerTransport());

  await companionBridge.start();
  logger.info("Companion bridge started.");
}

/** Stop the bridge (graceful shutdown). */
export async function stopCompanionBridge(): Promise<void> {
  if (!started) return;
  await companionBridge.stop();
  started = false;
}

export { companionBridge } from "./companion-bridge";
export { companionBridgeConfig } from "./companion-bridge.config";
