import { v4 as uuidv4 } from "uuid";
import { loggerFactory } from "../utils/logger.service";
import { modelEnum } from "../constants/models";
import { parseLooseJson } from "../utils/json-repair";
import {
  INTROSPECTION_PLAN_SYSTEM_PROMPT,
  INTROSPECTION_PLAN_RULES,
  INTROSPECTION_SYNTHESIS_SYSTEM_PROMPT,
  INTROSPECTION_SYNTHESIS_RULES,
} from "../constants/prompts";
import IntrospectionRecord, {
  IIntrospectionRecord,
  IIntrospectionQuery,
  IIntrospectionDimensionResult,
  IIntrospectionFinding,
  IntrospectionDimension,
  IntrospectionTrigger,
} from "../models/introspection-record.model";
import {
  IIntrospectionSettings,
  DEFAULT_INTROSPECTION,
} from "../models/app-settings.model";

const logger = loggerFactory.getLogger("IntrospectionService");

const VALID_DIMENSIONS: IntrospectionDimension[] = [
  "memory",
  "concepts",
  "people",
  "places",
  "time",
  "journals",
];

export interface IntrospectionRunInput {
  purpose: string;
  /** Optional extra hints to steer the plan (e.g. a person name in focus). */
  hints?: string;
  trigger?: IntrospectionTrigger;
  sessionId?: string;
}

export interface IntrospectionContext {
  timezone?: string;
  currentHour?: number;
  activeActivityId?: string;
  activeFolderId?: string;
}

export interface IntrospectionResult {
  purpose: string;
  plan: IIntrospectionQuery[];
  dimensions: IIntrospectionDimensionResult[];
  summary: string;
  keyFindings: string[];
  relevantMemoryIds: string[];
  confidence: number;
  recordId?: string;
}

/**
 * Runs a focused, purposeful sweep across the existing memory stores. Three
 * stages: plan (LLM) → execute (existing services, no LLM) → synthesize (LLM).
 *
 * Pure orchestration — every store it queries already exists. The AI demands it
 * via the `introspect_memory` action; the thinking loop auto-triggers it on open
 * questions; admins dry-run it from the dashboard.
 */
class IntrospectionService {
  private logger = logger;

  /** Read live config from AppSettings; fall back to defaults if anything fails. */
  private async getSettings(): Promise<IIntrospectionSettings> {
    try {
      const { adminService } = await import("./admin.service");
      const appSettings = await adminService.getAppSettings();
      return appSettings.introspection || { ...DEFAULT_INTROSPECTION };
    } catch (err) {
      this.logger.warn(
        `Could not load introspection settings, using defaults: ${err}`
      );
      return { ...DEFAULT_INTROSPECTION };
    }
  }

  /** Is introspection enabled at all (master switch)? */
  async isEnabled(): Promise<boolean> {
    const settings = await this.getSettings();
    return settings.enabled !== false;
  }

  async getConfig(): Promise<IIntrospectionSettings> {
    return this.getSettings();
  }

  /**
   * Run an introspection. `persist` defaults to true (stores an
   * IntrospectionRecord); admin dry-runs pass false and store via the audit.
   */
  async run(
    userId: string,
    input: IntrospectionRunInput,
    ctx: IntrospectionContext = {},
    options: { persist?: boolean; ignoreEnabled?: boolean } = {}
  ): Promise<IntrospectionResult> {
    const persist = options.persist !== false;
    const purpose = (input.purpose || "").trim();
    const trigger: IntrospectionTrigger = input.trigger || "ai";

    if (!purpose) {
      throw new Error("Introspection requires a purpose.");
    }

    const settings = await this.getSettings();
    if (settings.enabled === false && !options.ignoreEnabled) {
      this.logger.info(
        `Introspection disabled by admin settings; skipping run for user ${userId}`
      );
      return {
        purpose,
        plan: [],
        dimensions: [],
        summary: "",
        keyFindings: [],
        relevantMemoryIds: [],
        confidence: 0,
      };
    }

    this.logger.info(
      `Introspection (${trigger}) for user ${userId}: "${purpose.substring(0, 120)}"`
    );

    try {
      // Stage 1 — plan
      const plan = await this.planQueries(userId, purpose, input.hints, settings);

      // Stage 2 — execute (parallel, fault-tolerant)
      const dimensions = await this.executePlan(userId, plan, ctx, settings);

      // Stage 3 — synthesize
      const synthesis = await this.synthesize(
        userId,
        purpose,
        dimensions,
        input.sessionId
      );

      const relevantMemoryIds = this.collectRelevantIds(
        dimensions,
        synthesis.relevantIds
      );

      const result: IntrospectionResult = {
        purpose,
        plan,
        dimensions,
        summary: synthesis.summary,
        keyFindings: synthesis.keyFindings,
        relevantMemoryIds,
        confidence: synthesis.confidence,
      };

      if (persist) {
        const record = await this.persistRecord(
          userId,
          input,
          trigger,
          result
        );
        result.recordId = record?._id
          ? String(record._id)
          : undefined;
      }

      return result;
    } catch (error: any) {
      this.logger.error(`Introspection failed for user ${userId}: ${error}`);
      if (persist) {
        await this.persistErrorRecord(userId, input, trigger, error).catch(
          (): void => undefined
        );
      }
      throw error;
    }
  }

