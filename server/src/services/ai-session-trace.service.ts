import {
  AISessionTrace,
  IAISessionTraceFields,
  ILayerDecision,
  truncateForTrace,
} from "../models/ai-session-trace.model";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("AISessionTraceService");

export interface WriteTraceInput
  extends Omit<
    IAISessionTraceFields,
    "startedAt" | "endedAt" | "durationMs" | "async" | "status" | "systemPromptTruncated" | "responseTextTruncated"
  > {
  startedAt?: Date;
  endedAt?: Date | null;
  durationMs?: number | null;
  async?: boolean;
  status?: IAISessionTraceFields["status"];
}

class AISessionTraceService {
  /**
   * Write a single trace row. Truncates large prompt/response payloads.
   * Failure is swallowed — telemetry must never break the user request.
   */
  async write(input: WriteTraceInput): Promise<void> {
    try {
      const sys = truncateForTrace(input.systemPrompt);
      const res = truncateForTrace(input.responseText);
      const startedAt = input.startedAt ?? new Date();
      const endedAt = input.endedAt ?? null;
      const durationMs =
        input.durationMs ??
        (endedAt ? endedAt.getTime() - startedAt.getTime() : null);

      await AISessionTrace.create({
        turnId: input.turnId ?? null,
        parentTraceId: input.parentTraceId ?? null,
        userId: input.userId,
        sessionId: input.sessionId ?? null,
        messageId: input.messageId ?? null,
        workflow: input.workflow,
        feature: input.feature,
        sourceService: input.sourceService,
        startedAt,
        endedAt,
        durationMs,
        systemPrompt: sys.text || undefined,
        systemPromptTruncated: sys.truncated,
        userMessage: input.userMessage,
        historyLength: input.historyLength,
        responseText: res.text || undefined,
        responseTextTruncated: res.truncated,
        tokens: input.tokens,
        model: input.model,
        provider: input.provider,
        layerDecisions: input.layerDecisions,
        async: input.async ?? false,
        status: input.status ?? "ok",
        error: input.error ?? null,
        langchainRunId: input.langchainRunId,
        metadata: input.metadata,
      });
    } catch (err: any) {
      logger.warn(`Failed to persist trace row: ${err?.message || err}`);
    }
  }

  /** Synchronous trace row for non-LLM async tails (e.g., state update). */
  async writeManual(args: {
    turnId?: string | null;
    userId: string;
    sessionId?: string | null;
    messageId?: string | null;
    workflow: IAISessionTraceFields["workflow"];
    feature: string;
    sourceService?: string;
    startedAt: Date;
    endedAt?: Date;
    status?: IAISessionTraceFields["status"];
    error?: string;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    const endedAt = args.endedAt ?? new Date();
    return this.write({
      ...args,
      async: true,
      endedAt,
      durationMs: endedAt.getTime() - args.startedAt.getTime(),
      status: args.status ?? (args.error ? "error" : "ok"),
    });
  }
}

export const aiSessionTraceService = new AISessionTraceService();
export type { ILayerDecision };
