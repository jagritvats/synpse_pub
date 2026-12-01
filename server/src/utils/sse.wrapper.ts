import { Request, Response } from "express";
import { loggerFactory } from "./logger.service";

const logger = loggerFactory.getLogger("SSEWrapper");

/**
 * Lightweight SSE wrapper using manual res.write().
 * Handles keep-alive pings, connection lifecycle, and cleanup.
 */
export class SSEWrapper {
  private res!: Response;
  private req!: Request;
  private pingInterval: NodeJS.Timeout | null = null;
  private sessionId: string;
  private userId: string;

  constructor(sessionId: string, userId: string) {
    this.sessionId = sessionId;
    this.userId = userId;
  }

  public init(req: Request, res: Response): boolean {
    this.req = req;
    this.res = res;

    if (res.headersSent) {
      logger.warn(
        `Headers already sent for session ${this.sessionId}. Cannot init SSE.`
      );
      return false;
    }

    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });
    res.write("\n");

    this.writeEvent("system", {
      message: "SSE connection established",
      sessionId: this.sessionId,
    });

    logger.info(
      `SSE connection established for session ${this.sessionId}, user ${this.userId}.`
    );

    this.startPinging();

    req.on("close", () => {
      logger.info(
        `SSE connection closed for session ${this.sessionId}, user ${this.userId}.`
      );
      this.cleanup();
    });

    res.on("error", (err) => {
      logger.error(`SSE response error for session ${this.sessionId}:`, err);
      this.cleanup();
    });

    return true;
  }

  public send(data: any, eventType?: string): void {
    if (!this.res || this.res.writableEnded) {
      logger.warn(
        `Cannot send to closed connection for session ${this.sessionId}`
      );
      return;
    }

    this.writeEvent(eventType || "message", data);
  }

  private writeEvent(event: string, data: any): void {
    if (!this.res || this.res.writableEnded) return;

    try {
      this.res.write(`event: ${event}\n`);
      this.res.write(`data: ${JSON.stringify(data)}\n\n`);
    } catch (error) {
      logger.error(
        `Error writing event to response for session ${this.sessionId}:`,
        error
      );
    }
  }

  private ping(): void {
    if (!this.res || this.res.writableEnded) {
      this.cleanup();
      return;
    }

    try {
      this.res.write(": ping\n\n");
    } catch (error) {
      logger.error(`Error sending ping for session ${this.sessionId}:`, error);
      this.cleanup();
    }
  }

  private startPinging(): void {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
    }

    this.pingInterval = setInterval(() => {
      this.ping();
    }, 15000);
  }

  public cleanup(): void {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }

    logger.debug(`SSE resources cleaned up for session ${this.sessionId}`);
  }

  public isClosed(): boolean {
    return !this.res || this.res.writableEnded;
  }

  public close(): void {
    this.cleanup();

    if (this.res && !this.res.writableEnded) {
      try {
        this.res.end();
      } catch (error) {
        logger.error(
          `Error closing SSE connection for session ${this.sessionId}:`,
          error
        );
      }
    }
  }
}
