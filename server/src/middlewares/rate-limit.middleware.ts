import { Request, Response, NextFunction } from "express";
import { rateLimitService } from "../services/rate-limit.service";
import { planService } from "../services/plan.service";
import { User } from "../models/user.model";

/**
 * Simple in-memory IP-based rate limiter for auth endpoints.
 * Tracks request counts per IP within a sliding window.
 */
const ipHits = new Map<string, { count: number; resetAt: number }>();
const identifierHits = new Map<string, { count: number; resetAt: number }>();
const userHits = new Map<string, { count: number; resetAt: number }>();

// Cleanup stale entries every 10 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, val] of ipHits) {
    if (now > val.resetAt) ipHits.delete(key);
  }
  for (const [key, val] of identifierHits) {
    if (now > val.resetAt) identifierHits.delete(key);
  }
  for (const [key, val] of userHits) {
    if (now > val.resetAt) userHits.delete(key);
  }
}, 10 * 60 * 1000);

function checkHit(
  store: Map<string, { count: number; resetAt: number }>,
  key: string,
  maxRequests: number,
  windowMs: number
): { blocked: boolean; retryAfter?: number } {
  const now = Date.now();
  const entry = store.get(key);

  if (!entry || now > entry.resetAt) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return { blocked: false };
  }

  entry.count++;
  if (entry.count > maxRequests) {
    return {
      blocked: true,
      retryAfter: Math.ceil((entry.resetAt - now) / 1000),
    };
  }

  return { blocked: false };
}

export function ipRateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const key = `${req.path}:${ip}`;
    const result = checkHit(ipHits, key, maxRequests, windowMs);

    if (result.blocked) {
      const retryAfter = result.retryAfter || 1;
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({
        message: "Too many requests. Please try again later.",
        retryAfter,
      });
      return;
    }

    next();
  };
}

export function authRateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    const identifierSource =
      req.body?.username ||
      req.body?.email ||
      req.body?.token ||
      req.body?.code ||
      req.user?.id;
    const normalizedIdentifier =
      typeof identifierSource === "string"
        ? identifierSource.trim().toLowerCase()
        : undefined;

    const keys: Array<{ store: Map<string, { count: number; resetAt: number }>; key: string }> = [
      { store: ipHits, key: `${req.path}:ip:${ip}` },
    ];

    if (normalizedIdentifier) {
      keys.push({
        store: identifierHits,
        key: `${req.path}:identifier:${normalizedIdentifier}`,
      });
    }

    if (req.user?.id) {
      keys.push({
        store: userHits,
        key: `${req.path}:user:${req.user.id}`,
      });
    }

    for (const { store, key } of keys) {
      const result = checkHit(store, key, maxRequests, windowMs);
      if (result.blocked) {
        const retryAfter = result.retryAfter || 1;
        res.setHeader("Retry-After", String(retryAfter));
        res.status(429).json({
          message: "Too many requests. Please try again later.",
          retryAfter,
        });
        return;
      }
    }

    next();
  };
}

/**
 * Middleware that checks usage limits before allowing AI-consuming requests.
 * Applied to message-sending routes.
 */
export const checkUsageLimit = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  if (!req.user) {
    res.status(401).json({ message: "Unauthorized" });
    return;
  }

  const result = await rateLimitService.checkRateLimit(req.user.id);

  // Always set rate limit headers
  res.setHeader("X-RateLimit-Limit", result.limit);
  res.setHeader("X-RateLimit-Remaining", Math.max(0, result.remaining));
  res.setHeader("X-RateLimit-Reset", result.resetAt.toISOString());

  if (!result.allowed) {
    // Record genuine usage-cap blocks (not config/lookup errors) so admins can
    // see how often limits actually deny real interactions. Fire-and-forget.
    if (result.blockType) {
      void rateLimitService.recordBlockedAttempt(req.user.id, result.blockType);
    }
    res.status(429).json({
      message: result.reason || "Rate limit exceeded",
      remaining: 0,
      limit: result.limit,
      resetAt: result.resetAt.toISOString(),
    });
    return;
  }

  next();
};

/**
 * Middleware factory that gates features by plan.
 * Checks if the user's plan includes the specified feature.
 */
export function requirePlanFeature(feature: string) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    // authMiddleware should run before this — if no user, skip (auth will handle it)
    if (!req.user) {
      next();
      return;
    }

    try {
      const user = await User.findById(req.user.id).select("plan role").lean();
      if (!user) {
        res.status(401).json({ message: "User not found" });
        return;
      }

      // Admins bypass feature gates
      if (user.role === "admin") {
        next();
        return;
      }

      const plan = await planService.getPlan(user.plan || "free");
      const features = plan?.features as unknown as Record<string, boolean> | undefined;

      if (!features?.[feature]) {
        const requiredPlan = feature === "imageGeneration" ? "max" : "pro";
        res.status(403).json({
          error: "Feature not available on your plan",
          code: "FEATURE_LOCKED",
          message: `This is part of Synpse ${requiredPlan === "max" ? "Max" : "Pro"}.`,
          feature,
          requiredPlan,
        });
        return;
      }

      next();
    } catch (error) {
      console.error("Plan feature check error:", error);
      res.status(503).json({ error: "Service temporarily unavailable. Please try again." });
      return;
    }
  };
}
