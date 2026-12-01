import { Request, Response, Router } from "express";
import { timelineService } from "../../services/timeline.service";
import { loggerFactory } from "../../utils/logger.service";


const logger = loggerFactory.getLogger("TimelineController");

export const timelineController = Router();

// Auth applied at mount level in index.ts

// GET /api/dev/timeline - Fetch user's timeline events
timelineController.get("/", async (req: Request, res: Response) => {
  const userId = req.user?.id;
  if (!userId) {
    return res.status(401).json({ message: "Unauthorized" });
  }

  // Optional query parameters for pagination/filtering
  const limit = Math.min(parseInt(req.query.limit as string) || 20, 20);
  const before = req.query.before
    ? new Date(req.query.before as string)
    : undefined;
  const after = req.query.after
    ? new Date(req.query.after as string)
    : undefined;

  try {
    logger.info(
      `Fetching timeline for user ${userId} with limit ${limit}, before: ${before}, after: ${after}`
    );
    const events = await timelineService.getTimelineEvents(
      userId,
      limit + 1,
      before,
      after
    );
    const hasMore = events.length > limit;
    const page = hasMore ? events.slice(0, limit) : events;
    const oldestTimestamp = page.length > 0
      ? new Date(page[page.length - 1].timestamp).toISOString()
      : null;
    res.status(200).json({ events: page, hasMore, oldestTimestamp });
  } catch (error: any) {
    logger.error(`Error fetching timeline for user ${userId}:`, error);
    res.status(500).json({ message: "Failed to fetch timeline events" });
  }
});
