import webpush from "web-push";
import { Expo, ExpoPushMessage } from "expo-server-sdk";
import PushSubscription from "../models/push-subscription.model";
import DeviceToken from "../models/device-token.model";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("NotificationService");

export interface MobilePushTargetSummary {
  registeredDeviceTokens: number;
  expoDeviceTokens: number;
}

class NotificationService {
  private configured = false;
  private expo = new Expo();

  constructor() {
    if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
      webpush.setVapidDetails(
        process.env.VAPID_SUBJECT || "mailto:admin@synapse.app",
        process.env.VAPID_PUBLIC_KEY,
        process.env.VAPID_PRIVATE_KEY
      );
      this.configured = true;
      logger.info("VAPID keys configured — push notifications enabled");
    } else {
      logger.warn(
        "VAPID keys not configured — push notifications disabled"
      );
    }
  }

  isConfigured(): boolean {
    return this.configured;
  }

  async subscribe(
    userId: string,
    subscription: any,
    userAgent: string
  ): Promise<void> {
    await PushSubscription.findOneAndUpdate(
      { "subscription.endpoint": subscription.endpoint },
      { userId, subscription, userAgent },
      { upsert: true, new: true }
    );
    logger.info(`Push subscription registered for user ${userId}`);
  }

  async unsubscribe(endpoint: string): Promise<void> {
    await PushSubscription.deleteOne({ "subscription.endpoint": endpoint });
    logger.info(`Push subscription removed: ${endpoint.substring(0, 50)}...`);
  }

  async sendToUser(
    userId: string,
    payload: {
      title: string;
      body: string;
      icon?: string;
      badge?: string;
      url?: string;
      tag?: string;
    }
  ): Promise<number> {
    if (!this.configured) return 0;

    const subscriptions = await PushSubscription.find({ userId });
    let sent = 0;

    for (const sub of subscriptions) {
      try {
        await webpush.sendNotification(
          sub.subscription as any,
          JSON.stringify(payload)
        );
        sent++;
      } catch (error: any) {
        if (error.statusCode === 410 || error.statusCode === 404) {
          // Subscription expired — clean up
          await PushSubscription.deleteOne({ _id: sub._id });
          logger.info(`Removed expired subscription for user ${userId}`);
        } else {
          logger.error(
            `Push send failed for user ${userId}: ${error.message}`
          );
        }
      }
    }

    return sent;
  }

  async getSubscriptionCount(userId: string): Promise<number> {
    return PushSubscription.countDocuments({ userId });
  }

  /** Register a native app push token for Expo delivery. */
  async registerDevice(
    userId: string,
    token: string,
    platform: "android" | "ios"
  ): Promise<void> {
    await DeviceToken.findOneAndUpdate(
      { token },
      { userId, token, platform },
      { upsert: true, new: true }
    );
    logger.info(
      `Device token registered for user ${userId} (${platform})`
    );
  }

  /** Get device tokens for a user. */
  async getDeviceTokens(
    userId: string
  ): Promise<Array<{ token: string; platform: string }>> {
    return DeviceToken.find({ userId }).select("token platform").lean();
  }

  async getMobilePushTargetSummary(
    userId: string
  ): Promise<MobilePushTargetSummary> {
    const tokens = await this.getDeviceTokens(userId);
    return {
      registeredDeviceTokens: tokens.length,
      expoDeviceTokens: tokens.filter((token) =>
        Expo.isExpoPushToken(token.token)
      ).length,
    };
  }

  /** Send push notification to native mobile devices via Expo Push Service */
  async sendToMobileDevice(
    userId: string,
    payload: { title: string; body: string; data?: Record<string, unknown> }
  ): Promise<number> {
    const tokens = await this.getDeviceTokens(userId);
    const messages: ExpoPushMessage[] = tokens
      .filter((t) => Expo.isExpoPushToken(t.token))
      .map((t) => ({
        to: t.token,
        sound: "default" as const,
        title: payload.title,
        body: payload.body,
        data: payload.data,
        // Route to the channel the app configures (see ensureAndroidNotificationChannel)
        // and ask FCM to deliver promptly so scheduled journal pushes aren't deferred.
        channelId: "default",
        priority: "high" as const,
      }));

    if (messages.length === 0) return 0;

    try {
      const tickets = await this.expo.sendPushNotificationsAsync(messages);
      const sent = tickets.filter((t) => t.status === "ok").length;
      const errors = tickets.filter((t) => t.status === "error");
      if (errors.length > 0) {
        errors.forEach((e) =>
          logger.warn(`Expo push error for user ${userId}: ${(e as any).message}`)
        );
      }
      return sent;
    } catch (error: any) {
      logger.error(`Failed to send mobile push to user ${userId}: ${error.message}`);
      return 0;
    }
  }
}

export const notificationService = new NotificationService();
