import {
  DryRunAudit,
  IDryRunAudit,
  IDryRunSource,
  DryRunOperation,
  DryRunStatus,
} from "../models/dry-run-audit.model";
import Message from "../models/message.model";
import Session from "../models/session.model";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("DryRunService");

/** Max bytes of preview payload stored on a single audit doc. */
const MAX_PREVIEW_BYTES = 256 * 1024;
/** Rolling preview-rate cap per admin to bound LLM cost on a runaway UI. */
const MAX_PREVIEWS_PER_MINUTE = 20;

export interface RunPreviewInput {
  targetUserId: string;
  operation: DryRunOperation;
  source: IDryRunSource;
}

export interface ApplyMode {
  mode: "live" | "sandbox";
}

export interface ResolvedSource {
  userInput: string;
  recentMessages: Array<{ role: string; content: string }>;
  capturedMessageIds: string[];
}

class DryRunService {
  /** Per-admin rolling rate limit for previews — bounds LLM spend. */
  private rateBuckets = new Map<string, number[]>();

  private checkRate(adminId: string): void {
    const now = Date.now();
    const cutoff = now - 60_000;
    const bucket = (this.rateBuckets.get(adminId) || []).filter(
      (t) => t > cutoff
    );
    if (bucket.length >= MAX_PREVIEWS_PER_MINUTE) {
      throw new Error(
        `Preview rate limit exceeded (${MAX_PREVIEWS_PER_MINUTE}/min). Wait a moment.`
      );
    }
    bucket.push(now);
    this.rateBuckets.set(adminId, bucket);
  }

  /**
   * Build the message context for the extraction operations. Digest +
   * consolidation operate at user-scope and don't need this.
   */
  async resolveSource(
    targetUserId: string,
    source: IDryRunSource
  ): Promise<ResolvedSource> {
    if (source.kind === "user_wide") {
      return { userInput: "", recentMessages: [], capturedMessageIds: [] };
    }
    if (source.kind === "custom_message") {
      return {
        userInput: source.customMessage || "",
        recentMessages: [],
        capturedMessageIds: [],
      };
    }

    const limit = Math.min(
      Math.max(2, Number(source.options?.limit) || 6),
      50
    );

    const query: Record<string, any> = {
      userId: targetUserId,
      isDeleted: { $ne: true },
      role: { $in: ["user", "assistant"] },
    };
    if (source.kind === "session" && source.sessionId) {
      query.sessionId = source.sessionId;
    }
    if (source.kind === "window") {
      const range: Record<string, Date> = {};
      if (source.startDate) range.$gte = new Date(source.startDate);
      if (source.endDate) range.$lte = new Date(source.endDate);
      if (Object.keys(range).length) query.timestamp = range;
    }

    // Newest N, then re-sort chronologically so the last item is the "latest".
    const raw = await Message.find(query)
      .sort({ timestamp: -1 })
      .limit(limit)
      .select("role content timestamp _id")
      .lean();
    const ordered = raw.reverse();
    if (ordered.length === 0) {
      return { userInput: "", recentMessages: [], capturedMessageIds: [] };
    }

    const last = ordered[ordered.length - 1] as any;
    const tail = ordered.slice(0, -1).map((m: any) => ({
      role: m.role,
      content: m.content,
    }));

    return {
      userInput: last.role === "user" ? last.content : last.content,
      recentMessages: tail,
      capturedMessageIds: ordered.map((m: any) => String(m._id)),
    };
  }

