import { v4 as uuidv4 } from "uuid";
import { contextService } from "./context.service";
import { memoryService } from "./memory.service";
import { notionService } from "./productivity/notion.service";
import { aiService } from "./ai.service";
import { actionLogService } from "./action-log.service";
import { userStateService } from "./user-state.service";
import { loggerFactory } from "../utils/logger.service";
import { planService } from "./plan.service";

const logger = loggerFactory.getLogger("ActionManagerService");

/**
 * Interface representing an action that can be performed
 */
export interface Action {
  id: string;
  name: string;
  description: string;
  parameters: ActionParameter[];
  execute: (params: Record<string, any>) => Promise<any>;
  contextTypes?: string[]; // Context types that this action is relevant to
  category?: string;
  keywords?: string[]; // Keywords that might trigger this action
}

/**
 * Interface representing a parameter for an action
 */
export interface ActionParameter {
  name: string;
  description: string;
  type: "string" | "number" | "boolean" | "object" | "array";
  required: boolean;
  defaultValue?: any;
}

/**
 * Interface representing a suggested action with a confidence score
 */
export interface SuggestedAction {
  action: Action;
  score: number; // 0-1 confidence score
  suggestedParameters: Record<string, any>;
}

/**
 * Interface for action suggester implementations
 */
export interface ActionSuggester {
  suggestActions(
    context: string,
    userId: string,
    maxSuggestions?: number
  ): Promise<SuggestedAction[]>;
  getAvailableActions(): Action[];
}

/**
 * Service for managing available actions and suggesting relevant ones
 */
class ActionManager {
  private actions: Map<string, Action> = new Map();
  private suggesters: Map<string, ActionSuggester> = new Map();

  constructor() {
    this.registerDefaultActions();
  }

  /**
   * Register a new action
   */
  registerAction(action: Action): void {
    this.actions.set(action.id, action);
    logger.info(`Registered action: ${action.name} (${action.id})`);
  }

  /**
   * Register an action suggester
   */
  registerSuggester(id: string, suggester: ActionSuggester): void {
    this.suggesters.set(id, suggester);
    logger.info(`Registered action suggester: ${id}`);
  }

  /**
   * Unregister an action
   */
  unregisterAction(actionId: string): boolean {
    const result = this.actions.delete(actionId);
    if (result) {
      logger.info(`Unregistered action: ${actionId}`);
    }
    return result;
  }

  /**
   * Get an action by ID
   */
  getAction(actionId: string): Action | undefined {
    return this.actions.get(actionId);
  }

  /**
   * Get all registered actions
   */
  getAllActions(): Action[] {
    return Array.from(this.actions.values());
  }

  /**
   * Get actions filtered by category
   */
  getActionsByCategory(category: string): Action[] {
    return this.getAllActions().filter(
      (action) => action.category === category
    );
  }

  /**
   * Get actions that are relevant to a specific context type
   */
  getActionsByContextType(contextType: string): Action[] {
    return this.getAllActions().filter(
      (action) =>
        action.contextTypes && action.contextTypes.includes(contextType)
    );
  }

