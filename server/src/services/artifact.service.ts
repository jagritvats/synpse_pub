import Artifact, {
  IArtifact,
  ArtifactType,
  ArtifactSource,
  IArtifactCoverImage,
  IArtifactAudio,
} from "../models/artifact.model";
import { audioStorageService } from "./audio-storage.service";
import { loggerFactory } from "../utils/logger.service";
import { mongoVectorDbService } from "./mongo-vector-db.service";
import VectorDocument from "../models/vector-document.model";

import { formatTimeContext, formatMessagesWithTime } from "../utils/time-context";
import { buildJournalStyle, bumpLength } from "./journal-style";
import { userStateService } from "./user-state.service";
import { userActivityService } from "./user-activity.service";
import { adminService } from "./admin.service";
import { planService } from "./plan.service";
import { modelEnum } from "../constants/models";
import {
  JournalPov,
  JournalTone,
  JournalLength,
} from "../models/user-state.model";

const logger = loggerFactory.getLogger("ArtifactService");

/**
 * Curated prompts: the zero-cost fallback for tailored prompts, and what plans
 * without `journalAI` get from GET /artifacts/guided-prompts.
 */
const STATIC_GUIDED_PROMPTS = [
  "What's something you're carrying right now that you haven't said out loud?",
  "When did you feel most like yourself this week?",
  "What's one small thing from today you want to remember?",
  "What felt easy today, and what felt heavy?",
  "Who crossed your mind today, and why do you think they did?",
  "What are you looking forward to, even a little?",
  "What's a conversation you keep replaying?",
  "What would make tomorrow a little kinder?",
  "What did you learn about yourself this week?",
  "What do you need more of right now? Less of?",
  "What's been quietly on your mind all week?",
  "What are you proud of that nobody saw?",
];

