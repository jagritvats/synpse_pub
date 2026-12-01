import User from "../models/user.model";
import UserState from "../models/user-state.model";
import { WinbackAttempt } from "../models/winback-attempt.model";
import {
  ArtifactSource,
  ArtifactType,
  IArtifact,
} from "../models/artifact.model";
import {
  DEFAULT_WINBACK,
  IWinbackSettings,
  IWinbackLongTermSettings,
} from "../models/app-settings.model";
import { adminService } from "./admin.service";
import { userActivityService } from "./user-activity.service";
import { userStateService } from "./user-state.service";
import { enhancedChatService } from "./enhanced-chat.service";
import { notificationService } from "./notification.service";
import { telegramBotManager } from "./telegram/telegram-bot-manager";
import { sessionService } from "./session.service";
import { memoryService } from "./memory.service";
import { databaseService } from "../config/mongodb";
import { getLocalHour } from "../utils/time-context";
import { loggerFactory } from "../utils/logger.service";
import { artifactService } from "./artifact.service";
import { generateWinbackTrackingToken } from "../utils/winback-tracking";

const logger = loggerFactory.getLogger("WinbackService");

const TICK_INTERVAL_MS = 60 * 60 * 1000; // hourly

interface DeliveryResult {
  webPush: boolean;
  mobilePush: boolean;
  telegram: boolean;
}

/**
 * WinbackService — opt-in, low-frequency re-engagement loop for dormant users.
 *
 * Runs once per hour. For each eligible user whose local hour matches the
 * configured send hour, generates a short personalized note via the existing
 * proactive-message pipeline and pushes it across enabled channels. Hard rate
 * limits + max attempts prevent pestering; the streak resets the moment the
 * user replies (handled in userStateService.onUserMessageReceived).
 */
class WinbackService {
  private intervalHandle: NodeJS.Timeout | null = null;
  private isTicking = false;
  private inflight = new Set<string>();

  start(): void {
    if (this.intervalHandle) return;
    logger.info(
      `Starting win-back service (interval: ${TICK_INTERVAL_MS / 60000}min)`
    );
    this.intervalHandle = setInterval(
      () => this._tick().catch((err) => logger.error("Tick failed:", err)),
      TICK_INTERVAL_MS
    );
  }

