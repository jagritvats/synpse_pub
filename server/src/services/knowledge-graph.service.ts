import {
  KnowledgeNode,
  IKnowledgeNode,
  KnowledgeNodeType,
  ISourceRef,
} from "../models/knowledge-node.model";
import { KnowledgeEdge } from "../models/knowledge-edge.model";
import { mongoVectorDbService, VectorSearchResult } from "./mongo-vector-db.service";
import { aiService } from "./ai.service";
import { modelEnum } from "../constants/models";
import { loggerFactory } from "../utils/logger.service";
import {
  KNOWLEDGE_GRAPH_EXTRACTION_PROMPT,
  KNOWLEDGE_GRAPH_EXTRACTION_SYSTEM_PROMPT,
} from "../constants/prompts";

const logger = loggerFactory.getLogger("KnowledgeGraphService");

const VECTOR_TYPE = "knowledge_node";
const MAX_SOURCE_REFS = 20;

function normalizeLabel(label: string): string {
  return label.trim().toLowerCase();
}

/** Node types the LLM is allowed to extract (people are projected, not extracted). */
const EXTRACTABLE_TYPES = new Set<string>([
  KnowledgeNodeType.CONCEPT,
  KnowledgeNodeType.IDEA,
  KnowledgeNodeType.TOPIC,
]);

/** Dry-run plan returned by `previewExtraction`. */
export interface KnowledgeGraphExtractionPlan {
  conversationContext: string;
  peopleHints: string[];
  llmRawResponse: string;
  parsedNodes: Array<{
    label: string;
    type: KnowledgeNodeType;
    description: string;
    tags: string[];
  }>;
  parsedEdges: Array<{
    source: string;
    target: string;
    description: string;
    tags: string[];
  }>;
  perNode: Array<{
    incoming: {
      label: string;
      type: KnowledgeNodeType;
      description: string;
      tags: string[];
    };
    existing: null | {
      _id: string;
      label: string;
      description: string;
      tags: string[];
      mentionCount: number;
    };
    plannedAction: "create" | "update";
    diff: {
      mentionCount: { from: number; to: number };
      addedTags: string[];
      descriptionChange?: { from: string; to: string };
    };
    semanticNeighbors: Array<{ nodeId?: string; label: string; score: number }>;
  }>;
  perEdge: Array<{
    incoming: {
      source: string;
      target: string;
      description: string;
      tags: string[];
    };
    source: {
      label: string;
      existingNodeId?: string;
      resolution: "exists" | "will_create_from_extracted_node" | "unresolved";
    };
    target: {
      label: string;
      existingNodeId?: string;
      resolution: "exists" | "will_create_from_extracted_node" | "unresolved";
    };
    existingEdgeId?: string;
    plannedAction: "create" | "strengthen" | "skip";
  }>;
  sourceRef?: ISourceRef;
}

export interface UpsertNodeInput {
  type: KnowledgeNodeType;
  label: string;
  description?: string;
  tags?: string[];
  sourceRef?: ISourceRef;
  socialGraphEntryId?: string;
  artifactId?: string;
}

