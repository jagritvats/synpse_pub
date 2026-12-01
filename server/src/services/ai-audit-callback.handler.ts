import { BaseCallbackHandler } from "@langchain/core/callbacks/base";
import { Serialized } from "@langchain/core/load/serializable";
import { BaseMessage } from "@langchain/core/messages";
import { LLMResult } from "@langchain/core/outputs";
import { aiAuditLogger, AuditLogEntry } from "./ai-audit-logger.service";
import { aiSessionTraceService } from "./ai-session-trace.service";
import type {
  AITraceWorkflow,
  ILayerDecision,
} from "../models/ai-session-trace.model";

interface RunContext {
  startTime: number;
  promptSummary: string;
  systemPrompt: string;
  userMessageText: string;
  historyLength: number;
  metadata: Record<string, unknown>;
}

export class AuditCallbackHandler extends BaseCallbackHandler {
  name = "AuditCallbackHandler";
  private runs = new Map<string, RunContext>();
  private cleanupTimer: ReturnType<typeof setInterval>;

  constructor() {
    super({ _awaitHandler: false });
    this.cleanupTimer = setInterval(() => this.cleanupStaleRuns(), 5 * 60 * 1000);
  }

  handleChatModelStart(
    _llm: Serialized,
    messages: BaseMessage[][],
    runId: string,
    _parentRunId?: string,
    _extraParams?: Record<string, unknown>,
    _tags?: string[],
    metadata?: Record<string, unknown>,
    _runName?: string
  ): void {
    const flat = messages.flat();
    const promptSummary = flat
      .map((m) => `${m._getType()}: ${String(m.content).slice(0, 200)}`)
      .join(" | ");

    const systemMsg = flat.find((m) => m._getType() === "system");
    const humanMsgs = flat.filter((m) => m._getType() === "human");
    const lastHuman = humanMsgs[humanMsgs.length - 1];

    this.runs.set(runId, {
      startTime: Date.now(),
      promptSummary,
      systemPrompt: systemMsg ? String(systemMsg.content) : "",
      userMessageText: lastHuman ? String(lastHuman.content) : "",
      historyLength: flat.length,
      metadata: metadata || {},
    });
  }

  handleLLMStart(
    _llm: Serialized,
    prompts: string[],
    runId: string,
    _parentRunId?: string,
    _extraParams?: Record<string, unknown>,
    _tags?: string[],
    metadata?: Record<string, unknown>,
    _runName?: string
  ): void {
    // Fallback for providers that fire handleLLMStart instead of handleChatModelStart
    if (this.runs.has(runId)) return;
    const joined = prompts.join("\n\n");
    this.runs.set(runId, {
      startTime: Date.now(),
      promptSummary: prompts.map((p) => p.slice(0, 200)).join(" | "),
      systemPrompt: joined,
      userMessageText: "",
      historyLength: prompts.length,
      metadata: metadata || {},
    });
  }

  handleLLMEnd(output: LLMResult, runId: string): void {
    const ctx = this.runs.get(runId);
    if (!ctx) return;
    this.runs.delete(runId);

    const responseText = output.generations?.[0]?.[0]?.text || "";
    const llmOut = output.llmOutput || {};
    const tokenUsage =
      llmOut.tokenUsage || llmOut.usage || llmOut.token_usage || {};

    const promptTokens =
      tokenUsage.promptTokens || tokenUsage.prompt_tokens || 0;
    const completionTokens =
      tokenUsage.completionTokens || tokenUsage.completion_tokens || 0;
    const totalTokens =
      tokenUsage.totalTokens ||
      tokenUsage.total_tokens ||
      promptTokens + completionTokens;
    const durationMs = Date.now() - ctx.startTime;
    const source = String(ctx.metadata.source || "unknown");
    const model = String(ctx.metadata.model || "unknown");
    const provider = String(ctx.metadata.provider || "unknown");

    const entry: AuditLogEntry = {
      timestamp: new Date().toISOString(),
      source,
      userId: ctx.metadata.userId as string | undefined,
      sessionId: ctx.metadata.sessionId as string | undefined,
      model,
      provider,
      promptSummary: ctx.promptSummary,
      responseSummary: responseText,
      promptTokens,
      completionTokens,
      totalTokens,
      durationMs,
      runId,
    };

    aiAuditLogger.writeEntry(entry);
    this._writeSessionTrace({
      ctx,
      runId,
      source,
      model,
      provider,
      systemPrompt: ctx.systemPrompt,
      responseText,
      tokens: { prompt: promptTokens, completion: completionTokens, total: totalTokens },
      status: "ok",
      durationMs,
    });
  }

