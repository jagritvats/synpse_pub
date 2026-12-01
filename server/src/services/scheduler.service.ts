import { v4 as uuidv4 } from "uuid";
import { aiService } from "./ai.service";
import { memoryService } from "./memory.service";
import { contextService } from "./context.service";
import { userStateService } from "./user-state.service";
import {
  ScheduledTask,
  IScheduledTask,
} from "../models/scheduled-task.model";

/**
 * Service for scheduling and managing tasks
 * Persisted in MongoDB via the ScheduledTask model
 */
class SchedulerService {
  // Runtime-only: timeout references for task reminders (not persisted)
  private taskTimers: Map<string, NodeJS.Timeout> = new Map();

  /**
   * Restore pending task timers from DB on startup
   */
  async init(): Promise<void> {
    try {
      const pendingTasks = await ScheduledTask.find({
        status: "pending",
        dueDate: { $gt: new Date() },
      });

      for (const task of pendingTasks) {
        this.scheduleTaskReminder(task as any);
      }
      console.log(
        `Scheduler service initialized — restored ${pendingTasks.length} task timers`
      );
    } catch (error) {
      console.error("Scheduler init error:", error);
    }
  }

  /**
   * Create a new scheduled task
   */
  async createTask(
    userId: string,
    taskData: {
      title: string;
      description: string;
      dueDate: string;
      priority?: "high" | "medium" | "low";
      recurringPattern?: string;
      metadata?: Record<string, any>;
    }
  ): Promise<IScheduledTask> {
    const task = await ScheduledTask.create({
      _id: uuidv4(),
      userId,
      title: taskData.title,
      description: taskData.description,
      dueDate: new Date(taskData.dueDate),
      priority: taskData.priority || "medium",
      status: "pending",
      recurringPattern: taskData.recurringPattern,
      metadata: taskData.metadata || {},
    });

    this.scheduleTaskReminder(task);
    return task;
  }

  /**
   * Get all tasks for a user
   */
  async getUserTasks(
    userId: string,
    filters?: {
      status?: "pending" | "completed" | "cancelled";
      priority?: "high" | "medium" | "low";
      dueBefore?: string;
      dueAfter?: string;
    }
  ): Promise<IScheduledTask[]> {
    const query: any = { userId };

    if (filters?.status) query.status = filters.status;
    if (filters?.priority) query.priority = filters.priority;
    if (filters?.dueBefore || filters?.dueAfter) {
      query.dueDate = {};
      if (filters.dueBefore)
        query.dueDate.$lte = new Date(filters.dueBefore);
      if (filters.dueAfter)
        query.dueDate.$gte = new Date(filters.dueAfter);
    }

    return ScheduledTask.find(query).sort({ dueDate: 1 });
  }

  /**
   * Get task by ID
   */
  async getTask(taskId: string): Promise<IScheduledTask | null> {
    return ScheduledTask.findById(taskId);
  }

  /**
   * Update an existing task
   */
  async updateTask(
    taskId: string,
    updates: Partial<
      Omit<IScheduledTask, "_id" | "userId" | "createdAt" | "updatedAt">
    >
  ): Promise<IScheduledTask | null> {
    const task = await ScheduledTask.findById(taskId);
    if (!task) return null;

    // Clear existing timer if due date is changing
    if (updates.dueDate && new Date(updates.dueDate).getTime() !== task.dueDate.getTime()) {
      this.clearTaskReminder(taskId);
    }

    // Set completedAt when status changes to completed
    if (updates.status === "completed" && task.status !== "completed") {
      (updates as any).completedAt = new Date();
    } else if (updates.status && updates.status !== "completed") {
      (updates as any).completedAt = null;
    }

    const updatedTask = await ScheduledTask.findByIdAndUpdate(
      taskId,
      { $set: updates },
      { new: true }
    );

    if (updatedTask && updatedTask.status === "pending") {
      this.scheduleTaskReminder(updatedTask as any);
    }

    return updatedTask;
  }

  /**
   * Delete a task
   */
  async deleteTask(taskId: string): Promise<boolean> {
    this.clearTaskReminder(taskId);
    const result = await ScheduledTask.deleteOne({ _id: taskId });
    return result.deletedCount > 0;
  }

  /**
   * Delete all tasks for a user
   */
  async deleteAllUserTasks(userId: string): Promise<number> {
    // Clear timers for all user tasks
    const userTasks = await ScheduledTask.find({ userId }, { _id: 1 });
    for (const t of userTasks) {
      this.clearTaskReminder(t._id as string);
    }

    const result = await ScheduledTask.deleteMany({ userId });
    return result.deletedCount;
  }

