import UserState from "../models/user-state.model";
import { artifactService } from "./artifact.service";
import { notificationService } from "./notification.service";
import { loggerFactory } from "../utils/logger.service";
import {
  getLocalDateString,
  getLocalDayOfWeek,
  getLocalHour,
} from "../utils/time-context";
import type { IArtifact } from "../models/artifact.model";
import { userActivityService } from "./user-activity.service";
import { adminService } from "./admin.service";
import { planService } from "./plan.service";

const logger = loggerFactory.getLogger("JournalGenerationService");

const POLL_INTERVAL_MS = 15 * 60 * 1000; // 15 minutes

/**
 * Scheduled generation of journal entries from each user's journalingPrefs.
 * Drives both the daily reflection and the weekly digest. Replaces the old
 * dedicated daily-reflection scheduler; cadence is now per-user (daily/weekly).
 */
class JournalGenerationService {
  private isRunning = false;
  private intervalHandle: NodeJS.Timeout | null = null;

  start(): void {
    if (this.isRunning) {
      logger.info("Journal generation service already running");
      return;
    }
    this.isRunning = true;
    logger.info("Starting journal generation service (15-min poll)");

    this.intervalHandle = setInterval(
      () => this.tick().catch((err) => logger.error("Tick failed:", err)),
      POLL_INTERVAL_MS
    );
    // Backfill legacy daily-reflection users onto journalingPrefs first, so the
    // very first tick already sees migrated users (rather than waiting for a
    // lazy read), then fire the initial tick.
    this.migrateLegacyPrefs()
      .catch((err) => logger.error("Legacy prefs backfill failed:", err))
      .finally(() =>
        this.tick().catch((err) => logger.error("Initial tick failed:", err))
      );
  }

  /**
   * One-time backfill: copy legacy notificationPrefs.dailyReflection onto the new
   * journalingPrefs for any user who predates the journaling suite, so the
   * scheduler keeps serving them without waiting for a lazy read. Idempotent —
   * only touches docs that have dailyReflection but no journalingPrefs yet.
   */
  async migrateLegacyPrefs(): Promise<number> {
    const res = await UserState.updateMany(
      {
        journalingPrefs: { $exists: false },
        "notificationPrefs.dailyReflection": { $exists: true },
      },
      [
        {
          $set: {
            journalingPrefs: {
              enabled: {
                $ifNull: ["$notificationPrefs.dailyReflection.enabled", true],
              },
              pov: "first_person_companion",
              tone: "warm",
              length: "medium",
              frequency: "daily",
              hourLocal: {
                $ifNull: ["$notificationPrefs.dailyReflection.hourLocal", 8],
              },
              timezone: {
                $ifNull: ["$notificationPrefs.dailyReflection.timezone", "UTC"],
              },
              deliverPush: true,
              guidedPrompts: true,
              lastGeneratedDate:
                "$notificationPrefs.dailyReflection.lastSentDate",
            },
          },
        },
      ]
    );
    const migrated = res.modifiedCount ?? 0;
    if (migrated > 0) {
      logger.info(`Backfilled journalingPrefs for ${migrated} legacy user(s)`);
    }
    return migrated;
  }

  stop(): void {
    if (!this.isRunning) return;
    this.isRunning = false;
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
    logger.info("Journal generation service stopped");
  }

  /**
   * Single poll iteration: find users whose scheduled cadence matches now.
   */
  async tick(): Promise<void> {
    const now = new Date();
    const eligible = await UserState.find({
      "journalingPrefs.enabled": true,
    })
      .select("userId journalingPrefs")
      .lean();

    if (eligible.length === 0) return;

    // Companion-written reflections and digests are LLM calls — only plans
    // with `journalAI` get them; the free journal never auto-generates.
    const entitled = await planService.filterUsersWithFeature(
      eligible.map((s) => String(s.userId)),
      "journalAI"
    );
    const candidates = eligible.filter((s) => entitled.has(String(s.userId)));
    if (candidates.length === 0) return;

    logger.debug(`Journal generation tick: ${candidates.length} candidate(s)`);

    // Resolve inactivity-pause config once per tick.
    let pauseEnabled = false;
    let autoJournalDigestDays = 14;
    try {
      const settings = await adminService.getAppSettings();
      pauseEnabled = !!settings.inactivityPause?.enabled;
      autoJournalDigestDays =
        settings.inactivityPause?.autoJournalDigestDays ?? 14;
    } catch (err: any) {
      logger.warn(`Failed to read AppSettings, skipping inactivity gate: ${err.message}`);
    }

    for (const state of candidates) {
      const prefs = state.journalingPrefs;
      if (!prefs || !prefs.enabled) continue;

      const tz = prefs.timezone || "UTC";
      const localHour = getLocalHour(now, tz);
      const localDate = getLocalDateString(now, tz); // YYYY-MM-DD

      // Act only at the user's configured hour — also bounds digest double-fire.
      if (localHour !== prefs.hourLocal) continue;

      // Structural rollup digests, independent of daily/weekly cadence.
      const [yStr, mStr, dStr] = localDate.split("-");
      if (parseInt(dStr, 10) === 1) {
        await this.runDigestForUser(state.userId, "month", `${yStr}-${mStr}`);
        if (parseInt(mStr, 10) === 1) {
          await this.runDigestForUser(state.userId, "year", yStr);
        }
      }

      // Per-user daily/weekly journaling cadence.
      if (prefs.frequency !== "daily" && prefs.frequency !== "weekly") continue;
      if (prefs.lastGeneratedDate === localDate) continue;

      if (prefs.frequency === "weekly") {
        const localDow = getLocalDayOfWeek(now, tz);
        const targetDow = prefs.dayOfWeek ?? 0;
        if (localDow !== targetDow) continue;
      }

      if (pauseEnabled) {
        const inactive = await userActivityService.isInactiveBeyond(
          state.userId,
          autoJournalDigestDays
        );
        if (inactive) {
          logger.debug(
            `Skipping ${prefs.frequency} journal for user ${state.userId}: inactive >${autoJournalDigestDays}d`
          );
          continue;
        }
      }

      await this.runForUser(
        state.userId,
        localDate,
        prefs.frequency,
        prefs.deliverPush !== false
      );
    }
  }

