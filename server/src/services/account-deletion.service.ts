import crypto from "crypto";
import User from "../models/user.model";
import {
  AccountDeletionRequest,
  IAccountDeletionRequest,
  DeletionRequestStatus,
} from "../models/account-deletion-request.model";
import { emailService } from "./email.service";
import { loggerFactory } from "../utils/logger.service";

// Import all models that store user data
import { SessionModel as Session } from "../models/session.model";
import { Message } from "../models/message.model";
import { UserState } from "../models/user-state.model";
import { CompanionState } from "../models/companion-state.model";
import { ThinkingRecord } from "../models/thinking-record.model";
import { ProceduralPattern } from "../models/procedural-pattern.model";
import { Memory } from "../models/memory.model";
import { MemoryV2 } from "../models/memory-v2.model";
import { MemoryAssociation } from "../models/memory-association.model";
import { VectorDocument } from "../models/vector-document.model";
import { Activity } from "../models/activity.model";
import { Artifact } from "../models/artifact.model";
import { FolderModel as Folder } from "../models/folder.model";
import Summary from "../models/summary.model";
import { Context } from "../models/context.model";
import { SocialProfile } from "../models/social-profile.model";
import { SocialConnection } from "../models/social-connection.model";
import { SocialMessage } from "../models/social-message.model";
import { SocialGraphEntry as SocialGraph } from "../models/social-graph.model";
import PushSubscription from "../models/push-subscription.model";
import DeviceToken from "../models/device-token.model";
import { TokenUsage } from "../models/token-usage.model";
import { TokenUsageDaily } from "../models/token-usage-daily.model";
import { ActionLog } from "../models/action-log.model";
import { Feedback } from "../models/feedback.model";
import RefreshSession from "../models/refresh-session.model";
import { SubscriptionRecord } from "../models/subscription-record.model";
import { UserModel } from "../models/user-model.model";
import { ScheduledTask } from "../models/scheduled-task.model";
import { Trigger } from "../models/trigger.model";

const logger = loggerFactory.getLogger("AccountDeletionService");

const VERIFY_TOKEN_EXPIRY_HOURS = 24;

export interface DeletionRequestFilters {
  status?: DeletionRequestStatus;
  search?: string;
}

export interface PaginationParams {
  page: number;
  limit: number;
}