  /**
   * Mark a task as completed
   */
  async completeTask(taskId: string): Promise<IScheduledTask | null> {
    return this.updateTask(taskId, { status: "completed" } as any);
  }

  /**
   * Mark a task as cancelled
   */
  async cancelTask(taskId: string): Promise<IScheduledTask | null> {
    return this.updateTask(taskId, { status: "cancelled" } as any);
  }

  /**
   * Suggest tasks based on user context and history
   */
  async suggestTasks(
    userId: string,
    maxSuggestions: number = 3
  ): Promise<Partial<IScheduledTask>[]> {
    try {
      const userTimezone = await userStateService.getUserTimezone(userId);
      const contextSummary =
        await contextService.generateContextSummary(userId);

      const userTasks = await this.getUserTasks(userId);
      const completedTasks = userTasks.filter(
        (task) => task.status === "completed"
      );
      const pendingTasks = userTasks.filter(
        (task) => task.status === "pending"
      );

      const relevantMemories = await memoryService.getRelevantMemories(
        userId,
        "tasks goals priorities",
        5
      );

      const prompt = `
Based on the user's context, completed tasks, pending tasks, and relevant memories, suggest ${maxSuggestions} new tasks that would be helpful for the user.

USER CONTEXT:
${contextSummary}

COMPLETED TASKS (${completedTasks.length}):
${completedTasks
  .slice(0, 5)
  .map(
    (t) =>
      `- ${t.title}: ${t.description} (completed on ${new Date(t.completedAt || "").toLocaleDateString("en-US", { timeZone: userTimezone })})`
  )
  .join("\n")}

PENDING TASKS (${pendingTasks.length}):
${pendingTasks.map((t) => `- ${t.title}: ${t.description} (due on ${new Date(t.dueDate).toLocaleDateString("en-US", { timeZone: userTimezone })})`).join("\n")}

RELEVANT MEMORIES:
${relevantMemories.map((m) => `- ${m.memory.text}`).join("\n")}

For each suggested task, provide:
1. A clear, specific title
2. A brief description
3. A suitable due date (ISO string)
4. A priority level (high, medium, or low)

Format your response as a JSON array of objects, each with these properties:
- title
- description
- dueDate (ISO string)
- priority

TASK SUGGESTIONS:
`;

      const response = await aiService.generateResponse(
        [{ role: "user", content: prompt }],
        { ...aiService.getParameters(), temperature: 0.7, max_tokens: 1000 },
        undefined,
        userId
      );

      try {
        const jsonMatch = response.text.match(/\[\s*\{.*\}\s*\]/s);
        if (jsonMatch) {
          const suggestions = JSON.parse(jsonMatch[0]);

          return suggestions
            .filter(
              (suggestion: any) =>
                suggestion.title &&
                suggestion.description &&
                suggestion.dueDate &&
                suggestion.priority
            )
            .map((suggestion: any) => ({
              title: suggestion.title,
              description: suggestion.description,
              dueDate: suggestion.dueDate,
              priority: suggestion.priority.toLowerCase() as
                | "high"
                | "medium"
                | "low",
            }));
        }
      } catch (error) {
        console.error("Error parsing suggested tasks:", error);
      }

      return [];
    } catch (error) {
      console.error("Error suggesting tasks:", error);
      return [];
    }
  }

  /**
   * Schedule a reminder for a task (runtime only)
   */
  private scheduleTaskReminder(task: IScheduledTask): void {
    this.clearTaskReminder(task._id as string);

    const now = new Date();
    const dueDate = new Date(task.dueDate);
    const timeUntilDue = dueDate.getTime() - now.getTime();

    if (timeUntilDue > 0) {
      const timer = setTimeout(
        () => {
          console.log(`Reminder: Task "${task.title}" is due now`);
        },
        Math.min(timeUntilDue, 2147483647)
      );

      this.taskTimers.set(task._id as string, timer);
    }
  }

  /**
   * Clear a scheduled reminder
   */
  private clearTaskReminder(taskId: string): void {
    const timer = this.taskTimers.get(taskId);
    if (timer) {
      clearTimeout(timer);
      this.taskTimers.delete(taskId);
    }
  }
}

export const schedulerService = new SchedulerService();

/**
 * Initialize the scheduler service — call after MongoDB connects
 */
export async function initScheduler(): Promise<void> {
  await schedulerService.init();
}