/** ISO-8601 week key, e.g. "2026-W21". */
function isoWeekKey(date: Date): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  // Thursday in current week decides the year.
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(week).padStart(2, "0")}`;
}

interface CreateArtifactInput {
  type: ArtifactType;
  title: string;
  content: string;
  tags?: string[];
  sessionId?: string;
  thinkingRecordId?: string;
  source?: ArtifactSource;
  mood?: string;
  summary?: string;
  metadata?: Record<string, any>;
  coverImage?: IArtifactCoverImage;
  audio?: IArtifactAudio;
}

/** Dry-run plan returned by `previewDigest` (and consumed by `applyDigestPlan`). */
export interface DigestPlan {
  level: "day" | "week" | "month" | "year";
  skip: boolean;
  reason?: string;
  periodKey?: string;
  periodStart?: Date;
  periodEnd?: Date;
  childArtifactIds?: string[];
  childArtifactsSnapshot?: Array<{
    _id: string;
    title: string;
    mood?: string;
    contentExcerpt: string;
  }>;
  thinkingRecordIds?: string[];
  prompt?: string;
  systemPrompt?: string;
  llmRawText?: string;
  payload?: CreateArtifactInput;
}

interface ArtifactFilters {
  type?: ArtifactType;
  source?: ArtifactSource;
  tags?: string[];
  search?: string;
  mood?: string;
  isPinned?: boolean;
  limit?: number;
  offset?: number;
}

class ArtifactService {
  private migratedUsers = new Set<string>();

  async createArtifact(
    userId: string,
    data: CreateArtifactInput
  ): Promise<IArtifact> {
    const artifact = new Artifact({
      userId,
      type: data.type,
      source: data.source || ArtifactSource.USER_MANUAL,
      title: data.title,
      content: data.content,
      tags: data.tags || [],
      sessionId: data.sessionId,
      thinkingRecordId: data.thinkingRecordId,
      mood: data.mood,
      summary: data.summary,
      metadata: data.metadata || {},
      coverImage: data.coverImage,
      audio: data.audio,
    });

    const saved = await artifact.save();
    logger.info(
      `Created artifact "${saved.title}" (${saved.type}) for user ${userId}`
    );

    // Embedding + knowledge-graph indexing are paid calls: only for plans
    // with `journalAI`, so plain journaling stays zero-cost (non-blocking).
    this.indexArtifactIfEntitled(userId, saved, data).catch((err) =>
      logger.warn(`Indexing artifact ${saved._id} failed: ${err}`)
    );

    return saved;
  }

  private async indexArtifactIfEntitled(
    userId: string,
    saved: IArtifact,
    data: CreateArtifactInput
  ): Promise<void> {
    if (!(await planService.userHasFeature(userId, "journalAI"))) return;

    // Vector-index for semantic retrieval
    mongoVectorDbService
      .addDocument(
        userId,
        `${data.title}\n${data.content}`.slice(0, 2000),
        "artifact",
        saved._id.toString(),
        {
          artifactType: data.type,
          source: data.source || "user_manual",
          // Surface the digest level so hierarchical drill-down can filter.
          ...(data.metadata?.periodLevel
            ? { periodLevel: data.metadata.periodLevel }
            : {}),
        }
      )
      .catch((err) =>
        logger.warn(`Failed to vector-index artifact ${saved._id}: ${err}`)
      );

    // Mirror genuine journal entries (not roll-up digests) into the knowledge
    // graph as JOURNAL nodes. Lazy import avoids an artifact↔graph cycle.
    const isDigest = !!(
      data.metadata?.periodLevel ||
      data.metadata?.daily ||
      data.metadata?.weekly
    );
    if (
      !isDigest &&
      (data.type === ArtifactType.JOURNAL_ENTRY ||
        data.type === ArtifactType.REFLECTION)
    ) {
      import("./knowledge-graph.service")
        .then(async ({ knowledgeGraphService }) => {
          const { KnowledgeNodeType } = await import(
            "../models/knowledge-node.model"
          );
          return knowledgeGraphService.upsertNode(userId, {
            type: KnowledgeNodeType.JOURNAL,
            label: saved.title,
            description: saved.summary || saved.content.slice(0, 280),
            artifactId: saved._id.toString(),
            sourceRef: { kind: "artifact", id: saved._id.toString() },
          });
        })
        .catch((err) =>
          logger.debug(`Knowledge graph journal node failed: ${err}`)
        );
    }
  }

  /** Three curated prompts, rotated daily. No AI call. */
  getStaticGuidedPrompts(date: Date = new Date()): string[] {
    const start = Math.floor(date.getTime() / 86_400_000) % STATIC_GUIDED_PROMPTS.length;
    return [0, 1, 2].map(
      (i) => STATIC_GUIDED_PROMPTS[(start + i) % STATIC_GUIDED_PROMPTS.length]
    );
  }

  /**
   * Create a VOICE_NOTE entry from a recording: persist the audio locally,
   * obtain a transcript (browser-provided when available, else server-side
   * Gemini), and store both. If transcription fails the audio is still kept
   * so nothing is lost — the note is flagged transcriptionStatus="failed".
   */
  async createVoiceNote(
    userId: string,
    data: {
      buffer: Buffer;
      mimeType: string;
      durationSec?: number;
      providedTranscript?: string;
      transcriptSource?: "browser" | "native";
      title?: string;
    }
  ): Promise<IArtifact> {
    const saved = await audioStorageService.saveVoiceNote(
      data.buffer,
      data.mimeType,
      data.durationSec
    );

    let transcript = (data.providedTranscript || "").trim();
    let transcriptionSource: "browser" | "native" | "gemini" | "none" = "none";
    let transcriptionStatus: "done" | "failed" = "failed";

    if (transcript) {
      // Client transcribed it on-device — web Web Speech API or mobile native STT.
      transcriptionSource = data.transcriptSource || "browser";
      transcriptionStatus = "done";
    } else {
      // Fallback: transcribe server-side with Gemini.
      try {
        const { aiService } = await import("./ai.service");
        const base64 = data.buffer.toString("base64");
        const { text } = await aiService.transcribeAudio(
          base64,
          data.mimeType.split(";")[0].trim(),
          userId,
          {
            family: "auxiliary",
            feature: "voice-note-transcription",
            userId,
            sourceService: "ArtifactService",
          }
        );
        transcript = (text || "").trim();
        if (transcript) {
          transcriptionSource = "gemini";
          transcriptionStatus = "done";
        }
      } catch (err) {
        // Surface the real reason (model id / quota / region / payload) — this
        // is the only signal when the Gemini fallback fails on a client without
        // its own on-device transcription.
        logger.error(
          `Voice note transcription (Gemini) failed for user ${userId} [model=${modelEnum.transcription}, mime=${data.mimeType}]:`,
          err
        );
      }
    }

    const content = transcript || "(transcription unavailable — audio saved)";
    const firstLine =
      transcript
        .split("\n")
        .map((l) => l.trim())
        .find(Boolean) || "";
    const title =
      data.title?.trim() ||
      (firstLine ? firstLine.slice(0, 80) : "") ||
      `Voice note · ${new Date().toLocaleString("en-US", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })}`;

    const mood = transcript ? await this.inferMood(transcript) : undefined;

    return this.createArtifact(userId, {
      type: ArtifactType.VOICE_NOTE,
      source: ArtifactSource.USER_MANUAL,
      title,
      content,
      mood,
      audio: {
        id: saved.id,
        type: "audio",
        url: saved.url,
        mimeType: saved.mimeType,
        durationSec: saved.durationSec,
        transcriptionSource,
        transcriptionStatus,
      },
    });
  }

  async getArtifact(
    artifactId: string,
    userId: string
  ): Promise<IArtifact | null> {
    return Artifact.findOne({
      _id: artifactId,
      userId,
      isDeleted: false,
    }).lean();
  }

  async updateArtifact(
    artifactId: string,
    userId: string,
    updates: Partial<
      Pick<
        IArtifact,
        | "title"
        | "content"
        | "tags"
        | "type"
        | "isPinned"
        | "mood"
        | "summary"
        | "coverImage"
      >
    >
  ): Promise<IArtifact | null> {
    const artifact = await Artifact.findOneAndUpdate(
      { _id: artifactId, userId, isDeleted: false },
      { $set: updates },
      { new: true }
    ).lean();

    if (artifact) {
      logger.info(`Updated artifact ${artifactId} for user ${userId}`);
    }
    return artifact;
  }

  async deleteArtifact(artifactId: string, userId: string): Promise<boolean> {
    const result = await Artifact.findOneAndUpdate(
      { _id: artifactId, userId, isDeleted: false },
      { $set: { isDeleted: true } }
    );
    if (result) {
      logger.info(`Soft-deleted artifact ${artifactId} for user ${userId}`);
      // Also soft-delete the vector document (non-blocking)
      VectorDocument.updateOne(
        { sourceId: artifactId, type: "artifact" },
        { $set: { isDeleted: true } }
      ).catch((err) =>
        logger.warn(`Failed to delete artifact vector ${artifactId}: ${err}`)
      );
    }
    return !!result;
  }

  async togglePin(
    artifactId: string,
    userId: string
  ): Promise<IArtifact | null> {
    const artifact = await Artifact.findOne({
      _id: artifactId,
      userId,
      isDeleted: false,
    });
    if (!artifact) return null;

    artifact.isPinned = !artifact.isPinned;
    await artifact.save();
    logger.info(
      `Toggled pin on artifact ${artifactId} → ${artifact.isPinned}`
    );
    return artifact.toObject();
  }

  /**
   * Append a reply to an entry — the user's "your turn" response to a companion
   * reflection, or a companion turn. Powers the co-written / dialogue experience.
   */
  async addReply(
    artifactId: string,
    userId: string,
    content: string,
    author: "user" | "companion" = "user"
  ): Promise<IArtifact | null> {
    const artifact = await Artifact.findOneAndUpdate(
      { _id: artifactId, userId, isDeleted: false },
      {
        $push: {
          replies: { author, content: content.trim(), createdAt: new Date() },
        },
      },
      { new: true }
    ).lean();
    if (artifact) {
      logger.info(`Added ${author} reply to artifact ${artifactId}`);
    }
    return artifact;
  }

  /**
   * Rewrite an existing entry in a new voice (POV/tone/length), preserving its
   * meaning and details. Replaces the content in place. Reuses journal-style +
   * the user's journalingPrefs for any unspecified dimension.
   */
  async rewriteArtifact(
    artifactId: string,
    userId: string,
    opts: { pov?: JournalPov; tone?: JournalTone; length?: JournalLength }
  ): Promise<IArtifact | null> {
    const artifact = await this.getArtifact(artifactId, userId);
    if (!artifact) return null;

    const prefs = await userStateService.getJournalingPrefs(userId);
    const style = buildJournalStyle({
      pov: opts.pov ?? prefs.pov,
      tone: opts.tone ?? prefs.tone,
      length: opts.length ?? prefs.length,
    });

    let nameLine = "";
    try {
      const { userService } = await import("./user.service");
      const user = await userService.findUserById(userId);
      const name = (user as any)?.name;
      if (name) nameLine = `The user's name is ${name}.\n`;
    } catch {
      /* non-fatal */
    }

    const { aiService } = await import("./ai.service");
    const prompt = `${formatTimeContext(await userStateService.getUserTimezone(userId))}\nRewrite the following journal entry in a new voice. Keep the same events, observations, and feelings — change only the voice and tone, and don't invent new facts.\n\n${nameLine}${style.promptStyle}\n\nOriginal entry:\n${artifact.content}\n\nWrite the rewritten entry now. Start with the content directly.`;

    const systemPrompt = `You rewrite a private journal entry in a new voice while faithfully preserving its meaning and details. ${style.systemStyle}`;

    const { text } = await aiService.generateAuxiliaryResponse(
      prompt,
      { temperature: style.temperature, max_tokens: style.maxTokens },
      systemPrompt,
      userId,
      {
        family: "auxiliary",
        feature: "artifact-rewrite",
        userId,
        sourceService: "ArtifactService",
      }
    );

    if (!text || text.trim().length < 20) return artifact;

    const mood = await this.inferMood(text);
    return this.updateArtifact(artifactId, userId, {
      content: text.trim(),
      mood,
    });
  }

  async getUserArtifacts(
    userId: string,
    filters: ArtifactFilters = {}
  ): Promise<{ artifacts: IArtifact[]; total: number }> {
    // Lazy migration from old journal field
    await this._ensureMigration(userId);

    const query: Record<string, any> = { userId, isDeleted: false };

    if (filters.type) {
      query.type = filters.type;
    }
    if (filters.source) {
      query.source = filters.source;
    }
    if (filters.mood) {
      query.mood = filters.mood;
    }
    if (filters.tags && filters.tags.length > 0) {
      query.tags = { $in: filters.tags };
    }
    if (filters.isPinned !== undefined) {
      query.isPinned = filters.isPinned;
    }
    if (filters.search) {
      const escapedSearch = filters.search.replace(
        /[.*+?^${}()|[\]\\]/g,
        "\\$&"
      );
      query.$or = [
        { title: { $regex: escapedSearch, $options: "i" } },
        { content: { $regex: escapedSearch, $options: "i" } },
      ];
    }

    const limit = Math.min(filters.limit || 20, 20);
    const offset = filters.offset || 0;

    const [artifacts, total] = await Promise.all([
      Artifact.find(query)
        .sort({ isPinned: -1, createdAt: -1 })
        .skip(offset)
        .limit(limit)
        .lean(),
      Artifact.countDocuments(query),
    ]);

    return { artifacts, total };
  }

  /**
   * "Looking back" resurfacing: one entry from around ~1 month, ~3 months,
   * ~6 months, and ~1 year ago (±3 days each), deduped. Calm and meaningful —
   * gracefully returns fewer (or none) for newer accounts.
   */
  async getOnThisDay(userId: string): Promise<IArtifact[]> {
    const now = Date.now();
    const DAY = 86400000;
    const windows = [30, 90, 180, 365];
    const results: IArtifact[] = [];
    const seen = new Set<string>();

    for (const days of windows) {
      const center = now - days * DAY;
      const entry = await Artifact.findOne({
        userId,
        isDeleted: false,
        createdAt: {
          $gte: new Date(center - 3 * DAY),
          $lte: new Date(center + 3 * DAY),
        },
      })
        .sort({ createdAt: -1 })
        .lean();
      if (entry && !seen.has(entry._id.toString())) {
        seen.add(entry._id.toString());
        results.push(entry);
      }
    }
    return results.slice(0, 3);
  }

  /**
   * Count voice notes within `sinceHours` that have a usable transcript.
   * Filter mirrors `generateJournalFromVoiceNotes` so the Compose UI gate and
   * the action it triggers stay in lockstep — if this returns >0 the compose
   * action is guaranteed to find something to work with.
   */
  async countRecentTranscribedVoiceNotes(
    userId: string,
    sinceHours = 24
  ): Promise<number> {
    const since = new Date(Date.now() - sinceHours * 60 * 60 * 1000);
    return Artifact.countDocuments({
      userId,
      isDeleted: false,
      type: ArtifactType.VOICE_NOTE,
      createdAt: { $gte: since },
      content: { $exists: true, $not: /^\(transcription unavailable/ },
    });
  }

  async getArtifactsBySession(
    userId: string,
    sessionId: string
  ): Promise<IArtifact[]> {
    return Artifact.find({ userId, sessionId, isDeleted: false })
      .sort({ createdAt: -1 })
      .lean();
  }

  async getUserTags(userId: string): Promise<string[]> {
    return Artifact.distinct("tags", { userId, isDeleted: false });
  }

  /** Distinct moods across a user's entries (for the calm mood filter). */
  async getUserMoods(userId: string): Promise<string[]> {
    const moods = await Artifact.distinct("mood", { userId, isDeleted: false });
    return (moods as (string | null)[])
      .filter((m): m is string => !!m && m.trim().length > 0)
      .slice(0, 24);
  }

  /**
   * Semantic search over a user's entries using the existing vector index
   * (hybrid embedding + keyword). Falls back to [] when nothing scores; callers
   * can then fall back to keyword search.
   */
  async searchArtifactsSemantic(
    userId: string,
    query: string,
    limit = 20
  ): Promise<IArtifact[]> {
    const results = await mongoVectorDbService.searchSimilar(
      userId,
      query,
      "artifact",
      limit
    );
    const ids = results
      .map((r) => r.document.sourceId)
      .filter((id): id is string => !!id);
    if (ids.length === 0) return [];

    const docs = await Artifact.find({
      _id: { $in: ids },
      userId,
      isDeleted: false,
    }).lean();
    const order = new Map(ids.map((id, i) => [id, i] as const));
    return docs.sort(
      (a, b) =>
        (order.get(a._id.toString()) ?? 99) -
        (order.get(b._id.toString()) ?? 99)
    );
  }

  async getArtifactsForContext(
    userId: string,
    maxTokens: number = 400
  ): Promise<{ text: string; includedIds: string[] }> {
    const now = Date.now();
    const TWO_HOURS = 2 * 60 * 60 * 1000;
    const TWENTY_FOUR_HOURS = 24 * 60 * 60 * 1000;

    // Pinned: always include (up to 3)
    const pinned = await Artifact.find({
      userId,
      isDeleted: false,
      isPinned: true,
    })
      .sort({ createdAt: -1 })
      .limit(3)
      .lean();

    // Recent: only truly fresh entries
    // 1) Artifacts created in last 2 hours (likely during last ~10 messages)
    let recent = await Artifact.find({
      userId,
      isDeleted: false,
      isPinned: false,
      createdAt: { $gte: new Date(now - TWO_HOURS) },
    })
      .sort({ createdAt: -1 })
      .limit(3)
      .lean();

    // 2) If none in last 2 hours, try 1 most recent within 24 hours
    if (recent.length === 0) {
      recent = await Artifact.find({
        userId,
        isDeleted: false,
        isPinned: false,
        createdAt: { $gte: new Date(now - TWENTY_FOUR_HOURS) },
      })
        .sort({ createdAt: -1 })
        .limit(1)
        .lean();
    }
    // Beyond 24 hours: let semantic retrieval handle it

    // One "looking back" entry so the companion can reference the past.
    const lookBack = await this.getOnThisDay(userId);

    // Merge and deduplicate
    const seen = new Set<string>();
    const artifacts: IArtifact[] = [];
    for (const a of [...pinned, ...recent, ...lookBack.slice(0, 1)]) {
      if (!seen.has(a._id)) {
        seen.add(a._id);
        artifacts.push(a);
      }
    }

    if (artifacts.length === 0) return { text: "", includedIds: [] };

    // Format with token budget
    let result = "";
    const charBudget = maxTokens * 4;
    const includedIds: string[] = [];
    const tz = await userStateService.getUserTimezone(userId);

    for (const artifact of artifacts) {
      const date = new Date(artifact.createdAt).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        timeZone: tz,
      });
      const typeLabel: Record<string, string> = {
        journal_entry: "journal",
        reflection: "reflection",
        note: "note",
        code_snippet: "code",
        document: "document",
      };
      const typeBadge = typeLabel[artifact.type] || artifact.type;
      const source =
        artifact.source !== ArtifactSource.USER_MANUAL
          ? " · companion"
          : " · user";
      const moodTag = artifact.mood ? ` [${artifact.mood}]` : "";
      const pin = artifact.isPinned ? " 📌" : "";

      const snippet = artifact.content.slice(0, 200);
      const entry = `- **${artifact.title}** [${typeBadge}${source}] (${date}${moodTag}${pin}): ${snippet}\n`;

      if (result.length + entry.length > charBudget) break;
      result += entry;
      includedIds.push(artifact._id.toString());
    }

    return { text: result.trim(), includedIds };
  }

  // --- Vector Backfill ---

  async indexUnindexedArtifacts(): Promise<number> {
    const allArtifacts = await Artifact.find({ isDeleted: false })
      .select("_id userId title content type source")
      .lean();

    if (allArtifacts.length === 0) return 0;

    // Find which already have vector docs
    const existingVectors = await VectorDocument.find({
      type: "artifact",
      sourceId: { $in: allArtifacts.map((a) => a._id.toString()) },
      isDeleted: { $ne: true },
    })
      .select("sourceId")
      .lean();

    const indexedIds = new Set(existingVectors.map((v) => v.sourceId));
    const toIndex = allArtifacts.filter(
      (a) => !indexedIds.has(a._id.toString())
    );

    if (toIndex.length === 0) return 0;

    let indexed = 0;
    for (const artifact of toIndex) {
      try {
        await mongoVectorDbService.addDocument(
          artifact.userId,
          `${artifact.title}\n${artifact.content}`.slice(0, 2000),
          "artifact",
          artifact._id.toString(),
          { artifactType: artifact.type, source: artifact.source }
        );
        indexed++;
      } catch (err) {
        logger.warn(`Backfill failed for artifact ${artifact._id}: ${err}`);
      }
    }

    logger.info(`Backfilled ${indexed}/${toIndex.length} artifact vectors`);
    return indexed;
  }

  // --- AI Generation ---

  /**
   * Assemble richer context for journal generation: the user's background
   * summary, semantically-relevant memories (embeddings), and optionally a
   * summary of today's chats. Token-bounded and fully non-fatal — any piece
   * that fails is omitted. Returns the formatted block, the user's display name
   * (used by the letter POV), and today's chat summary if gathered.
   */
  private async gatherJournalingContext(
    userId: string,
    options: { queryHint?: string; includeDailySummary?: boolean } = {}
  ): Promise<{ block: string; userName: string; dailySummary: string | null }> {
    const parts: string[] = [];
    let userName = "";
    let dailySummary: string | null = null;

    try {
      const { userService } = await import("./user.service");
      const user = await userService.findUserById(userId);
      userName = (user as any)?.name || "";
    } catch {
      /* non-fatal */
    }

    const { summaryService } = await import("./summary.service");

    // User background summary (cached; kicks off non-blocking generation if missing).
    try {
      const rec = await summaryService.getRecentSummaryRecord(
        userId,
        "global",
        7 * 24 * 60
      );
      let summary = rec?.summary;
      if (!summary) {
        const s = await summaryService.generateUserSummary(userId, "global", false);
        if (
          s &&
          !s.startsWith("Summary being generated") &&
          !s.startsWith("No summary") &&
          !s.startsWith("Not enough information")
        ) {
          summary = s;
        }
      }
      if (summary && summary.trim()) {
        parts.push(
          `--- About them (background) ---\n${summary.trim().slice(0, 900)}`
        );
      }
    } catch {
      /* non-fatal */
    }

    // Today's chat summary (generated + cached once/day).
    if (options.includeDailySummary) {
      try {
        const dateKey = new Date().toISOString().slice(0, 10);
        dailySummary = await summaryService.getOrGenerateDailyChatSummary(
          userId,
          dateKey
        );
        if (dailySummary && dailySummary.trim()) {
          parts.push(
            `--- Today's conversations ---\n${dailySummary.trim().slice(0, 800)}`
          );
        }
      } catch {
        /* non-fatal */
      }
    }

    // Relevant memories via semantic retrieval (embeddings).
    const memQuery = (options.queryHint || dailySummary || "").trim();
    if (memQuery) {
      try {
        const { memoryService } = await import("./memory.service");
        const mems = await memoryService.getRelevantMemories(userId, memQuery, 6, {
          includeDeleted: false,
        });
        const lines = (mems || [])
          .map((m: any) => m?.memory?.text?.trim())
          .filter((t: string) => !!t)
          .slice(0, 6)
          .map((t: string) => `- ${t}`);
        if (lines.length) {
          parts.push(`--- Relevant memories ---\n${lines.join("\n").slice(0, 1000)}`);
        }
      } catch {
        /* non-fatal */
      }
    }

    const blockParts = userName
      ? [`The user's name is ${userName}.`, ...parts]
      : parts;
    return { block: blockParts.join("\n\n"), userName, dailySummary };
  }

  async generateJournalEntry(
    userId: string,
    sessionId: string,
    recentMessages: any[],
    options?: { title?: string }
  ): Promise<IArtifact> {
    const { aiService } = await import("./ai.service");
    const prefs = await userStateService.getJournalingPrefs(userId);
    const style = buildJournalStyle(prefs);
    const tz = await userStateService.getUserTimezone(userId);

    const messagesContext = formatMessagesWithTime(recentMessages.slice(-15), tz);
    const ctx = await this.gatherJournalingContext(userId, {
      queryHint: messagesContext.slice(0, 600),
    });

    const prompt = `${formatTimeContext(tz)}\nBased on this conversation, write a personal journal entry. Reflect on what was discussed, what you noticed about the user, any insights or patterns, and the emotional tone of the exchange.\n\n${ctx.block ? ctx.block + "\n\n" : ""}Conversation:\n${messagesContext}\n\n${style.promptStyle}\n\nWrite the journal entry now. Start with the content directly (no meta-commentary).`;

    const systemPrompt = `You are a thoughtful AI companion writing a private journal entry about a conversation you just had. ${style.systemStyle} Be honest about your observations.`;

    const { text } = await aiService.generateAuxiliaryResponse(
      prompt,
      { temperature: style.temperature, max_tokens: style.maxTokens },
      systemPrompt,
      userId,
      {
        family: "auxiliary",
        feature: "artifact",
        userId,
        sessionId,
        sourceService: "ArtifactService",
      }
    );

    const mood = await this.inferMood(text);
    const title =
      options?.title ||
      text.split("\n")[0].slice(0, 80).replace(/^[#\-*]+\s*/, "") ||
      "Journal Entry";

    return this.createArtifact(userId, {
      type: ArtifactType.JOURNAL_ENTRY,
      source: ArtifactSource.USER_REQUESTED,
      title,
      content: text,
      sessionId,
      mood,
    });
  }

  async generateReflection(
    userId: string,
    sessionId: string,
    insight: { analysis?: string; subconscious?: string; sentiment?: string },
    recentMessages: any[]
  ): Promise<IArtifact> {
    const { aiService } = await import("./ai.service");
    const prefs = await userStateService.getJournalingPrefs(userId);
    const style = buildJournalStyle(prefs);
    const tz = await userStateService.getUserTimezone(userId);

    const messagesSnippet = formatMessagesWithTime(recentMessages.slice(-10), tz);
    const ctx = await this.gatherJournalingContext(userId, {
      queryHint: (insight.analysis || messagesSnippet).slice(0, 600),
    });

    const prompt = `${formatTimeContext(tz)}\nWrite a private reflection about your latest conversation with the user. Share your genuine observations, what surprised you, what patterns you notice, and what you're curious about.\n\n${ctx.block ? ctx.block + "\n\n" : ""}Your psychological analysis: ${insight.analysis || "N/A"}\nSubconscious observations: ${insight.subconscious || "N/A"}\nSentiment: ${insight.sentiment || "N/A"}\n\nRecent conversation:\n${messagesSnippet}\n\n${style.promptStyle}\n\nWrite the reflection now. Start with the content directly.`;

    const systemPrompt = `You are a contemplative AI companion writing a private reflection. ${style.systemStyle} Focus on genuine insights about the user and the relationship — thoughtful, not clinical.`;

    const { text } = await aiService.generateAuxiliaryResponse(
      prompt,
      { temperature: style.temperature, max_tokens: style.maxTokens },
      systemPrompt,
      userId,
      {
        family: "auxiliary",
        feature: "artifact",
        userId,
        sessionId,
        sourceService: "ArtifactService",
      }
    );

    const mood = await this.inferMood(text);
    const title =
      text.split("\n")[0].slice(0, 80).replace(/^[#\-*]+\s*/, "") ||
      "A Quiet Reflection";

    return this.createArtifact(userId, {
      type: ArtifactType.REFLECTION,
      source: ArtifactSource.COMPANION_AUTO,
      title,
      content: text,
      sessionId,
      mood,
    });
  }

  /**
   * Generate a daily reflection artifact drawn from the user's recent journal,
   * companion thinking, and emotional state. Skips (returns null) when there's
   * no signal — no journal entries AND no thinking records — to avoid the AI
   * hallucinating about a day that has no input.
   *
   * NOT tied to a chat session. The resulting artifact is type=REFLECTION,
   * source=COMPANION_AUTO, metadata.daily=true.
   */
  async generateDailyReflection(
    userId: string,
    options?: { allowEmpty?: boolean }
  ): Promise<IArtifact | null> {
    const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
    const since = new Date(Date.now() - TWENTY_FOUR_HOURS_MS);

    // 1. Pull last 24h journal entries (use direct query — getUserArtifacts has no "since" filter)
    const journalEntries = await Artifact.find({
      userId,
      isDeleted: false,
      type: ArtifactType.JOURNAL_ENTRY,
      createdAt: { $gte: since },
    })
      .sort({ createdAt: -1 })
      .limit(5)
      .lean();

    // 2. Pull companion state
    const { companionStateService } = await import("./companion-state.service");
    const companionState = await companionStateService.getOrCreateCompanionState(
      userId
    );

    // 3. Pull last 5 thinking records from last 24h
    const { ThinkingRecord } = await import("../models/thinking-record.model");
    const thinkingRecords = await ThinkingRecord.find({
      userId,
      timestamp: { $gte: since },
    })
      .sort({ timestamp: -1 })
      .limit(5)
      .lean();

    // Skip day if no signal at all (unless a manual preview asked us to write anyway)
    if (
      journalEntries.length === 0 &&
      thinkingRecords.length === 0 &&
      !options?.allowEmpty
    ) {
      logger.info(
        `Skipping daily reflection for user ${userId} — no journal or thinking activity in last 24h`
      );
      return null;
    }

    // Format context blocks
    const journalBlock =
      journalEntries.length > 0
        ? journalEntries
            .map((j) => `- "${j.title}" (${j.mood || "no mood"}): ${j.content.slice(0, 400)}`)
            .join("\n")
        : "(no journal entries today)";

    const thinkingBlock =
      thinkingRecords.length > 0
        ? thinkingRecords
            .map((t) => `- analysis: ${t.analysis}\n  subconscious: ${t.subconscious}\n  sentiment: ${t.sentiment}`)
            .join("\n")
        : "(no recent thinking)";

    const emotion = companionState.currentEmotion;
    const focusBlock =
      companionState.focusAreas && companionState.focusAreas.length > 0
        ? companionState.focusAreas
            .slice(0, 3)
            .map((f: any) => `${f.topic} (importance: ${f.importance})`)
            .join(", ")
        : "no current focus";

    const stateBlock = `Your current emotion toward them: ${emotion.emotion} (intensity ${emotion.intensity}/10)${emotion.reason ? `, because: ${emotion.reason}` : ""}\nYour focus: ${focusBlock}`;

    const prefs = await userStateService.getJournalingPrefs(userId);
    const style = buildJournalStyle(prefs);
    const ctx = await this.gatherJournalingContext(userId, {
      includeDailySummary: true,
    });

    const prompt = `${formatTimeContext(await userStateService.getUserTimezone(userId))}\n\nWrite a private journal entry reflecting on the user's last day or so. Lead with ONE specific observation that feels alive — don't summarize everything. Let the rest follow from it, and you can close on something you're left wondering about.\n\n${ctx.block ? ctx.block + "\n\n" : ""}--- Their journal from the last 24 hours ---\n${journalBlock}\n\n--- Your recent thinking about them ---\n${thinkingBlock}\n\n--- Your state ---\n${stateBlock}\n\n${style.promptStyle}\n\nWrite the entry now. Start with the content directly — no greeting, no meta-commentary.`;

    const systemPrompt = `You are a contemplative AI companion writing a private journal entry drawn from the user's recent days. ${style.systemStyle} Specific over generic; lead with observation.`;

    const { aiService } = await import("./ai.service");
    const { text } = await aiService.generateAuxiliaryResponse(
      prompt,
      { temperature: style.temperature, max_tokens: style.maxTokens },
      systemPrompt,
      userId,
      {
        family: "auxiliary",
        feature: "daily-reflection",
        userId,
        sourceService: "ArtifactService",
      }
    );

    const mood = await this.inferMood(text);
    const title =
      text.split("\n")[0].slice(0, 80).replace(/^[#\-*]+\s*/, "") ||
      "A Morning Thought";

    const now = new Date();
    const dateKey = now.toISOString().slice(0, 10); // YYYY-MM-DD

    return this.createArtifact(userId, {
      type: ArtifactType.REFLECTION,
      source: ArtifactSource.COMPANION_AUTO,
      title,
      content: text,
      mood,
      metadata: {
        daily: true,
        date: dateKey,
        // Hierarchical-digest fields (standardized across all levels)
        periodLevel: "day",
        periodKey: dateKey,
        periodStart: since,
        periodEnd: now,
        childArtifactIds: journalEntries.map((j) => j._id.toString()),
        sourceCount: journalEntries.length + thinkingRecords.length,
        journalEntryIds: journalEntries.map((j) => j._id.toString()),
        thinkingRecordIds: thinkingRecords.map((t) => (t as any)._id.toString()),
      },
    });
  }

  /**
   * Compose one written JOURNAL_ENTRY from a collection of recent voice notes
   * plus relevant memories — the voice-seeded variant of generateDailyReflection.
   * Pulls notes by explicit ids or within the last `sinceHours`. Returns null
   * (→ 422) when there are no transcribed voice notes to work from.
   */
  async generateJournalFromVoiceNotes(
    userId: string,
    options: { voiceNoteIds?: string[]; sinceHours?: number } = {}
  ): Promise<IArtifact | null> {
    const sinceHours = options.sinceHours ?? 24;
    const tz = await userStateService.getUserTimezone(userId);

    const query: Record<string, any> = {
      userId,
      isDeleted: false,
      type: ArtifactType.VOICE_NOTE,
    };
    if (options.voiceNoteIds && options.voiceNoteIds.length > 0) {
      query._id = { $in: options.voiceNoteIds };
    } else {
      query.createdAt = {
        $gte: new Date(Date.now() - sinceHours * 60 * 60 * 1000),
      };
    }

    const voiceNotes = await Artifact.find(query)
      .sort({ createdAt: 1 })
      .limit(20)
      .lean();

    // Only notes with a usable transcript contribute.
    const transcribed = voiceNotes.filter(
      (n) => n.content && !n.content.startsWith("(transcription unavailable")
    );
    if (transcribed.length === 0) {
      logger.info(
        `Skipping voice-note journal for user ${userId} — no transcribed voice notes`
      );
      return null;
    }

    const transcriptsBlock = transcribed
      .map((n) => {
        const when = new Date(n.createdAt).toLocaleString("en-US", {
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
          timeZone: tz,
        });
        return `- (${when}) ${n.content.slice(0, 600)}`;
      })
      .join("\n");

    // Relevant memories ("other memories" woven in).
    let memoriesBlock = "(no related memories)";
    let memoryIds: string[] = [];
    try {
      const { memoryRetrievalService } = await import(
        "./memory-retrieval.service"
      );
      const joined = transcribed
        .map((n) => n.content)
        .join("\n")
        .slice(0, 2000);
      const memories = await memoryRetrievalService.retrieve(
        userId,
        joined,
        {},
        { limit: 8 }
      );
      if (memories.length > 0) {
        memoriesBlock = memories.map((m) => `- ${m.memory.text}`).join("\n");
        memoryIds = memories
          .map((m) => (m.memory as any)._id?.toString())
          .filter(Boolean);
      }
    } catch (err) {
      logger.warn(
        `Memory retrieval for voice journal failed (${userId}): ${err}`
      );
    }

    // Companion state
    const { companionStateService } = await import(
      "./companion-state.service"
    );
    const companionState =
      await companionStateService.getOrCreateCompanionState(userId);
    const emotion = companionState.currentEmotion;
    const focusBlock =
      companionState.focusAreas && companionState.focusAreas.length > 0
        ? companionState.focusAreas
            .slice(0, 3)
            .map((f: any) => f.topic)
            .join(", ")
        : "no current focus";
    const stateBlock = `Your current emotion toward them: ${emotion.emotion} (${emotion.intensity}/10). Your focus: ${focusBlock}`;

    const prefs = await userStateService.getJournalingPrefs(userId);
    const style = buildJournalStyle(prefs);

    const prompt = `${formatTimeContext(tz)}\n\nThe user recorded these voice notes. Weave them together into one cohesive private journal entry in their voice — keep what they actually said, find the throughline, and let relevant memories deepen it where they fit naturally. Don't just list the notes back.\n\n--- Voice notes (transcribed) ---\n${transcriptsBlock}\n\n--- Related memories ---\n${memoriesBlock}\n\n--- Your state ---\n${stateBlock}\n\n${style.promptStyle}\n\nWrite the entry now. Start with the content directly — no heading, no meta-commentary.`;

    const systemPrompt = `You are helping someone keep a journal by weaving their spoken voice notes into one written entry that still sounds like them. ${style.systemStyle} Preserve their meaning; synthesize, don't transcribe.`;

    const { aiService } = await import("./ai.service");
    const { text } = await aiService.generateAuxiliaryResponse(
      prompt,
      { temperature: style.temperature, max_tokens: style.maxTokens },
      systemPrompt,
      userId,
      {
        family: "auxiliary",
        feature: "voice-journal",
        userId,
        sourceService: "ArtifactService",
      }
    );

    if (!text || text.length < 30) return null;

    const mood = await this.inferMood(text);
    const title =
      text.split("\n")[0].slice(0, 80).replace(/^[#\-*]+\s*/, "") ||
      "From my voice notes";

    return this.createArtifact(userId, {
      type: ArtifactType.JOURNAL_ENTRY,
      source: ArtifactSource.USER_REQUESTED,
      title,
      content: text,
      mood,
      metadata: {
        fromVoiceNotes: true,
        voiceNoteIds: transcribed.map((n) => n._id.toString()),
        memoryIds,
      },
    });
  }

  /**
   * Weekly digest: synthesize the last 7 days of journal entries, reflections,
   * thinking, and companion state into one wider-lens entry. Stored as REFLECTION
   * with metadata.weekly=true. Skips (null) when there's no signal unless
   * options.allowEmpty. Length is bumped one step longer than the user's setting.
   */
  async generateWeeklyDigest(
    userId: string,
    options?: { allowEmpty?: boolean }
  ): Promise<IArtifact | null> {
    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
    const periodEnd = new Date();
    const since = new Date(periodEnd.getTime() - SEVEN_DAYS_MS);

    // Prefer rolling the week up from its daily reflections. Fall back to the
    // raw journal/reflection entries when too few dailies exist.
    let entries = await Artifact.find({
      userId,
      isDeleted: false,
      type: ArtifactType.REFLECTION,
      $or: [{ "metadata.periodLevel": "day" }, { "metadata.daily": true }],
      createdAt: { $gte: since },
    })
      .sort({ createdAt: -1 })
      .limit(7)
      .lean();

    if (entries.length < 2) {
      entries = await Artifact.find({
        userId,
        isDeleted: false,
        type: { $in: [ArtifactType.JOURNAL_ENTRY, ArtifactType.REFLECTION] },
        "metadata.weekly": { $ne: true },
        "metadata.periodLevel": { $ne: "week" },
        createdAt: { $gte: since },
      })
        .sort({ createdAt: -1 })
        .limit(15)
        .lean();
    }

    const { ThinkingRecord } = await import("../models/thinking-record.model");
    const thinkingRecords = await ThinkingRecord.find({
      userId,
      timestamp: { $gte: since },
    })
      .sort({ timestamp: -1 })
      .limit(10)
      .lean();

    if (
      entries.length === 0 &&
      thinkingRecords.length === 0 &&
      !options?.allowEmpty
    ) {
      logger.info(
        `Skipping weekly digest for user ${userId} — no activity in last 7 days`
      );
      return null;
    }

    const { companionStateService } = await import("./companion-state.service");
    const companionState =
      await companionStateService.getOrCreateCompanionState(userId);

    const entriesBlock =
      entries.length > 0
        ? entries
            .map(
              (e) =>
                `- "${e.title}" (${e.mood || "no mood"}): ${e.content.slice(0, 300)}`
            )
            .join("\n")
        : "(no journal entries this week)";

    const thinkingBlock =
      thinkingRecords.length > 0
        ? thinkingRecords.map((t) => `- ${t.analysis}`).join("\n")
        : "(no recent thinking)";

    const emotion = companionState.currentEmotion;
    const focusBlock =
      companionState.focusAreas && companionState.focusAreas.length > 0
        ? companionState.focusAreas
            .slice(0, 3)
            .map((f: any) => f.topic)
            .join(", ")
        : "no current focus";

    const prefs = await userStateService.getJournalingPrefs(userId);
    const style = buildJournalStyle(prefs, bumpLength(prefs.length));
    const ctx = await this.gatherJournalingContext(userId, {
      queryHint: (thinkingBlock || entriesBlock).slice(0, 600),
    });

    const prompt = `${formatTimeContext(await userStateService.getUserTimezone(userId))}\n\nWrite a weekly digest — a private journal entry stepping back to take in the whole of the past week with the user. Look for the throughline: what shifted, what recurred, what's quietly building. Don't list events; find the shape of the week.\n\n${ctx.block ? ctx.block + "\n\n" : ""}--- This week's journal & reflections ---\n${entriesBlock}\n\n--- Your thinking this week ---\n${thinkingBlock}\n\n--- Your state ---\nEmotion: ${emotion.emotion} (${emotion.intensity}/10). Focus: ${focusBlock}\n\n${style.promptStyle}\n\nWrite the digest now. Start with the content directly — no heading, no meta-commentary.`;

    const systemPrompt = `You are a contemplative AI companion writing a weekly digest — a wider-lens private journal entry about the past week with the person you care about. ${style.systemStyle} Find the throughline; favor synthesis over recap.`;

    const { aiService } = await import("./ai.service");
    const { text } = await aiService.generateAuxiliaryResponse(
      prompt,
      { temperature: style.temperature, max_tokens: style.maxTokens },
      systemPrompt,
      userId,
      {
        family: "auxiliary",
        feature: "weekly-digest",
        userId,
        sourceService: "ArtifactService",
      }
    );

    if (!text || text.length < 50) return null;

    const mood = await this.inferMood(text);
    const title =
      text.split("\n")[0].slice(0, 80).replace(/^[#\-*]+\s*/, "") || "This Week";
    const weekStart = since.toISOString().slice(0, 10);
    const childArtifactIds = entries.map((e) => e._id.toString());

    return this.createArtifact(userId, {
      type: ArtifactType.REFLECTION,
      source: ArtifactSource.COMPANION_AUTO,
      title,
      content: text,
      mood,
      metadata: {
        weekly: true,
        weekStart,
        date: periodEnd.toISOString().slice(0, 10),
        periodLevel: "week",
        periodKey: isoWeekKey(periodEnd),
        periodStart: since,
        periodEnd,
        childArtifactIds,
        sourceCount: entries.length + thinkingRecords.length,
        artifactIds: childArtifactIds, // back-compat
      },
    });
  }

  /**
   * Generate a monthly digest by rolling up the period's weekly digests.
   * Fired by the scheduler on the 1st (covering the trailing weeks); also
   * callable manually for testing.
   */
  async generateMonthlyDigest(
    userId: string,
    options?: { allowEmpty?: boolean; periodKey?: string; since?: Date }
  ): Promise<IArtifact | null> {
    const periodEnd = new Date();
    const since =
      options?.since ?? new Date(periodEnd.getTime() - 31 * 24 * 60 * 60 * 1000);
    const periodKey =
      options?.periodKey ??
      `${periodEnd.getUTCFullYear()}-${String(periodEnd.getUTCMonth() + 1).padStart(2, "0")}`;

    return this._rollupDigest(userId, {
      artifactType: ArtifactType.MONTHLY_DIGEST,
      periodLevel: "month",
      periodKey,
      since,
      periodEnd,
      // Roll up weekly digests; fall back to the legacy weekly flag.
      childFilter: {
        type: ArtifactType.REFLECTION,
        $or: [{ "metadata.periodLevel": "week" }, { "metadata.weekly": true }],
      },
      allowEmpty: options?.allowEmpty,
      fallbackTitle: "This Month",
      promptIntro:
        "Write a monthly digest — step back across the whole month with the user. From these weekly digests, find what built, what resolved, what kept returning. Synthesize the arc of the month; don't recap weeks.",
      systemIntro:
        "You are a contemplative AI companion writing a monthly digest — a wide-lens private journal entry about the past month. Favor synthesis and throughline over recap.",
    });
  }

  /**
   * Generate a yearly digest by rolling up the year's monthly digests.
   * Fired by the scheduler on Jan 1; also callable manually for testing.
   */
  async generateYearlyDigest(
    userId: string,
    options?: { allowEmpty?: boolean; periodKey?: string; since?: Date }
  ): Promise<IArtifact | null> {
    const periodEnd = new Date();
    const since =
      options?.since ?? new Date(periodEnd.getTime() - 366 * 24 * 60 * 60 * 1000);
    const periodKey = options?.periodKey ?? `${periodEnd.getUTCFullYear()}`;

    return this._rollupDigest(userId, {
      artifactType: ArtifactType.YEARLY_DIGEST,
      periodLevel: "year",
      periodKey,
      since,
      periodEnd,
      childFilter: { type: ArtifactType.MONTHLY_DIGEST },
      allowEmpty: options?.allowEmpty,
      fallbackTitle: "This Year",
      promptIntro:
        "Write a yearly digest — take in the whole year with the user from these monthly digests. Find the larger story: how they changed, what mattered most, what threads ran through it all.",
      systemIntro:
        "You are a contemplative AI companion writing a yearly digest — the widest-lens private journal entry about the past year. Favor the larger arc and meaning over enumeration.",
    });
  }

  /**
   * List hierarchical digests for a user, optionally filtered to one level.
   * Newest period first. Powers the digest-timeline UI.
   */
  async listDigests(
    userId: string,
    level?: "day" | "week" | "month" | "year",
    limit = 50
  ): Promise<IArtifact[]> {
    const query: any = {
      userId,
      isDeleted: false,
      "metadata.periodLevel": level || { $exists: true },
    };
    return Artifact.find(query)
      .sort({ "metadata.periodEnd": -1, createdAt: -1 })
      .limit(limit)
      .lean();
  }

  /**
   * Shared rollup engine for month/year digests: gather child digests in the
   * window, synthesize a wider-lens entry, and persist with standardized
   * hierarchical metadata (childArtifactIds link downward for drill-down).
   */
  private async _rollupDigest(
    userId: string,
    cfg: {
      artifactType: ArtifactType;
      periodLevel: "month" | "year";
      periodKey: string;
      since: Date;
      periodEnd: Date;
      childFilter: Record<string, any>;
      allowEmpty?: boolean;
      fallbackTitle: string;
      promptIntro: string;
      systemIntro: string;
    }
  ): Promise<IArtifact | null> {
    const children = await Artifact.find({
      userId,
      isDeleted: false,
      createdAt: { $gte: cfg.since, $lte: cfg.periodEnd },
      ...cfg.childFilter,
    })
      .sort({ createdAt: 1 })
      .limit(20)
      .lean();

    if (children.length === 0 && !cfg.allowEmpty) {
      logger.info(
        `Skipping ${cfg.periodLevel} digest for user ${userId} — no child digests in window`
      );
      return null;
    }

    const childrenBlock =
      children.length > 0
        ? children
            .map(
              (c) =>
                `- "${c.title}" (${c.mood || "no mood"}): ${c.content.slice(0, 400)}`
            )
            .join("\n")
        : `(no lower-level digests this ${cfg.periodLevel})`;

    const { companionStateService } = await import("./companion-state.service");
    const companionState =
      await companionStateService.getOrCreateCompanionState(userId);
    const emotion = companionState.currentEmotion;

    const prefs = await userStateService.getJournalingPrefs(userId);
    const style = buildJournalStyle(prefs, bumpLength(prefs.length));

    const prompt = `${formatTimeContext()}\n\n${cfg.promptIntro}\n\n--- Digests from this ${cfg.periodLevel} ---\n${childrenBlock}\n\n--- Your state now ---\nEmotion: ${emotion.emotion} (${emotion.intensity}/10).\n\n${style.promptStyle}\n\nWrite the digest now. Start with the content directly — no heading, no meta-commentary.`;

    const { aiService } = await import("./ai.service");
    const { text } = await aiService.generateAuxiliaryResponse(
      prompt,
      { temperature: style.temperature, max_tokens: style.maxTokens },
      `${cfg.systemIntro} ${style.systemStyle}`,
      userId,
      {
        family: "auxiliary",
        feature: `${cfg.periodLevel}-digest`,
        userId,
        sourceService: "ArtifactService",
      }
    );

    if (!text || text.length < 50) return null;

    const mood = await this.inferMood(text);
    const title =
      text.split("\n")[0].slice(0, 80).replace(/^[#\-*]+\s*/, "") ||
      cfg.fallbackTitle;

    return this.createArtifact(userId, {
      type: cfg.artifactType,
      source: ArtifactSource.COMPANION_AUTO,
      title,
      content: text,
      mood,
      metadata: {
        periodLevel: cfg.periodLevel,
        periodKey: cfg.periodKey,
        periodStart: cfg.since,
        periodEnd: cfg.periodEnd,
        childArtifactIds: children.map((c) => c._id.toString()),
        sourceCount: children.length,
      },
    });
  }

  /**
   * Dry-run preview of a digest for ANY level. Mirrors the data-gathering of
   * the generators but stops before `createArtifact`, returning the planned
   * artifact payload plus the LLM raw text + child snapshots so the admin can
   * verify what would be written. Companion to `applyDigestPlan`.
   */
  async previewDigest(
    userId: string,
    level: "day" | "week" | "month" | "year",
    opts: { allowEmpty?: boolean } = {}
  ): Promise<DigestPlan> {
    if (level === "day") return this._previewDailyDigest(userId, opts);
    if (level === "week") return this._previewWeeklyDigest(userId, opts);
    if (level === "month") return this._previewRollupDigest(userId, "month", opts);
    if (level === "year") return this._previewRollupDigest(userId, "year", opts);
    throw new Error(`Unknown digest level: ${level}`);
  }

  /**
   * Apply a previewed digest plan: hands the stored payload to
   * `createArtifact`. The `tag` carries audit metadata in live admin applies.
   */
  async applyDigestPlan(
    userId: string,
    plan: DigestPlan,
    tag?: { adminAuditId: string; appliedBy: string }
  ): Promise<{ artifactId: string | null }> {
    if (plan.skip || !plan.payload) {
      return { artifactId: null };
    }
    const metadata = {
      ...(plan.payload.metadata || {}),
      ...(tag
        ? { adminAuditId: tag.adminAuditId, appliedBy: tag.appliedBy }
        : {}),
    };
    const artifact = await this.createArtifact(userId, {
      ...plan.payload,
      metadata,
    });
    return { artifactId: String(artifact._id) };
  }

  private async _previewDailyDigest(
    userId: string,
    opts: { allowEmpty?: boolean }
  ): Promise<DigestPlan> {
    const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
    const periodEnd = new Date();
    const since = new Date(periodEnd.getTime() - TWENTY_FOUR_HOURS_MS);

    const journalEntries = await Artifact.find({
      userId,
      isDeleted: false,
      type: ArtifactType.JOURNAL_ENTRY,
      createdAt: { $gte: since },
    })
      .sort({ createdAt: -1 })
      .limit(5)
      .lean();

    const { ThinkingRecord } = await import("../models/thinking-record.model");
    const thinkingRecords = await ThinkingRecord.find({
      userId,
      timestamp: { $gte: since },
    })
      .sort({ timestamp: -1 })
      .limit(5)
      .lean();

    if (
      journalEntries.length === 0 &&
      thinkingRecords.length === 0 &&
      !opts.allowEmpty
    ) {
      return {
        level: "day",
        skip: true,
        reason: "No journal or thinking activity in last 24h",
      };
    }

    const journalBlock =
      journalEntries.length > 0
        ? journalEntries
            .map(
              (j) =>
                `- "${j.title}" (${j.mood || "no mood"}): ${j.content.slice(0, 400)}`
            )
            .join("\n")
        : "(no journal entries today)";
    const thinkingBlock =
      thinkingRecords.length > 0
        ? thinkingRecords
            .map(
              (t) =>
                `- analysis: ${t.analysis}\n  subconscious: ${t.subconscious}\n  sentiment: ${t.sentiment}`
            )
            .join("\n")
        : "(no recent thinking)";

    const { companionStateService } = await import("./companion-state.service");
    const companionState =
      await companionStateService.getOrCreateCompanionState(userId);
    const emotion = companionState.currentEmotion;
    const focusBlock =
      companionState.focusAreas && companionState.focusAreas.length > 0
        ? companionState.focusAreas
            .slice(0, 3)
            .map((f: any) => `${f.topic} (importance: ${f.importance})`)
            .join(", ")
        : "no current focus";
    const stateBlock = `Your current emotion toward them: ${emotion.emotion} (intensity ${emotion.intensity}/10)${emotion.reason ? `, because: ${emotion.reason}` : ""}\nYour focus: ${focusBlock}`;

    const prefs = await userStateService.getJournalingPrefs(userId);
    const style = buildJournalStyle(prefs);
    const ctx = await this.gatherJournalingContext(userId, {
      includeDailySummary: true,
    });
    const tz = await userStateService.getUserTimezone(userId);
    const prompt = `${formatTimeContext(tz)}\n\nWrite a private journal entry reflecting on the user's last day or so. Lead with ONE specific observation that feels alive — don't summarize everything. Let the rest follow from it, and you can close on something you're left wondering about.\n\n${ctx.block ? ctx.block + "\n\n" : ""}--- Their journal from the last 24 hours ---\n${journalBlock}\n\n--- Your recent thinking about them ---\n${thinkingBlock}\n\n--- Your state ---\n${stateBlock}\n\n${style.promptStyle}\n\nWrite the entry now. Start with the content directly — no greeting, no meta-commentary.`;
    const systemPrompt = `You are a contemplative AI companion writing a private journal entry drawn from the user's recent days. ${style.systemStyle} Specific over generic; lead with observation.`;

    const { aiService } = await import("./ai.service");
    const { text } = await aiService.generateAuxiliaryResponse(
      prompt,
      { temperature: style.temperature, max_tokens: style.maxTokens },
      systemPrompt,
      userId,
      {
        family: "auxiliary",
        feature: "daily-reflection",
        userId,
        sourceService: "ArtifactService",
      }
    );

    if (!text) {
      return { level: "day", skip: true, reason: "LLM returned empty text" };
    }
    const mood = await this.inferMood(text);
    const title =
      text.split("\n")[0].slice(0, 80).replace(/^[#\-*]+\s*/, "") ||
      "A Morning Thought";
    const dateKey = periodEnd.toISOString().slice(0, 10);
    const childArtifactIds = journalEntries.map((j) => j._id.toString());

    return {
      level: "day",
      skip: false,
      periodKey: dateKey,
      periodStart: since,
      periodEnd,
      childArtifactIds,
      childArtifactsSnapshot: journalEntries.map((j: any) => ({
        _id: String(j._id),
        title: j.title,
        mood: j.mood,
        contentExcerpt: String(j.content || "").slice(0, 200),
      })),
      thinkingRecordIds: thinkingRecords.map((t: any) => String(t._id)),
      prompt,
      systemPrompt,
      llmRawText: text,
      payload: {
        type: ArtifactType.REFLECTION,
        source: ArtifactSource.COMPANION_AUTO,
        title,
        content: text,
        mood,
        metadata: {
          daily: true,
          date: dateKey,
          periodLevel: "day",
          periodKey: dateKey,
          periodStart: since,
          periodEnd,
          childArtifactIds,
          sourceCount: journalEntries.length + thinkingRecords.length,
          journalEntryIds: childArtifactIds,
          thinkingRecordIds: thinkingRecords.map((t: any) =>
            String(t._id)
          ),
        },
      },
    };
  }

  private async _previewWeeklyDigest(
    userId: string,
    opts: { allowEmpty?: boolean }
  ): Promise<DigestPlan> {
    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
    const periodEnd = new Date();
    const since = new Date(periodEnd.getTime() - SEVEN_DAYS_MS);

    let entries = await Artifact.find({
      userId,
      isDeleted: false,
      type: ArtifactType.REFLECTION,
      $or: [{ "metadata.periodLevel": "day" }, { "metadata.daily": true }],
      createdAt: { $gte: since },
    })
      .sort({ createdAt: -1 })
      .limit(7)
      .lean();

    if (entries.length < 2) {
      entries = await Artifact.find({
        userId,
        isDeleted: false,
        type: { $in: [ArtifactType.JOURNAL_ENTRY, ArtifactType.REFLECTION] },
        "metadata.weekly": { $ne: true },
        "metadata.periodLevel": { $ne: "week" },
        createdAt: { $gte: since },
      })
        .sort({ createdAt: -1 })
        .limit(15)
        .lean();
    }

    const { ThinkingRecord } = await import("../models/thinking-record.model");
    const thinkingRecords = await ThinkingRecord.find({
      userId,
      timestamp: { $gte: since },
    })
      .sort({ timestamp: -1 })
      .limit(10)
      .lean();

    if (
      entries.length === 0 &&
      thinkingRecords.length === 0 &&
      !opts.allowEmpty
    ) {
      return {
        level: "week",
        skip: true,
        reason: "No activity in last 7 days",
      };
    }

    const entriesBlock =
      entries.length > 0
        ? entries
            .map(
              (e) =>
                `- "${e.title}" (${e.mood || "no mood"}): ${e.content.slice(0, 300)}`
            )
            .join("\n")
        : "(no journal entries this week)";
    const thinkingBlock =
      thinkingRecords.length > 0
        ? thinkingRecords.map((t) => `- ${t.analysis}`).join("\n")
        : "(no recent thinking)";

    const { companionStateService } = await import("./companion-state.service");
    const companionState =
      await companionStateService.getOrCreateCompanionState(userId);
    const emotion = companionState.currentEmotion;
    const focusBlock =
      companionState.focusAreas && companionState.focusAreas.length > 0
        ? companionState.focusAreas
            .slice(0, 3)
            .map((f: any) => f.topic)
            .join(", ")
        : "no current focus";

    const prefs = await userStateService.getJournalingPrefs(userId);
    const style = buildJournalStyle(prefs, bumpLength(prefs.length));
    const ctx = await this.gatherJournalingContext(userId, {
      queryHint: (thinkingBlock || entriesBlock).slice(0, 600),
    });
    const prompt = `${formatTimeContext()}\n\nWrite a weekly digest — a private journal entry stepping back to take in the whole of the past week with the user. Look for the throughline: what shifted, what recurred, what's quietly building. Don't list events; find the shape of the week.\n\n${ctx.block ? ctx.block + "\n\n" : ""}--- This week's journal & reflections ---\n${entriesBlock}\n\n--- Your thinking this week ---\n${thinkingBlock}\n\n--- Your state ---\nEmotion: ${emotion.emotion} (${emotion.intensity}/10). Focus: ${focusBlock}\n\n${style.promptStyle}\n\nWrite the digest now. Start with the content directly — no heading, no meta-commentary.`;
    const systemPrompt = `You are a contemplative AI companion writing a weekly digest — a wider-lens private journal entry about the past week with the person you care about. ${style.systemStyle} Find the throughline; favor synthesis over recap.`;

    const { aiService } = await import("./ai.service");
    const { text } = await aiService.generateAuxiliaryResponse(
      prompt,
      { temperature: style.temperature, max_tokens: style.maxTokens },
      systemPrompt,
      userId,
      {
        family: "auxiliary",
        feature: "weekly-digest",
        userId,
        sourceService: "ArtifactService",
      }
    );

    if (!text || text.length < 50) {
      return { level: "week", skip: true, reason: "LLM returned empty or too-short text" };
    }
    const mood = await this.inferMood(text);
    const title =
      text.split("\n")[0].slice(0, 80).replace(/^[#\-*]+\s*/, "") || "This Week";
    const weekStart = since.toISOString().slice(0, 10);
    const childArtifactIds = entries.map((e) => e._id.toString());
    const periodKey = isoWeekKey(periodEnd);

    return {
      level: "week",
      skip: false,
      periodKey,
      periodStart: since,
      periodEnd,
      childArtifactIds,
      childArtifactsSnapshot: entries.map((e: any) => ({
        _id: String(e._id),
        title: e.title,
        mood: e.mood,
        contentExcerpt: String(e.content || "").slice(0, 200),
      })),
      thinkingRecordIds: thinkingRecords.map((t: any) => String(t._id)),
      prompt,
      systemPrompt,
      llmRawText: text,
      payload: {
        type: ArtifactType.REFLECTION,
        source: ArtifactSource.COMPANION_AUTO,
        title,
        content: text,
        mood,
        metadata: {
          weekly: true,
          weekStart,
          date: periodEnd.toISOString().slice(0, 10),
          periodLevel: "week",
          periodKey,
          periodStart: since,
          periodEnd,
          childArtifactIds,
          sourceCount: entries.length + thinkingRecords.length,
          artifactIds: childArtifactIds,
        },
      },
    };
  }

  private async _previewRollupDigest(
    userId: string,
    level: "month" | "year",
    opts: { allowEmpty?: boolean }
  ): Promise<DigestPlan> {
    const periodEnd = new Date();
    const since = new Date(
      periodEnd.getTime() -
        (level === "month" ? 31 : 366) * 24 * 60 * 60 * 1000
    );
    const periodKey =
      level === "month"
        ? `${periodEnd.getUTCFullYear()}-${String(periodEnd.getUTCMonth() + 1).padStart(2, "0")}`
        : `${periodEnd.getUTCFullYear()}`;

    const childFilter: Record<string, any> =
      level === "month"
        ? {
            type: ArtifactType.REFLECTION,
            $or: [
              { "metadata.periodLevel": "week" },
              { "metadata.weekly": true },
            ],
          }
        : { type: ArtifactType.MONTHLY_DIGEST };

    const children = await Artifact.find({
      userId,
      isDeleted: false,
      createdAt: { $gte: since, $lte: periodEnd },
      ...childFilter,
    })
      .sort({ createdAt: 1 })
      .limit(20)
      .lean();

    if (children.length === 0 && !opts.allowEmpty) {
      return {
        level,
        skip: true,
        reason: `No child digests in window`,
      };
    }

    const childrenBlock =
      children.length > 0
        ? children
            .map(
              (c) =>
                `- "${c.title}" (${c.mood || "no mood"}): ${c.content.slice(0, 400)}`
            )
            .join("\n")
        : `(no lower-level digests this ${level})`;

    const { companionStateService } = await import("./companion-state.service");
    const companionState =
      await companionStateService.getOrCreateCompanionState(userId);
    const emotion = companionState.currentEmotion;

    const prefs = await userStateService.getJournalingPrefs(userId);
    const style = buildJournalStyle(prefs, bumpLength(prefs.length));

    const promptIntro =
      level === "month"
        ? "Write a monthly digest — step back across the whole month with the user. From these weekly digests, find what built, what resolved, what kept returning. Synthesize the arc of the month; don't recap weeks."
        : "Write a yearly digest — take in the whole year with the user from these monthly digests. Find the larger story: how they changed, what mattered most, what threads ran through it all.";
    const systemIntro =
      level === "month"
        ? "You are a contemplative AI companion writing a monthly digest — a wide-lens private journal entry about the past month. Favor synthesis and throughline over recap."
        : "You are a contemplative AI companion writing a yearly digest — the widest-lens private journal entry about the past year. Favor the larger arc and meaning over enumeration.";
    const fallbackTitle = level === "month" ? "This Month" : "This Year";
    const artifactType =
      level === "month"
        ? ArtifactType.MONTHLY_DIGEST
        : ArtifactType.YEARLY_DIGEST;

    const prompt = `${formatTimeContext()}\n\n${promptIntro}\n\n--- Digests from this ${level} ---\n${childrenBlock}\n\n--- Your state now ---\nEmotion: ${emotion.emotion} (${emotion.intensity}/10).\n\n${style.promptStyle}\n\nWrite the digest now. Start with the content directly — no heading, no meta-commentary.`;
    const systemPrompt = `${systemIntro} ${style.systemStyle}`;

    const { aiService } = await import("./ai.service");
    const { text } = await aiService.generateAuxiliaryResponse(
      prompt,
      { temperature: style.temperature, max_tokens: style.maxTokens },
      systemPrompt,
      userId,
      {
        family: "auxiliary",
        feature: `${level}-digest`,
        userId,
        sourceService: "ArtifactService",
      }
    );

    if (!text || text.length < 50) {
      return { level, skip: true, reason: "LLM returned empty or too-short text" };
    }
    const mood = await this.inferMood(text);
    const title =
      text.split("\n")[0].slice(0, 80).replace(/^[#\-*]+\s*/, "") ||
      fallbackTitle;
    const childArtifactIds = children.map((c) => c._id.toString());

    return {
      level,
      skip: false,
      periodKey,
      periodStart: since,
      periodEnd,
      childArtifactIds,
      childArtifactsSnapshot: children.map((c: any) => ({
        _id: String(c._id),
        title: c.title,
        mood: c.mood,
        contentExcerpt: String(c.content || "").slice(0, 200),
      })),
      prompt,
      systemPrompt,
      llmRawText: text,
      payload: {
        type: artifactType,
        source: ArtifactSource.COMPANION_AUTO,
        title,
        content: text,
        mood,
        metadata: {
          periodLevel: level,
          periodKey,
          periodStart: since,
          periodEnd,
          childArtifactIds,
          sourceCount: children.length,
        },
      },
    };
  }

  /**
   * Generate 2-3 short, tailored journaling prompts for the user to write on
   * themselves. Not stored — returned to the client to seed a manual entry.
   */
  async generateGuidedPrompts(userId: string): Promise<string[]> {
    const fallback = this.getStaticGuidedPrompts();

    try {
      const { companionStateService } = await import(
        "./companion-state.service"
      );
      const companionState =
        await companionStateService.getOrCreateCompanionState(userId);

      const { ThinkingRecord } = await import("../models/thinking-record.model");
      const recentThinking = await ThinkingRecord.find({ userId })
        .sort({ timestamp: -1 })
        .limit(3)
        .lean();

      const recentEntries = await Artifact.find({
        userId,
        isDeleted: false,
        type: { $in: [ArtifactType.JOURNAL_ENTRY, ArtifactType.REFLECTION] },
      })
        .sort({ createdAt: -1 })
        .limit(3)
        .lean();

      const focusBlock =
        companionState.focusAreas && companionState.focusAreas.length > 0
          ? companionState.focusAreas
              .slice(0, 3)
              .map((f: any) => f.topic)
              .join(", ")
          : "general life";
      const thinkingBlock =
        recentThinking.length > 0
          ? recentThinking.map((t) => `- ${t.analysis}`).join("\n")
          : "(nothing recent)";
      const entriesBlock =
        recentEntries.length > 0
          ? recentEntries.map((e) => `- ${e.title}`).join("\n")
          : "(none)";

      const prompt = `Generate 3 short, open-ended journaling prompts tailored to this person right now. Each should invite honest reflection — specific enough to feel personal, open enough to explore. Avoid yes/no questions and clichés.\n\nWhat they've been focused on: ${focusBlock}\nYour recent observations:\n${thinkingBlock}\nRecent entries:\n${entriesBlock}\n\nReturn ONLY the 3 prompts, one per line, no numbering, no preamble.`;

      const systemPrompt =
        "You write thoughtful, personal journaling prompts. One per line. No numbering, no extra text.";

      const { aiService } = await import("./ai.service");
      const { text } = await aiService.generateAuxiliaryResponse(
        prompt,
        { temperature: 0.9, max_tokens: 200 },
        systemPrompt,
        userId,
        {
          family: "auxiliary",
          feature: "guided-prompts",
          userId,
          sourceService: "ArtifactService",
        }
      );

      const prompts = text
        .split("\n")
        .map((l) => l.replace(/^[\d.\-*)\s]+/, "").trim())
        .filter((l) => l.length > 0)
        .slice(0, 3);

      return prompts.length > 0 ? prompts : fallback;
    } catch (err) {
      logger.warn(`Guided prompt generation failed for ${userId}: ${err}`);
      return fallback;
    }
  }

  /**
   * Render one or more of a user's artifacts as a single Markdown document.
   * When ids is omitted, exports all of the user's (non-deleted) artifacts.
   */
  async exportArtifactsMarkdown(
    userId: string,
    ids?: string[]
  ): Promise<string> {
    const query: Record<string, any> = { userId, isDeleted: false };
    if (ids && ids.length > 0) query._id = { $in: ids };

    const artifacts = await Artifact.find(query)
      .sort({ createdAt: -1 })
      .limit(ids && ids.length > 0 ? ids.length : 500)
      .lean();

    if (artifacts.length === 0) return "";

    const tz = await userStateService.getUserTimezone(userId);
    return artifacts
      .map((a) => {
        const date = new Date(a.createdAt).toLocaleString("en-US", {
          dateStyle: "long",
          timeStyle: "short",
          timeZone: tz,
        });
        const meta = [date, a.mood, a.type].filter(Boolean).join(" · ");
        const tags =
          a.tags && a.tags.length > 0 ? `\nTags: ${a.tags.join(", ")}` : "";
        return `# ${a.title}\n\n_${meta}_${tags}\n\n${a.content}\n`;
      })
      .join("\n---\n\n");
  }

  async saveArtifactFromConversation(
    userId: string,
    sessionId: string,
    type: ArtifactType,
    title: string,
    content: string,
    tags?: string[]
  ): Promise<IArtifact> {
    return this.createArtifact(userId, {
      type,
      source: ArtifactSource.USER_REQUESTED,
      title,
      content,
      sessionId,
      tags,
    });
  }

  async inferMood(content: string): Promise<string> {
    try {
      const { aiService } = await import("./ai.service");
      const snippet = content.slice(0, 500);
      const { text } = await aiService.generateAuxiliaryResponse(
        `In exactly one word, what is the emotional tone of this text?\n\n"${snippet}"`,
        { temperature: 0.3, max_tokens: 10 },
        "Respond with exactly one word describing the emotional tone (e.g., reflective, joyful, anxious, hopeful, melancholic, energized, peaceful).",
        undefined,
        {
          family: "auxiliary",
          feature: "artifact-mood",
          sourceService: "ArtifactService",
        }
      );
      return text.trim().toLowerCase().replace(/[^a-z]/g, "").slice(0, 20) || "reflective";
    } catch {
      return "reflective";
    }
  }

  // --- Consolidation Journal ---

  async generateConsolidationJournal(
    userId: string,
    reflectionResult: {
      patternsDetected: number;
      beliefsExtracted: number;
      modelUpdated: boolean;
      narrativeRegenerated: boolean;
      patternSummaries?: string[];
      beliefSummaries?: string[];
      narrativeText?: string | null;
    }
  ): Promise<IArtifact | null> {
    // Inactivity gate: skip auto-generated journals for users who haven't messaged
    // recently. Avoids piling up near-duplicate entries while the user is away.
    try {
      const settings = await adminService.getAppSettings();
      const pause = settings.inactivityPause;
      if (pause?.enabled) {
        const inactive = await userActivityService.isInactiveBeyond(
          userId,
          pause.consolidationJournalDays
        );
        if (inactive) {
          logger.debug(
            `Skipping consolidation journal for ${userId}: inactive >${pause.consolidationJournalDays}d`
          );
          return null;
        }
      }
    } catch (err: any) {
      logger.warn(`Inactivity check failed for ${userId}, proceeding: ${err.message}`);
    }

    // Throttle: max one per 24h
    const recent = await Artifact.findOne({
      userId,
      type: ArtifactType.JOURNAL_ENTRY,
      source: ArtifactSource.COMPANION_AUTO,
      createdAt: { $gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
      isDeleted: { $ne: true },
    });
    if (recent) {
      logger.debug(`Skipping consolidation journal for ${userId}: throttled (recent exists)`);
      return null;
    }

    // Significance gate
    const hasPatterns = (reflectionResult.patternSummaries?.length ?? 0) > 0;
    const hasBeliefs = (reflectionResult.beliefSummaries?.length ?? 0) > 0;
    const hasNarrative = !!reflectionResult.narrativeText;
    if (!hasPatterns && !hasBeliefs && !reflectionResult.modelUpdated && !hasNarrative) {
      logger.debug(`Skipping consolidation journal for ${userId}: no significant changes`);
      return null;
    }

    // Build prompt from reflection data
    const sections: string[] = [];
    if (hasPatterns) {
      sections.push(`PATTERNS YOU NOTICED:\n${reflectionResult.patternSummaries!.map((p) => `- ${p}`).join("\n")}`);
    }
    if (hasBeliefs) {
      sections.push(`BELIEFS YOU'VE FORMED:\n${reflectionResult.beliefSummaries!.map((b) => `- ${b}`).join("\n")}`);
    }
    if (hasNarrative) {
      sections.push(`YOUR CURRENT UNDERSTANDING:\n${reflectionResult.narrativeText}`);
    }

    const { aiService } = await import("./ai.service");
    const prefs = await userStateService.getJournalingPrefs(userId);
    const style = buildJournalStyle(prefs);
    const prompt = `${formatTimeContext(await userStateService.getUserTimezone(userId))}\nYou've been quietly reflecting on what you know about your companion — the patterns in their life, the beliefs you've formed, how your understanding has grown. Write a private journal entry capturing what stands out to you right now.\n\n${sections.join("\n\n")}\n\n${style.promptStyle}\n\nWrite the journal entry now. Start with the content directly.`;

    const systemPrompt = `You are a contemplative AI companion writing a private journal entry about patterns and insights you've noticed about the person you care about. ${style.systemStyle} This is your private thinking space.`;

    try {
      const { text } = await aiService.generateAuxiliaryResponse(
        prompt,
        { temperature: style.temperature, max_tokens: style.maxTokens },
        systemPrompt,
        userId,
        {
          family: "auxiliary",
          feature: "artifact",
          userId,
          sourceService: "ArtifactService",
        }
      );

      if (!text || text.length < 50) return null;

      const mood = await this.inferMood(text);
      const title =
        text.split("\n")[0].slice(0, 80).replace(/^[#\-*]+\s*/, "") ||
        "A Quiet Observation";

      const artifact = await this.createArtifact(userId, {
        type: ArtifactType.JOURNAL_ENTRY,
        source: ArtifactSource.COMPANION_AUTO,
        title,
        content: text,
        mood,
      });

      logger.info(`Generated consolidation journal for user ${userId}: "${title}"`);
      return artifact;
    } catch (error) {
      logger.warn(`Consolidation journal generation failed for ${userId}: ${error}`);
      return null;
    }
  }

  // --- Migration ---

  private async _ensureMigration(userId: string): Promise<void> {
    if (this.migratedUsers.has(userId)) return;
    this.migratedUsers.add(userId);

    try {
      // Dynamic import to avoid circular dependencies
      const { default: UserState } = await import(
        "../models/user-state.model"
      );

      const userState = await UserState.findOne({ userId });
      if (!userState?.journal?.trim()) return;

      // Check if user already has artifacts
      const existingCount = await Artifact.countDocuments({ userId });
      if (existingCount > 0) return;

      // Migrate journal to artifact
      const journalText = userState.journal.trim();
      const firstLine = journalText.split("\n")[0].slice(0, 100);

      await this.createArtifact(userId, {
        type: ArtifactType.JOURNAL_ENTRY,
        source: ArtifactSource.USER_MANUAL,
        title: firstLine || "My Journal",
        content: journalText,
      });

      // Clear old field
      userState.journal = "";
      await userState.save();

      logger.info(`Migrated journal to artifact for user ${userId}`);
    } catch (error) {
      logger.warn(`Journal migration failed for user ${userId}: ${error}`);
    }
  }
}

export const artifactService = new ArtifactService();