  /**
   * Dispatch a preview for any operation. Lazy-imports the underlying service
   * to keep the dry-run layer decoupled (no circular deps).
   */
  async runPreview(
    adminId: string,
    body: RunPreviewInput
  ): Promise<IDryRunAudit> {
    this.checkRate(adminId);

    const { targetUserId, operation, source } = body;
    if (!targetUserId) throw new Error("targetUserId is required");

    const resolved =
      operation === "people" || operation === "knowledge_graph"
        ? await this.resolveSource(targetUserId, source)
        : { userInput: "", recentMessages: [], capturedMessageIds: [] };

    const finalSource: IDryRunSource = {
      ...source,
      capturedMessageIds: resolved.capturedMessageIds.length
        ? resolved.capturedMessageIds
        : source.capturedMessageIds || [],
    };

    let preview: Record<string, any>;
    try {
      preview = await this.runPreviewByOperation(
        targetUserId,
        operation,
        finalSource,
        resolved
      );
    } catch (err: any) {
      logger.warn(
        `Preview failed for ${operation} on user ${targetUserId}: ${err?.message || err}`
      );
      // Even errored previews get logged so admins can see what failed.
      const audit = await DryRunAudit.create({
        adminId,
        targetUserId,
        operation,
        source: finalSource,
        preview: {},
        status: "errored" as DryRunStatus,
        errorMessage: err?.message || String(err),
      });
      return audit;
    }

    const { trimmedPreview, truncated } = this.guardPreviewSize(preview);

    const audit = await DryRunAudit.create({
      adminId,
      targetUserId,
      operation,
      source: finalSource,
      preview: trimmedPreview,
      previewTruncated: truncated,
      status: "preview",
    });

    return audit;
  }

  private async runPreviewByOperation(
    targetUserId: string,
    operation: DryRunOperation,
    source: IDryRunSource,
    resolved: ResolvedSource
  ): Promise<Record<string, any>> {
    switch (operation) {
      case "people": {
        const { socialGraphService } = await import("./social-graph.service");
        return socialGraphService.previewPeopleExtraction(
          targetUserId,
          resolved.userInput,
          resolved.recentMessages
        );
      }
      case "knowledge_graph": {
        const { knowledgeGraphService } = await import(
          "./knowledge-graph.service"
        );
        const { socialGraphService } = await import("./social-graph.service");
        const people = await socialGraphService.getTopPeople(targetUserId, 15);
        return knowledgeGraphService.previewExtraction(
          targetUserId,
          resolved.userInput,
          resolved.recentMessages,
          { peopleHints: people.map((p: any) => ({ name: p.name })) }
        );
      }
      case "digest_day":
      case "digest_week":
      case "digest_month":
      case "digest_year": {
        const level = operation.replace("digest_", "") as
          | "day"
          | "week"
          | "month"
          | "year";
        const { artifactService } = await import("./artifact.service");
        return artifactService.previewDigest(targetUserId, level, {
          allowEmpty: !!source.options?.allowEmpty,
        });
      }
      case "introspection": {
        const { introspectionService } = await import(
          "./introspection.service"
        );
        const purpose = String(source.options?.purpose || "").trim();
        if (!purpose) {
          throw new Error("introspection requires source.options.purpose");
        }
        // Dry-run: read-only, persist via the audit (not an IntrospectionRecord),
        // and ignore the live enabled-flag so admins can always preview.
        const result = await introspectionService.run(
          targetUserId,
          { purpose, trigger: "admin" },
          {},
          { persist: false, ignoreEnabled: true }
        );
        return { purpose, result };
      }
      case "drill_down": {
        const { hierarchicalMemoryService } = await import(
          "./hierarchical-memory.service"
        );
        const query = String(source.options?.query || "").trim();
        if (!query) throw new Error("drill_down requires source.options.query");
        const startLevel = source.options?.startLevel as
          | "year"
          | "month"
          | "week"
          | "day"
          | undefined;
        const result = await hierarchicalMemoryService.drillDown(
          targetUserId,
          query,
          { startLevel }
        );
        return { query, startLevel, result };
      }
      case "consolidation": {
        const { memoryConsolidationService } = await import(
          "./memory-consolidation.service"
        );
        if (typeof (memoryConsolidationService as any).previewForUser !== "function") {
          // Phase-defensive: until the consolidation refactor lands, surface a
          // read-only snapshot so the UI can still show buffer counts.
          return {
            notImplemented: true,
            message:
              "Consolidation preview is read-only in this version; the full plan/apply split lands in a follow-up.",
          };
        }
        return (memoryConsolidationService as any).previewForUser(targetUserId);
      }
      default:
        throw new Error(`Unknown operation: ${operation}`);
    }
  }

