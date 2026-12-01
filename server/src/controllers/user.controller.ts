import { Router, Request, Response } from "express";import { authMiddleware } from "../middlewares/auth.middleware";
import { userService } from "../services/user.service";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("UserController");
const router = Router();


/**
 * @route   GET /api/users/profile
 * @desc    Get user profile
 * @access  Private
 */
router.get("/profile", authMiddleware, async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  const userId = req.user.id;

  try {
    const user = await userService.findUserById(userId);

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    res.json({
      id: user._id,
      email: user.email,
      name: user.name || "",
      username: user.username,
      // Keep backward compatibility with the mock data schema
      preferences: {}, // Could be expanded in the future
      interests: [], // Could be expanded in the future
      socialConnections: [], // Could be expanded in the future
    });
  } catch (error) {
    logger.error(`Error fetching user profile for ${userId}:`, error);
    res.status(500).json({
      message: "Failed to fetch user profile",
      error: (error as Error).message,
    });
  }
});

/**
 * @route   PUT /api/users/profile
 * @desc    Update user profile
 * @access  Private
 */
router.put("/profile", authMiddleware, async (req: Request, res: Response) => {
  if (!req.user) {
    return res.status(401).json({ message: "Unauthorized" });
  }
  const userId = req.user.id;
  const { name } = req.body;

  try {
    // Find the user first
    const user = await userService.findUserById(userId);

    if (!user) {
      return res.status(404).json({ message: "User not found" });
    }

    // Update user properties
    if (name) {
      user.name = name;
    }

    // Save the updated user
    await user.save();

    res.json({
      id: user._id,
      email: user.email,
      name: user.name || "",
      username: user.username,
    });
  } catch (error) {
    logger.error(`Error updating user profile for ${userId}:`, error);
    res.status(500).json({
      message: "Failed to update user profile",
      error: (error as Error).message,
    });
  }
});

/**
 * @route   PUT /api/users/preferences
 * @desc    Update user preferences
 * @access  Private
 */
router.put(
  "/preferences",
  authMiddleware,
  async (req: Request, res: Response) => {
    const userId = req.user.id;
    const { theme, notifications, aiModel, contextSettings } = req.body;

    try {
      const user = await userService.findUserById(userId);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      // Build preferences update via UserState
      const { userStateService } = await import(
        "../services/user-state.service"
      );
      const userState = await userStateService.getOrCreateUserState(userId);

      const preferences: any = userState.preferences || {};
      if (theme) preferences.theme = theme;
      if (notifications !== undefined) preferences.notifications = notifications;
      if (aiModel) preferences.aiModel = aiModel;
      if (contextSettings) {
        preferences.contextSettings = {
          ...preferences.contextSettings,
          ...contextSettings,
        };
      }
      if (req.body.aiSocialInvolvement) {
        const valid = ["off", "passive", "active"];
        if (valid.includes(req.body.aiSocialInvolvement)) {
          preferences.aiSocialInvolvement = req.body.aiSocialInvolvement;
        }
      }
      if (req.body.age !== undefined) preferences.age = req.body.age;
      if (req.body.bio !== undefined) preferences.bio = req.body.bio;
      if (req.body.includeNameInPrompt !== undefined) preferences.includeNameInPrompt = !!req.body.includeNameInPrompt;

      userState.preferences = preferences;

      if (req.body.userDemographics && typeof req.body.userDemographics === "object") {
        const ALLOWED_AGE_RANGES = ["under-18", "18-24", "25-34", "35-44", "45-54", "55-64", "65+"];
        const ALLOWED_GENDERS = ["male", "female", "non-binary", "prefer-not-to-say"];
        const ALLOWED_TONES = ["casual", "warm", "formal"];

        const demoIn = req.body.userDemographics;
        const merged = { ...(userState.userDemographics || {}) } as Record<string, string | undefined>;

        if (demoIn.ageRange === null) merged.ageRange = undefined;
        else if (ALLOWED_AGE_RANGES.includes(demoIn.ageRange)) merged.ageRange = demoIn.ageRange;

        if (demoIn.gender === null) merged.gender = undefined;
        else if (ALLOWED_GENDERS.includes(demoIn.gender)) merged.gender = demoIn.gender;

        if (demoIn.tonePreference === null) merged.tonePreference = undefined;
        else if (ALLOWED_TONES.includes(demoIn.tonePreference)) merged.tonePreference = demoIn.tonePreference;

        const hasAny = merged.ageRange || merged.gender || merged.tonePreference;
        userState.userDemographics = hasAny ? (merged as any) : undefined;
      }

      await userState.save();

      res.json({ ...preferences, userDemographics: userState.userDemographics });
    } catch (error) {
      logger.error(`Error updating preferences for ${userId}:`, error);
      res.status(500).json({
        message: "Failed to update preferences",
        error: (error as Error).message,
      });
    }
  }
);