  // ── Stage 1: plan ────────────────────────────────────────────────────────

  private async planQueries(
    userId: string,
    purpose: string,
    hints: string | undefined,
    settings: IIntrospectionSettings
  ): Promise<IIntrospectionQuery[]> {
    const { aiService } = await import("./ai.service");

    const prompt = `PURPOSE:\n"${purpose}"\n${
      hints ? `\nHINTS:\n${hints}\n` : ""
    }\n${INTROSPECTION_PLAN_RULES}`;

    let queries: IIntrospectionQuery[] = [];
    try {
      const response = await aiService.generateAuxiliaryResponse(
        prompt,
        { model: modelEnum.gemma3o4b, max_tokens: 400, temperature: 0.4 },
        INTROSPECTION_PLAN_SYSTEM_PROMPT,
        userId,
        {
          family: "thinking",
          feature: "introspection-plan",
          userId,
          sourceService: "IntrospectionService",
        }
      );
      const parsed = parseLooseJson(response.text);
      queries = this.normalizePlan(parsed?.queries);
    } catch (err) {
      this.logger.warn(`Introspection planning failed, using fallback: ${err}`);
    }

    if (queries.length === 0) {
      // Fallback: a single broad memory query always works.
      queries = [{ dimension: "memory", query: purpose }];
    }

    const max = Math.max(1, settings.maxSubQueries || DEFAULT_INTROSPECTION.maxSubQueries);
    return queries.slice(0, max);
  }

  private normalizePlan(raw: any): IIntrospectionQuery[] {
    if (!Array.isArray(raw)) return [];
    const out: IIntrospectionQuery[] = [];
    for (const q of raw) {
      if (!q || typeof q !== "object") continue;
      const dimension = String(q.dimension || "").toLowerCase();
      if (!VALID_DIMENSIONS.includes(dimension as IntrospectionDimension)) {
        continue;
      }
      const entry: IIntrospectionQuery = {
        dimension: dimension as IntrospectionDimension,
      };
      if (typeof q.query === "string" && q.query.trim()) {
        entry.query = q.query.trim();
      }
      if (q.startDate) {
        const d = new Date(q.startDate);
        if (!isNaN(d.getTime())) entry.startDate = d;
      }
      if (q.endDate) {
        const d = new Date(q.endDate);
        if (!isNaN(d.getTime())) entry.endDate = d;
      }
      // time queries need a range; everything else needs a query string.
      if (entry.dimension === "time") {
        if (entry.startDate || entry.endDate) out.push(entry);
      } else if (entry.query) {
        out.push(entry);
      }
    }
    return out;
  }

  // ── Stage 2: execute ─────────────────────────────────────────────────────

  private async executePlan(
    userId: string,
    plan: IIntrospectionQuery[],
    ctx: IntrospectionContext,
    settings: IIntrospectionSettings
  ): Promise<IIntrospectionDimensionResult[]> {
    const limit = Math.max(
      1,
      settings.perDimensionLimit || DEFAULT_INTROSPECTION.perDimensionLimit
    );

    const settled = await Promise.allSettled(
      plan.map((q) => this.executeQuery(userId, q, ctx, limit))
    );

    return settled.map((res, i) => {
      const q = plan[i];
      if (res.status === "fulfilled") {
        return res.value;
      }
      this.logger.warn(
        `Introspection dimension "${q.dimension}" failed: ${res.reason}`
      );
      return {
        dimension: q.dimension,
        query: q.query,
        count: 0,
        items: [],
        error: String(res.reason?.message || res.reason),
      };
    });
  }

