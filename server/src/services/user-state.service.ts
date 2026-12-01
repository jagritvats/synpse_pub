import {
  UserState,
  IUserState,
  IUserInterest,
  IIntegration,
  IUserGoal,
  ICommunicationProfile,
  IInferredProfile,
  IDailyReflectionPrefs,
  IJournalingPrefs,
} from "../models/user-state.model";
import { WinbackAttempt } from "../models/winback-attempt.model";
import { loggerFactory } from "../utils/logger.service";
import { isValidTimeZone } from "../utils/time-context";

const logger = loggerFactory.getLogger("UserStateService");

class UserStateService {
  /**
   * Get or create the user state document for a given user ID.
   */
  async getOrCreateUserState(userId: string): Promise<IUserState> {
    logger.debug(
      `Attempting to get or create user state for userId: ${userId}`
    );
    if (!userId) {
      throw new Error("User ID is required to get or create user state.");
    }

    const userState = await UserState.findOneAndUpdate(
      { userId },
      {
        $setOnInsert: {
          userId,
          interests: [],
          integrations: [],
          // Opt new users into daily auto-journaling by default (opt-out model).
          // This is the unified source of truth; the legacy dailyReflection prefs
          // are derived from it via the compat shim below.
          journalingPrefs: {
            enabled: true,
            pov: "first_person_companion",
            tone: "warm",
            length: "medium",
            frequency: "daily",
            hourLocal: 8,
            timezone: "UTC",
            deliverPush: true,
            guidedPrompts: true,
          },
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    ).exec();

    if (!userState) {
      throw new Error(`Failed to get or create user state for userId: ${userId}`);
    }

    logger.debug(`Got or created user state for userId: ${userId}`);
    return userState;
  }

  /**
   * Resolve a user's IANA timezone from their state, preferring the silently
   * device-inferred location, then explicit journaling/notification prefs.
   * Pure (no DB) — always returns a usable identifier, defaulting to "UTC".
   */
  resolveTimezone(userState: IUserState | null | undefined): string {
    const candidates = [
      userState?.inferredLocation?.timezone,
      userState?.journalingPrefs?.timezone,
      userState?.notificationPrefs?.dailyReflection?.timezone,
    ];
    for (const candidate of candidates) {
      if (isValidTimeZone(candidate)) return candidate;
    }
    return "UTC";
  }

  /**
   * Resolve a user's IANA timezone by userId. Defaults to "UTC" on any error.
   * Used by services that build AI prompts so the companion's sense of "now"
   * reflects the user's local time.
   */
  async getUserTimezone(userId: string): Promise<string> {
    try {
      const userState = await this.getOrCreateUserState(userId);
      return this.resolveTimezone(userState);
    } catch (error) {
      logger.warn(`Failed to resolve timezone for ${userId}, defaulting to UTC:`, error);
      return "UTC";
    }
  }

  /**
   * Persist the silently device-inferred location (timezone, locale, country).
   * Only provided fields are updated; an invalid timezone is ignored.
   */
  async updateInferredLocation(
    userId: string,
    location: { timezone?: string; locale?: string; countryCode?: string }
  ): Promise<IUserState | null> {
    const userState = await this.getOrCreateUserState(userId);
    const existing = userState.inferredLocation || {};
    const next: Record<string, any> = { ...existing };

    if (location.timezone !== undefined && isValidTimeZone(location.timezone)) {
      next.timezone = location.timezone;
    }
    if (typeof location.locale === "string" && location.locale.trim()) {
      next.locale = location.locale.trim();
    }
    if (typeof location.countryCode === "string" && location.countryCode.trim()) {
      next.countryCode = location.countryCode.trim().toUpperCase();
    }
    next.inferredAt = new Date();

    userState.inferredLocation = next as any;
    userState.markModified("inferredLocation");
    await userState.save();
    logger.debug(`Updated inferred location for userId: ${userId}`);
    return userState;
  }

  /**
   * Update the user's interests.
   * Replaces the entire interests array.
   */
  async updateInterests(
    userId: string,
    interests: IUserInterest[]
  ): Promise<IUserState | null> {
    logger.debug(`Updating interests for userId: ${userId}`);
    logger.debug("Received interests data:", JSON.stringify(interests));

    // Basic validation
    if (!Array.isArray(interests)) {
      logger.error("Interests is not an array:", interests);
      throw new Error("Interests must be an array.");
    }

    try {
      interests.forEach((interest, index) => {
        if (!interest.topic || typeof interest.level !== "number") {
          logger.error(`Invalid interest at index ${index}:`, interest);
          throw new Error(
            `Each interest must have a topic (string) and level (number). Invalid at index ${index}.`
          );
        }

        // Ensure addedAt is a Date object
        if (interest.addedAt) {
          if (typeof interest.addedAt === "string") {
            interest.addedAt = new Date(interest.addedAt);
          }
        } else {
          interest.addedAt = new Date();
        }

        logger.debug(`Validated interest ${index}:`, interest);
      });

      const userState = await this.getOrCreateUserState(userId);

      // Update with validated interests
      userState.interests = interests;

      logger.debug("Saving user state with interests:", userState.interests);
      await userState.save();

      logger.info(
        `Successfully updated ${interests.length} interests for userId: ${userId}`
      );
      return userState;
    } catch (error) {
      logger.error(`Error updating interests for user ${userId}:`, error);
      throw error;
    }
  }

  /**
   * Get the user's interests.
   */
  async getInterests(userId: string): Promise<IUserInterest[]> {
    const userState = await this.getOrCreateUserState(userId);
    return userState.interests;
  }

  /**
   * Update the user's integrations.
   * Replaces the entire integrations array.
   */
  async updateIntegrations(
    userId: string,
    integrations: IIntegration[]
  ): Promise<IUserState | null> {
    logger.debug(`Updating integrations for userId: ${userId}`);
    if (!Array.isArray(integrations)) {
      throw new Error("Integrations must be an array.");
    }
    // Add more validation as needed for specific integration types

    const userState = await this.getOrCreateUserState(userId);
    userState.integrations = integrations;
    await userState.save();
    logger.info(`Successfully updated integrations for userId: ${userId}`);
    return userState;
  }

  /**
   * Get the user's integrations.
   */
  async getIntegrations(userId: string): Promise<IIntegration[]> {
    const userState = await this.getOrCreateUserState(userId);
    return userState.integrations;
  }

  /**
   * Save Notion integration credentials for a user
   */
  async saveNotionCredentials(
    userId: string,
    credentials: { token: string; pageId?: string; enabled?: boolean }
  ): Promise<IIntegration> {
    logger.debug(`Saving Notion credentials for userId: ${userId}`);

    if (!credentials.token) {
      throw new Error("Notion token is required");
    }

    const userState = await this.getOrCreateUserState(userId);

    // Find existing Notion integration or create a new one
    const notionIndex = userState.integrations.findIndex(
      (i) => i.platform === "notion"
    );

    const notionIntegration: IIntegration =
      notionIndex >= 0
        ? userState.integrations[notionIndex]
        : {
            platform: "notion",
            enabled: true,
            credentials: {},
            lastSync: new Date(),
            metadata: {},
          };

    // Update the integration
    notionIntegration.credentials = {
      ...notionIntegration.credentials,
      token: credentials.token,
      pageId: credentials.pageId,
    };

    // Update enabled state if provided
    if (credentials.enabled !== undefined) {
      notionIntegration.enabled = credentials.enabled;
    }

    // Update lastSync
    notionIntegration.lastSync = new Date();

    // Save to the array
    if (notionIndex >= 0) {
      userState.integrations[notionIndex] = notionIntegration;
    } else {
      userState.integrations.push(notionIntegration);
    }

    await userState.save();
    logger.info(`Successfully saved Notion credentials for userId: ${userId}`);

    return notionIntegration;
  }

  /**
   * Get Notion credentials for a user
   */
  async getNotionCredentials(
    userId: string
  ): Promise<{ token?: string; pageId?: string; enabled?: boolean } | null> {
    logger.debug(`Getting Notion credentials for userId: ${userId}`);

    const userState = await this.getOrCreateUserState(userId);
    const notionIntegration = userState.integrations.find(
      (i) => i.platform === "notion"
    );

    if (!notionIntegration || !notionIntegration.credentials) {
      return null;
    }

    return {
      token: notionIntegration.credentials.token,
      pageId: notionIntegration.credentials.pageId,
      enabled: notionIntegration.enabled,
    };
  }

  /**
   * Get the user's goals.
   */
  async getUserGoals(userId: string): Promise<IUserGoal[]> {
    logger.debug(`Getting goals for userId: ${userId}`);
    const userState = await this.getOrCreateUserState(userId);
    return userState.userGoals || [];
  }

  /**
   * Update the user's goals.
   * Replaces the entire goals array.
   */
  async updateUserGoals(
    userId: string,
    goals: Partial<IUserGoal>[]
  ): Promise<IUserGoal[]> {
    logger.debug(`Updating goals for userId: ${userId}`);

    // Basic validation
    if (!Array.isArray(goals)) {
      throw new Error("Goals must be an array.");
    }

    // Format and validate goals
    const formattedGoals = goals.map((goal) => {
      if (!goal.goal || typeof goal.priority !== "number") {
        throw new Error(
          "Each goal must have a goal description and priority number."
        );
      }

      if (goal.priority < 1 || goal.priority > 10) {
        throw new Error("Goal priority must be between 1 and 10.");
      }

      return {
        goal: goal.goal,
        priority: goal.priority,
        progress: goal.progress || 0,
        createdAt: goal.createdAt || new Date(),
      };
    });

    // Sort by priority (highest first)
    formattedGoals.sort((a, b) => b.priority - a.priority);

    const userState = await this.getOrCreateUserState(userId);
    userState.userGoals = formattedGoals;
    await userState.save();

    logger.info(`Successfully updated goals for userId: ${userId}`);
    return userState.userGoals;
  }

  /**
   * Save Telegram integration credentials for a user
   */
  async saveTelegramCredentials(
    userId: string,
    credentials: { token?: string; enabled?: boolean; chatId?: number; ownerTelegramId?: number; botUsername?: string }
  ): Promise<IIntegration> {
    logger.debug(`Saving Telegram credentials for userId: ${userId}`);

    const userState = await this.getOrCreateUserState(userId);

    const telegramIndex = userState.integrations.findIndex(
      (i) => i.platform === "telegram"
    );

    const telegramIntegration: IIntegration =
      telegramIndex >= 0
        ? userState.integrations[telegramIndex]
        : {
            platform: "telegram",
            enabled: false,
            credentials: {},
            metadata: {},
          };

    // Update token if provided
    if (credentials.token !== undefined) {
      telegramIntegration.credentials = {
        ...telegramIntegration.credentials,
        token: credentials.token,
      };
    }

    // Update enabled state if provided
    if (credentials.enabled !== undefined) {
      telegramIntegration.enabled = credentials.enabled;
    }

    // Update metadata fields
    if (!telegramIntegration.metadata) {
      telegramIntegration.metadata = {};
    }
    if (credentials.chatId !== undefined) {
      telegramIntegration.metadata.chatId = credentials.chatId;
    }
    if (credentials.ownerTelegramId !== undefined) {
      telegramIntegration.metadata.ownerTelegramId = credentials.ownerTelegramId;
    }
    if (credentials.botUsername !== undefined) {
      telegramIntegration.metadata.botUsername = credentials.botUsername;
    }

    telegramIntegration.lastSync = new Date();

    if (telegramIndex >= 0) {
      userState.integrations[telegramIndex] = telegramIntegration;
    } else {
      userState.integrations.push(telegramIntegration);
    }

    await userState.save();
    logger.info(`Successfully saved Telegram credentials for userId: ${userId}`);

    return telegramIntegration;
  }

  /**
   * Get Telegram credentials for a user
   */
  async getTelegramCredentials(
    userId: string
  ): Promise<{
    token?: string;
    enabled?: boolean;
    chatId?: number;
    ownerTelegramId?: number;
    botUsername?: string;
    metadata?: Record<string, any>;
  } | null> {
    logger.debug(`Getting Telegram credentials for userId: ${userId}`);

    const userState = await this.getOrCreateUserState(userId);
    const telegramIntegration = userState.integrations.find(
      (i) => i.platform === "telegram"
    );

    if (!telegramIntegration || !telegramIntegration.credentials) {
      return null;
    }

    return {
      token: telegramIntegration.credentials.token,
      enabled: telegramIntegration.enabled,
      chatId: telegramIntegration.metadata?.chatId,
      ownerTelegramId: telegramIntegration.metadata?.ownerTelegramId,
      botUsername: telegramIntegration.metadata?.botUsername,
      metadata: telegramIntegration.metadata,
    };
  }

  /**
   * Get all users with active Telegram integrations
   */
  async getAllActiveTelegramIntegrations(): Promise<
    Array<{ userId: string; token: string; chatId?: number; ownerTelegramId?: number; botUsername?: string }>
  > {
    logger.debug("Fetching all active Telegram integrations");

    const userStates = await UserState.find({
      "integrations.platform": "telegram",
      "integrations.enabled": true,
    }).exec();

    const results: Array<{ userId: string; token: string; chatId?: number; ownerTelegramId?: number; botUsername?: string }> = [];

    for (const state of userStates) {
      const telegramIntegration = state.integrations.find(
        (i) => i.platform === "telegram" && i.enabled
      );
      if (telegramIntegration?.credentials?.token) {
        results.push({
          userId: state.userId,
          token: telegramIntegration.credentials.token,
          chatId: telegramIntegration.metadata?.chatId,
          ownerTelegramId: telegramIntegration.metadata?.ownerTelegramId,
          botUsername: telegramIntegration.metadata?.botUsername,
        });
      }
    }

    logger.debug(`Found ${results.length} active Telegram integrations`);
    return results;
  }

  /**
   * Get the user's communication profile (personality survey results).
   */
  async getCommunicationProfile(userId: string): Promise<ICommunicationProfile | null> {
    logger.debug(`Getting communication profile for userId: ${userId}`);
    const userState = await this.getOrCreateUserState(userId);
    return userState.communicationProfile || null;
  }

  /**
   * Update the user's communication profile from personality survey.
   */
  async updateCommunicationProfile(
    userId: string,
    profile: ICommunicationProfile
  ): Promise<ICommunicationProfile> {
    logger.debug(`Updating communication profile for userId: ${userId}`);

    // Set metadata
    profile.completedAt = new Date();
    profile.version = profile.version || 1;

    const userState = await this.getOrCreateUserState(userId);
    userState.communicationProfile = profile;
    await userState.save();

    logger.info(`Successfully updated communication profile for userId: ${userId}`);
    return userState.communicationProfile!;
  }

  /**
   * Get the user's inferred profile (behavioral observation results).
   */
  async getInferredProfile(userId: string): Promise<IInferredProfile | null> {
    const userState = await this.getOrCreateUserState(userId);
    return userState.inferredProfile || null;
  }

  /**
   * Update the user's inferred profile from behavioral observation.
   * Merges new inferences with existing ones (only overwrites dimensions with higher confidence).
   */
  async updateInferredProfile(
    userId: string,
    updates: Partial<IInferredProfile>
  ): Promise<IInferredProfile> {
    logger.debug(`Updating inferred profile for userId: ${userId}`);

    const userState = await this.getOrCreateUserState(userId);
    const existing = userState.inferredProfile || {
      confidence: {},
      lastInferredAt: new Date(),
      signalCount: 0,
    };

    // Merge: only overwrite dimensions where new confidence >= existing
    const newConfidence = updates.confidence || {};
    for (const [key, conf] of Object.entries(newConfidence)) {
      const existingConf = existing.confidence[key] || 0;
      if (conf >= existingConf && (updates as any)[key] != null) {
        (existing as any)[key] = (updates as any)[key];
        existing.confidence[key] = conf;
      }
    }

    existing.lastInferredAt = new Date();
    if (updates.signalCount != null) {
      existing.signalCount = updates.signalCount;
    }

    userState.inferredProfile = existing as IInferredProfile;
    await userState.save();

    logger.info(`Successfully updated inferred profile for userId: ${userId}`);
    return userState.inferredProfile!;
  }

  // --- AI Journaling Suite preferences ---

  private defaultJournalingPrefs(): IJournalingPrefs {
    return {
      enabled: true,
      pov: "first_person_companion",
      tone: "warm",
      length: "medium",
      frequency: "daily",
      hourLocal: 8,
      timezone: "UTC",
      deliverPush: true,
      guidedPrompts: true,
    };
  }

  /**
   * Get the user's journaling preferences. Lazily migrates from the legacy
   * notificationPrefs.dailyReflection config the first time it's read for a user
   * who predates the journaling suite.
   */
  async getJournalingPrefs(userId: string): Promise<IJournalingPrefs> {
    const userState = await this.getOrCreateUserState(userId);

    if (userState.journalingPrefs) {
      return userState.journalingPrefs;
    }

    const legacy = userState.notificationPrefs?.dailyReflection;
    const migrated: IJournalingPrefs = {
      ...this.defaultJournalingPrefs(),
      enabled: legacy?.enabled ?? true,
      hourLocal: legacy?.hourLocal ?? 8,
      timezone: legacy?.timezone ?? "UTC",
      lastGeneratedDate: legacy?.lastSentDate,
    };

    userState.journalingPrefs = migrated;
    userState.markModified("journalingPrefs");
    await userState.save();
    logger.info(
      `Migrated journaling prefs for ${userId} from legacy dailyReflection`
    );
    return migrated;
  }

  /**
   * Update journaling preferences. Merges with existing config and clears
   * lastGeneratedDate when a cadence-affecting field changes (or on re-enable),
   * so the new schedule can fire today.
   */
  async updateJournalingPrefs(
    userId: string,
    updates: Partial<Omit<IJournalingPrefs, "lastGeneratedDate">>
  ): Promise<IJournalingPrefs> {
    const existing = await this.getJournalingPrefs(userId);

    const next: IJournalingPrefs = {
      enabled: updates.enabled ?? existing.enabled,
      pov: updates.pov ?? existing.pov,
      tone: updates.tone ?? existing.tone,
      length: updates.length ?? existing.length,
      frequency: updates.frequency ?? existing.frequency,
      hourLocal: updates.hourLocal ?? existing.hourLocal,
      dayOfWeek: updates.dayOfWeek ?? existing.dayOfWeek,
      timezone: updates.timezone ?? existing.timezone,
      deliverPush: updates.deliverPush ?? existing.deliverPush,
      guidedPrompts: updates.guidedPrompts ?? existing.guidedPrompts,
      lastGeneratedDate: existing.lastGeneratedDate,
    };

    const cadenceChanged =
      next.frequency !== existing.frequency ||
      next.hourLocal !== existing.hourLocal ||
      next.dayOfWeek !== existing.dayOfWeek ||
      next.timezone !== existing.timezone ||
      (next.enabled && !existing.enabled);
    if (cadenceChanged) {
      next.lastGeneratedDate = undefined;
    }

    const userState = await this.getOrCreateUserState(userId);
    userState.journalingPrefs = next;
    userState.markModified("journalingPrefs");
    await userState.save();

    logger.info(
      `Updated journaling prefs for ${userId}: enabled=${next.enabled} pov=${next.pov} tone=${next.tone} length=${next.length} freq=${next.frequency} hour=${next.hourLocal}`
    );
    return next;
  }

  // --- Legacy daily-reflection shim ---
  // Old web/mobile clients still call /notification-prefs/daily-reflection.
  // These map onto the unified journalingPrefs so there is one source of truth.

  async getDailyReflectionPrefs(
    userId: string
  ): Promise<IDailyReflectionPrefs | null> {
    const jp = await this.getJournalingPrefs(userId);
    return {
      enabled: jp.enabled && jp.frequency === "daily",
      hourLocal: jp.hourLocal,
      timezone: jp.timezone,
      lastSentDate: jp.lastGeneratedDate,
    };
  }

  async updateDailyReflectionPrefs(
    userId: string,
    updates: Partial<Pick<IDailyReflectionPrefs, "enabled" | "hourLocal" | "timezone">>
  ): Promise<IDailyReflectionPrefs> {
    const jpUpdates: Partial<Omit<IJournalingPrefs, "lastGeneratedDate">> = {
      hourLocal: updates.hourLocal,
      timezone: updates.timezone,
    };
    // Enabling the legacy toggle forces a daily cadence with push delivery;
    // disabling turns scheduled journaling off entirely.
    if (updates.enabled === true) {
      jpUpdates.enabled = true;
      jpUpdates.frequency = "daily";
      jpUpdates.deliverPush = true;
    } else if (updates.enabled === false) {
      jpUpdates.enabled = false;
    }

    const jp = await this.updateJournalingPrefs(userId, jpUpdates);
    return {
      enabled: jp.enabled && jp.frequency === "daily",
      hourLocal: jp.hourLocal,
      timezone: jp.timezone,
      lastSentDate: jp.lastGeneratedDate,
    };
  }

  /**
   * Hook called whenever a user-authored message is persisted. Resets both
   * win-back streaks (short-term and long-term) so the next eligible windows
   * are fresh, and back-fills any recent unreplied WinbackAttempt rows.
   * Idempotent and tolerant of missing state.
   */
  async onUserMessageReceived(userId: string): Promise<void> {
    try {
      // Only touch state when there's something to reset, to avoid an extra
      // upsert on the hot path of every user message.
      const state = await UserState.findOne({ userId })
        .select("winbackState winbackLongTermState")
        .lean();

      const shortNeedsReset =
        !!state?.winbackState &&
        ((state.winbackState.attempts ?? 0) > 0 ||
          state.winbackState.gaveUp === true);
      const longNeedsReset =
        !!state?.winbackLongTermState &&
        ((state.winbackLongTermState.attempts ?? 0) > 0 ||
          state.winbackLongTermState.gaveUp === true);

      const resetSet: Record<string, unknown> = {};
      if (shortNeedsReset) {
        resetSet["winbackState.attempts"] = 0;
        resetSet["winbackState.gaveUp"] = false;
      }
      if (longNeedsReset) {
        resetSet["winbackLongTermState.attempts"] = 0;
        resetSet["winbackLongTermState.gaveUp"] = false;
      }
      if (Object.keys(resetSet).length > 0) {
        await UserState.updateOne({ userId }, { $set: resetSet });
      }

      // Mark any recent unreplied attempts (last 14d) as replied. Cheap and
      // best-effort; failures are logged but don't break message persistence.
      // Covers both tiers (no tier filter).
      const cutoff = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000);
      await WinbackAttempt.updateMany(
        { userId, userReplied: false, sentAt: { $gte: cutoff } },
        { $set: { userReplied: true, repliedAt: new Date() } }
      );
    } catch (err: any) {
      logger.warn(
        `onUserMessageReceived failed for ${userId}: ${err.message}`
      );
    }
  }

  /**
   * Set the per-user win-back opt-out flag.
   */
  async setWinbackOptOut(userId: string, optOut: boolean): Promise<void> {
    await this.getOrCreateUserState(userId);
    await UserState.updateOne(
      { userId },
      { $set: { "notificationPrefs.winbackOptOut": optOut } }
    );
  }

  /**
   * Read the per-user win-back opt-out flag (defaults to false / opted in).
   */
  async getWinbackOptOut(userId: string): Promise<boolean> {
    const state = await UserState.findOne({ userId })
      .select("notificationPrefs.winbackOptOut")
      .lean();
    return !!state?.notificationPrefs?.winbackOptOut;
  }
}

export const userStateService = new UserStateService();
