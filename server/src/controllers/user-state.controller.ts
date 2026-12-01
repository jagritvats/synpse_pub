import express, { Request, Response } from "express";

import { userStateService } from "../services/user-state.service";
import { loggerFactory } from "../utils/logger.service";
import { companionStateService } from "../services/companion-state.service";
import { contextService } from "../services/context.service";

const logger = loggerFactory.getLogger("UserStateController");
const router = express.Router();

// Auth applied at mount level in index.ts

/**
 * GET /api/user-state - Get the full user state
 */
router.get("/", async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  const userId = req.user.id;
  try {
    const userState = await userStateService.getOrCreateUserState(userId);
    res.json(userState);
  } catch (error) {
    logger.error(`Error fetching user state for ${userId}:`, error);
    res.status(500).json({
      message: "Failed to fetch user state",
      error: (error as Error).message,
    });
  }
});

/**
 * GET /api/user-state/interests - Get user interests
 */
router.get("/interests", async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    const interests = await userStateService.getInterests(req.user.id);
    return res.json(interests);
  } catch (error) {
    logger.error("Error fetching user interests:", error);
    return res.status(500).json({
      message: "Failed to fetch interests",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

/**
 * PUT /api/user-state/interests - Update user interests
 */
router.put("/interests", async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    logger.debug("PUT /interests request body:", req.body);

    const { interests } = req.body;
    if (!Array.isArray(interests)) {
      logger.error("Interests is not an array:", interests);
      return res.status(400).json({ message: "Interests must be an array" });
    }

    logger.debug("Received interests array:", interests);

    // Validate each interest object
    for (const interest of interests) {
      if (!interest.topic || typeof interest.level !== "number") {
        logger.error("Invalid interest object:", interest);
        return res.status(400).json({
          message:
            "Each interest must have a topic (string) and level (number).",
          receivedInterest: interest,
        });
      }
    }

    const updatedUserState = await userStateService.updateInterests(
      req.user.id,
      interests
    );

    logger.info(
      `Successfully updated interests for user ${req.user.id}, count: ${updatedUserState?.interests.length}`
    );

    return res.json(updatedUserState?.interests || []);
  } catch (error) {
    logger.error("Error updating user interests:", error);
    return res.status(500).json({
      message: "Failed to update interests",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

/**
 * GET /api/user-state/integrations - Get user integrations
 */
router.get("/integrations", async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    const integrations = await userStateService.getIntegrations(req.user.id);
    return res.json(integrations);
  } catch (error) {
    logger.error("Error fetching user integrations:", error);
    return res.status(500).json({
      message: "Failed to fetch integrations",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

/**
 * PUT /api/user-state/integrations - Update user integrations
 */
router.put("/integrations", async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    const { integrations } = req.body;
    if (!Array.isArray(integrations)) {
      return res.status(400).json({ message: "Integrations must be an array" });
    }

    const updatedUserState = await userStateService.updateIntegrations(
      req.user.id,
      integrations
    );
    return res.json(updatedUserState?.integrations || []);
  } catch (error) {
    logger.error("Error updating user integrations:", error);
    return res.status(500).json({
      message: "Failed to update integrations",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

/**
 * GET /api/user-state/global-prompt - Get user's global prompt
 */
router.get("/global-prompt", async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  const userId = req.user.id;
  try {
    const userState = await userStateService.getOrCreateUserState(userId);
    res.json({ prompt: userState.globalPrompt || "" });
  } catch (error) {
    logger.error(`Error fetching global prompt for ${userId}:`, error);
    res.status(500).json({
      message: "Failed to fetch global prompt",
      error: (error as Error).message,
    });
  }
});

/**
 * PUT /api/user-state/global-prompt - Update user's global prompt
 */
router.put("/global-prompt", async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  const userId = req.user.id;
  const { prompt } = req.body;
  if (typeof prompt !== "string") {
    return res.status(400).json({ message: "Prompt must be a string" });
  }
  if (prompt.trim().length > 500) {
    return res.status(400).json({ message: "Prompt must be 500 characters or fewer" });
  }
  try {
    const userState = await userStateService.getOrCreateUserState(userId);
    userState.globalPrompt = prompt.trim();
    await userState.save();
    res.json({ prompt: userState.globalPrompt });
  } catch (error) {
    logger.error(`Error updating global prompt for ${userId}:`, error);
    res.status(400).json({
      message: "Failed to update global prompt",
      error: (error as Error).message,
    });
  }
});

/**
 * GET /api/user-state/integration/:platform - Get specific integration details
 */
router.get("/integration/:platform", async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  const userId = req.user.id;
  const { platform } = req.params;

  try {
    const integrations = await userStateService.getIntegrations(userId);
    const integration = integrations.find((i) => i.platform === platform);

    if (!integration) {
      return res.status(404).json({
        message: `Integration for platform '${platform}' not found`,
      });
    }

    res.json(integration);
  } catch (error) {
    logger.error(
      `Error fetching ${platform} integration for ${userId}:`,
      error
    );
    res.status(500).json({
      message: `Failed to fetch ${platform} integration`,
      error: (error as Error).message,
    });
  }
});

/**
 * PUT /api/user-state/integration/:platform - Update specific integration
 */
router.put("/integration/:platform", async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  const userId = req.user.id;
  const { platform } = req.params;
  const integrationData = req.body;

  try {
    const integrations = await userStateService.getIntegrations(userId);
    const updatedIntegrations = [...integrations];

    const existingIndex = integrations.findIndex(
      (i) => i.platform === platform
    );
    if (existingIndex >= 0) {
      // Update existing integration
      updatedIntegrations[existingIndex] = {
        ...updatedIntegrations[existingIndex],
        ...integrationData,
        platform, // Ensure platform remains the same
      };
    } else {
      // Add new integration
      updatedIntegrations.push({
        platform,
        enabled: integrationData.enabled || false,
        credentials: integrationData.credentials || {},
        lastSync: null,
        ...integrationData,
      });
    }

    const updatedState = await userStateService.updateIntegrations(
      userId,
      updatedIntegrations
    );

    // Find and return the updated integration
    const updatedIntegration = updatedState?.integrations.find(
      (i) => i.platform === platform
    );
    if (!updatedIntegration) {
      return res.status(404).json({
        message: `Integration for platform '${platform}' not found after update`,
      });
    }

    res.json(updatedIntegration);
  } catch (error) {
    logger.error(
      `Error updating ${platform} integration for ${userId}:`,
      error
    );
    res.status(400).json({
      message: `Failed to update ${platform} integration`,
      error: (error as Error).message,
    });
  }
});

/**
 * GET /api/user-state/user-goals - Get user-defined goals
 */
router.get("/user-goals", async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  const userId = req.user.id;

  try {
    const goals = await userStateService.getUserGoals(userId);
    res.json(goals);
  } catch (error) {
    logger.error(`Error fetching user goals for ${userId}:`, error);
    res.status(500).json({
      message: "Failed to fetch user goals",
      error: (error as Error).message,
    });
  }
});

/**
 * PUT /api/user-state/user-goals - Update user-defined goals
 */
router.put("/user-goals", async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  const userId = req.user.id;

  try {
    const { goals } = req.body;

    if (!Array.isArray(goals)) {
      return res.status(400).json({ message: "Goals must be an array" });
    }

    // Validate goals
    for (const goal of goals) {
      if (!goal.goal || typeof goal.priority !== "number") {
        return res.status(400).json({
          message: "Each goal must have a goal description and priority number",
        });
      }
      if (goal.priority < 1 || goal.priority > 10) {
        return res.status(400).json({
          message: "Goal priority must be between 1 and 10",
        });
      }
    }

    const updatedGoals = await userStateService.updateUserGoals(userId, goals);
    res.json(updatedGoals);
  } catch (error) {
    logger.error(`Error updating user goals for ${userId}:`, error);
    res.status(500).json({
      message: "Failed to update user goals",
      error: (error as Error).message,
    });
  }
});

/**
 * Update user's stated desires about what they want from the companion
 *
 * POST /api/user-state/companion-desires
 */
router.post(
  "/companion-desires",
  async (req: Request, res: Response) => {
    const userId = req.user.id;
    const { desireStatement } = req.body;

    if (!desireStatement || typeof desireStatement !== "string") {
      return res.status(400).json({
        success: false,
        message: "A valid desire statement text is required",
      });
    }

    try {
      // Update the user's desires in the companion state
      await companionStateService.updateUserStatedDesires(
        userId,
        desireStatement
      );

      // Also inject it as context
      await contextService.injectUserDesireContext(userId, desireStatement);

      return res.status(200).json({
        success: true,
        message: "User's companion desires updated successfully",
      });
    } catch (error) {
      console.error("Error updating companion desires:", error);
      return res.status(500).json({
        success: false,
        message:
          "An error occurred while updating the user's companion desires",
      });
    }
  }
);

/**
 * Get user's stated desires about what they want from the companion
 *
 * GET /api/user-state/companion-desires
 */
router.get(
  "/companion-desires",
  async (req: Request, res: Response) => {
    const userId = req.user.id;

    try {
      // Get the user's desires from the companion state
      const desireStatement =
        await companionStateService.getUserStatedDesires(userId);

      return res.status(200).json({
        success: true,
        data: {
          statement: desireStatement,
        },
      });
    } catch (error) {
      console.error("Error fetching companion desires:", error);
      return res.status(500).json({
        success: false,
        message:
          "An error occurred while fetching the user's companion desires",
      });
    }
  }
);

/**
 * Get user's mood
 * GET /api/user-state/mood
 */
router.get("/mood", async (req: Request, res: Response) => {
  try {
    const userId = req.user.id;
    const state = await userStateService.getOrCreateUserState(userId);
    res.json({ mood: state.mood || null });
  } catch (error) {
    logger.error("Error fetching user mood:", error);
    res.status(500).json({ message: "Failed to fetch mood" });
  }
});

/**
 * Update user's mood
 * PUT /api/user-state/mood
 */
router.put("/mood", async (req: Request, res: Response) => {
  try {
    const userId = req.user.id;
    const { emoji, description } = req.body;

    if (!emoji || !description) {
      return res.status(400).json({ message: "emoji and description are required" });
    }

    const state = await userStateService.getOrCreateUserState(userId);
    state.mood = { emoji, description };
    await state.save();
    res.json({ mood: state.mood });
  } catch (error) {
    logger.error("Error updating user mood:", error);
    res.status(500).json({ message: "Failed to update mood" });
  }
});

/**
 * Get user's journal
 * GET /api/user-state/journal
 */
router.get("/journal", async (req: Request, res: Response) => {
  try {
    const userId = req.user.id;
    const state = await userStateService.getOrCreateUserState(userId);
    res.json({ journal: state.journal || "" });
  } catch (error) {
    logger.error("Error fetching journal:", error);
    res.status(500).json({ message: "Failed to fetch journal" });
  }
});

/**
 * Update user's journal
 * PUT /api/user-state/journal
 */
router.put("/journal", async (req: Request, res: Response) => {
  try {
    const userId = req.user.id;
    const { text } = req.body;

    if (typeof text !== "string") {
      return res.status(400).json({ message: "text must be a string" });
    }

    const state = await userStateService.getOrCreateUserState(userId);
    state.journal = text;
    await state.save();
    res.json({ journal: state.journal });
  } catch (error) {
    logger.error("Error updating journal:", error);
    res.status(500).json({ message: "Failed to update journal" });
  }
});

/**
 * GET /api/user-state/communication-profile - Get personality survey results
 */
router.get("/communication-profile", async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  try {
    const profile = await userStateService.getCommunicationProfile(req.user.id);
    res.json({ profile });
  } catch (error) {
    logger.error("Error fetching communication profile:", error);
    res.status(500).json({ message: "Failed to fetch communication profile" });
  }
});

/**
 * PUT /api/user-state/communication-profile - Save/update personality survey results
 */
router.put("/communication-profile", async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  try {
    const { profile } = req.body;
    if (!profile || typeof profile !== "object") {
      return res.status(400).json({ message: "profile object is required" });
    }

    // Validate required fields
    const requiredEnums: Record<string, string[]> = {
      responseDepth: ["concise", "balanced", "expansive"],
      emotionalStyle: ["analytical", "balanced", "validating"],
      humorStyle: ["dry", "warm", "absurd", "earnest"],
      energyResponse: ["uplift", "mirror", "space"],
      curiosityStyle: ["philosophical", "practical", "deep-dive", "novel"],
      proactiveOutreach: ["frequent", "moderate", "minimal"],
      formality: ["casual", "warm", "formal"],
      attachmentOrientation: ["seeking", "secure", "independent", "contextual"],
      emotionalGranularity: ["low", "medium", "high", "somatic"],
      coreNeed: ["autonomy", "competence", "relatedness", "balanced"],
    };

    for (const [field, allowed] of Object.entries(requiredEnums)) {
      if (!profile[field] || !allowed.includes(profile[field])) {
        return res.status(400).json({
          message: `Invalid ${field}: must be one of ${allowed.join(", ")}`,
        });
      }
    }

    // Validate numeric fields
    if (typeof profile.directness !== "number" || profile.directness < 0 || profile.directness > 1) {
      return res.status(400).json({ message: "directness must be a number between 0 and 1" });
    }
    if (typeof profile.challengeLevel !== "number" || profile.challengeLevel < 0 || profile.challengeLevel > 1) {
      return res.status(400).json({ message: "challengeLevel must be a number between 0 and 1" });
    }

    const updated = await userStateService.updateCommunicationProfile(req.user.id, profile);
    res.json({ profile: updated });
  } catch (error) {
    logger.error("Error updating communication profile:", error);
    res.status(500).json({ message: "Failed to update communication profile" });
  }
});

/**
 * GET /api/user-state/notification-prefs - Get the user's notification preferences
 * Currently surfaces daily-reflection prefs and win-back opt-out.
 */
router.get("/notification-prefs", async (req: Request, res: Response) => {
  if (!req.user) return res.status(401).json({ message: "Unauthorized" });
  try {
    const [dailyReflection, winbackOptOut] = await Promise.all([
      userStateService.getDailyReflectionPrefs(req.user.id),
      userStateService.getWinbackOptOut(req.user.id),
    ]);
    res.json({ dailyReflection, winbackOptOut });
  } catch (error) {
    logger.error(`Error fetching notification prefs for ${req.user.id}:`, error);
    res.status(500).json({
      message: "Failed to fetch notification preferences",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

/**
 * PUT /api/user-state/notification-prefs/winback
 * Body: { optOut: boolean }
 */
router.put(
  "/notification-prefs/winback",
  async (req: Request, res: Response) => {
    if (!req.user) return res.status(401).json({ message: "Unauthorized" });
    try {
      const { optOut } = req.body || {};
      if (typeof optOut !== "boolean") {
        return res.status(400).json({ message: "'optOut' must be boolean" });
      }
      await userStateService.setWinbackOptOut(req.user.id, optOut);
      res.json({ winbackOptOut: optOut });
    } catch (error) {
      logger.error(
        `Error updating winback opt-out for ${req.user.id}:`,
        error
      );
      res.status(500).json({
        message: "Failed to update win-back preference",
        error: error instanceof Error ? error.message : "Unknown error",
      });
    }
  }
);

/**
 * PUT /api/user-state/notification-prefs/daily-reflection - Update daily reflection prefs
 * Body: { enabled?: boolean, hourLocal?: 0-23, timezone?: IANA }
 */
router.put(
  "/notification-prefs/daily-reflection",
  async (req: Request, res: Response) => {
    if (!req.user) return res.status(401).json({ message: "Unauthorized" });
    try {
      const { enabled, hourLocal, timezone } = req.body || {};

      if (enabled !== undefined && typeof enabled !== "boolean") {
        return res.status(400).json({ message: "'enabled' must be boolean" });
      }
      if (
        hourLocal !== undefined &&
        (typeof hourLocal !== "number" ||
          hourLocal < 0 ||
          hourLocal > 23 ||
          !Number.isInteger(hourLocal))
      ) {
        return res
          .status(400)
          .json({ message: "'hourLocal' must be an integer 0-23" });
      }
      if (timezone !== undefined && typeof timezone !== "string") {
        return res.status(400).json({ message: "'timezone' must be a string" });
      }

      const prefs = await userStateService.updateDailyReflectionPrefs(
        req.user.id,
        { enabled, hourLocal, timezone }
      );
      res.json({ dailyReflection: prefs });
    } catch (error) {
      logger.error(
        `Error updating daily reflection prefs for ${req.user.id}:`,
        error
      );
      res.status(500).json({
        message: "Failed to update daily reflection preferences",
        error: error instanceof Error ? error.message : "Unknown error",
      });
    }
  }
);

/**
 * GET /api/user-state/journaling-prefs - Get the user's AI journaling suite config.
 */
router.get("/journaling-prefs", async (req: Request, res: Response) => {
  if (!req.user) return res.status(401).json({ message: "Unauthorized" });
  try {
    const journalingPrefs = await userStateService.getJournalingPrefs(
      req.user.id
    );
    res.json({ journalingPrefs });
  } catch (error) {
    logger.error(`Error fetching journaling prefs for ${req.user.id}:`, error);
    res.status(500).json({
      message: "Failed to fetch journaling preferences",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

/**
 * PUT /api/user-state/journaling-prefs - Update AI journaling suite config.
 * Body: any subset of { enabled, pov, tone, length, frequency, hourLocal,
 *        dayOfWeek, timezone, deliverPush, guidedPrompts }
 */
router.put("/journaling-prefs", async (req: Request, res: Response) => {
  if (!req.user) return res.status(401).json({ message: "Unauthorized" });
  try {
    const body = req.body || {};
    const updates: Record<string, unknown> = {};

    const boolFields = ["enabled", "deliverPush", "guidedPrompts"] as const;
    for (const f of boolFields) {
      if (body[f] !== undefined) {
        if (typeof body[f] !== "boolean") {
          return res.status(400).json({ message: `'${f}' must be boolean` });
        }
        updates[f] = body[f];
      }
    }

    const enumFields: Record<string, string[]> = {
      pov: [
        "first_person_companion",
        "third_person",
        "second_person",
        "letter",
        "dialogue",
      ],
      tone: ["warm", "reflective", "candid", "poetic", "analytical", "playful"],
      length: ["brief", "medium", "expansive"],
      frequency: ["manual", "daily", "weekly"],
    };
    for (const [f, allowed] of Object.entries(enumFields)) {
      if (body[f] !== undefined) {
        if (typeof body[f] !== "string" || !allowed.includes(body[f])) {
          return res
            .status(400)
            .json({ message: `'${f}' must be one of: ${allowed.join(", ")}` });
        }
        updates[f] = body[f];
      }
    }

    if (body.hourLocal !== undefined) {
      if (
        typeof body.hourLocal !== "number" ||
        !Number.isInteger(body.hourLocal) ||
        body.hourLocal < 0 ||
        body.hourLocal > 23
      ) {
        return res
          .status(400)
          .json({ message: "'hourLocal' must be an integer 0-23" });
      }
      updates.hourLocal = body.hourLocal;
    }
    if (body.dayOfWeek !== undefined) {
      if (
        typeof body.dayOfWeek !== "number" ||
        !Number.isInteger(body.dayOfWeek) ||
        body.dayOfWeek < 0 ||
        body.dayOfWeek > 6
      ) {
        return res
          .status(400)
          .json({ message: "'dayOfWeek' must be an integer 0-6" });
      }
      updates.dayOfWeek = body.dayOfWeek;
    }
    if (body.timezone !== undefined) {
      if (typeof body.timezone !== "string") {
        return res.status(400).json({ message: "'timezone' must be a string" });
      }
      updates.timezone = body.timezone;
    }

    const journalingPrefs = await userStateService.updateJournalingPrefs(
      req.user.id,
      updates as any
    );
    res.json({ journalingPrefs });
  } catch (error) {
    logger.error(`Error updating journaling prefs for ${req.user.id}:`, error);
    res.status(500).json({
      message: "Failed to update journaling preferences",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

/**
 * PUT /api/user-state/inferred-location - Silently sync the device-inferred
 * location (timezone, locale, country) so the companion's sense of "now"
 * tracks the user across devices and travel.
 * Body: { timezone?: IANA, locale?: string, countryCode?: string }
 */
router.put("/inferred-location", async (req: Request, res: Response) => {
  if (!req.user) return res.status(401).json({ message: "Unauthorized" });
  try {
    const { timezone, locale, countryCode } = req.body || {};
    if (timezone !== undefined && typeof timezone !== "string") {
      return res.status(400).json({ message: "'timezone' must be a string" });
    }
    if (locale !== undefined && typeof locale !== "string") {
      return res.status(400).json({ message: "'locale' must be a string" });
    }
    if (countryCode !== undefined && typeof countryCode !== "string") {
      return res.status(400).json({ message: "'countryCode' must be a string" });
    }

    const userState = await userStateService.updateInferredLocation(
      req.user.id,
      { timezone, locale, countryCode }
    );
    res.json({ inferredLocation: userState?.inferredLocation || null });
  } catch (error) {
    logger.error(`Error updating inferred location for ${req.user.id}:`, error);
    res.status(500).json({
      message: "Failed to update inferred location",
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
});

export default router;
