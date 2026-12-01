import { Request, Response, NextFunction } from "express";
import { failureLogService } from "../services/failure-log.service";

export interface ErrorWithStatusCode extends Error {
  statusCode?: number;
  code?: string;
}

export const errorHandler = (
  err: ErrorWithStatusCode,
  req: Request,
  res: Response,
  next: NextFunction
) => {
  console.error("Error:", err);

  const statusCode = err.statusCode || 500;
  const message = err.message || "Internal Server Error";
  const code = err.code || "INTERNAL_SERVER_ERROR";

  // Persist server errors (5xx) for admin monitoring. Client errors (4xx) are
  // expected and intentionally skipped. Many controllers catch and respond to
  // their own errors before reaching here, so the most critical flows
  // (message send/receive, journal save) log explicitly at their call sites.
  if (statusCode >= 500) {
    void failureLogService.logFailure({
      failureType: "api_5xx",
      context: `Unhandled ${statusCode} on ${req.method} ${req.originalUrl}`,
      errorMessage: message,
      errorStack: err.stack,
      route: req.originalUrl,
      method: req.method,
      statusCode,
      severity: "high",
      userId: (req as any).user?.id,
    });
  }

  return res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      stack: process.env.NODE_ENV === "development" ? err.stack : undefined,
    },
  });
};