  private async executeQuery(
    userId: string,
    q: IIntrospectionQuery,
    ctx: IntrospectionContext,
    limit: number
  ): Promise<IIntrospectionDimensionResult> {
    let items: IIntrospectionFinding[] = [];
    switch (q.dimension) {
      case "memory":
        items = await this.queryMemory(userId, q.query || "", ctx, limit);
        break;
      case "concepts":
        items = await this.queryConcepts(userId, q.query || "", limit);
        break;
      case "people":
        items = await this.queryPeople(userId, q.query || "", limit);
        break;
      case "places":
        items = await this.queryPlaces(userId, q.query || "", limit);
        break;
      case "time":
        items = await this.queryTime(userId, q.startDate, q.endDate, limit);
        break;
      case "journals":
        items = await this.queryJournals(userId, q.query || "", limit);
        break;
    }
    return {
      dimension: q.dimension,
      query: q.query,
      count: items.length,
      items,
    };
  }

  private async queryMemory(
    userId: string,
    query: string,
    ctx: IntrospectionContext,
    limit: number
  ): Promise<IIntrospectionFinding[]> {
    const { memoryRetrievalService } = await import(
      "./memory-retrieval.service"
    );
    const results = await memoryRetrievalService.retrieve(
      userId,
      query,
      {
        currentHour: ctx.currentHour,
        timezone: ctx.timezone,
        activeActivityId: ctx.activeActivityId,
        activeFolderId: ctx.activeFolderId,
      },
      { limit }
    );
    return results.map((r) => ({
      id: r.memory?._id ? String(r.memory._id) : undefined,
      text: r.memory?.text || "",
      score: r.score,
      meta: {
        cognitiveType: (r.memory as any)?.cognitiveType,
        importance: r.memory?.importance,
      },
    }));
  }

  private async queryConcepts(
    userId: string,
    query: string,
    limit: number
  ): Promise<IIntrospectionFinding[]> {
    const { knowledgeGraphService } = await import("./knowledge-graph.service");
    const { KnowledgeNodeType } = await import("../models/knowledge-node.model");

    const found = new Map<string, IIntrospectionFinding>();

    // Exact-ish label resolution first (cheap, precise).
    for (const type of [
      KnowledgeNodeType.CONCEPT,
      KnowledgeNodeType.TOPIC,
      KnowledgeNodeType.IDEA,
    ]) {
      const node = await knowledgeGraphService.resolveNodeByLabel(
        userId,
        query,
        type
      );
      if (node) {
        const id = String((node as any)._id);
        if (!found.has(id)) {
          found.set(id, this.nodeToFinding(node));
        }
      }
    }

    // Then fuzzy-rank the top concept/topic/idea nodes by token overlap.
    const queryTokens = this.tokens(query);
    for (const type of [
      KnowledgeNodeType.CONCEPT,
      KnowledgeNodeType.TOPIC,
      KnowledgeNodeType.IDEA,
    ]) {
      const { nodes } = await knowledgeGraphService.getGraph(userId, {
        type,
        limit: 200,
      });
      for (const node of nodes) {
        const id = String((node as any)._id);
        if (found.has(id)) continue;
        const overlap = this.overlapScore(
          queryTokens,
          `${node.label} ${node.description || ""} ${(node.tags || []).join(" ")}`
        );
        if (overlap > 0) {
          found.set(id, { ...this.nodeToFinding(node), score: overlap });
        }
      }
    }

    return Array.from(found.values())
      .sort((a, b) => (b.score || 0) - (a.score || 0))
      .slice(0, limit);
  }

  private async queryPeople(
    userId: string,
    query: string,
    limit: number
  ): Promise<IIntrospectionFinding[]> {
    const { socialGraphService } = await import("./social-graph.service");
    const queryLower = query.toLowerCase().trim();
    const queryTokens = this.tokens(query);

    const people = await socialGraphService.getUserSocialGraph(userId);
    const matches: IIntrospectionFinding[] = [];

    for (const p of people as any[]) {
      const name = String(p.name || "");
      const aliases: string[] = Array.isArray(p.aliases) ? p.aliases : [];
      const nameLower = name.toLowerCase();
      const aliasHit = aliases.some((a) =>
        String(a).toLowerCase().includes(queryLower)
      );
      const nameHit =
        nameLower.includes(queryLower) || queryLower.includes(nameLower);
      const tokenHit =
        this.overlapScore(queryTokens, `${name} ${aliases.join(" ")}`) > 0;

      if (nameHit || aliasHit || tokenHit) {
        const facts = Array.isArray(p.keyFacts) ? p.keyFacts.slice(0, 4) : [];
        matches.push({
          id: String(p._id),
          text: `${name} (${p.relationship || "unknown"}, ${
            p.sentiment || "neutral"
          })${facts.length ? `: ${facts.join("; ")}` : ""}`,
          score: nameHit ? 1 : aliasHit ? 0.8 : 0.5,
          meta: {
            relationship: p.relationship,
            sentiment: p.sentiment,
            mentionCount: p.mentionCount,
          },
        });
      }
    }

    return matches
      .sort((a, b) => (b.score || 0) - (a.score || 0))
      .slice(0, limit);
  }