  /**
   * Execute an action by ID with the provided parameters
   */
  async executeAction(
    actionId: string,
    parameters: Record<string, any>,
    options: {
      userId?: string;
      sessionId?: string;
      messageId?: string;
      metadata?: Record<string, any>;
    } = {}
  ): Promise<any> {
    const action = this.getAction(actionId);
    if (!action) {
      throw new Error(`Action ${actionId} not found.`);
    }

    const featureGateByAction: Record<string, string> = {
      "generate-image": "imageGeneration",
    };
    const requiredFeature = featureGateByAction[actionId];
    if (requiredFeature) {
      const gatedUserId = options.userId || parameters.userId;
      if (!gatedUserId) {
        const error: Error & { status?: number } = new Error(
          `${action.name} requires an authenticated user.`
        );
        error.status = 403;
        throw error;
      }

      const allowed = await planService.userHasFeature(gatedUserId, requiredFeature);
      if (!allowed) {
        const error: Error & { status?: number } = new Error(
          "Image generation requires the Max plan."
        );
        error.status = 403;
        throw error;
      }
    }

    logger.info(`Executing action: ${action.name} (${actionId})`);

    // Inject contextual parameters BEFORE validation so actions can
    // declare them as required and still receive them from chat context
    const finalParameters: Record<string, any> = { ...parameters };
    if (options.userId) {
      finalParameters.userId = options.userId;
    }
    if (options.sessionId) {
      finalParameters.sessionId = options.sessionId;
    }
    if (options.messageId) {
      finalParameters.messageId = options.messageId;
    }

    // Validate and add default values for parameters
    for (const param of action.parameters) {
      // Check if required parameter is missing
      if (
        param.required &&
        (finalParameters[param.name] === undefined ||
          finalParameters[param.name] === null ||
          finalParameters[param.name] === "")
      ) {
        if (param.defaultValue !== undefined) {
          finalParameters[param.name] = param.defaultValue;
          logger.debug(
            `Using default value for required parameter ${param.name}: ${param.defaultValue}`
          );
        } else {
          throw new Error(
            `Required parameter ${param.name} for action ${action.name} is missing.`
          );
        }
      }

      // Apply default value for optional parameters if missing
      if (
        !param.required &&
        (finalParameters[param.name] === undefined ||
          finalParameters[param.name] === null) &&
        param.defaultValue !== undefined
      ) {
        finalParameters[param.name] = param.defaultValue;
        logger.debug(
          `Using default value for optional parameter ${param.name}: ${param.defaultValue}`
        );
      }
    }

    try {
      logger.debug(`Executing ${action.name} with params:`, finalParameters);
      const result = await action.execute(finalParameters);
      logger.info(`Action ${action.name} executed successfully.`);

      // Log successful action execution
      if (options.userId && options.sessionId) {
        await actionLogService.logAction(
          options.userId,
          options.sessionId,
          actionId,
          action.name,
          finalParameters,
          result,
          options.messageId,
          options.metadata
        );
      }

      return result;
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      logger.error(`Failed to execute action ${action.name}: ${errorMessage}`);

      // Log failed action execution
      if (options.userId && options.sessionId) {
        await actionLogService.logFailedAction(
          options.userId,
          options.sessionId,
          actionId,
          action.name,
          finalParameters,
          errorMessage,
          options.messageId,
          options.metadata
        );
      }

      throw error;
    }
  }

  private escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  /**
   * Build a regex for a keyword.  Single-word keywords use a simple word-
   * boundary match.  Multi-word keywords allow **one optional filler word**
   * between each keyword word so that "generate image" still matches
   * "generate an image" or "generate the image".
   */
  private buildKeywordRegex(keyword: string): RegExp {
    const words = keyword.trim().split(/\s+/);
    if (words.length <= 1) {
      return new RegExp("\\b" + this.escapeRegex(words[0]), "gi");
    }
    // Join words allowing 0-1 filler words between each pair
    const pattern = words
      .map((w) => this.escapeRegex(w))
      .join("\\s+(?:\\S+\\s+)?");
    return new RegExp("\\b" + pattern, "gi");
  }

  /**
   * Check if a keyword occurrence at a specific index is negated
   * by a preceding word like "don't", "no", "not", etc.
   */
  private isNegatedAt(text: string, matchIndex: number): boolean {
    const preceding = text
      .substring(Math.max(0, matchIndex - 40), matchIndex)
      .trim();
    const words = preceding.split(/\s+/).slice(-3);
    const nearbyText = words.join(" ");
    return /\b(don'?t|do not|cannot|can'?t|won'?t|shouldn'?t|wouldn'?t|no|not|never|without|stop|avoid)\b/i.test(
      nearbyText
    );
  }

  /**
   * Count non-negated keyword matches for an action in a text.
   * - Uses word boundary at keyword start to prevent "degenerate" matching "generate",
   *   but allows suffixes so "images", "drawing", "painting" still match.
   * - Multi-word keywords tolerate one filler word between parts so
   *   "generate an image" matches the "generate image" keyword.
   * - Checks ALL occurrences: "I don't want an image, but generate an image" → "image" counts
   *   because the second occurrence is not negated.
   * - Sorts keywords longest-first and skips single-word keywords that are substrings
   *   of an already-matched multi-word keyword, preventing "create image" + "image" double-count.
   */
  private countKeywordMatches(text: string, action: Action): number {
    if (!action.keywords?.length) return 0;
    const lowerText = text.toLowerCase();

    // Sort longest first so multi-word keywords claim priority
    const sorted = [...action.keywords].sort((a, b) => b.length - a.length);
    const matched: string[] = [];
    let count = 0;

    for (const keyword of sorted) {
      const lowerKeyword = keyword.toLowerCase();

      // Skip if this keyword is a substring of an already-matched keyword
      // e.g. "image" is inside "create image" → skip to avoid double-count
      if (matched.some((mk) => mk.includes(lowerKeyword))) {
        continue;
      }

      const regex = this.buildKeywordRegex(lowerKeyword);
      let m: RegExpExecArray | null;
      let hasNonNegatedMatch = false;

      while ((m = regex.exec(lowerText)) !== null) {
        if (!this.isNegatedAt(lowerText, m.index)) {
          hasNonNegatedMatch = true;
          break;
        }
      }

      if (hasNonNegatedMatch) {
        count++;
        matched.push(lowerKeyword);
      }
    }

    return count;
  }

