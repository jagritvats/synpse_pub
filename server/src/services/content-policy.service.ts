import { loggerFactory } from "../utils/logger.service";
import {
  BLOCKED_PATTERNS,
  PERSONA_BLOCKED_TERMS,
  JAILBREAK_PATTERNS,
} from "../constants/content-policy";

const logger = loggerFactory.getLogger("ContentPolicyService");

export interface InputCheckResult {
  allowed: boolean;
  flagged: boolean;
  reason?: string;
}

export interface PersonaValidationResult {
  valid: boolean;
  blockedFields: string[];
}

class ContentPolicyService {
  /**
   * Check user input against blocked patterns.
   * Returns allowed: false only for the most extreme violations (block severity).
   * Returns flagged: true for concerning content that should be logged (flag severity).
   * Synchronous — no DB or API calls.
   */
  checkUserInput(message: string): InputCheckResult {
    const normalized = message.replace(/\s+/g, " ").trim();

    for (const { pattern, severity, reason } of BLOCKED_PATTERNS) {
      // Reset lastIndex for stateful regexes
      pattern.lastIndex = 0;
      if (pattern.test(normalized)) {
        if (severity === "block") {
          logger.warn(`[ContentPolicy] BLOCKED input: ${reason}`);
          return { allowed: false, flagged: true, reason };
        }
        // severity === "flag"
        logger.info(`[ContentPolicy] FLAGGED input: ${reason}`);
        return { allowed: true, flagged: true, reason };
      }
    }

    return { allowed: true, flagged: false };
  }

  /**
   * Validate persona fields against blocked terms.
   * Checks for jailbreak attempts in user-configurable persona text.
   */
  validatePersonaFields(
    fields: Record<string, string | undefined>
  ): PersonaValidationResult {
    const blockedFields: string[] = [];

    for (const [fieldName, value] of Object.entries(fields)) {
      if (!value) continue;
      const lower = value.toLowerCase();

      for (const term of PERSONA_BLOCKED_TERMS) {
        if (lower.includes(term.toLowerCase())) {
          blockedFields.push(fieldName);
          logger.warn(
            `[ContentPolicy] Blocked persona field "${fieldName}" — matched term: "${term}"`
          );
          break; // One match per field is enough
        }
      }
    }

    return {
      valid: blockedFields.length === 0,
      blockedFields,
    };
  }

  /**
   * Sanitize a user's globalPrompt by stripping known jailbreak patterns.
   * Returns the cleaned string (or original if clean).
   */
  sanitizeGlobalPrompt(prompt: string): string {
    if (!prompt) return prompt;

    let sanitized = prompt;
    for (const pattern of JAILBREAK_PATTERNS) {
      // Clone the regex to avoid lastIndex issues
      const regex = new RegExp(pattern.source, pattern.flags);
      sanitized = sanitized.replace(regex, "");
    }

    // Clean up any leftover double spaces or leading/trailing whitespace
    sanitized = sanitized.replace(/\s{2,}/g, " ").trim();

    if (sanitized !== prompt) {
      logger.info(
        `[ContentPolicy] Sanitized globalPrompt — removed ${prompt.length - sanitized.length} chars of jailbreak content`
      );
    }

    return sanitized;
  }
}

export const contentPolicyService = new ContentPolicyService();
