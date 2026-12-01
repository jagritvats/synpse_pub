import { randomBytes } from "crypto";

/**
 * Generate a short opaque token for win-back click attribution.
 * URL-safe base64, 12 chars (72 bits). Embedded in deep-link URLs and push
 * payload data so the click endpoint can attribute the open to a specific
 * WinbackAttempt row. The randomness is sufficient for a low-volume signal
 * and short enough to keep Telegram links readable.
 */
export function generateWinbackTrackingToken(): string {
  return randomBytes(9)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "")
    .slice(0, 12);
}