  /**
   * Apply (or sandbox-stamp) a previewed audit. Live mode dispatches to the
   * service's `apply*` method using the audit's stored preview as the plan,
   * so preview and apply are deterministic relative to each other.
   */
  async apply(
    adminId: string,
    auditId: string,
    mode: ApplyMode["mode"]
  ): Promise<IDryRunAudit> {
    const audit = await DryRunAudit.findById(auditId);
    if (!audit) throw new Error("Audit not found");
    if (audit.status !== "preview") {
      throw new Error(`Audit is ${audit.status}, not preview`);
    }

    if (mode === "sandbox") {
      audit.status = "committed_sandbox";
      audit.committedAt = new Date();
      await audit.save();
      logger.info(
        `Audit ${auditId} stamped sandbox by admin ${adminId} (op=${audit.operation})`
      );
      return audit;
    }

    try {
      const result = await this.applyLiveByOperation(audit);
      audit.status = "committed_live";
      audit.committedAt = new Date();
      audit.appliedResult = result;
      await audit.save();
      logger.info(
        `Audit ${auditId} applied LIVE by admin ${adminId} (op=${audit.operation}) → ${JSON.stringify(result).slice(0, 200)}`
      );
      return audit;
    } catch (err: any) {
      audit.status = "errored";
      audit.errorMessage = err?.message || String(err);
      await audit.save();
      throw err;
    }
  }

  private async applyLiveByOperation(
    audit: IDryRunAudit
  ): Promise<Record<string, any>> {
    const tag = {
      adminAuditId: String(audit._id),
      appliedBy: audit.adminId,
    };
    switch (audit.operation) {
      case "people": {
        const { socialGraphService } = await import("./social-graph.service");
        return socialGraphService.applyPeoplePlan(
          audit.targetUserId,
          audit.preview as any,
          tag
        );
      }
      case "knowledge_graph": {
        const { knowledgeGraphService } = await import(
          "./knowledge-graph.service"
        );
        return knowledgeGraphService.applyExtractionPlan(
          audit.targetUserId,
          audit.preview as any,
          tag
        );
      }
      case "digest_day":
      case "digest_week":
      case "digest_month":
      case "digest_year": {
        const { artifactService } = await import("./artifact.service");
        return artifactService.applyDigestPlan(
          audit.targetUserId,
          audit.preview as any,
          tag
        );
      }
      case "drill_down": {
        // Read-only operation — live apply is a no-op (audit already captures it).
        return { noop: true, reason: "drill_down is read-only" };
      }
      case "introspection": {
        // Read-only operation — preview IS the execution.
        return { noop: true, reason: "introspection is read-only" };
      }
      case "consolidation": {
        const { memoryConsolidationService } = await import(
          "./memory-consolidation.service"
        );
        if (typeof (memoryConsolidationService as any).applyPlan !== "function") {
          throw new Error(
            "Consolidation live-apply is not implemented yet. Use sandbox mode."
          );
        }
        return (memoryConsolidationService as any).applyPlan(
          audit.targetUserId,
          audit.preview,
          tag
        );
      }
      default:
        throw new Error(`Unknown operation: ${audit.operation}`);
    }
  }

  async discard(_adminId: string, auditId: string): Promise<IDryRunAudit> {
    const audit = await DryRunAudit.findById(auditId);
    if (!audit) throw new Error("Audit not found");
    if (audit.status !== "preview") {
      throw new Error(`Audit is ${audit.status}, cannot discard`);
    }
    audit.status = "discarded";
    await audit.save();
    return audit;
  }

  async getAudit(auditId: string): Promise<IDryRunAudit | null> {
    return DryRunAudit.findById(auditId);
  }

