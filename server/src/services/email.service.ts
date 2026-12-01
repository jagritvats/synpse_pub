import { Resend } from "resend";
import nodemailer from "nodemailer";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("EmailService");

type EmailProvider = "resend" | "smtp" | "console";

interface SendEmailOptions {
  to: string;
  subject: string;
  text: string;
  html: string;
}

interface SubscriptionEmailContext {
  plan: string;
  currency: string;
  renewsAt?: Date;
  endsAt?: Date;
  endedAt?: Date;
}

class EmailService {
  private provider: EmailProvider;
  private resendClient: Resend | null = null;
  private transporter: nodemailer.Transporter | null = null;

  constructor() {
    const envProvider = process.env.EMAIL_PROVIDER?.toLowerCase();
    if (envProvider === "resend" || (!envProvider && process.env.RESEND_API_KEY)) {
      this.provider = "resend";
    } else if (envProvider === "smtp" || (!envProvider && process.env.SMTP_HOST)) {
      this.provider = "smtp";
    } else {
      this.provider = "console";
    }
    logger.info(`Email provider: ${this.provider}`);
  }

  private getFromAddress(): string {
    return (
      process.env.EMAIL_FROM ||
      process.env.SMTP_FROM ||
      process.env.SMTP_USER ||
      "onboarding@resend.dev"
    );
  }

  private getResendClient(): Resend {
    if (!this.resendClient) {
      const apiKey = process.env.RESEND_API_KEY;
      if (!apiKey) {
        throw new Error("RESEND_API_KEY is not configured");
      }
      this.resendClient = new Resend(apiKey);
    }
    return this.resendClient;
  }

