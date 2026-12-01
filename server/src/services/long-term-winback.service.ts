import User from "../models/user.model";
import UserState from "../models/user-state.model";
import { WinbackAttempt } from "../models/winback-attempt.model";
import {
  ArtifactSource,
  ArtifactType,
  IArtifact,
} from "../models/artifact.model";
import {
  DEFAULT_WINBACK_LONG_TERM,
  IWinbackLongTermSettings,
} from "../models/app-settings.model";
import { adminService } from "./admin.service";
import { userActivityService } from "./user-activity.service";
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

const logger = loggerFactory.getLogger("LongTermWinbackService");

const TICK_INTERVAL_MS = 60 * 60 * 1000; // hourly

interface DeliveryResult {
  webPush: boolean;
  mobilePush: boolean;
  telegram: boolean;
}

/**
 * LongTermWinbackService — re-engagement for *deeply* dormant users.
 *
 * Kicks in around 30 days inactive and sends one personalized note per week
 * for ~3 months (default ≈ 12 attempts), then gives up entirely. State is
 * stored separately from the short-term tier (`UserState.winbackLongTermState`)
 * so the two tiers cap independently and the long-term streak resets on any
 * user reply (handled by `userStateService.onUserMessageReceived`).
 */
class LongTermWinbackService {
  private intervalHandle: NodeJS.Timeout | null = null;
  private isTicking = false;
  private inflight = new Set<string>();