  /**
   * Get suggested actions based on user input and AI response.
   * When aiResponseText is provided, the AI response must contribute at least one
   * keyword match — this gates on the companion's intent (it has full context and
   * trigger instructions in its system prompt).
   * Parameter extraction is NOT done here — it's deferred to execution time to
   * avoid wasted LLM calls on actions that won't meet the execution threshold.
   */
  async getSuggestedActions(
    userId: string,
    inputText: string,
    aiResponseText?: string
  ): Promise<SuggestedAction[]> {
    const suggestedActions: SuggestedAction[] = [];

    for (const action of this.getAllActions()) {
      let score = 0;
      const lowerActionName = action.name.toLowerCase();

      // Score the input text (user message or single text from API callers)
      const inputKeywords = this.countKeywordMatches(inputText, action);
      if (inputKeywords > 0) {
        score += inputKeywords * 0.4;
      }

      // If AI response is provided separately, score it and require contribution
      if (aiResponseText !== undefined) {
        const aiKeywords = this.countKeywordMatches(aiResponseText, action);
        const aiNameMatch = aiResponseText
          .toLowerCase()
          .includes(lowerActionName);

        // The AI has full conversation context + trigger keyword instructions.
        // If it doesn't use ANY trigger keywords or action name, it didn't
        // intend this action — skip regardless of user text score.
        if (aiKeywords === 0 && !aiNameMatch) {
          logger.debug(
            `Action ${action.name}: skipped — AI response has no trigger keywords`
          );
          continue;
        }

        if (aiKeywords > 0) {
          score += aiKeywords * 0.4;
          // The AI has explicit trigger keyword instructions in its system prompt.
          // Using any trigger keyword is a deliberate companion intent signal.
          score += 0.1;
        }
        if (aiNameMatch) {
          score += 0.9;
        }
      }

      // Name match on input text
      if (inputText.toLowerCase().includes(lowerActionName)) {
        score += 0.9;
      }

      const minScoreThreshold = 0.4;
      if (score >= minScoreThreshold) {
        suggestedActions.push({
          action,
          score: Math.min(score, 1.0),
          suggestedParameters: {}, // Deferred to execution time
        });
      }

      logger.debug("Action:", action.name, "Score:", score);
    }

    logger.debug("Suggested actions:", suggestedActions);
    return suggestedActions.sort((a, b) => b.score - a.score);
  }

  /**
   * Lightweight AI call to pick (or reject) an action when keyword scoring
   * is ambiguous or produces no candidates.  Returns an action ID or null.
   */
  private async suggestActionWithAI(
    userText: string,
    aiResponseText: string,
    userId: string
  ): Promise<string | null> {
    const actions = this.getAllActions();
    if (actions.length === 0) return null;

    const actionList = actions
      .map((a, i) => `${i + 1}. ${a.name} — ${a.description}`)
      .join("\n");

    const prompt = `Given this exchange, should one of these actions be auto-triggered?

User: "${userText.slice(0, 300)}"
Assistant: "${aiResponseText.slice(0, 300)}"

Available actions:
${actionList}

Reply ONLY with the action number (e.g. "1") if the conversation clearly calls for it, or "none".`;

    try {
      const response = await aiService.generateAuxiliaryResponse(
        prompt,
        { temperature: 0, max_tokens: 10 },
        "You are a strict action classifier. Reply with only a single number or the word none.",
        userId,
        {
          family: "auxiliary",
          feature: "action-manager",
          userId,
          sourceService: "ActionManager",
        }
      );

      const text = response.text.trim().toLowerCase();
      if (text === "none" || text === "0") return null;

      const num = parseInt(text, 10);
      if (num >= 1 && num <= actions.length) {
        const picked = actions[num - 1];
        logger.info(`AI suggested action: ${picked.name}`);
        return picked.id;
      }
      return null;
    } catch (error) {
      logger.warn("AI action suggestion failed, skipping:", error);
      return null;
    }
  }

