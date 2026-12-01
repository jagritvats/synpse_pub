import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { userService } from "../services/user.service";
import { UserRole, UserStatus, UserPlan } from "../models/user.model";
import { authTokenService } from "../services/auth-token.service";

/**
 * Type definition for the authenticated user
 */
declare global {
  namespace Express {
    interface User {
      id: string;
      username: string;
      email: string;
      role: UserRole;
      status: UserStatus;
      plan: UserPlan;
      emailVerified: boolean;
    }

    interface Request {
      user?: User;
    }
  }
}

/**
 * Authentication middleware that verifies JWT tokens in the request
 */
export const authMiddleware = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ message: "Unauthorized: No token provided" });
    return;
  }

  const token = authHeader.split(" ")[1];

  try {
    const secret = process.env.JWT_SECRET;
    if (!secret) {
      console.error("JWT_SECRET is not defined in environment variables.");
      res.status(500).json({
        message: "Internal server error: Authentication configuration missing.",
      });
      return;
    }

    const decoded = authTokenService.verifyAccessToken(token);

    if (decoded.tokenType && decoded.tokenType !== "access") {
      res.status(401).json({ message: "Unauthorized: Invalid token type" });
      return;
    }

    const user = await userService.findUserById(decoded.id);

    if (!user) {
      res.status(401).json({ message: "Unauthorized: User not found", code: "USER_NOT_FOUND" });
      return;
    }

    req.user = {
      id: String(user._id),
      username: user.username,
      email: user.email,
      role: user.role || "user",
      status: user.status || "pending",
      plan: user.plan || "free",
      emailVerified: user.emailVerified ?? false,
    };

    next();
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) {
      res.status(401).json({ message: `Unauthorized: ${error.message}` });
    } else if (error instanceof jwt.TokenExpiredError) {
      res.status(401).json({ message: "Unauthorized: Token expired" });
    } else {
      console.error("Auth Middleware Error:", error);
      res
        .status(500)
        .json({ message: "Internal server error during authentication." });
    }
  }
};

export const validateRequest = authMiddleware;

/**
 * Middleware that requires the user to be approved (or admin)
 */
export const requireApproved = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (!req.user) {
    res.status(401).json({ message: "Unauthorized" });
    return;
  }

  if (req.user.role === "admin") {
    next();
    return;
  }

  if (req.user.status !== "approved") {
    res.status(403).json({
      message: "Account not approved",
      status: req.user.status,
    });
    return;
  }

  if (!req.user.emailVerified) {
    res.status(403).json({
      message: "Email not verified",
      emailVerified: false,
    });
    return;
  }

  next();
};

/**
 * Middleware that requires admin role
 */
export const requireAdmin = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (!req.user) {
    res.status(401).json({ message: "Unauthorized" });
    return;
  }

  if (req.user.role === "admin") {
    next();
    return;
  }

  res.status(403).json({ message: "Admin access required" });
};

/**
 * Optional authentication middleware that doesn't require auth
 * but will still set req.user if a valid token is provided
 */
export const optionalAuthMiddleware = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  const authHeader = req.headers.authorization;

  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.split(" ")[1];

    try {
      const secret = process.env.JWT_SECRET;
      if (!secret) {
        return next();
      }

      const decoded = authTokenService.verifyAccessToken(token);
      if (decoded.tokenType && decoded.tokenType !== "access") {
        return next();
      }
      const user = await userService.findUserById(decoded.id);

      if (user) {
        req.user = {
          id: String(user._id),
          username: user.username,
          email: user.email,
          role: user.role || "user",
          status: user.status || "pending",
          plan: user.plan || "free",
          emailVerified: user.emailVerified ?? false,
        };
      }
    } catch (error) {
      // Ignore JWT errors for optional auth
    }
  }

  next();
};