class KnowledgeGraphService {
  /**
   * Create or update a node, deduplicated by (userId, normalizedLabel, type).
   * Bumps mentionCount, merges tags/sourceRefs, keeps the longer description,
   * and (re)indexes the node into the vector store for drill-down search.
   */
  async upsertNode(
    userId: string,
    input: UpsertNodeInput,
    tag?: { adminAuditId: string; appliedBy: string }
  ): Promise<IKnowledgeNode | null> {
    const label = input.label?.trim();
    if (!label || label.length < 2) return null;

    const normalizedLabel = normalizeLabel(label);
    const now = new Date();

    let node = await KnowledgeNode.findOne({
      userId,
      normalizedLabel,
      type: input.type,
    }).exec();

    let descriptionChanged = false;
    let isNew = false;

    if (node) {
      node.mentionCount += 1;
      node.lastSeen = now;

      // Keep the more informative description.
      if (
        input.description &&
        input.description.trim().length > (node.description || "").length
      ) {
        node.description = input.description.trim();
        descriptionChanged = true;
      }

      if (input.tags?.length) {
        const seen = new Set(node.tags.map((t) => t.toLowerCase()));
        for (const tag of input.tags) {
          const t = tag.trim();
          if (t && !seen.has(t.toLowerCase())) {
            node.tags.push(t);
            seen.add(t.toLowerCase());
          }
        }
      }

      if (input.sourceRef) this._addSourceRef(node, input.sourceRef);
      if (input.socialGraphEntryId) node.socialGraphEntryId = input.socialGraphEntryId;
      if (input.artifactId) node.artifactId = input.artifactId;
    } else {
      isNew = true;
      node = new KnowledgeNode({
        userId,
        type: input.type,
        label,
        normalizedLabel,
        description: input.description?.trim() || "",
        tags: (input.tags || []).map((t) => t.trim()).filter(Boolean),
        firstSeen: now,
        lastSeen: now,
        socialGraphEntryId: input.socialGraphEntryId,
        artifactId: input.artifactId,
        sourceRefs: input.sourceRef ? [input.sourceRef] : [],
      });
    }

    if (tag) {
      node.metadata = {
        ...(node.metadata || {}),
        adminAuditId: tag.adminAuditId,
        appliedBy: tag.appliedBy,
      };
    }

    try {
      await node.save();
    } catch (err: any) {
      // Concurrent insert lost the race — retry as an update.
      if (err?.code === 11000 && isNew) {
        return this.upsertNode(userId, input, tag);
      }
      throw err;
    }

    // Index into the vector store on first creation or when text changed.
    if (isNew || descriptionChanged) {
      this._indexNode(node).catch((e) =>
        logger.debug(`Vector index for node ${node!._id} failed: ${e}`)
      );
    }

    return node;
  }

  /** Resolve a node by its label (case-insensitive), optionally preferring a type. */
  async resolveNodeByLabel(
    userId: string,
    label: string,
    preferType?: KnowledgeNodeType
  ): Promise<IKnowledgeNode | null> {
    const normalizedLabel = normalizeLabel(label || "");
    if (!normalizedLabel) return null;

    if (preferType) {
      const preferred = await KnowledgeNode.findOne({
        userId,
        normalizedLabel,
        type: preferType,
      }).exec();
      if (preferred) return preferred;
    }

    return KnowledgeNode.findOne({ userId, normalizedLabel })
      .sort({ mentionCount: -1 })
      .exec();
  }

  /** Fetch the graph (nodes + the edges among them) for a user. */
  async getGraph(
    userId: string,
    opts: { type?: KnowledgeNodeType; includeHidden?: boolean; limit?: number } = {}
  ): Promise<{ nodes: IKnowledgeNode[]; edges: any[] }> {
    const query: any = { userId };
    if (opts.type) query.type = opts.type;
    if (!opts.includeHidden) query.isHidden = false;

    const nodes = await KnowledgeNode.find(query)
      .sort({ mentionCount: -1 })
      .limit(opts.limit || 500)
      .lean()
      .exec();

    if (nodes.length === 0) return { nodes: [], edges: [] };

    const nodeIds = new Set(nodes.map((n) => (n as any)._id.toString()));
    const edges = await KnowledgeEdge.find({ userId })
      .lean()
      .exec();

    // Only edges whose endpoints are both in the returned node set.
    const visibleEdges = edges.filter(
      (e: any) => nodeIds.has(e.sourceNodeId) && nodeIds.has(e.targetNodeId)
    );

    return { nodes: nodes as any, edges: visibleEdges };
  }

  async getNode(userId: string, nodeId: string): Promise<IKnowledgeNode | null> {
    return KnowledgeNode.findOne({ _id: nodeId, userId }).exec();
  }

  /** User correction of a node (label/description/tags). Re-indexes if text changed. */
  async updateNode(
    userId: string,
    nodeId: string,
    updates: { label?: string; description?: string; tags?: string[] }
  ): Promise<IKnowledgeNode | null> {
    const node = await KnowledgeNode.findOne({ _id: nodeId, userId }).exec();
    if (!node) return null;

    let textChanged = false;
    if (updates.label && updates.label.trim()) {
      node.label = updates.label.trim();
      node.normalizedLabel = normalizeLabel(updates.label);
      textChanged = true;
    }
    if (updates.description !== undefined) {
      node.description = updates.description.trim();
      textChanged = true;
    }
    if (updates.tags) {
      node.tags = updates.tags.map((t) => t.trim()).filter(Boolean);
    }

    try {
      await node.save();
    } catch (err: any) {
      if (err?.code === 11000) {
        // Renamed onto an existing (label,type) — reject the rename silently.
        return null;
      }
      throw err;
    }

    if (textChanged) {
      this._indexNode(node).catch((e) =>
        logger.debug(`Vector re-index for node ${node._id} failed: ${e}`)
      );
    }
    return node;
  }