class AccountDeletionService {
  /**
   * Create a deletion request from the public form (email-based).
   * Returns a generic success message regardless of whether the email exists,
   * to avoid leaking user existence information.
   */
  async requestDeletion(
    email: string,
    reason?: string
  ): Promise<{ message: string }> {
    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail }).lean();

    if (!user) {
      // Don't reveal that the email doesn't exist
      logger.info(
        `Deletion request for non-existent email: ${normalizedEmail}`
      );
      return {
        message:
          "If an account with that email exists, a verification email has been sent.",
      };
    }

    // Check for existing pending/verified request
    const existing = await AccountDeletionRequest.findOne({
      userId: String(user._id),
      status: { $in: ["pending_verification", "verified"] },
    }).lean();

    if (existing) {
      logger.info(
        `Deletion request already exists for user ${user._id}, status: ${existing.status}`
      );
      return {
        message:
          "If an account with that email exists, a verification email has been sent.",
      };
    }

    const verifyToken = crypto.randomBytes(32).toString("hex");
    const verifyTokenExpiry = new Date(
      Date.now() + VERIFY_TOKEN_EXPIRY_HOURS * 60 * 60 * 1000
    );

    await AccountDeletionRequest.create({
      userId: String(user._id),
      email: normalizedEmail,
      reason: reason?.trim().slice(0, 2000),
      status: "pending_verification",
      verifyToken,
      verifyTokenExpiry,
    });

    // Send verification email
    const baseUrl =
      process.env.FRONTEND_URL || "https://web.synpse.app";
    const verifyUrl = `${baseUrl}/delete-account/verify?token=${verifyToken}`;

    try {
      await emailService.sendDeletionVerificationEmail(
        normalizedEmail,
        verifyUrl
      );
    } catch (err) {
      logger.error(`Failed to send deletion verification email:`, err);
    }

    logger.info(`Deletion request created for user ${user._id}`);
    return {
      message:
        "If an account with that email exists, a verification email has been sent.",
    };
  }

  /**
   * Create a deletion request from the authenticated settings page.
   * The email is read from the JWT (server-side), not from the request body.
   */
  async requestDeletionAuthenticated(
    userId: string,
    email: string,
    reason?: string
  ): Promise<{ message: string }> {
    // Check for existing pending/verified request
    const existing = await AccountDeletionRequest.findOne({
      userId,
      status: { $in: ["pending_verification", "verified"] },
    }).lean();

    if (existing) {
      return {
        message:
          "A deletion request is already pending. Check your email for the verification link.",
      };
    }

    const verifyToken = crypto.randomBytes(32).toString("hex");
    const verifyTokenExpiry = new Date(
      Date.now() + VERIFY_TOKEN_EXPIRY_HOURS * 60 * 60 * 1000
    );

    await AccountDeletionRequest.create({
      userId,
      email: email.toLowerCase(),
      reason: reason?.trim().slice(0, 2000),
      status: "pending_verification",
      verifyToken,
      verifyTokenExpiry,
    });

    const baseUrl =
      process.env.FRONTEND_URL || "https://web.synpse.app";
    const verifyUrl = `${baseUrl}/delete-account/verify?token=${verifyToken}`;

    try {
      await emailService.sendDeletionVerificationEmail(email, verifyUrl);
    } catch (err) {
      logger.error(`Failed to send deletion verification email:`, err);
    }

    logger.info(
      `Authenticated deletion request created for user ${userId}`
    );
    return {
      message: "A verification email has been sent. Please check your inbox.",
    };
  }

  /**
   * Verify a deletion request via the emailed token.
   */
  async verifyRequest(
    token: string
  ): Promise<{ success: boolean; message: string }> {
    const request = await AccountDeletionRequest.findOne({
      verifyToken: token,
      status: "pending_verification",
    });

    if (!request) {
      return { success: false, message: "Invalid or expired verification link." };
    }

    if (request.verifyTokenExpiry < new Date()) {
      request.status = "rejected";
      await request.save();
      return { success: false, message: "Verification link has expired. Please submit a new request." };
    }

    request.status = "verified";
    await request.save();

    logger.info(
      `Deletion request verified for user ${request.userId}`
    );
    return {
      success: true,
      message:
        "Your deletion request has been verified. An administrator will process it within 30 days.",
    };
  }

  /**
   * Admin: list deletion requests with filters and pagination.
   */
  async listRequests(
    filters: DeletionRequestFilters,
    pagination: PaginationParams
  ): Promise<{
    requests: IAccountDeletionRequest[];
    total: number;
    page: number;
    pages: number;
  }> {
    const query: Record<string, unknown> = {};
    if (filters.status) query.status = filters.status;
    if (filters.search) {
      const safe = filters.search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      query.email = { $regex: safe, $options: "i" };
    }

    const total = await AccountDeletionRequest.countDocuments(query);
    const pages = Math.ceil(total / pagination.limit);
    const requests = await AccountDeletionRequest.find(query)
      .sort({ createdAt: -1 })
      .skip((pagination.page - 1) * pagination.limit)
      .limit(pagination.limit)
      .lean();

    return { requests: requests as IAccountDeletionRequest[], total, page: pagination.page, pages };
  }

  /**
   * Admin: get stats for deletion requests.
   */
  async getStats(): Promise<Record<string, number>> {
    const agg = await AccountDeletionRequest.aggregate([
      { $group: { _id: "$status", count: { $sum: 1 } } },
    ]);
    const stats: Record<string, number> = {};
    agg.forEach((row: { _id: string; count: number }) => {
      stats[row._id] = row.count;
    });
    return stats;
  }

  /**
   * Admin: approve a deletion request → cascade delete all user data.
   */
  async approveRequest(
    requestId: string,
    adminId: string
  ): Promise<{ success: boolean; message: string }> {
    const request = await AccountDeletionRequest.findById(requestId);
    if (!request) {
      return { success: false, message: "Request not found." };
    }
    if (request.status !== "verified") {
      return {
        success: false,
        message: `Cannot approve a request with status "${request.status}". Only verified requests can be approved.`,
      };
    }

    request.status = "approved";
    request.processedBy = adminId;
    request.processedAt = new Date();
    await request.save();

    // Cascade delete all user data
    try {
      await this.cascadeDeleteUser(request.userId);

      request.status = "completed";
      request.completedAt = new Date();
      await request.save();

      // Send confirmation email
      try {
        await emailService.sendDeletionCompletedEmail(request.email);
      } catch (emailErr) {
        logger.error(`Failed to send deletion completed email:`, emailErr);
      }

      logger.info(
        `Account deletion completed for user ${request.userId} by admin ${adminId}`
      );
      return { success: true, message: "Account and all associated data have been deleted." };
    } catch (err) {
      logger.error(
        `Cascade delete failed for user ${request.userId}:`,
        err
      );
      return {
        success: false,
        message: "Deletion failed. Please check server logs and retry.",
      };
    }
  }

  /**
   * Admin: reject a deletion request.
   */
  async rejectRequest(
    requestId: string,
    adminId: string
  ): Promise<{ success: boolean; message: string }> {
    const request = await AccountDeletionRequest.findById(requestId);
    if (!request) {
      return { success: false, message: "Request not found." };
    }

    request.status = "rejected";
    request.processedBy = adminId;
    request.processedAt = new Date();
    await request.save();

    logger.info(
      `Deletion request ${requestId} rejected by admin ${adminId}`
    );
    return { success: true, message: "Request rejected." };
  }

  /**
   * Admin: directly delete a user and all their data without a deletion request.
   * Used for bulk stale-account cleanup.
   */
  async directAdminDelete(
    userId: string,
    adminId: string
  ): Promise<{ success: boolean; message: string }> {
    logger.info(`Admin ${adminId} initiating direct delete for user ${userId}`);
    try {
      await this.cascadeDeleteUser(userId);
      logger.info(`Admin ${adminId} directly deleted user ${userId}`);
      return { success: true, message: "User and all associated data deleted." };
    } catch (err) {
      logger.error(`Admin direct delete failed for user ${userId}:`, err);
      return { success: false, message: "Deletion failed. Check server logs." };
    }
  }

  /**
   * Hard-delete all data associated with a user across all models.
   */
  private async cascadeDeleteUser(userId: string): Promise<void> {
    logger.info(`Starting cascade delete for user ${userId}`);

    const deletions = [
      Session.deleteMany({ userId }),
      Message.deleteMany({ userId }),
      UserState.deleteMany({ userId }),
      CompanionState.deleteMany({ userId }),
      ThinkingRecord.deleteMany({ userId }),
      ProceduralPattern.deleteMany({ userId }),
      Memory.deleteMany({ userId }),
      MemoryV2.deleteMany({ userId }),
      MemoryAssociation.deleteMany({ userId }),
      VectorDocument.deleteMany({ userId }),
      Activity.deleteMany({ userId }),
      Artifact.deleteMany({ userId }),
      Folder.deleteMany({ userId }),
      Summary.deleteMany({ userId }),
      Context.deleteMany({ userId }),
      SocialProfile.deleteMany({ userId }),
      SocialConnection.deleteMany({ $or: [{ userA: userId }, { userB: userId }] }),
      SocialMessage.deleteMany({ $or: [{ senderId: userId }, { recipientId: userId }] }),
      SocialGraph.deleteMany({ userId }),
      PushSubscription.deleteMany({ userId }),
      DeviceToken.deleteMany({ userId }),
      TokenUsage.deleteMany({ userId }),
      TokenUsageDaily.deleteMany({ userId }),
      ActionLog.deleteMany({ userId }),
      Feedback.deleteMany({ userId }),
      RefreshSession.deleteMany({ userId }),
      SubscriptionRecord.deleteMany({ userId }),
      UserModel.deleteMany({ userId }),
      ScheduledTask.deleteMany({ userId }),
      Trigger.deleteMany({ userId }),
    ];

    const results = await Promise.allSettled(deletions);

    let failCount = 0;
    results.forEach((r, i) => {
      if (r.status === "rejected") {
        failCount++;
        logger.error(`Cascade delete step ${i} failed:`, r.reason);
      }
    });

    if (failCount > 0) {
      logger.warn(
        `Cascade delete for user ${userId}: ${failCount} step(s) failed`
      );
    }

    // Delete the user record last
    await User.findByIdAndDelete(userId);

    logger.info(`Cascade delete completed for user ${userId}`);
  }
}

export const accountDeletionService = new AccountDeletionService();