  private async queryPlaces(
    userId: string,
    query: string,
    limit: number
  ): Promise<IIntrospectionFinding[]> {
    // No "place" node type exists — places live on episodic memories.
    const { MemoryV2 } = await import("../models/memory-v2.model");
    const safe = this.escapeRegex(query);
    const docs = await MemoryV2.find({
      userId,
      isDeleted: { $ne: true },
      "episodicContext.where": { $regex: safe, $options: "i" },
    })
      .sort({ importance: -1, createdAt: -1 })
      .limit(limit)
      .lean();

    return (docs as any[]).map((m) => ({
      id: String(m._id),
      text: m.text || m.episodicContext?.what || "",
      score: (m.importance || 5) / 10,
      meta: {
        where: m.episodicContext?.where,
        when: m.episodicContext?.when,
      },
    }));
  }

  private async queryTime(
    userId: string,
    startDate: Date | undefined,
    endDate: Date | undefined,
    limit: number
  ): Promise<IIntrospectionFinding[]> {
    const { MemoryV2 } = await import("../models/memory-v2.model");
    const range: Record<string, Date> = {};
    if (startDate) range.$gte = startDate;
    if (endDate) range.$lte = endDate;

    const dateClause = Object.keys(range).length ? range : undefined;
    const query: Record<string, any> = {
      userId,
      isDeleted: { $ne: true },
    };
    if (dateClause) {
      // Match either the episodic event time or the creation time.
      query.$or = [
        { "episodicContext.when": dateClause },
        { createdAt: dateClause },
      ];
    }

    const docs = await MemoryV2.find(query)
      .sort({ importance: -1, createdAt: -1 })
      .limit(limit)
      .lean();

    return (docs as any[]).map((m) => ({
      id: String(m._id),
      text: m.text || m.episodicContext?.what || "",
      score: (m.importance || 5) / 10,
      meta: {
        when: m.episodicContext?.when || m.createdAt,
      },
    }));
  }

  private async queryJournals(
    userId: string,
    query: string,
    limit: number
  ): Promise<IIntrospectionFinding[]> {
    const { artifactService } = await import("./artifact.service");
    const artifacts = await artifactService.searchArtifactsSemantic(
      userId,
      query,
      limit
    );
    return (artifacts as any[]).map((a) => ({
      id: String(a._id),
      text: `${a.title ? a.title + ": " : ""}${a.summary || a.content || ""}`.substring(
        0,
        500
      ),
      meta: { type: a.type, mood: a.mood, createdAt: a.createdAt },
    }));
  }

  // ── Stage 3: synthesize ──────────────────────────────────────────────────

  private async synthesize(
    userId: string,
    purpose: string,
    dimensions: IIntrospectionDimensionResult[],
    sessionId?: string
  ): Promise<{
    summary: string;
    keyFindings: string[];
    relevantIds: string[];
    confidence: number;
  }> {
    const totalFindings = dimensions.reduce((n, d) => n + d.count, 0);
    if (totalFindings === 0) {
      return {
        summary: `I looked through my memory about "${purpose}" but didn't find anything concrete yet.`,
        keyFindings: [],
        relevantIds: [],
        confidence: 0,
      };
    }

    const { aiService } = await import("./ai.service");

    const findingsBlock = dimensions
      .filter((d) => d.items.length > 0)
      .map((d) => {
        const lines = d.items
          .map(
            (it, i) =>
              `  [${d.dimension}:${it.id || i}] ${it.text}`.substring(0, 400)
          )
          .join("\n");
        return `${d.dimension.toUpperCase()}${
          d.query ? ` (query: ${d.query})` : ""
        }:\n${lines}`;
      })
      .join("\n\n");

    const prompt = `PURPOSE:\n"${purpose}"\n\nFINDINGS:\n${findingsBlock.substring(
      0,
      6000
    )}\n\n${INTROSPECTION_SYNTHESIS_RULES}`;

    try {
      const response = await aiService.generateAuxiliaryResponse(
        prompt,
        { model: modelEnum.gemma3o4b, max_tokens: 500, temperature: 0.5 },
        INTROSPECTION_SYNTHESIS_SYSTEM_PROMPT,
        userId,
        {
          family: "thinking",
          feature: "introspection-synthesis",
          userId,
          sessionId,
          sourceService: "IntrospectionService",
        }
      );
      const parsed = parseLooseJson(response.text) || {};
      return {
        summary:
          typeof parsed.summary === "string" && parsed.summary.trim()
            ? parsed.summary.trim()
            : `I found ${totalFindings} memories related to "${purpose}".`,
        keyFindings: Array.isArray(parsed.keyFindings)
          ? parsed.keyFindings.filter((x: any) => typeof x === "string")
          : [],
        relevantIds: Array.isArray(parsed.relevantIds)
          ? parsed.relevantIds.map((x: any) => String(x))
          : [],
        confidence:
          typeof parsed.confidence === "number"
            ? Math.max(0, Math.min(1, parsed.confidence))
            : 0.5,
      };
    } catch (err) {
      this.logger.warn(`Introspection synthesis failed: ${err}`);
      return {
        summary: `I found ${totalFindings} memories related to "${purpose}", but couldn't fully summarize them.`,
        keyFindings: [],
        relevantIds: [],
        confidence: 0.3,
      };
    }
  }