  async hideNode(userId: string, nodeId: string): Promise<boolean> {
    const result = await KnowledgeNode.updateOne(
      { _id: nodeId, userId },
      { $set: { isHidden: true } }
    ).exec();
    return result.modifiedCount > 0;
  }

  /**
   * Project a person from the social graph into a PERSON node. Idempotent,
   * no LLM. Called (lazily, best-effort) from SocialGraphService.upsertPerson
   * so the graph stays in sync without the social tab depending on this service.
   */
  async projectPersonNode(
    userId: string,
    entry: {
      _id: any;
      name: string;
      relationship?: string;
      aiSummary?: string;
      mentionCount?: number;
    }
  ): Promise<IKnowledgeNode | null> {
    if (!entry?.name) return null;
    const node = await this.upsertNode(userId, {
      type: KnowledgeNodeType.PERSON,
      label: entry.name,
      description: entry.aiSummary || "",
      tags: entry.relationship && entry.relationship !== "other"
        ? [entry.relationship]
        : [],
      socialGraphEntryId: entry._id?.toString(),
    });
    return node;
  }

  /**
   * Extract concepts/ideas/topics and the relationships among them (and to
   * known people) from recent conversation, in a single auxiliary LLM call.
   * Fire-and-forget; never throws into the caller.
   */
  /**
   * Thin wrapper that runs preview + apply. Existing hot-path callers (the
   * thinking loop) stay unchanged.
   */
  async extractGraphFromText(
    userId: string,
    userInput: string,
    recentMessages: Array<{ role: string; content: string }> = [],
    opts: { peopleHints?: Array<{ name: string }>; sourceRef?: ISourceRef } = {}
  ): Promise<void> {
    try {
      const plan = await this.previewExtraction(
        userId,
        userInput,
        recentMessages,
        opts
      );
      if (!plan.parsedNodes.length && !plan.parsedEdges.length) return;
      await this.applyExtractionPlan(userId, plan);
    } catch (error) {
      logger.warn(`Knowledge graph extraction failed for user ${userId}: ${error}`);
    }
  }