  /**
   * Generate a month/year rollup digest for a single user, reserving the
   * period slot up-front (atomic) so an overlapping tick can't double-fire.
   * Best-effort and silent on no-signal; rolls back the reservation on error.
   */
  async runDigestForUser(
    userId: string,
    level: "month" | "year",
    periodKey: string
  ): Promise<void> {
    const field =
      level === "month"
        ? "journalingPrefs.lastMonthlyDigest"
        : "journalingPrefs.lastYearlyDigest";

    const reservation = await UserState.findOneAndUpdate(
      { userId, "journalingPrefs.enabled": true, [field]: { $ne: periodKey } },
      { $set: { [field]: periodKey } },
      { new: false }
    );

    if (!reservation) return; // Already claimed this period.

    try {
      const artifact =
        level === "month"
          ? await artifactService.generateMonthlyDigest(userId)
          : await artifactService.generateYearlyDigest(userId);

      if (!artifact) {
        logger.info(
          `Scheduled ${level} digest skipped (no signal) for user ${userId}`
        );
        return;
      }
      logger.info(
        `Scheduled ${level} digest generated for user ${userId} (artifact ${artifact._id})`
      );
    } catch (err: any) {
      logger.error(
        `Scheduled ${level} digest failed for user ${userId}: ${err.message}`
      );
      try {
        await UserState.updateOne({ userId }, { $unset: { [field]: "" } });
      } catch {
        // Non-critical
      }
    }
  }

  /**
   * Generate + (optionally) notify for a single user. Reserves today's slot
   * up-front so an overlapping tick can't double-fire.
   */
  async runForUser(
    userId: string,
    dateKey: string,
    frequency: "daily" | "weekly",
    deliverPush: boolean
  ): Promise<void> {
    const reservation = await UserState.findOneAndUpdate(
      {
        userId,
        "journalingPrefs.enabled": true,
        $or: [
          { "journalingPrefs.lastGeneratedDate": { $exists: false } },
          { "journalingPrefs.lastGeneratedDate": { $ne: dateKey } },
        ],
      },
      { $set: { "journalingPrefs.lastGeneratedDate": dateKey } },
      { new: false }
    );

    if (!reservation) {
      // Already claimed today's slot, or prefs disabled in between.
      return;
    }

    try {
      let artifact: IArtifact | null;
      if (frequency === "weekly") {
        artifact = await artifactService.generateWeeklyDigest(userId);
      } else {
        artifact = await artifactService.generateDailyReflection(userId);
      }

      if (!artifact) {
        logger.info(
          `Scheduled ${frequency} journal skipped (no signal) for user ${userId}`
        );
        return;
      }

      if (deliverPush) {
        const targets = await notificationService.getMobilePushTargetSummary(
          userId
        );
        if (targets.expoDeviceTokens === 0) {
          logger.info(
            `Journal push skipped (no Expo device token) for user ${userId}`
          );
          return;
        }

        const body =
          artifact.content.length > 120
            ? artifact.content.slice(0, 117) + "..."
            : artifact.content;

        const sent = await notificationService.sendToMobileDevice(userId, {
          title:
            artifact.title ||
            (frequency === "weekly" ? "Your week" : "A thought"),
          body,
          data: {
            route: `/(tabs)/journal/${artifact._id}`,
            reflectionId: artifact._id.toString(),
            [frequency]: true,
          },
        });

        logger.info(
          `Scheduled ${frequency} journal sent to user ${userId} (artifact ${artifact._id}, ${sent} device(s))`
        );
      } else {
        logger.info(
          `Scheduled ${frequency} journal generated for user ${userId} (artifact ${artifact._id}, no push)`
        );
      }
    } catch (err: any) {
      logger.error(
        `Scheduled ${frequency} journal failed for user ${userId}: ${err.message}`
      );
      // Roll back the reservation so we can retry next tick (same day).
      try {
        await UserState.updateOne(
          { userId },
          { $unset: { "journalingPrefs.lastGeneratedDate": "" } }
        );
      } catch {
        // Non-critical
      }
    }
  }
}

export const journalGenerationService = new JournalGenerationService();