  private getTransporter(): nodemailer.Transporter {
    if (!this.transporter) {
      const host = process.env.SMTP_HOST;
      const port = parseInt(process.env.SMTP_PORT || "587", 10);
      const user = process.env.SMTP_USER;
      const pass = process.env.SMTP_PASS;

      if (!host || !user || !pass) {
        logger.warn("SMTP not configured — falling back to console logging");
        this.transporter = {
          sendMail: async (opts: any) => {
            logger.info(`[EMAIL] To: ${opts.to} | Subject: ${opts.subject}`);
            logger.info(`[EMAIL] Body: ${opts.text || opts.html}`);
            return { messageId: "console-only" };
          },
          verify: async () => true,
        } as any;
        return this.transporter!;
      }

      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: { user, pass },
      });
    }
    return this.transporter!;
  }

  private async sendEmail(opts: SendEmailOptions): Promise<void> {
    const from = `"Synpse" <${this.getFromAddress()}>`;

    switch (this.provider) {
      case "resend": {
        const resend = this.getResendClient();
        const { error } = await resend.emails.send({
          from,
          to: opts.to,
          subject: opts.subject,
          html: opts.html,
          text: opts.text,
        });
        if (error) {
          throw new Error(`Resend error: ${error.message}`);
        }
        break;
      }

      case "smtp": {
        await this.getTransporter().sendMail({
          from,
          to: opts.to,
          subject: opts.subject,
          text: opts.text,
          html: opts.html,
        });
        break;
      }

      case "console":
      default: {
        logger.info(`[EMAIL] To: ${opts.to} | Subject: ${opts.subject}`);
        logger.info(`[EMAIL] Body: ${opts.text}`);
        break;
      }
    }
  }

  /** Generate a 6-digit numeric OTP */
  generateOTP(): string {
    return Math.floor(100000 + Math.random() * 900000).toString();
  }

  async sendVerificationEmail(to: string, code: string, magicLink?: string): Promise<void> {
    const magicLinkText = magicLink
      ? `\n\nOr verify instantly by clicking this link:\n${magicLink}\n\nThis link expires in 15 minutes.`
      : "";

    const magicLinkHtml = magicLink
      ? `
            <div style="margin-bottom: 24px;">
              <p style="color: #555; text-align: center; margin-bottom: 12px;">Or verify instantly:</p>
              <div style="text-align: center;">
                <a href="${magicLink}" style="display: inline-block; background: #92400E; color: #fff; text-decoration: none; padding: 12px 32px; border-radius: 8px; font-weight: bold; font-size: 16px;">Verify Email</a>
              </div>
              <p style="color: #ccc; font-size: 11px; margin-top: 12px; word-break: break-all; text-align: center;">${magicLink}</p>
            </div>`
      : "";

    try {
      await this.sendEmail({
        to,
        subject: "Verify your email — Synpse",
        text: `Your verification code is: ${code}\n\nThis code expires in 5 minutes.${magicLinkText}\n\nIf you didn't request this, please ignore this email.`,
        html: `
          <div style="font-family: sans-serif; max-width: 400px; margin: 0 auto; padding: 24px;">
            <h2 style="color: #92400E; margin-bottom: 16px;">Verify your email</h2>
            <p style="color: #555; margin-bottom: 24px;">Use this code to verify your email address:</p>
            <div style="background: #FFFBEB; border: 1px solid #FDE68A; border-radius: 8px; padding: 20px; text-align: center; margin-bottom: 24px;">
              <span style="font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #92400E;">${code}</span>
            </div>
            <p style="color: #999; font-size: 13px; margin-bottom: 24px;">This code expires in 5 minutes.</p>${magicLinkHtml}
            <p style="color: #999; font-size: 13px;">If you didn't request this, please ignore this email.</p>
          </div>
        `,
      });
      logger.info(`Verification email sent to ${to} via ${this.provider}`);
    } catch (error) {
      logger.error(`Failed to send verification email to ${to}:`, error);
      throw new Error("Failed to send verification email");
    }
  }

  async sendPasswordResetEmail(to: string, resetLink: string): Promise<void> {
    try {
      await this.sendEmail({
        to,
        subject: "Reset your password — Synpse",
        text: `You requested a password reset.\n\nClick the link below to set a new password:\n${resetLink}\n\nThis link expires in 15 minutes.\n\nIf you didn't request this, please ignore this email.`,
        html: `
          <div style="font-family: sans-serif; max-width: 400px; margin: 0 auto; padding: 24px;">
            <h2 style="color: #92400E; margin-bottom: 16px;">Reset your password</h2>
            <p style="color: #555; margin-bottom: 24px;">Click the button below to set a new password for your account:</p>
            <div style="text-align: center; margin-bottom: 24px;">
              <a href="${resetLink}" style="display: inline-block; background: #92400E; color: #fff; text-decoration: none; padding: 12px 32px; border-radius: 8px; font-weight: bold; font-size: 16px;">Reset Password</a>
            </div>
            <p style="color: #999; font-size: 13px;">This link expires in 15 minutes. If you didn't request this, please ignore this email.</p>
            <p style="color: #ccc; font-size: 11px; margin-top: 24px; word-break: break-all;">${resetLink}</p>
          </div>
        `,
      });
      logger.info(`Password reset email sent to ${to} via ${this.provider}`);
    } catch (error) {
      logger.error(`Failed to send password reset email to ${to}:`, error);
      throw new Error("Failed to send password reset email");
    }
  }

  async sendSubscriptionActivatedEmail(
    to: string,
    context: SubscriptionEmailContext
  ): Promise<void> {
    const renewsAtText = context.renewsAt
      ? `\nYour next renewal is scheduled for ${context.renewsAt.toUTCString()}.`
      : "";
    const renewsAtHtml = context.renewsAt
      ? `<p style="color: #555;">Your next renewal is scheduled for <strong>${context.renewsAt.toUTCString()}</strong>.</p>`
      : "";

    await this.sendEmail({
      to,
      subject: `Your Synpse ${context.plan.toUpperCase()} subscription is active`,
      text: `Your ${context.plan.toUpperCase()} subscription is now active in ${context.currency}.${renewsAtText}\n\nThanks for subscribing to Synpse.`,
      html: `
        <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
          <h2 style="color: #92400E; margin-bottom: 16px;">Subscription activated</h2>
          <p style="color: #555;">Your <strong>${context.plan.toUpperCase()}</strong> subscription is now active in <strong>${context.currency}</strong>.</p>
          ${renewsAtHtml}
          <p style="color: #555;">Thanks for subscribing to Synpse.</p>
        </div>
      `,
    });
  }

  async sendSubscriptionCancellationRequestedEmail(
    to: string,
    context: SubscriptionEmailContext
  ): Promise<void> {
    const endsAtText = context.endsAt
      ? `\nYour plan will remain active until ${context.endsAt.toUTCString()}.`
      : "";
    const endsAtHtml = context.endsAt
      ? `<p style="color: #555;">Your plan will remain active until <strong>${context.endsAt.toUTCString()}</strong>.</p>`
      : "";

    await this.sendEmail({
      to,
      subject: `Synpse ${context.plan.toUpperCase()} cancellation scheduled`,
      text: `We received your cancellation request for ${context.plan.toUpperCase()} in ${context.currency}.${endsAtText}\n\nYou can continue using your plan until the current billing cycle ends.`,
      html: `
        <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
          <h2 style="color: #92400E; margin-bottom: 16px;">Cancellation scheduled</h2>
          <p style="color: #555;">We received your cancellation request for <strong>${context.plan.toUpperCase()}</strong> in <strong>${context.currency}</strong>.</p>
          ${endsAtHtml}
          <p style="color: #555;">You can continue using your plan until the current billing cycle ends.</p>
        </div>
      `,
    });
  }

  async sendSubscriptionEndedEmail(
    to: string,
    context: SubscriptionEmailContext
  ): Promise<void> {
    const endedAtText = context.endedAt
      ? ` on ${context.endedAt.toUTCString()}`
      : "";
    const endedAtHtml = context.endedAt
      ? ` on <strong>${context.endedAt.toUTCString()}</strong>`
      : "";

    await this.sendEmail({
      to,
      subject: `Your Synpse ${context.plan.toUpperCase()} subscription has ended`,
      text: `Your ${context.plan.toUpperCase()} subscription in ${context.currency} has ended${endedAtText}. Your account is now on the Free plan.`,
      html: `
        <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
          <h2 style="color: #92400E; margin-bottom: 16px;">Subscription ended</h2>
          <p style="color: #555;">Your <strong>${context.plan.toUpperCase()}</strong> subscription in <strong>${context.currency}</strong> has ended${endedAtHtml}.</p>
          <p style="color: #555;">Your account is now on the Free plan.</p>
        </div>
      `,
    });
  }

  async sendSubscriptionPaymentFailedEmail(
    to: string,
    context: SubscriptionEmailContext
  ): Promise<void> {
    await this.sendEmail({
      to,
      subject: `Action needed for your Synpse ${context.plan.toUpperCase()} subscription`,
      text: `We could not process a payment for your ${context.plan.toUpperCase()} subscription in ${context.currency}. Please update your payment method in Razorpay or contact support if the issue continues.`,
      html: `
        <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
          <h2 style="color: #92400E; margin-bottom: 16px;">Payment issue</h2>
          <p style="color: #555;">We could not process a payment for your <strong>${context.plan.toUpperCase()}</strong> subscription in <strong>${context.currency}</strong>.</p>
          <p style="color: #555;">Please update your payment method in Razorpay or contact support if the issue continues.</p>
        </div>
      `,
    });
  }

  async sendDeletionVerificationEmail(
    to: string,
    verifyUrl: string
  ): Promise<void> {
    try {
      await this.sendEmail({
        to,
        subject: "Confirm your account deletion request — Synapy",
        text: `You requested to delete your Synapy (Synpse) account and all associated data.\n\nTo confirm this request, click the link below:\n${verifyUrl}\n\nThis link expires in 24 hours.\n\nOnce verified, an administrator will process your request within 30 days. All your data will be permanently deleted.\n\nIf you didn't request this, please ignore this email — no action will be taken.`,
        html: `
          <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
            <h2 style="color: #92400E; margin-bottom: 16px;">Confirm account deletion</h2>
            <p style="color: #555; margin-bottom: 16px;">You requested to delete your Synapy (Synpse) account and all associated data.</p>
            <p style="color: #555; margin-bottom: 24px;">Click the button below to confirm your request:</p>
            <div style="text-align: center; margin-bottom: 24px;">
              <a href="${verifyUrl}" style="display: inline-block; background: #DC2626; color: #fff; text-decoration: none; padding: 12px 32px; border-radius: 8px; font-weight: bold; font-size: 16px;">Confirm Deletion Request</a>
            </div>
            <p style="color: #999; font-size: 13px;">This link expires in 24 hours.</p>
            <p style="color: #999; font-size: 13px;">Once verified, an administrator will process your request within 30 days. All your data will be permanently deleted.</p>
            <p style="color: #999; font-size: 13px; margin-top: 16px;">If you didn't request this, please ignore this email — no action will be taken.</p>
            <p style="color: #ccc; font-size: 11px; margin-top: 24px; word-break: break-all;">${verifyUrl}</p>
          </div>
        `,
      });
      logger.info(`Deletion verification email sent to ${to} via ${this.provider}`);
    } catch (error) {
      logger.error(`Failed to send deletion verification email to ${to}:`, error);
      throw new Error("Failed to send deletion verification email");
    }
  }

  async sendDeletionCompletedEmail(to: string): Promise<void> {
    try {
      await this.sendEmail({
        to,
        subject: "Your Synpse account has been deleted",
        text: `Your Synpse account and all associated data have been permanently deleted as requested.\n\nThis includes your profile, conversations, memories, companion state, activities, social connections, and all other stored data.\n\nIf you believe this was done in error, please contact us at help@synpse.app.\n\nThank you for using Synpse.`,
        html: `
          <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
            <h2 style="color: #92400E; margin-bottom: 16px;">Account deleted</h2>
            <p style="color: #555; margin-bottom: 16px;">Your Synpse account and all associated data have been permanently deleted as requested.</p>
            <p style="color: #555; margin-bottom: 16px;">This includes:</p>
            <ul style="color: #555; margin-bottom: 16px; padding-left: 20px;">
              <li>Profile and account information</li>
              <li>All conversations and messages</li>
              <li>Memories and companion state</li>
              <li>Activities, artifacts, and notes</li>
              <li>Social connections and messages</li>
              <li>All other stored data</li>
            </ul>
            <p style="color: #999; font-size: 13px;">If you believe this was done in error, please contact us at <a href="mailto:help@synpse.app" style="color: #92400E;">help@synpse.app</a>.</p>
            <p style="color: #999; font-size: 13px; margin-top: 16px;">Thank you for using Synpse.</p>
          </div>
        `,
      });
      logger.info(`Deletion completed email sent to ${to} via ${this.provider}`);
    } catch (error) {
      logger.error(`Failed to send deletion completed email to ${to}:`, error);
      throw new Error("Failed to send deletion completed email");
    }
  }

  async sendSecurityAlertEmail(
    to: string,
    details: {
      ip?: string;
      userAgent?: string;
      attemptCount: number;
      windowMinutes: number;
    }
  ): Promise<void> {
    try {
      await this.sendEmail({
        to,
        subject: "Security alert — Synpse login attempts",
        text: `We noticed ${details.attemptCount} failed login attempts on your Synpse account in the last ${details.windowMinutes} minutes.\n\nIP: ${details.ip || "unknown"}\nUser agent: ${details.userAgent || "unknown"}\n\nIf this was not you, please reset your password immediately.`,
        html: `
          <div style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
            <h2 style="color: #92400E; margin-bottom: 16px;">Security alert</h2>
            <p style="color: #555; margin-bottom: 16px;">
              We noticed <strong>${details.attemptCount}</strong> failed login attempts on your Synpse account in the last ${details.windowMinutes} minutes.
            </p>
            <div style="background: #FFFBEB; border: 1px solid #FDE68A; border-radius: 8px; padding: 16px; margin-bottom: 16px;">
              <p style="margin: 0 0 8px; color: #444;"><strong>IP:</strong> ${details.ip || "unknown"}</p>
              <p style="margin: 0; color: #444;"><strong>User agent:</strong> ${details.userAgent || "unknown"}</p>
            </div>
            <p style="color: #777;">
              If this wasn't you, we recommend changing your password right away.
            </p>
          </div>
        `,
      });
      logger.info(`Security alert email sent to ${to} via ${this.provider}`);
    } catch (error) {
      logger.error(`Failed to send security alert email to ${to}:`, error);
      throw new Error("Failed to send security alert email");
    }
  }
}

export const emailService = new EmailService();