  /**
   * Identify the best suggested action and execute it if confidence is high enough.
   * Falls back to a lightweight AI call when keyword scoring is ambiguous.
   * @param userId The ID of the user performing the action.
   * @param inputText The text (e.g., AI response) to analyze for actions.
   * @param confidenceThreshold Minimum score (0-1) to auto-execute.
   * @param sessionId Optional session ID for logging.
   * @param messageId Optional message ID that triggered the action.
   * @returns The result of the executed action, or null if no action was executed.
   */
  async executeTopSuggestedAction(
    userId: string,
    inputText: string,
    sessionId?: string,
    messageId?: string,
    confidenceThreshold: number = 0.6,
    aiResponseText?: string,
    onBeforeExecute?: (actionName: string) => void
  ): Promise<{
    executed: boolean;
    actionId?: string;
    actionName?: string;
    result?: any;
    parameters?: Record<string, any>;
    error?: string;
  }> {
    logger.info(
      `Checking for suggested actions in text for user ${userId}. Threshold: ${confidenceThreshold}`
    );

    try {
      const suggestions = await this.getSuggestedActions(
        userId,
        inputText,
        aiResponseText
      );
      logger.debug("Suggestions:", suggestions);

      let actionToExecute: { action: Action; score: number } | null = null;

      if (suggestions.length > 0 && suggestions[0].score >= confidenceThreshold) {
        // Keywords are confident enough — use directly
        actionToExecute = suggestions[0];
      } else if (aiResponseText) {
        // Keywords didn't produce a confident match — ask AI as fallback.
        // Only runs when there IS an AI response (i.e. after chat, not API calls).
        logger.info("Keyword score below threshold, trying AI action suggestion");
        const aiPickId = await this.suggestActionWithAI(
          inputText,
          aiResponseText,
          userId
        );
        if (aiPickId) {
          const action = this.getAction(aiPickId);
          if (action) {
            actionToExecute = { action, score: 0.75 };
          }
        }
      }

      if (actionToExecute) {
        logger.info(
          `Executing action: ${actionToExecute.action.name} (Score: ${actionToExecute.score.toFixed(2)})`
        );
        onBeforeExecute?.(actionToExecute.action.name);

        // Extract parameters ONLY after we've committed to an action
        const extractionText = aiResponseText
          ? `${inputText}\n${aiResponseText}`
          : inputText;
        const extractedParams = await this.extractParametersFromInput(
          extractionText,
          actionToExecute.action,
          userId
        );

        const executionParams = { ...extractedParams, userId };

        try {
          const result = await this.executeAction(
            actionToExecute.action.id,
            executionParams,
            {
              userId,
              sessionId,
              messageId,
              metadata: { confidence: actionToExecute.score },
            }
          );

          logger.info(
            `Action ${actionToExecute.action.name} executed successfully.`
          );

          return {
            executed: true,
            actionId: actionToExecute.action.id,
            actionName: actionToExecute.action.name,
            result,
            parameters: executionParams,
          };
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : String(error);
          logger.error(
            `Error executing ${actionToExecute.action.name}:`,
            errorMessage
          );

          return {
            executed: false,
            actionId: actionToExecute.action.id,
            actionName: actionToExecute.action.name,
            parameters: executionParams,
            error: errorMessage,
          };
        }
      } else {
        logger.info("No action selected (keywords + AI).");
        return { executed: false };
      }
    } catch (error) {
      logger.error("Error during suggested action execution:", error);
      return {
        executed: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /**
   * Extract potential parameter values from user input
   */
  private async extractParametersFromInput(
    input: string,
    action: Action,
    userId?: string
  ): Promise<Record<string, any>> {
    const parameters: Record<string, any> = {};

    try {
      // First try AI-based extraction if userId is provided
      if (userId) {
        const aiParameters = await this.extractParametersWithAI(
          input,
          action,
          userId
        );

        // If AI successfully extracted parameters, use them
        if (Object.keys(aiParameters).length > 0) {
          logger.info(`Using AI-extracted parameters for ${action.id}`);
          return aiParameters;
        }
      }
    } catch (error) {
      logger.error("Error extracting parameters with AI:", error);
      // Continue with regex-based fallback
    }

    // Fallback to regex-based extraction
    logger.info(
      `Using regex fallback for parameter extraction for ${action.id}`
    );

    // Special handling for Notion note creation
    if (action.id === "notion-create-note") {
      // Extract title - look for patterns like "title: My Note Title" or "Title - My Note Title"
      const titleRegex = /(?:title[\s:-]+)([^\n]+)/i;
      const titleMatch = input.match(titleRegex);

      if (titleMatch && titleMatch[1]?.trim()) {
        parameters["title"] = titleMatch[1].split("content:")[0].trim(); // if content present then shoudn't bein title
      } else {
        // Fallback: Use first line as title if it's reasonably short
        const lines = input
          .split("\n")
          .filter((line) => line.trim().length > 0);
        if (lines.length > 0 && lines[0].length < 100) {
          parameters["title"] = lines[0].trim();
        } else {
          // Default title if no clear title is found
          const noteTz = userId ? await userStateService.getUserTimezone(userId) : "UTC";
          parameters["title"] =
            "Note from " + new Date().toLocaleString("en-US", { timeZone: noteTz });
        }
      }

      // Extract content - try to find content after specific markers
      const contentRegex = /(?:content[\s:-]+)([\s\S]+)(?:\n*$)/i;
      const contentMatch = input.match(contentRegex);

      if (contentMatch && contentMatch[1]?.trim()) {
        parameters["content"] = contentMatch[1].trim();
      } else {
        // Fallback: Use everything except the title as content
        // If we used the first line as title, use the rest as content
        if (parameters["title"] && input.includes(parameters["title"])) {
          const afterTitle = input.substring(
            input.indexOf(parameters["title"]) + parameters["title"].length
          );
          if (afterTitle.trim().length > 0) {
            parameters["content"] = afterTitle.trim();
          } else {
            parameters["content"] = input.trim(); // Just use the whole input if we can't separate
          }
        } else {
          parameters["content"] = input.trim();
        }
      }

      return parameters;
    }

    // For other actions, use improved generic extraction
    action.parameters.forEach((param) => {
      // Match parameter name followed by colon, equals, or dash, then capture text
      // This matches both single-line and multi-line values
      const regex = new RegExp(
        `${param.name}\\s*[:=-]\\s*([\\s\\S]+?)(?=\\s*(?:[a-zA-Z_][a-zA-Z0-9_]*\\s*[:=-]|$))`,
        "i"
      );
      const match = input.match(regex);

      if (match && match[1]) {
        let value = match[1].trim();

        if (param.type === "number") {
          parameters[param.name] = parseFloat(value);
        } else if (param.type === "boolean") {
          parameters[param.name] =
            value.toLowerCase() === "true" ||
            value.toLowerCase() === "yes" ||
            value === "1";
        } else {
          parameters[param.name] = value;
        }
      } else if (param.defaultValue !== undefined) {
        parameters[param.name] = param.defaultValue;
      }
    });

    return parameters;
  }

  /**
   * Use AI to extract parameters from text
   */
  private async extractParametersWithAI(
    input: string,
    action: Action,
    userId: string
  ): Promise<Record<string, any>> {
    try {
      // Filter out context-injected parameters that won't appear in conversation text.
      // These are supplied at execution time by executeAction / executeTopSuggestedAction.
      const CONTEXT_PARAMS = new Set(["userId", "sessionId", "messageId"]);
      const extractableParams = action.parameters.filter(
        (p) => !CONTEXT_PARAMS.has(p.name)
      );

      if (extractableParams.length === 0) return {};

      // Create a description of parameters for the AI
      const paramDescriptions = extractableParams
        .map((param) => {
          return `${param.name} (${param.type}${param.required ? ", required" : ""}): ${param.description}`;
        })
        .join("\n");

      // Build prompt — add domain-specific guidance for image generation
      const isImageAction = action.id === "generate-image";
      const imageGuidance = isImageAction
        ? `
IMPORTANT: For the "prompt" parameter, do NOT just copy the user's words verbatim.
Craft a detailed Stable Diffusion SDXL prompt that will produce a high-quality realistic image.
Include: subject description, setting/environment, lighting (golden hour, soft light, dramatic, etc.),
camera angle/lens (wide angle, close-up, 85mm portrait, etc.), mood/atmosphere, and quality tags
(high detail, sharp focus, professional photography, 8k, raw photo).
Keep it under 200 words. Write it as comma-separated descriptive phrases, not sentences.`
        : "";

      const prompt = `
Your task is to extract parameters for the "${action.name}" action from the following text.
Extract ONLY the parameters needed for this action.

Action description: ${action.description}

Parameters that need to be extracted:
${paramDescriptions}
${imageGuidance}

Text to extract parameters from:
"""
${input}
"""

Return the extracted parameters in the following JSON format:
{
  "paramName1": "value1",
  "paramName2": "value2"
}

For required parameters you MUST provide a value — infer from context if not stated explicitly.
Only include parameters that are mentioned in the parameter list above.
`;

      // Generate response using AI
      const response = await aiService.generateAuxiliaryResponse(
        prompt,
        {
          temperature: 0.2,
          max_tokens: 500,
        },
        "You are a helpful assistant specializing in parameter extraction for actions.",
        userId,
        {
          family: "auxiliary",
          feature: "action-manager",
          userId,
          sourceService: "ActionManager",
        }
      );

      // Extract JSON from the response
      const jsonMatch = response.text.match(/\{[\s\S]*\}/);

      if (jsonMatch) {
        const extractedParams = JSON.parse(jsonMatch[0]);
        logger.info(
          `AI extracted parameters for ${action.id}:`,
          extractedParams
        );

        // Validate and type convert parameters
        const finalParams: Record<string, any> = {};

        for (const param of extractableParams) {
          if (extractedParams[param.name] !== undefined) {
            let value = extractedParams[param.name];

            // Type conversion
            if (param.type === "number" && typeof value === "string") {
              finalParams[param.name] = parseFloat(value);
            } else if (param.type === "boolean" && typeof value === "string") {
              finalParams[param.name] =
                value.toLowerCase() === "true" ||
                value.toLowerCase() === "yes" ||
                value === "1";
            } else {
              finalParams[param.name] = value;
            }
          } else if (param.defaultValue !== undefined) {
            finalParams[param.name] = param.defaultValue;
          }
        }

        return finalParams;
      } else {
        logger.warn("AI failed to extract parameters in valid JSON format");
        return {}; // Return empty object to fall back to regex
      }
    } catch (error) {
      logger.error("Error extracting parameters with AI:", error);
      return {}; // Return empty object to fall back to regex
    }
  }

  /**
   * Register default actions
   */
  private registerDefaultActions(): void {
    // Create Notion Note action
    // this.registerAction({
    //   id: "notion-create-note",
    //   name: "Create Notion Note",
    //   description: "Create a new note page in the user's Notion workspace.",
    //   category: "Productivity",
    //   contextTypes: ["NOTION"], // Optional: Mark relevance if Notion context exists
    //   keywords: [
    //     "notion",
    //     "note",
    //     "create note",
    //     "new note",
    //     "add note",
    //     "save note",
    //     "jot down",
    //     "document",
    //   ],
    //   parameters: [
    //     {
    //       name: "title",
    //       description: "The title of the Notion note",
    //       type: "string",
    //       required: true,
    //     },
    //     {
    //       name: "content",
    //       description: "The main content of the Notion note",
    //       type: "string",
    //       required: true,
    //     },
    //     // userId will be passed implicitly via executeTopSuggestedAction context
    //   ],
    //   execute: async (params) => {
    //     const { userId, title, content } = params;
    //     if (!userId || typeof userId !== "string") {
    //       throw new Error("User ID is required to create a Notion note.");
    //     }
    //     if (!title || typeof title !== "string") {
    //       throw new Error("Note title is required.");
    //     }
    //     if (!content || typeof content !== "string") {
    //       throw new Error("Note content is required.");
    //     }
    //     try {
    //       // Check if user has Notion connected
    //       const isConnected = await notionService.isConnected(userId);
    //       if (!isConnected) {
    //         return {
    //           success: false,
    //           message:
    //             "You don't have Notion connected. Please connect Notion in your settings first.",
    //         };
    //       }
    //       // Create the note using user's stored credentials
    //       const noteResult = await notionService.createNote(
    //         userId,
    //         title,
    //         content
    //       );
    //       return {
    //         success: true,
    //         message: `Notion note "${title}" created successfully.`,
    //         noteId: noteResult.id,
    //         noteUrl: noteResult.url,
    //       };
    //     } catch (error) {
    //       console.error("Error creating Notion note via action:", error);
    //       // Rethrow a user-friendly error or return an error object
    //       const errorMessage =
    //         error instanceof Error ? error.message : "Unknown error";
    //       throw new Error(`Failed to create Notion note: ${errorMessage}`);
    //       // Or return { success: false, message: `Failed to create Notion note: ${errorMessage}` };
    //     }
    //   },
    // });

    // Generate Image action
    this.registerAction({
      id: "generate-image",
      name: "Generate Image",
      description:
        "Create an image based on a description. Use when the user asks for a picture, or when sharing a visual would enhance the conversation.",
      category: "Creative",
      keywords: [
        "draw",
        "create image",
        "generate image",
        "generate picture",
        "make image",
        "make picture",
        "show me an image",
        "show me a picture",
        "visualize",
        "illustration",
        "photo of",
        "sketch of",
        "paint a",
        "render an image",
      ],
      parameters: [
        {
          name: "prompt",
          description:
            "Detailed description of the image to generate. Be descriptive about style, composition, and mood.",
          type: "string",
          required: true,
        },
        {
          name: "style",
          description:
            "Art style (e.g., photorealistic, artistic, cartoon, anime, oil painting)",
          type: "string",
          required: false,
        },
      ],
      execute: async (params) => {
        const { prompt, style } = params;
        if (!prompt || typeof prompt !== "string") {
          throw new Error("Image prompt is required.");
        }
        try {
          const { imageGenerationService } = await import(
            "./image-generation.service"
          );
          if (!imageGenerationService.isAvailable()) {
            throw new Error(
              "Image generation is not available. Please configure IMAGE_GEN_API_URL/FORGE_API_URL or IMAGE_GEN_PROVIDER in your environment."
            );
          }
          const attachment = await imageGenerationService.generateImage(prompt, {
            style,
          });
          return {
            success: true,
            message: `Image generated successfully.`,
            attachment,
          };
        } catch (error) {
          const errorMessage =
            error instanceof Error ? error.message : "Unknown error";
          throw new Error(`Failed to generate image: ${errorMessage}`);
        }
      },
    });

    // Generate Journal Entry action
    this.registerAction({
      id: "generate-journal-entry",
      name: "Generate Journal Entry",
      description:
        "Write a journal entry from your perspective reflecting on the current conversation. Use specifically when the user asks you to write/create a journal entry or diary entry about the conversation.",
      category: "Journal",
      keywords: [
        "journal entry",
        "diary entry",
        "write a journal",
        "create a journal",
        "write journal",
        "write a diary",
        "diary",
      ],
      parameters: [
        {
          name: "sessionId",
          description: "Current chat session ID",
          type: "string",
          required: true,
        },
        {
          name: "title",
          description: "Optional title for the entry",
          type: "string",
          required: false,
        },
      ],
      execute: async (params) => {
        const { artifactService } = await import("./artifact.service");
        const { default: Message } = await import("../models/message.model");
        const messages = await Message.find({
          sessionId: params.sessionId,
          isDeleted: { $ne: true },
        })
          .sort({ timestamp: -1 })
          .limit(15)
          .lean();
        const artifact = await artifactService.generateJournalEntry(
          params.userId,
          params.sessionId,
          messages.reverse(),
          { title: params.title }
        );
        return {
          success: true,
          message: `Journal entry "${artifact.title}" created.`,
          artifactId: artifact._id,
        };
      },
    });

    // Save Artifact action — for notes, code, documents, and other user-requested storage
    this.registerAction({
      id: "save-artifact",
      name: "Save Artifact",
      description:
        "Save something the user wants to store: a note, code snippet, document, or other content. Use when the user asks to save, store, note down, or document specific content — not a journal reflection. Supports types: note, code_snippet, document, journal_entry.",
      category: "Journal",
      keywords: [
        "save this",
        "note this down",
        "write this down",
        "store this",
        "save note",
        "save code",
        "save document",
        "remember this",
        "keep this",
        "document this",
        "save this thought",
        "write this down",
        "note down",
        "add note",
        "create note",
        "save snippet",
        "code snippet",
      ],
      parameters: [
        {
          name: "sessionId",
          description: "Current chat session ID",
          type: "string",
          required: true,
        },
        {
          name: "type",
          description:
            "Type of artifact: note, code_snippet, document, journal_entry. Default: note",
          type: "string",
          required: false,
        },
        {
          name: "title",
          description: "Title for the saved item",
          type: "string",
          required: true,
        },
        {
          name: "content",
          description: "The content to save",
          type: "string",
          required: true,
        },
        {
          name: "tags",
          description: "Comma-separated tags (optional)",
          type: "string",
          required: false,
        },
      ],
      execute: async (params) => {
        const { artifactService } = await import("./artifact.service");
        const { ArtifactType } = await import("../models/artifact.model");

        const validTypes = ["note", "code_snippet", "document", "journal_entry", "reflection"];
        const rawType = (params.type || "note").toLowerCase().replace(/[\s-]/g, "_");
        const type = validTypes.includes(rawType) ? rawType : ArtifactType.NOTE;

        const tags = params.tags
          ? params.tags.split(",").map((t: string) => t.trim()).filter(Boolean)
          : [];

        const artifact = await artifactService.saveArtifactFromConversation(
          params.userId,
          params.sessionId,
          type as any,
          params.title,
          params.content,
          tags
        );

        const typeLabel: Record<string, string> = {
          note: "Note",
          code_snippet: "Code snippet",
          document: "Document",
          journal_entry: "Journal entry",
          reflection: "Reflection",
        };

        return {
          success: true,
          message: `${typeLabel[type] || "Item"} "${artifact.title}" saved.`,
          artifactId: artifact._id,
        };
      },
    });

    // Introspect Memory action — the companion deliberately searches its own
    // memory (journals, people, places, concepts, time) to answer a focused
    // question. Reuses the existing action/keyword pipeline so the AI can
    // "demand" introspection in-band.
    this.registerAction({
      id: "introspect-memory",
      name: "Introspect Memory",
      description:
        "Run a focused search across your own memory — journals, people, places, concepts, and past conversations — to recall what you actually know about a specific question. Use when you want to deliberately remember or check what you know about the person, a topic, or an event before responding.",
      category: "Memory",
      keywords: [
        "let me think about",
        "let me recall",
        "search my memory",
        "what do i know about",
        "what do i remember about",
        "let me remember",
        "think back",
        "recall what",
        "introspect",
        "reflect on what i know",
      ],
      parameters: [
        {
          name: "purpose",
          description:
            "The focused question to investigate (e.g. 'how the user feels about their father', 'what happened with the job change').",
          type: "string",
          required: true,
        },
      ],
      execute: async (params) => {
        const { introspectionService } = await import(
          "./introspection.service"
        );
        const result = await introspectionService.run(
          params.userId,
          {
            purpose: params.purpose,
            trigger: "ai",
            sessionId: params.sessionId,
          }
        );
        return {
          success: true,
          message: result.summary,
          summary: result.summary,
          keyFindings: result.keyFindings,
          confidence: result.confidence,
          recordId: result.recordId,
        };
      },
    });
  }

  /**
   * Check a message for potential actions and execute if confidence is high enough
   * @param userId The ID of the user
   * @param sessionId The current session ID
   * @param messageId The ID of the message that might trigger an action
   * @param messageText The content of the message to analyze for potential actions
   * @param confidenceThreshold Minimum confidence threshold for execution
   * @returns Details about the executed action or null if no action was executed
   */
  async checkAndExecuteActionsFromMessage(
    userId: string,
    sessionId: string,
    messageId: string,
    userText: string,
    aiResponseText: string,
    confidenceThreshold: number = 0.6,
    onBeforeExecute?: (actionName: string) => void
  ): Promise<{
    executed: boolean;
    actionId?: string;
    actionName?: string;
    result?: any;
    error?: string;
  }> {
    try {
      logger.info(`Checking for actions in message ${messageId}`);

      return await this.executeTopSuggestedAction(
        userId,
        userText,
        sessionId,
        messageId,
        confidenceThreshold,
        aiResponseText,
        onBeforeExecute
      );
    } catch (error) {
      logger.error(`Error checking for actions: ${error}`);
      return { executed: false, error: String(error) };
    }
  }
}

// Create a singleton instance
export const actionManager = new ActionManager();