  stop(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
      logger.info("Win-back service stopped");
    }
  }

  private async _tick(): Promise<void> {
    if (this.isTicking) {
      logger.debug("Skipping tick — previous still running");
      return;
    }
    if (!databaseService.isConnected()) {
      logger.debug("Skipping tick — MongoDB not connected");
      return;
    }
    this.isTicking = true;
    try {
      await this.scanAndDispatch();
    } catch (err: any) {
      logger.error(`Tick error: ${err.message}`);
    } finally {
      this.isTicking = false;
    }
  }

  /**
   * Scan for eligible users and dispatch each. Public so admin/dev tools can
   * trigger an ad-hoc pass without waiting an hour.
   */
  async scanAndDispatch(): Promise<{
    candidates: number;
    dispatched: number;
    skipped: number;
  }> {
    const settings = await adminService.getAppSettings();
    const cfg = settings.winback ?? DEFAULT_WINBACK;
    const longTerm = settings.winbackLongTerm;
    if (!cfg.enabled) {
      return { candidates: 0, dispatched: 0, skipped: 0 };
    }
    if (cfg.channels.length === 0) {
      logger.warn("Win-back enabled but no channels configured; skipping");
      return { candidates: 0, dispatched: 0, skipped: 0 };
    }

    const now = new Date();
    const candidates = await this.findEligibleCandidates(cfg, now, longTerm);
    let dispatched = 0;
    let skipped = 0;

    for (const userId of candidates) {
      try {
        const result = await this.dispatchForUser(userId, { config: cfg, now });
        if (result === "sent") dispatched++;
        else skipped++;
      } catch (err: any) {
        logger.warn(`Dispatch failed for ${userId}: ${err.message}`);
      }
    }

    logger.info(
      `Win-back tick: candidates=${candidates.length} dispatched=${dispatched} skipped=${skipped}`
    );
    return { candidates: candidates.length, dispatched, skipped };
  }

  /**
   * Return the userIds whose local hour matches sendHourLocal and who pass all
   * pre-dispatch gates. Defensive re-checks happen inside dispatchForUser.
   */
  async findEligibleCandidates(
    cfg: IWinbackSettings,
    now: Date,
    longTerm?: IWinbackLongTermSettings | null
  ): Promise<string[]> {
    // Pre-filter on cheap fields. The expensive checks (last message age, hour
    // of day) happen after we have the joined data.
    const users = await User.find({
      role: "user",
      status: { $in: ["approved"] },
    })
      .select("_id status")
      .lean();
    if (users.length === 0) return [];

    const userIds = users.map((u) => String(u._id));

    // Pull state docs in one go.
    const states = await UserState.find({ userId: { $in: userIds } })
      .select(
        "userId notificationPrefs.winbackOptOut journalingPrefs.timezone inferredLocation.timezone winbackState"
      )
      .lean();
    const stateByUser = new Map(states.map((s) => [s.userId, s]));

    const lastMessageAtMap = await userActivityService.getLastMessageAtMap(
      userIds
    );

    const minMs = cfg.minInactiveDays * 24 * 60 * 60 * 1000;
    const maxMs = cfg.maxInactiveDays * 24 * 60 * 60 * 1000;
    const intervalMs = cfg.intervalDays * 24 * 60 * 60 * 1000;
    const nowMs = now.getTime();

    // If long-term tier is enabled, hand off users past its start threshold so
    // the two tiers don't fire on the same user on the same day.
    const longTermHandoffMs =
      longTerm?.enabled && longTerm.startInactiveDays > 0
        ? longTerm.startInactiveDays * 24 * 60 * 60 * 1000
        : Infinity;

    const eligible: string[] = [];
    for (const userId of userIds) {
      const state = stateByUser.get(userId);
      if (state?.notificationPrefs?.winbackOptOut) continue;

      const last = lastMessageAtMap.get(userId);
      // Users who have never messaged are excluded — nothing to win back to.
      if (!last) continue;
      const ageMs = nowMs - new Date(last).getTime();
      if (ageMs < minMs || ageMs > maxMs) continue;
      if (ageMs >= longTermHandoffMs) continue;

      const wb = state?.winbackState;
      if (wb?.gaveUp) continue;
      if ((wb?.attempts ?? 0) >= cfg.maxAttempts) continue;
      if (wb?.lastSentAt) {
        const sinceLast = nowMs - new Date(wb.lastSentAt).getTime();
        if (sinceLast < intervalMs) continue;
      }

      // Local-hour gate (default UTC if no timezone known).
      const tz =
        state?.journalingPrefs?.timezone ||
        state?.inferredLocation?.timezone ||
        "UTC";
      if (getLocalHour(now, tz) !== cfg.sendHourLocal) continue;

      eligible.push(userId);
    }
    return eligible;
  }

  /**
   * Generate the reflection, deliver across enabled channels, and record the
   * attempt. Returns "sent" on success, otherwise "skipped".
   */
  async dispatchForUser(
    userId: string,
    options?: { config?: IWinbackSettings; now?: Date }
  ): Promise<"sent" | "skipped"> {
    if (this.inflight.has(userId)) {
      logger.debug(`Skipping ${userId} — dispatch already in flight`);
      return "skipped";
    }
    this.inflight.add(userId);
    try {
      const cfg =
        options?.config ?? (await adminService.getAppSettings()).winback ?? DEFAULT_WINBACK;
      const now = options?.now ?? new Date();

      // Defensive re-check: the user may have replied between scan and now.
      const state = await UserState.findOne({ userId })
        .select("notificationPrefs.winbackOptOut winbackState")
        .lean();
      if (state?.notificationPrefs?.winbackOptOut) return "skipped";
      const wb = state?.winbackState;
      if (wb?.gaveUp) return "skipped";
      if ((wb?.attempts ?? 0) >= cfg.maxAttempts) return "skipped";

      const lastMessageAt = await userActivityService.getLastMessageAt(userId);
      const daysSinceLast = userActivityService.daysSinceLast(lastMessageAt);
      if (!Number.isFinite(daysSinceLast)) return "skipped";
      if (
        daysSinceLast < cfg.minInactiveDays ||
        daysSinceLast > cfg.maxInactiveDays
      ) {
        return "skipped";
      }

      const attemptNumber = (wb?.attempts ?? 0) + 1;
      const trackingToken = generateWinbackTrackingToken();

      // 1. Build the system prompt for the proactive message.
      const systemPrompt = await this._buildSystemPrompt(
        userId,
        daysSinceLast,
        attemptNumber
      );

      // 2. Generate the message via the existing proactive pipeline.
      const sessionId = sessionService.getGlobalSessionId(userId);
      const aiMessage = await enhancedChatService.generateProactiveMessage(
        userId,
        sessionId,
        systemPrompt
      );
      const text = (aiMessage.content || "").trim();
      if (!text) {
        logger.warn(`Empty win-back text for ${userId}; skipping delivery`);
        return "skipped";
      }

      // 3. Optionally save as an Artifact so the user finds it in their journal.
      let artifact: IArtifact | null = null;
      if (cfg.saveAsArtifact) {
        try {
          artifact = await artifactService.createArtifact(userId, {
            type: ArtifactType.REFLECTION,
            source: ArtifactSource.COMPANION_AUTO,
            title: this._titleFrom(text),
            content: text,
            metadata: {
              winback: "short_term",
              attemptNumber,
              daysSinceLast,
              trackingToken,
            },
          });
        } catch (err: any) {
          logger.warn(`Artifact save failed for ${userId}: ${err.message}`);
        }
      }

      // 4. Deliver across configured channels in parallel.
      const delivery = await this._deliverAll(
        userId,
        text,
        artifact,
        cfg,
        trackingToken
      );
      const anyDelivered =
        delivery.webPush || delivery.mobilePush || delivery.telegram;

      if (!anyDelivered) {
        logger.info(
          `Win-back for ${userId}: no deliverable channels — not counting toward cap`
        );
        return "skipped";
      }

      // 5. Record attempt + bump bookkeeping.
      const channelLabel = delivery.mobilePush
        ? "mobilePush"
        : delivery.telegram
          ? "telegram"
          : "webPush";

      await WinbackAttempt.create({
        userId,
        sentAt: new Date(),
        attemptNumber,
        tier: "short_term",
        trackingToken,
        channels: delivery,
        artifactId: artifact?._id?.toString(),
        messagePreview: text.slice(0, 200),
        daysSinceLastMessage: daysSinceLast,
      });

      const reachedCap = attemptNumber >= cfg.maxAttempts;
      await UserState.updateOne(
        { userId },
        {
          $set: {
            "winbackState.attempts": attemptNumber,
            "winbackState.lastSentAt": new Date(),
            "winbackState.lastChannel": channelLabel,
            "winbackState.gaveUp": reachedCap,
          },
        }
      );

      logger.info(
        `Win-back attempt ${attemptNumber}/${cfg.maxAttempts} delivered to ${userId} via ${channelLabel}${reachedCap ? " (final — gave up)" : ""}`
      );
      return "sent";
    } finally {
      this.inflight.delete(userId);
    }
  }

  // --- helpers --------------------------------------------------------------

  private _titleFrom(text: string): string {
    const firstLine = text.split("\n")[0].replace(/^[#\-*\s]+/, "").trim();
    return firstLine.slice(0, 80) || "Checking in";
  }

  private async _buildSystemPrompt(
    userId: string,
    daysSinceLast: number,
    attemptNumber: number
  ): Promise<string> {
    // Pull a small set of recent memories for personalization. Failures are
    // tolerated — the generic prompt still produces a usable message.
    let memorySnippets = "";
    try {
      const memories = await memoryService.getUserMemories(userId);
      memorySnippets = memories
        .slice(0, 5)
        .map((m: any) => `- ${m.text}`)
        .join("\n");
    } catch {
      // ignore
    }

    const variation =
      attemptNumber === 1
        ? "Be warm and a touch curious. Not needy."
        : attemptNumber === 2
          ? "Lighter. Maybe a small observation about something you remember."
          : "Brief and unattached. Make it easy for them to ignore or reply.";

    return `It's been about ${daysSinceLast} days since the user last messaged you. Write a short, warm 1-3 sentence note to check in, as their companion. Reference 1-2 specific details from what you know about them. Don't apologize, don't beg, don't summarize. Vary your tone from previous attempts.

This is attempt #${attemptNumber}. ${variation}

What you know about them:
${memorySnippets || "(no specific memories on hand — keep it general but warm)"}

Write the message now. Just the message, no preamble or signature.`;
  }

  private async _deliverAll(
    userId: string,
    text: string,
    artifact: IArtifact | null,
    cfg: IWinbackSettings,
    trackingToken: string
  ): Promise<DeliveryResult> {
    const channels = new Set(cfg.channels);
    const previewBody =
      text.length > 117 ? text.slice(0, 117) + "..." : text;
    const title = "Synapy";
    const routeJournal = artifact
      ? `/(tabs)/journal/${artifact._id}?wb=${trackingToken}`
      : "/(tabs)/chat";
    const urlJournal = artifact
      ? `/journal/${artifact._id}?wb=${trackingToken}`
      : "/chat";

    const tasks: Promise<unknown>[] = [];
    const result: DeliveryResult = {
      webPush: false,
      mobilePush: false,
      telegram: false,
    };

    if (channels.has("mobilePush")) {
      tasks.push(
        notificationService
          .sendToMobileDevice(userId, {
            title,
            body: previewBody,
            data: {
              route: routeJournal,
              reflectionId: artifact?._id?.toString(),
              winback: true,
              trackingToken,
            },
          })
          .then((sent) => {
            if (sent > 0) result.mobilePush = true;
          })
          .catch((err) =>
            logger.debug(`Mobile push failed for ${userId}: ${err.message}`)
          )
      );
    }

    if (channels.has("webPush")) {
      tasks.push(
        notificationService
          .sendToUser(userId, {
            title,
            body: previewBody,
            url: urlJournal,
            tag: "winback",
          })
          .then((sent) => {
            if (sent > 0) result.webPush = true;
          })
          .catch((err) =>
            logger.debug(`Web push failed for ${userId}: ${err.message}`)
          )
      );
    }

    if (channels.has("telegram") && telegramBotManager.isUserBotRunning(userId)) {
      const telegramBody = artifact
        ? `${text}\n\nOpen in Synapy: ${(process.env.FRONTEND_URL || "https://app.synpse.net").replace(/\/+$/, "")}${urlJournal}`
        : text;
      tasks.push(
        telegramBotManager
          .sendMessageToUser(userId, telegramBody)
          .then((ok) => {
            if (ok) result.telegram = true;
          })
          .catch((err) =>
            logger.debug(`Telegram send failed for ${userId}: ${err.message}`)
          )
      );
    }

    await Promise.all(tasks);
    return result;
  }
}

export const winbackService = new WinbackService();
export default winbackService;
