import { loggerFactory } from "../utils/logger.service";
import Memory from "../models/memory.model";
import { SessionModel } from "../models/session.model";
import { ThinkingRecord } from "../models/thinking-record.model";
import { Activity } from "../models/activity.model";
import { ActionLog } from "../models/action-log.model";

const logger = loggerFactory.getLogger("TimelineService");

interface TimelineEvent {
  id: string;
  timestamp: Date;
  type: string;
  userId: string;
  sessionId?: string;
  description: string;
  metadata?: Record<string, any>;
}

class TimelineService {
  private truncate(text: string | undefined, maxLen: number): string {
    if (!text) return "";
    if (text.length <= maxLen) return text;
    return text.substring(0, maxLen) + "...";
  }

  private buildDateFilter(before?: Date, after?: Date): Record<string, Date> | undefined {
    const filter: Record<string, Date> = {};
    if (before) filter.$lt = before;
    if (after) filter.$gt = after;
    return Object.keys(filter).length > 0 ? filter : undefined;
  }

  async getTimelineEvents(
    userId: string,
    limit: number = 50,
    before?: Date,
    after?: Date
  ): Promise<TimelineEvent[]> {
    logger.debug(`Fetching timeline events for userId: ${userId} (limit: ${limit})`);

    const perSourceLimit = Math.max(limit, 20);
    const dateFilter = this.buildDateFilter(before, after);

    try {
      const [memories, sessions, thinkingRecords, activities, actionLogs] =
        await Promise.all([
          this.fetchMemoryEvents(userId, perSourceLimit, dateFilter),
          this.fetchSessionEvents(userId, perSourceLimit, dateFilter),
          this.fetchThinkingEvents(userId, perSourceLimit, dateFilter),
          this.fetchActivityEvents(userId, perSourceLimit, dateFilter, before, after),
          this.fetchActionEvents(userId, perSourceLimit, dateFilter),
        ]);

      const allEvents = [...memories, ...sessions, ...thinkingRecords, ...activities, ...actionLogs];
      allEvents.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());

      return allEvents.slice(0, limit);
    } catch (error) {
      logger.error("Failed to fetch timeline events", error);
      return [];
    }
  }

  private async fetchMemoryEvents(
    userId: string,
    limit: number,
    dateFilter?: Record<string, Date>
  ): Promise<TimelineEvent[]> {
    try {
      const query: any = { userId, isDeleted: { $ne: true } };
      if (dateFilter) query.createdAt = dateFilter;

      const docs = await Memory.find(query)
        .sort({ createdAt: -1 })
        .limit(limit)
        .select("_id text type category importance createdAt metadata")
        .lean();

      return docs.map((doc) => ({
        id: `mem_${doc._id}`,
        timestamp: doc.createdAt,
        type: "memory_created",
        userId,
        description: this.truncate(doc.text, 150),
        metadata: {
          memoryType: doc.type,
          category: doc.category,
          importance: doc.importance,
          ...(doc.metadata?.source === "insight-extraction" && { source: "insight-extraction", insightType: doc.metadata.insightType }),
        },
      }));
    } catch (error) {
      logger.warn("Failed to fetch memory events", error);
      return [];
    }
  }

  private async fetchSessionEvents(
    userId: string,
    limit: number,
    dateFilter?: Record<string, Date>
  ): Promise<TimelineEvent[]> {
    try {
      const query: any = { userId };
      if (dateFilter) query.createdAt = dateFilter;

      const docs = await SessionModel.find(query)
        .sort({ createdAt: -1 })
        .limit(limit)
        .select("_id createdAt metadata")
        .lean();

      return docs.map((doc) => ({
        id: `ses_${doc._id}`,
        timestamp: doc.createdAt,
        type: "interaction",
        userId,
        sessionId: String(doc._id),
        description: "Started a new chat session",
        metadata: doc.metadata || {},
      }));
    } catch (error) {
      logger.warn("Failed to fetch session events", error);
      return [];
    }
  }

  private async fetchThinkingEvents(
    userId: string,
    limit: number,
    dateFilter?: Record<string, Date>
  ): Promise<TimelineEvent[]> {
    try {
      const query: any = { userId };
      if (dateFilter) query.timestamp = dateFilter;

      const docs = await ThinkingRecord.find(query)
        .sort({ timestamp: -1 })
        .limit(limit)
        .select("_id timestamp sessionId analysis topics sentiment strategy")
        .lean();

      return docs.map((doc) => ({
        id: `think_${doc._id}`,
        timestamp: doc.timestamp,
        type: "thought_added",
        userId,
        sessionId: doc.sessionId,
        description: this.truncate(doc.analysis, 150),
        metadata: {
          topics: doc.topics,
          sentiment: doc.sentiment,
          strategy: this.truncate(doc.strategy, 100),
        },
      }));
    } catch (error) {
      logger.warn("Failed to fetch thinking events", error);
      return [];
    }
  }

  private async fetchActivityEvents(
    userId: string,
    limit: number,
    dateFilter?: Record<string, Date>,
    before?: Date,
    after?: Date
  ): Promise<TimelineEvent[]> {
    try {
      const query: any = { userId };
      if (dateFilter) query.startTime = dateFilter;

      const docs = await Activity.find(query)
        .sort({ startTime: -1 })
        .limit(limit)
        .select("_id type name startTime endTime sessionId isActive goal")
        .lean();

      const events: TimelineEvent[] = [];

      for (const doc of docs) {
        events.push({
          id: `act_start_${doc._id}`,
          timestamp: doc.startTime,
          type: "activity_started",
          userId,
          sessionId: doc.sessionId,
          description: `Started ${doc.type} activity: ${doc.name || doc.type}`,
          metadata: { activityType: doc.type, name: doc.name, goal: doc.goal },
        });

        if (doc.endTime) {
          const endInRange =
            (!before || doc.endTime < before) &&
            (!after || doc.endTime > after);
          if (endInRange) {
            events.push({
              id: `act_end_${doc._id}`,
              timestamp: doc.endTime,
              type: "activity_ended",
              userId,
              sessionId: doc.sessionId,
              description: `Ended ${doc.type} activity: ${doc.name || doc.type}`,
              metadata: { activityType: doc.type, name: doc.name },
            });
          }
        }
      }

      return events;
    } catch (error) {
      logger.warn("Failed to fetch activity events", error);
      return [];
    }
  }

  private async fetchActionEvents(
    userId: string,
    limit: number,
    dateFilter?: Record<string, Date>
  ): Promise<TimelineEvent[]> {
    try {
      const query: any = { userId };
      if (dateFilter) query.executedAt = dateFilter;

      const docs = await ActionLog.find(query)
        .sort({ executedAt: -1 })
        .limit(limit)
        .select("_id actionName status executedAt sessionId")
        .lean();

      return docs.map((doc) => ({
        id: `action_${doc._id}`,
        timestamp: doc.executedAt,
        type: "action_executed",
        userId,
        sessionId: doc.sessionId,
        description: `Executed action: ${doc.actionName} (${doc.status})`,
        metadata: { actionName: doc.actionName, status: doc.status },
      }));
    } catch (error) {
      logger.warn("Failed to fetch action events", error);
      return [];
    }
  }
}

export const timelineService = new TimelineService();
