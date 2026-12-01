import { emailService } from "./email.service";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("AuthSecurityService");

interface CounterEntry {
  count: number;
  resetAt: number;
}

function getEnvInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }

  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

const WINDOW_MS = getEnvInt("AUTH_SECURITY_WINDOW_MS", 15 * 60 * 1000);
const LOGIN_ALERT_THRESHOLD = getEnvInt("AUTH_LOGIN_ALERT_THRESHOLD", 5);
const ALERT_THROTTLE_MS = getEnvInt("AUTH_LOGIN_ALERT_THROTTLE_MS", 60 * 60 * 1000);

class AuthSecurityService {
  private counters = new Map<string, CounterEntry>();
  private alertThrottle = new Map<string, number>();

  constructor() {
    setInterval(() => this.cleanup(), 5 * 60 * 1000);
  }

  recordFailure(key: string): CounterEntry {
    const now = Date.now();
    const current = this.counters.get(key);
    if (!current || current.resetAt <= now) {
      const next = { count: 1, resetAt: now + WINDOW_MS };
      this.counters.set(key, next);
      return next;
    }

    current.count += 1;
    return current;
  }

  getFailureState(key: string): CounterEntry | null {
    const current = this.counters.get(key);
    if (!current) {
      return null;
    }

    if (current.resetAt <= Date.now()) {
      this.counters.delete(key);
      return null;
    }

    return current;
  }

  clearFailures(key: string): void {
    this.counters.delete(key);
  }

  async recordLoginFailure(params: {
    normalizedIdentifier: string;
    userId?: string;
    email?: string;
    ip?: string;
    userAgent?: string;
  }): Promise<void> {
    const identifierKey = `login:${params.normalizedIdentifier}`;
    const state = this.recordFailure(identifierKey);

    if (!params.userId || !params.email || state.count < LOGIN_ALERT_THRESHOLD) {
      return;
    }

    const throttleKey = `alert:${params.userId}`;
    const lastAlert = this.alertThrottle.get(throttleKey) ?? 0;
    if (Date.now() - lastAlert < ALERT_THROTTLE_MS) {
      return;
    }

    this.alertThrottle.set(throttleKey, Date.now());
    logger.warn("Repeated failed login attempts detected", {
      userId: params.userId,
      identifier: params.normalizedIdentifier,
      ip: params.ip,
      userAgent: params.userAgent,
      count: state.count,
    });

    try {
      await emailService.sendSecurityAlertEmail(params.email, {
        ip: params.ip,
        userAgent: params.userAgent,
        attemptCount: state.count,
        windowMinutes: WINDOW_MS / 60000,
      });
    } catch (error) {
      logger.error("Failed to send security alert email:", error);
    }
  }

  private cleanup(): void {
    const now = Date.now();
    for (const [key, value] of this.counters.entries()) {
      if (value.resetAt <= now) {
        this.counters.delete(key);
      }
    }
  }
}

export const authSecurityService = new AuthSecurityService();