/**
 * @route   PUT /api/users/interests
 * @desc    Update user interests
 * @access  Private
 */
router.put(
  "/interests",
  authMiddleware,
  async (req: Request, res: Response) => {
    const userId = req.user.id;
    const { interests } = req.body;

    try {
      const user = await userService.findUserById(userId);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      if (!Array.isArray(interests)) {
        return res
          .status(400)
          .json({ message: "Interests must be an array" });
      }

      const { userStateService } = await import(
        "../services/user-state.service"
      );
      const userState = await userStateService.getOrCreateUserState(userId);
      userState.interests = interests;
      await userState.save();

      res.json({ interests: userState.interests || [] });
    } catch (error) {
      logger.error(`Error updating interests for ${userId}:`, error);
      res.status(500).json({
        message: "Failed to update interests",
        error: (error as Error).message,
      });
    }
  }
);

/**
 * @route   POST /api/users/social-connections
 * @desc    Add or update social connection
 * @access  Private
 */
router.post(
  "/social-connections",
  authMiddleware,
  async (req: Request, res: Response) => {
    const userId = req.user.id;
    const { platform, username } = req.body;

    if (!platform || !username) {
      return res
        .status(400)
        .json({ message: "Platform and username are required" });
    }

    try {
      const user = await userService.findUserById(userId);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      const { userStateService } = await import(
        "../services/user-state.service"
      );
      const userState = await userStateService.getOrCreateUserState(userId);

      const integrations: any[] = userState.integrations || [];
      const existingIndex = integrations.findIndex(
        (conn: any) => conn.platform === platform
      );

      const connection = {
        platform,
        username,
        connected: true,
        lastSynced: new Date().toISOString(),
      };

      if (existingIndex >= 0) {
        integrations[existingIndex] = connection;
      } else {
        integrations.push(connection);
      }

      userState.integrations = integrations;
      await userState.save();

      res.json(connection);
    } catch (error) {
      logger.error(
        `Error updating social connections for ${userId}:`,
        error
      );
      res.status(500).json({
        message: "Failed to update social connection",
        error: (error as Error).message,
      });
    }
  }
);

/**
 * @route   DELETE /api/users/social-connections/:platform
 * @desc    Remove social connection
 * @access  Private
 */
router.delete(
  "/social-connections/:platform",
  authMiddleware,
  async (req: Request, res: Response) => {
    const userId = req.user.id;
    const { platform } = req.params;

    try {
      const user = await userService.findUserById(userId);
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }

      const { userStateService } = await import(
        "../services/user-state.service"
      );
      const userState = await userStateService.getOrCreateUserState(userId);

      const integrations: any[] = userState.integrations || [];
      userState.integrations = integrations.filter(
        (conn: any) => conn.platform !== platform
      );
      await userState.save();

      res.status(204).end();
    } catch (error) {
      logger.error(
        `Error removing social connection for ${userId}:`,
        error
      );
      res.status(500).json({
        message: "Failed to remove social connection",
        error: (error as Error).message,
      });
    }
  }
);

export default router;