  async listAudits(
    filters: {
      adminId?: string;
      targetUserId?: string;
      operation?: DryRunOperation;
      status?: DryRunStatus;
    },
    pagination: { page?: number; limit?: number } = {}
  ): Promise<{
    audits: IDryRunAudit[];
    total: number;
    page: number;
    pages: number;
  }> {
    const query: Record<string, any> = {};
    if (filters.adminId) query.adminId = filters.adminId;
    if (filters.targetUserId) query.targetUserId = filters.targetUserId;
    if (filters.operation) query.operation = filters.operation;
    if (filters.status) query.status = filters.status;

    const page = Math.max(1, pagination.page || 1);
    const limit = Math.min(100, Math.max(1, pagination.limit || 20));

    const [audits, total] = await Promise.all([
      DryRunAudit.find(query)
        .sort({ requestedAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      DryRunAudit.countDocuments(query),
    ]);

    return {
      audits: audits as any,
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    };
  }

  /** Recent sessions for the picker. */
  async listUserSessions(
    userId: string,
    days: number = 30,
    limit: number = 20
  ): Promise<
    Array<{
      _id: string;
      lastActivity: Date;
      createdAt: Date;
      messageCount: number;
    }>
  > {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
    const sessions = await Session.find({
      userId,
      lastActivity: { $gte: since },
      deletedAt: { $exists: false },
    })
      .sort({ lastActivity: -1 })
      .limit(limit)
      .select("_id lastActivity createdAt")
      .lean();

    if (sessions.length === 0) return [];

    const counts = await Message.aggregate([
      {
        $match: {
          userId,
          sessionId: { $in: sessions.map((s) => String(s._id)) },
          isDeleted: { $ne: true },
        },
      },
      { $group: { _id: "$sessionId", count: { $sum: 1 } } },
    ]);
    const countById = new Map(counts.map((c) => [c._id, c.count]));

    return sessions.map((s: any) => ({
      _id: String(s._id),
      lastActivity: s.lastActivity,
      createdAt: s.createdAt,
      messageCount: countById.get(String(s._id)) || 0,
    }));
  }

  /** Messages for the picker (paginated, lean). */
  async listUserMessages(
    userId: string,
    opts: {
      sessionId?: string;
      since?: Date;
      until?: Date;
      limit?: number;
    } = {}
  ): Promise<
    Array<{
      _id: string;
      role: string;
      content: string;
      timestamp: Date;
      sessionId: string;
    }>
  > {
    const query: Record<string, any> = {
      userId,
      isDeleted: { $ne: true },
      role: { $in: ["user", "assistant"] },
    };
    if (opts.sessionId) query.sessionId = opts.sessionId;
    if (opts.since || opts.until) {
      const range: Record<string, Date> = {};
      if (opts.since) range.$gte = opts.since;
      if (opts.until) range.$lte = opts.until;
      query.timestamp = range;
    }
    const messages = await Message.find(query)
      .sort({ timestamp: -1 })
      .limit(Math.min(200, opts.limit || 50))
      .select("_id role content timestamp sessionId")
      .lean();
    return messages.map((m: any) => ({
      _id: String(m._id),
      role: m.role,
      content: m.content,
      timestamp: m.timestamp,
      sessionId: m.sessionId,
    }));
  }

  private guardPreviewSize(preview: Record<string, any>): {
    trimmedPreview: Record<string, any>;
    truncated: boolean;
  } {
    try {
      const json = JSON.stringify(preview);
      if (json.length <= MAX_PREVIEW_BYTES) {
        return { trimmedPreview: preview, truncated: false };
      }
      logger.warn(
        `Preview exceeded ${MAX_PREVIEW_BYTES} bytes (was ${json.length}); truncating`
      );
      // Drop array-typed fields that tend to balloon; keep top-level scalars.
      const trimmed: Record<string, any> = {};
      for (const [k, v] of Object.entries(preview)) {
        trimmed[k] = Array.isArray(v) && v.length > 20 ? v.slice(0, 20) : v;
      }
      return { trimmedPreview: trimmed, truncated: true };
    } catch {
      return { trimmedPreview: preview, truncated: false };
    }
  }
}

export const dryRunService = new DryRunService();
export default dryRunService;