  /**
   * Run the LLM extraction and compute the diff against the existing graph
   * WITHOUT writing. Used by the admin dry-run tool. Includes semantic-neighbor
   * lookups so admins can spot near-duplicate concept labels before applying.
   */
  async previewExtraction(
    userId: string,
    userInput: string,
    recentMessages: Array<{ role: string; content: string }> = [],
    opts: { peopleHints?: Array<{ name: string }>; sourceRef?: ISourceRef } = {}
  ): Promise<KnowledgeGraphExtractionPlan> {
    const conversationContext = recentMessages
      .slice(-6)
      .map((m) => `${m.role}: ${m.content}`)
      .join("\n");

    const peopleHints = (opts.peopleHints || [])
      .map((p) => p.name)
      .filter(Boolean)
      .slice(0, 15);
    const peopleList = peopleHints.join(", ");

    const prompt = `${KNOWLEDGE_GRAPH_EXTRACTION_PROMPT}

Known people (use these exact names when an edge connects to a person): ${peopleList || "none"}

Recent conversation:
${conversationContext}

Latest message from user:
${userInput}

JSON object:`;

    const response = await aiService.generateAuxiliaryResponse(
      prompt,
      { model: modelEnum.gemma3o4b, temperature: 0.3, max_tokens: 700 },
      KNOWLEDGE_GRAPH_EXTRACTION_SYSTEM_PROMPT,
      userId,
      {
        family: "auxiliary",
        feature: "knowledge-graph",
        userId,
        sourceService: "KnowledgeGraphService",
      }
    );

    const llmRawResponse = response?.text || "";

    let parsed: {
      nodes?: Array<{
        label: string;
        type: string;
        description?: string;
        tags?: string[];
      }>;
      edges?: Array<{
        source: string;
        target: string;
        description?: string;
        tags?: string[];
      }>;
    } = {};
    try {
      const jsonMatch = llmRawResponse.match(/\{[\s\S]*\}/);
      if (jsonMatch) parsed = JSON.parse(jsonMatch[0]);
    } catch {
      logger.debug("Failed to parse knowledge graph extraction JSON");
    }

    const parsedNodes = (Array.isArray(parsed.nodes) ? parsed.nodes : [])
      .filter((n) => n?.label && typeof n.label === "string")
      .map((n) => {
        const type = this._validateNodeType(n.type);
        return {
          label: String(n.label).trim(),
          type,
          description: typeof n.description === "string" ? n.description : "",
          tags: Array.isArray(n.tags)
            ? n.tags.filter((t) => typeof t === "string").slice(0, 5)
            : [],
        };
      })
      .filter((n) => n.type !== null) as Array<{
      label: string;
      type: KnowledgeNodeType;
      description: string;
      tags: string[];
    }>;

    const parsedEdges = (Array.isArray(parsed.edges) ? parsed.edges : [])
      .filter((e) => e?.source && e?.target && e?.description)
      .map((e) => ({
        source: String(e.source).trim(),
        target: String(e.target).trim(),
        description: String(e.description).trim(),
        tags: Array.isArray(e.tags)
          ? e.tags.filter((t) => typeof t === "string").slice(0, 5)
          : [],
      }));

    // Per-node existing lookup + diff + semantic neighbors.
    const perNode = await Promise.all(
      parsedNodes.map(async (n): Promise<KnowledgeGraphExtractionPlan["perNode"][number]> => {
        const normalizedLabel = normalizeLabel(n.label);
        const existingRaw = await KnowledgeNode.findOne({
          userId,
          normalizedLabel,
          type: n.type,
        })
          .lean()
          .exec();
        const existing = existingRaw as any;

        // Top vector neighbors — surfaces near-duplicates the model invented.
        const neighbors = await mongoVectorDbService
          .searchSimilar(userId, n.label, VECTOR_TYPE, 5)
          .catch((): VectorSearchResult[] => []);
        const semanticNeighbors = neighbors.map((r) => ({
          nodeId: r.document.sourceId,
          label: (r.document.metadata as any)?.label || r.document.text.split("\n")[0],
          score: r.score,
        }));

        if (!existing) {
          return {
            incoming: n,
            existing: null,
            plannedAction: "create" as const,
            diff: {
              mentionCount: { from: 0, to: 1 },
              addedTags: n.tags,
              descriptionChange: n.description
                ? { from: "", to: n.description }
                : undefined,
            },
            semanticNeighbors,
          };
        }
        const existingTagSet = new Set<string>(
          (existing.tags || []).map((t: string) => t.toLowerCase())
        );
        const addedTags = n.tags.filter(
          (t) => !existingTagSet.has(t.toLowerCase())
        );
        const descriptionChanged =
          n.description &&
          n.description.trim().length > (existing.description || "").length;
        return {
          incoming: n,
          existing: {
            _id: String(existing._id),
            label: existing.label,
            description: existing.description,
            tags: existing.tags || [],
            mentionCount: existing.mentionCount || 0,
          },
          plannedAction: "update" as const,
          diff: {
            mentionCount: {
              from: existing.mentionCount || 0,
              to: (existing.mentionCount || 0) + 1,
            },
            addedTags,
            descriptionChange: descriptionChanged
              ? { from: existing.description || "", to: n.description }
              : undefined,
          },
          semanticNeighbors,
        };
      })
    );

    // Per-edge resolution: check whether each endpoint already exists.
    const perEdge = await Promise.all(
      parsedEdges.map(async (e): Promise<KnowledgeGraphExtractionPlan["perEdge"][number]> => {
        const src = await this.resolveNodeByLabel(userId, e.source);
        const tgt = await this.resolveNodeByLabel(userId, e.target);
        const srcWillBeCreated = !src && parsedNodes.some(
          (pn) => normalizeLabel(pn.label) === normalizeLabel(e.source)
        );
        const tgtWillBeCreated = !tgt && parsedNodes.some(
          (pn) => normalizeLabel(pn.label) === normalizeLabel(e.target)
        );
        let existingEdge: any = null;
        if (src && tgt) {
          existingEdge = await KnowledgeEdge.findOne({
            userId,
            sourceNodeId: String(src._id),
            targetNodeId: String(tgt._id),
          })
            .lean()
            .exec();
        }
        let plannedAction: "create" | "strengthen" | "skip" = "skip";
        if ((src || srcWillBeCreated) && (tgt || tgtWillBeCreated)) {
          plannedAction = existingEdge ? "strengthen" : "create";
        }
        return {
          incoming: e,
          source: {
            label: e.source,
            existingNodeId: src ? String(src._id) : undefined,
            resolution: src
              ? "exists"
              : srcWillBeCreated
              ? "will_create_from_extracted_node"
              : "unresolved",
          },
          target: {
            label: e.target,
            existingNodeId: tgt ? String(tgt._id) : undefined,
            resolution: tgt
              ? "exists"
              : tgtWillBeCreated
              ? "will_create_from_extracted_node"
              : "unresolved",
          },
          existingEdgeId: existingEdge ? String(existingEdge._id) : undefined,
          plannedAction,
        };
      })
    );

    return {
      conversationContext,
      peopleHints,
      llmRawResponse,
      parsedNodes,
      parsedEdges,
      perNode,
      perEdge,
      sourceRef: opts.sourceRef,
    };
  }