  // ── Persistence ──────────────────────────────────────────────────────────

  private async persistRecord(
    userId: string,
    input: IntrospectionRunInput,
    trigger: IntrospectionTrigger,
    result: IntrospectionResult
  ): Promise<IIntrospectionRecord | null> {
    try {
      const record = await IntrospectionRecord.create({
        userId,
        sessionId: input.sessionId,
        trigger,
        purpose: result.purpose,
        plan: result.plan,
        dimensions: result.dimensions,
        summary: result.summary,
        keyFindings: result.keyFindings,
        relevantMemoryIds: result.relevantMemoryIds,
        confidence: result.confidence,
        status: "completed",
        metadata: { hints: input.hints },
      });
      return record;
    } catch (err) {
      this.logger.error(`Failed to persist introspection record: ${err}`);
      return null;
    }
  }

  private async persistErrorRecord(
    userId: string,
    input: IntrospectionRunInput,
    trigger: IntrospectionTrigger,
    error: any
  ): Promise<void> {
    await IntrospectionRecord.create({
      userId,
      sessionId: input.sessionId,
      trigger,
      purpose: input.purpose,
      plan: [],
      dimensions: [],
      summary: "",
      keyFindings: [],
      relevantMemoryIds: [],
      confidence: 0,
      status: "errored",
      errorMessage: String(error?.message || error),
    });
  }

  // ── Helpers ──────────────────────────────────────────────────────────────

  private nodeToFinding(node: any): IIntrospectionFinding {
    return {
      id: String(node._id),
      text: `${node.label}${node.description ? `: ${node.description}` : ""}`,
      score: Math.min(1, (node.mentionCount || 1) / 10),
      meta: { type: node.type, mentionCount: node.mentionCount },
    };
  }

  private collectRelevantIds(
    dimensions: IIntrospectionDimensionResult[],
    synthesisIds: string[]
  ): string[] {
    // Prefer ids the synthesis called out; otherwise top memory ids.
    const memoryIds = dimensions
      .filter((d) => d.dimension === "memory" || d.dimension === "time" || d.dimension === "places")
      .flatMap((d) => d.items.map((it) => it.id))
      .filter((id): id is string => !!id);

    const fromSynthesis = synthesisIds
      .map((raw) => {
        // synthesis ids may be prefixed like "memory:abc" — strip the prefix.
        const idx = raw.indexOf(":");
        return idx >= 0 ? raw.slice(idx + 1) : raw;
      })
      .filter((id) => memoryIds.includes(id));

    const merged = Array.from(new Set([...fromSynthesis, ...memoryIds]));
    return merged.slice(0, 20);
  }

  private tokens(text: string): Set<string> {
    return new Set(
      (text || "")
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, " ")
        .split(/\s+/)
        .filter((t) => t.length > 2)
    );
  }

  private overlapScore(queryTokens: Set<string>, text: string): number {
    if (queryTokens.size === 0) return 0;
    const textTokens = this.tokens(text);
    let hits = 0;
    for (const t of queryTokens) {
      if (textTokens.has(t)) hits++;
    }
    return hits / queryTokens.size;
  }

  private escapeRegex(input: string): string {
    return (input || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
}

export const introspectionService = new IntrospectionService();
export default introspectionService;