  start(): void {
    if (this.intervalHandle) return;
    logger.info(
      `Starting long-term win-back service (interval: ${TICK_INTERVAL_MS / 60000}min)`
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
      logger.info("Long-term win-back service stopped");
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

  async scanAndDispatch(): Promise<{
    candidates: number;
    dispatched: number;
    skipped: number;
  }> {
    const settings = await adminService.getAppSettings();
    const cfg = settings.winbackLongTerm ?? DEFAULT_WINBACK_LONG_TERM;
    if (!cfg.enabled) {
      return { candidates: 0, dispatched: 0, skipped: 0 };
    }
    if (cfg.channels.length === 0) {
      logger.warn("Long-term win-back enabled but no channels configured; skipping");
      return { candidates: 0, dispatched: 0, skipped: 0 };
    }

    const now = new Date();
    const candidates = await this.findEligibleCandidates(cfg, now);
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
      `Long-term win-back tick: candidates=${candidates.length} dispatched=${dispatched} skipped=${skipped}`
    );
    return { candidates: candidates.length, dispatched, skipped };
  }

  async findEligibleCandidates(
    cfg: IWinbackLongTermSettings,
    now: Date
  ): Promise<string[]> {
    const users = await User.find({
      role: "user",
      status: { $in: ["approved"] },
    })
      .select("_id status")
      .lean();
    if (users.length === 0) return [];

    const userIds = users.map((u) => String(u._id));
    const states = await UserState.find({ userId: { $in: userIds } })
      .select(
        "userId notificationPrefs.winbackOptOut journalingPrefs.timezone inferredLocation.timezone winbackLongTermState"
      )
      .lean();
    const stateByUser = new Map(states.map((s) => [s.userId, s]));

    const lastMessageAtMap = await userActivityService.getLastMessageAtMap(
      userIds
    );

    const startMs = cfg.startInactiveDays * 24 * 60 * 60 * 1000;
    const cutoffMs = (cfg.startInactiveDays + cfg.durationDays) * 24 * 60 * 60 * 1000;
    const intervalMs = cfg.intervalDays * 24 * 60 * 60 * 1000;
    const maxAttempts = Math.max(1, Math.floor(cfg.durationDays / cfg.intervalDays));
    const nowMs = now.getTime();

    const eligible: string[] = [];
    for (const userId of userIds) {
      const state = stateByUser.get(userId);
      if (state?.notificationPrefs?.winbackOptOut) continue;

      const last = lastMessageAtMap.get(userId);
      if (!last) continue;
      const ageMs = nowMs - new Date(last).getTime();
      if (ageMs < startMs || ageMs > cutoffMs) continue;

      const wb = state?.winbackLongTermState;
      if (wb?.gaveUp) continue;
      if ((wb?.attempts ?? 0) >= maxAttempts) continue;
      if (wb?.lastSentAt) {
        const sinceLast = nowMs - new Date(wb.lastSentAt).getTime();
        if (sinceLast < intervalMs) continue;
      }

      const tz =
        state?.journalingPrefs?.timezone ||
        state?.inferredLocation?.timezone ||
        "UTC";
      if (getLocalHour(now, tz) !== cfg.sendHourLocal) continue;

      eligible.push(userId);
    }
    return eligible;
  }

  async dispatchForUser(
    userId: string,
    options?: { config?: IWinbackLongTermSettings; now?: Date }
  ): Promise<"sent" | "skipped"> {
    if (this.inflight.has(userId)) {
      logger.debug(`Skipping ${userId} — dispatch already in flight`);
      return "skipped";
    }
    this.inflight.add(userId);
    try {
      const cfg =
        options?.config ??
        (await adminService.getAppSettings()).winbackLongTerm ??
        DEFAULT_WINBACK_LONG_TERM;
      const maxAttempts = Math.max(
        1,
        Math.floor(cfg.durationDays / cfg.intervalDays)
      );

      const state = await UserState.findOne({ userId })
        .select("notificationPrefs.winbackOptOut winbackLongTermState")
        .lean();
      if (state?.notificationPrefs?.winbackOptOut) return "skipped";
      const wb = state?.winbackLongTermState;
      if (wb?.gaveUp) return "skipped";
      if ((wb?.attempts ?? 0) >= maxAttempts) return "skipped";

      const lastMessageAt = await userActivityService.getLastMessageAt(userId);
      const daysSinceLast = userActivityService.daysSinceLast(lastMessageAt);
      if (!Number.isFinite(daysSinceLast)) return "skipped";
      if (
        daysSinceLast < cfg.startInactiveDays ||
        daysSinceLast > cfg.startInactiveDays + cfg.durationDays
      ) {
        return "skipped";
      }

      const attemptNumber = (wb?.attempts ?? 0) + 1;
      const trackingToken = generateWinbackTrackingToken();

      const systemPrompt = await this._buildSystemPrompt(
        userId,
        daysSinceLast,
        attemptNumber,
        maxAttempts
      );

      const sessionId = sessionService.getGlobalSessionId(userId);
      const aiMessage = await enhancedChatService.generateProactiveMessage(
        userId,
        sessionId,
        systemPrompt
      );
      const text = (aiMessage.content || "").trim();
      if (!text) {
        logger.warn(`Empty long-term win-back text for ${userId}; skipping delivery`);
        return "skipped";
      }

      let artifact: IArtifact | null = null;
      if (cfg.saveAsArtifact) {
        try {
          artifact = await artifactService.createArtifact(userId, {
            type: ArtifactType.REFLECTION,
            source: ArtifactSource.COMPANION_AUTO,
            title: this._titleFrom(text),
            content: text,
            metadata: {
              winback: "long_term",
              attemptNumber,
              daysSinceLast,
              trackingToken,
            },
          });
        } catch (err: any) {
          logger.warn(`Artifact save failed for ${userId}: ${err.message}`);
        }
      }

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
          `Long-term win-back for ${userId}: no deliverable channels — not counting toward cap`
        );
        return "skipped";
      }

      const channelLabel = delivery.mobilePush
        ? "mobilePush"
        : delivery.telegram
          ? "telegram"
          : "webPush";

      await WinbackAttempt.create({
        userId,
        sentAt: new Date(),
        attemptNumber,
        tier: "long_term",
        trackingToken,
        channels: delivery,
        artifactId: artifact?._id?.toString(),
        messagePreview: text.slice(0, 200),
        daysSinceLastMessage: daysSinceLast,
      });

      const reachedCap = attemptNumber >= maxAttempts;
      await UserState.updateOne(
        { userId },
        {
          $set: {
            "winbackLongTermState.attempts": attemptNumber,
            "winbackLongTermState.lastSentAt": new Date(),
            "winbackLongTermState.lastChannel": channelLabel,
            "winbackLongTermState.gaveUp": reachedCap,
          },
        }
      );

      logger.info(
        `Long-term win-back attempt ${attemptNumber}/${maxAttempts} delivered to ${userId} via ${channelLabel}${reachedCap ? " (final — gave up)" : ""}`
      );
      return "sent";
    } finally {
      this.inflight.delete(userId);
    }
  }

  // --- helpers --------------------------------------------------------------

  private _titleFrom(text: string): string {
    const firstLine = text.split("\n")[0].replace(/^[#\-*\s]+/, "").trim();
    return firstLine.slice(0, 80) || "It's been a while";
  }

  private async _buildSystemPrompt(
    userId: string,
    daysSinceLast: number,
    attemptNumber: number,
    maxAttempts: number
  ): Promise<string> {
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

    // Tone evolves over the 3-month arc: curious early on, more reflective
    // mid-way, gentle and brief near the end.
    const phase =
      attemptNumber <= Math.ceil(maxAttempts / 3)
        ? "early"
        : attemptNumber <= Math.ceil((2 * maxAttempts) / 3)
          ? "middle"
          : "late";

    const variation =
      phase === "early"
        ? "Be warm and a little curious. Acknowledge it's been a while without dwelling on it."
        : phase === "middle"
          ? "More reflective. Share something specific you remember. No neediness."
          : "Brief and unattached. This may be one of the last notes — make it easy for them to come back or to ignore.";

    return `It's been about ${daysSinceLast} days since the user last messaged you — a long stretch. Write a short, gentle 1-3 sentence note as their companion. Reference 1-2 specific details from what you know about them. Don't apologize, don't beg, don't summarize. Vary your tone from previous attempts.

This is long-term check-in #${attemptNumber} of ~${maxAttempts}. ${variation}

What you remember about them:
${memorySnippets || "(no specific memories on hand — keep it general but warm)"}

Write the message now. Just the message, no preamble or signature.`;
  }

  private async _deliverAll(
    userId: string,
    text: string,
    artifact: IArtifact | null,
    cfg: IWinbackLongTermSettings,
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
              winback: "long_term",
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
            tag: "winback-long-term",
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

export const longTermWinbackService = new LongTermWinbackService();
export default longTermWinbackService;