  /**
   * Apply a plan: upsert nodes then create/strengthen edges. Used by the live
   * wrapper and the admin "Apply live" path; `tag` carries audit metadata.
   */
  async applyExtractionPlan(
    userId: string,
    plan: KnowledgeGraphExtractionPlan,
    tag?: { adminAuditId: string; appliedBy: string }
  ): Promise<{ upsertedNodes: string[]; processedEdges: number }> {
    const upsertedNodes: string[] = [];
    for (const n of plan.parsedNodes || []) {
      const node = await this.upsertNode(
        userId,
        {
          type: n.type,
          label: n.label,
          description: n.description,
          tags: n.tags,
          sourceRef: plan.sourceRef,
        },
        tag
      );
      if (node?._id) upsertedNodes.push(String(node._id));
    }

    let processedEdges = 0;
    for (const e of plan.parsedEdges || []) {
      const src = await this.resolveNodeByLabel(userId, e.source);
      const tgt = await this.resolveNodeByLabel(userId, e.target);
      if (!src || !tgt || String(src._id) === String(tgt._id)) continue;
      await KnowledgeEdge.createOrStrengthen(
        userId,
        String(src._id),
        String(tgt._id),
        e.description,
        e.tags
      ).catch(() => {});
      processedEdges++;
    }

    logger.info(
      `Applied KG plan for ${userId}: ${upsertedNodes.length} nodes, ${processedEdges} edges${tag ? ` (audit=${tag.adminAuditId})` : ""}`
    );
    return { upsertedNodes, processedEdges };
  }

  // ─── Helpers ─────────────────────────────────────────────────────

  private _validateNodeType(raw: string): KnowledgeNodeType | null {
    const t = (raw || "").trim().toLowerCase();
    return EXTRACTABLE_TYPES.has(t) ? (t as KnowledgeNodeType) : null;
  }

  private _addSourceRef(node: IKnowledgeNode, ref: ISourceRef): void {
    const exists = node.sourceRefs.some(
      (r) => r.kind === ref.kind && r.id === ref.id
    );
    if (exists) return;
    node.sourceRefs.push(ref);
    if (node.sourceRefs.length > MAX_SOURCE_REFS) {
      node.sourceRefs = node.sourceRefs.slice(-MAX_SOURCE_REFS);
    }
  }

  /** Maintain a single vector document per node (1:1 via metadata.vectorDocId). */
  private async _indexNode(node: IKnowledgeNode): Promise<void> {
    const text = `${node.label}${node.description ? `\n${node.description}` : ""}`.slice(0, 2000);
    const meta = node.metadata || {};
    const existingId = meta.vectorDocId as string | undefined;

    if (existingId) {
      const updated = await mongoVectorDbService.updateDocument(existingId, {
        text,
        metadata: { nodeType: node.type },
      });
      if (updated) return;
      // Fall through to create a fresh doc if the old one vanished.
    }

    const doc = await mongoVectorDbService.addDocument(
      node.userId,
      text,
      VECTOR_TYPE,
      node._id.toString(),
      { nodeType: node.type }
    );
    await KnowledgeNode.updateOne(
      { _id: node._id },
      { $set: { "metadata.vectorDocId": doc._id.toString() } }
    ).exec();
  }
}

export const knowledgeGraphService = new KnowledgeGraphService();
export default knowledgeGraphService;
