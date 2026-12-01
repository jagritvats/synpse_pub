import { v4 as uuidv4 } from "uuid";
import {
  Trigger as TriggerModel,
  ITrigger,
  ITriggerAction,
  TriggerType,
  ActionType,
} from "../models/trigger.model";

// Re-export enums and interfaces so controllers keep working
export { TriggerType, ActionType, ITriggerAction as Action, ITrigger as Trigger };

/**
 * Service for managing triggers and automated workflows
 * Persisted in MongoDB via the Trigger model
 */
class TriggersService {
  /**
   * Create a new trigger
   */
  async createTrigger(
    userId: string,
    name: string,
    type: TriggerType,
    conditions: any,
    actions: ITriggerAction[],
    description?: string
  ): Promise<ITrigger> {
    const processedActions = actions.map((action) => ({
      ...action,
      id: action.id || uuidv4(),
    }));

    const trigger = await TriggerModel.create({
      _id: uuidv4(),
      userId,
      name,
      description,
      type,
      conditions,
      actions: processedActions,
      isActive: true,
    });

    return trigger;
  }

  /**
   * Get all triggers for a user
   */
  async getUserTriggers(userId: string): Promise<ITrigger[]> {
    return TriggerModel.find({ userId }).sort({ updatedAt: -1 });
  }

  /**
   * Get a specific trigger by ID
   */
  async getTrigger(triggerId: string): Promise<ITrigger | null> {
    return TriggerModel.findById(triggerId);
  }

  /**
   * Update an existing trigger
   */
  async updateTrigger(
    triggerId: string,
    updates: Partial<ITrigger>
  ): Promise<ITrigger | null> {
    return TriggerModel.findByIdAndUpdate(
      triggerId,
      { $set: updates },
      { new: true }
    );
  }

  /**
   * Delete a trigger
   */
  async deleteTrigger(triggerId: string): Promise<boolean> {
    const result = await TriggerModel.deleteOne({ _id: triggerId });
    return result.deletedCount > 0;
  }

  /**
   * Activate a trigger
   */
  async activateTrigger(triggerId: string): Promise<ITrigger | null> {
    return this.updateTrigger(triggerId, { isActive: true } as any);
  }

  /**
   * Deactivate a trigger
   */
  async deactivateTrigger(triggerId: string): Promise<ITrigger | null> {
    return this.updateTrigger(triggerId, { isActive: false } as any);
  }

  /**
   * Manually execute a trigger
   */
  async executeTrigger(triggerId: string): Promise<boolean> {
    const trigger = await TriggerModel.findById(triggerId);

    if (!trigger || !trigger.isActive) {
      return false;
    }

    try {
      trigger.lastTriggered = new Date();
      await trigger.save();

      for (const action of trigger.actions) {
        await this.executeAction(action);
      }

      return true;
    } catch (error) {
      console.error(`Error executing trigger ${triggerId}:`, error);
      return false;
    }
  }

  /**
   * Execute a single action
   */
  private async executeAction(action: ITriggerAction): Promise<void> {
    switch (action.type) {
      case ActionType.NOTIFICATION:
        console.log(
          `Executing notification action: ${JSON.stringify(action.config)}`
        );
        break;
      case ActionType.EMAIL:
        console.log(`Executing email action: ${JSON.stringify(action.config)}`);
        break;
      case ActionType.EXECUTE_FUNCTION:
        console.log(
          `Executing function action: ${JSON.stringify(action.config)}`
        );
        break;
      case ActionType.API_CALL:
        console.log(
          `Executing API call action: ${JSON.stringify(action.config)}`
        );
        break;
      default:
        throw new Error(`Unsupported action type: ${action.type}`);
    }
  }

  /**
   * Process time-based triggers
   */
  async processTimeTriggers(): Promise<void> {
    const triggers = await TriggerModel.find({
      isActive: true,
      type: TriggerType.TIME,
    });

    for (const trigger of triggers) {
      const shouldExecute = this.evaluateTimeCondition(
        trigger.conditions,
        new Date()
      );
      if (shouldExecute) {
        await this.executeTrigger(trigger._id as string);
      }
    }
  }

  /**
   * Process event-based triggers
   */
  async processEventTriggers(
    eventType: string,
    eventData: any
  ): Promise<void> {
    const triggers = await TriggerModel.find({
      isActive: true,
      type: TriggerType.EVENT,
      "conditions.eventType": eventType,
    });

    for (const trigger of triggers) {
      const shouldExecute = this.evaluateEventCondition(
        trigger.conditions,
        eventData
      );
      if (shouldExecute) {
        await this.executeTrigger(trigger._id as string);
      }
    }
  }

  private evaluateTimeCondition(conditions: any, currentTime: Date): boolean {
    return true;
  }

  private evaluateEventCondition(conditions: any, eventData: any): boolean {
    return true;
  }
}

export const triggersService = new TriggersService();