  handleLLMError(err: any, runId: string): void {
    const ctx = this.runs.get(runId);
    if (!ctx) return;
    this.runs.delete(runId);

    const durationMs = Date.now() - ctx.startTime;
    const source = String(ctx.metadata.source || "unknown");
    const model = String(ctx.metadata.model || "unknown");
    const provider = String(ctx.metadata.provider || "unknown");
    const errorMessage = String(err?.message || err);

    const entry: AuditLogEntry = {
      timestamp: new Date().toISOString(),
      source,
      userId: ctx.metadata.userId as string | undefined,
      sessionId: ctx.metadata.sessionId as string | undefined,
      model,
      provider,
      promptSummary: ctx.promptSummary,
      responseSummary: "",
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      durationMs,
      runId,
      error: errorMessage,
    };

    aiAuditLogger.writeEntry(entry);
    this._writeSessionTrace({
      ctx,
      runId,
      source,
      model,
      provider,
      systemPrompt: ctx.systemPrompt,
      responseText: "",
      tokens: { prompt: 0, completion: 0, total: 0 },
      status: "error",
      durationMs,
      error: errorMessage,
    });
  }

  private _writeSessionTrace(args: {
    ctx: RunContext;
    runId: string;
    source: string;
    model: string;
    provider: string;
    systemPrompt: string;
    responseText: string;
    tokens: { prompt: number; completion: number; total: number };
    status: "ok" | "error";
    durationMs: number;
    error?: string;
  }): void {
    const md = args.ctx.metadata as Record<string, unknown>;
    const userId = md.userId as string | undefined;
    if (!userId) return; // No user → not session-bound, skip.

    const workflowRaw = String(md.source || "auxiliary");
    const workflow: AITraceWorkflow =
      workflowRaw === "chat" || workflowRaw === "thinking"
        ? workflowRaw
        : "auxiliary";

    const startedAt = new Date(args.ctx.startTime);
    const endedAt = new Date(args.ctx.startTime + args.durationMs);

    void aiSessionTraceService.write({
      turnId: (md.turnId as string | undefined) ?? null,
      parentTraceId: (md.parentTraceId as string | undefined) ?? null,
      userId,
      sessionId: (md.sessionId as string | undefined) ?? null,
      messageId: (md.messageId as string | undefined) ?? null,
      workflow,
      feature: String(md.feature || workflowRaw || "unknown"),
      sourceService: md.sourceService as string | undefined,
      startedAt,
      endedAt,
      durationMs: args.durationMs,
      systemPrompt: args.systemPrompt,
      userMessage: args.ctx.userMessageText || undefined,
      historyLength: args.ctx.historyLength,
      responseText: args.responseText,
      tokens: args.tokens,
      model: args.model,
      provider: args.provider,
      layerDecisions: md.layerDecisions as ILayerDecision[] | undefined,
      async: Boolean(md.async),
      status: args.status,
      error: args.error,
      langchainRunId: args.runId,
    });
  }

  private cleanupStaleRuns(): void {
    const cutoff = Date.now() - 10 * 60 * 1000;
    for (const [runId, ctx] of this.runs) {
      if (ctx.startTime < cutoff) this.runs.delete(runId);
    }
  }
}

export const auditCallbackHandler = new AuditCallbackHandler();
