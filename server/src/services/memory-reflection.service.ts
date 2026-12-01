import { loggerFactory } from "../utils/logger.service";
import {
  MemoryV2,
  IMemoryV2,
  CognitiveType,
  StorageTier,
} from "../models/memory-v2.model";
import { UserModel, IUserModel } from "../models/user-model.model";
import { SocialGraphEntry } from "../models/social-graph.model";
import { aiService } from "./ai.service";
import { memoryEncoderService } from "./memory-encoder.service";
import { mongoVectorDbService } from "./mongo-vector-db.service";
import { modelEnum } from "../constants/models";
import {
  REFLECTION_PATTERN_DETECTION_PROMPT,
  REFLECTION_PATTERN_DETECTION_SYSTEM_PROMPT,
  REFLECTION_BELIEF_EXTRACTION_PROMPT,
  REFLECTION_BELIEF_EXTRACTION_SYSTEM_PROMPT,
  USER_MODEL_SYNTHESIS_PROMPT,
  USER_MODEL_UPDATE_PROMPT,
  USER_MODEL_NARRATIVE_PROMPT,
  USER_MODEL_SYSTEM_PROMPT,
  PEOPLE_TRAJECTORY_PROMPT,
  PEOPLE_TRAJECTORY_SYSTEM_PROMPT,
} from "../constants/prompts";

import { formatTimeContext, formatMemoriesWithAge } from "../utils/time-context";
import { userStateService } from "./user-state.service";

const logger = loggerFactory.getLogger("MemoryReflectionService");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ReflectionResult {
  userId: string;
  patternsDetected: number;
  beliefsExtracted: number;
  peopleEnhanced: number;
  modelUpdated: boolean;
  narrativeRegenerated: boolean;
  durationMs: number;
  patternSummaries?: string[];
  beliefSummaries?: string[];
  narrativeText?: string | null;
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

class MemoryReflectionService {
  // -----------------------------------------------------------------------
  // Main orchestrator
  // -----------------------------------------------------------------------

  async runReflection(userId: string): Promise<ReflectionResult> {
    const startTime = Date.now();
    logger.info(`Starting reflection for user ${userId}`);

    const result: ReflectionResult = {
      userId,
      patternsDetected: 0,
      beliefsExtracted: 0,
      peopleEnhanced: 0,
      modelUpdated: false,
      narrativeRegenerated: false,
      durationMs: 0,
    };

    try {
      // 1. Detect patterns from episodic/emotional memories
      const patternResult = await this.detectPatterns(userId);
      result.patternsDetected = patternResult.count;
      result.patternSummaries = patternResult.summaries;

      // 2. Extract beliefs from semantic memories
      const beliefResult = await this.extractBeliefs(userId);
      result.beliefsExtracted = beliefResult.count;
      result.beliefSummaries = beliefResult.summaries;

      // 3. Enhance people graph with trajectory and opinions
      result.peopleEnhanced = await this.enhancePeopleGraph(userId);

      // 4. Update the persistent user model
      result.modelUpdated = await this.updateUserModel(userId);

      // 5. Regenerate narrative cache if model changed
      if (result.modelUpdated) {
        const narrative = await this._generateNarrative(userId);
        result.narrativeRegenerated = !!narrative;
        result.narrativeText = narrative || null;
      }

      // Update reflection metadata
      await UserModel.updateOne(
        { userId },
        {
          $set: { lastReflectionAt: new Date() },
          $inc: { reflectionCount: 1 },
        }
      );

      result.durationMs = Date.now() - startTime;
      logger.info(
        `Reflection complete for user ${userId}: ${result.patternsDetected} patterns, ${result.beliefsExtracted} beliefs, ${result.peopleEnhanced} people enhanced (${result.durationMs}ms)`
      );
    } catch (error) {
      logger.error(`Reflection failed for user ${userId}`, error);
      result.durationMs = Date.now() - startTime;
    }

    return result;
  }

  // -----------------------------------------------------------------------
  // Pattern detection — intuition, not analytics
  // -----------------------------------------------------------------------

  async detectPatterns(userId: string): Promise<{ count: number; summaries: string[] }> {
    try {
      // Get episodic + emotional memories from last 30 days
      const cutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
      const memories = await MemoryV2.find({
        userId,
        cognitiveType: { $in: [CognitiveType.EPISODIC, CognitiveType.EMOTIONAL] },
        isDeleted: { $ne: true },
        createdAt: { $gte: cutoff },
      })
        .sort({ createdAt: -1 })
        .limit(100)
        .lean()
        .exec();

      if (memories.length < 5) return { count: 0, summaries: [] };

      // Statistical analysis: group by day-of-week and time-of-day
      const dayBuckets: Record<string, { emotions: string[]; count: number }> = {};
      const timeBuckets: Record<string, { emotions: string[]; count: number }> = {};

      for (const m of memories) {
        const date = new Date(m.createdAt);
        const day = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][date.getDay()];
        const period = date.getHours() < 12 ? "morning" : date.getHours() < 17 ? "afternoon" : date.getHours() < 21 ? "evening" : "night";

        if (!dayBuckets[day]) dayBuckets[day] = { emotions: [], count: 0 };
        dayBuckets[day].count++;

        if (!timeBuckets[period]) timeBuckets[period] = { emotions: [], count: 0 };
        timeBuckets[period].count++;

        for (const tag of (m as IMemoryV2).emotionalTags || []) {
          dayBuckets[day].emotions.push(tag.emotion);
          timeBuckets[period].emotions.push(tag.emotion);
        }
      }

      // Find patterns: 3+ instances of same emotion on same day/time
      const rawPatterns: string[] = [];

      for (const [day, data] of Object.entries(dayBuckets)) {
        const emotionCounts: Record<string, number> = {};
        for (const e of data.emotions) {
          emotionCounts[e] = (emotionCounts[e] || 0) + 1;
        }
        for (const [emotion, count] of Object.entries(emotionCounts)) {
          if (count >= 3) {
            rawPatterns.push(
              `On ${day}s, user shows "${emotion}" emotion ${count} times out of ${data.count} interactions`
            );
          }
        }
      }

      // Topic frequency: find topics appearing much more in recent week vs prior
      const oneWeekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
      const recentTags: Record<string, number> = {};
      const olderTags: Record<string, number> = {};

      for (const m of memories) {
        const bucket = new Date(m.createdAt) > oneWeekAgo ? recentTags : olderTags;
        for (const tag of (m as IMemoryV2).tags || []) {
          bucket[tag] = (bucket[tag] || 0) + 1;
        }
      }

      for (const [tag, recentCount] of Object.entries(recentTags)) {
        const olderCount = olderTags[tag] || 0;
        if (recentCount >= 3 && recentCount > olderCount * 2) {
          rawPatterns.push(
            `Topic "${tag}" appeared ${recentCount} times this week vs ${olderCount} times prior — significant increase`
          );
        }
      }

      if (rawPatterns.length === 0) return { count: 0, summaries: [] };

      // LLM: rephrase as natural observations
      const prompt = `${formatTimeContext(await userStateService.getUserTimezone(userId))}\n${REFLECTION_PATTERN_DETECTION_PROMPT}\n\nRaw patterns:\n${rawPatterns.map((p) => `- ${p}`).join("\n")}\n\nRephrase each as a JSON array of {"observation": "...", "importance": 1-10}:`;

      const { text } = await aiService.generateAuxiliaryResponse(
        prompt,
        { temperature: 0.65, max_tokens: 400 },
        REFLECTION_PATTERN_DETECTION_SYSTEM_PROMPT,
        userId,
        {
          family: "auxiliary",
          feature: "memory-reflection",
          userId,
          sourceService: "MemoryReflectionService",
        }
      );

      if (!text) return { count: 0, summaries: [] };

      let observations: Array<{ observation: string; importance: number }> = [];
      try {
        const match = text.match(/\[[\s\S]*\]/);
        if (match) observations = JSON.parse(match[0]);
      } catch {
        return { count: 0, summaries: [] };
      }

      // Store as CRYSTALLIZED memories, dedup against existing patterns
      let created = 0;
      const summaries: string[] = [];
      for (const obs of observations) {
        if (!obs.observation || obs.observation.length < 10) continue;

        // Dedup check
        const similar = await mongoVectorDbService.searchSimilar(
          userId,
          obs.observation,
          "memory",
          1
        );
        if (similar.length > 0 && similar[0].score > 0.85) continue;

        await memoryEncoderService.encodeInsight(userId, {
          text: obs.observation,
          type: "FACT",
          importance: Math.min(10, Math.max(5, obs.importance || 7)),
          duration: "PERMANENT",
        });

        // Update V2 to mark as reflection output
        // The encodeInsight creates via addMemory which dual-writes V2
        // We'll tag it afterward
        const recentV2 = await MemoryV2.findOne({
          userId,
          text: obs.observation,
          isDeleted: { $ne: true },
        })
          .sort({ createdAt: -1 })
          .exec();

        if (recentV2) {
          recentV2.cognitiveType = CognitiveType.SEMANTIC;
          recentV2.storageTier = StorageTier.CRYSTALLIZED;
          recentV2.tags = [...new Set([...(recentV2.tags || []), "pattern", "reflection"])];
          await recentV2.save();
        }

        summaries.push(obs.observation);
        created++;
      }

      return { count: created, summaries };
    } catch (error) {
      logger.warn("Pattern detection failed", error);
      return { count: 0, summaries: [] };
    }
  }

  // -----------------------------------------------------------------------
  // Belief extraction
  // -----------------------------------------------------------------------

  async extractBeliefs(userId: string): Promise<{ count: number; summaries: string[] }> {
    try {
      const userTimezone = await userStateService.getUserTimezone(userId);
      // Get high-strength SEMANTIC memories
      const memories = await MemoryV2.find({
        userId,
        cognitiveType: CognitiveType.SEMANTIC,
        isDeleted: { $ne: true },
        baseStrength: { $gte: 0.3 },
      })
        .sort({ baseStrength: -1, importance: -1 })
        .limit(30)
        .lean()
        .exec();

      if (memories.length < 5) return { count: 0, summaries: [] };

      const memoryTexts = (memories as IMemoryV2[])
        .map((m) => {
          const age = m.createdAt ? `, ${new Date(m.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: userTimezone })}` : "";
          return `- ${m.text} (strength: ${m.baseStrength?.toFixed(2)}${age})`;
        })
        .join("\n");

      const prompt = `${formatTimeContext(userTimezone)}\n${REFLECTION_BELIEF_EXTRACTION_PROMPT}\n\nKnown facts about the user:\n${memoryTexts}`;

      const { text } = await aiService.generateAuxiliaryResponse(
        prompt,
        { temperature: 0.55, max_tokens: 400 },
        REFLECTION_BELIEF_EXTRACTION_SYSTEM_PROMPT,
        userId,
        {
          family: "auxiliary",
          feature: "memory-reflection",
          userId,
          sourceService: "MemoryReflectionService",
        }
      );

      if (!text) return { count: 0, summaries: [] };

      let beliefs: Array<{ belief: string; confidence: number; evidence: string }> = [];
      try {
        const match = text.match(/\[[\s\S]*\]/);
        if (match) beliefs = JSON.parse(match[0]);
      } catch {
        return { count: 0, summaries: [] };
      }

      let created = 0;
      const summaries: string[] = [];
      for (const b of beliefs) {
        if (!b.belief || b.belief.length < 10 || (b.confidence || 0) < 0.5) continue;

        // Dedup
        const similar = await mongoVectorDbService.searchSimilar(
          userId,
          b.belief,
          "memory",
          1
        );
        if (similar.length > 0 && similar[0].score > 0.85) continue;

        await memoryEncoderService.encodeInsight(userId, {
          text: b.belief,
          type: "FACT",
          importance: Math.round(b.confidence * 10),
          duration: "PERMANENT",
        });

        // Tag as belief reflection
        const recentV2 = await MemoryV2.findOne({
          userId,
          text: b.belief,
          isDeleted: { $ne: true },
        })
          .sort({ createdAt: -1 })
          .exec();

        if (recentV2) {
          recentV2.cognitiveType = CognitiveType.SEMANTIC;
          recentV2.storageTier = StorageTier.CRYSTALLIZED;
          recentV2.tags = [...new Set([...(recentV2.tags || []), "belief", "reflection"])];
          await recentV2.save();
        }

        summaries.push(b.belief);
        created++;
      }

      return { count: created, summaries };
    } catch (error) {
      logger.warn("Belief extraction failed", error);
      return { count: 0, summaries: [] };
    }
  }

  // -----------------------------------------------------------------------
  // People graph enhancement
  // -----------------------------------------------------------------------

  async enhancePeopleGraph(userId: string): Promise<number> {
    try {
      const userTimezone = await userStateService.getUserTimezone(userId);
      const people = await SocialGraphEntry.find({
        userId,
        isHidden: false,
        mentionCount: { $gte: 3 },
      })
        .sort({ mentionCount: -1 })
        .limit(10)
        .exec();

      if (people.length === 0) return 0;

      let enhanced = 0;

      for (const person of people) {
        // Get episodic memories mentioning this person
        const personMemories = await MemoryV2.find({
          userId,
          cognitiveType: CognitiveType.EPISODIC,
          isDeleted: { $ne: true },
          "episodicContext.who": {
            $regex: new RegExp(person.name, "i"),
          },
        })
          .sort({ createdAt: -1 })
          .limit(10)
          .lean()
          .exec();

        if (personMemories.length < 2) continue;

        // Update recentEvents (keep last 5)
        const recentEvents = personMemories.slice(0, 5).map((m: any) => ({
          summary: m.episodicContext?.what || m.text.substring(0, 100),
          date: m.createdAt,
          sentiment: m.episodicContext?.emotionalValence || 0,
        }));

        // LLM: assess trajectory and form companion opinion
        const eventsText = personMemories
          .map((m: any) => {
            const date = m.createdAt ? new Date(m.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: userTimezone }) : "";
            return `- ${date ? `[${date}] ` : ""}${m.text.substring(0, 150)}`;
          })
          .join("\n");

        const prompt = `${formatTimeContext(userTimezone)}\n${PEOPLE_TRAJECTORY_PROMPT}

Person: ${person.name} (${person.relationship})
Current sentiment: ${person.sentiment}
Key facts: ${person.keyFacts.join(", ") || "none"}
Times mentioned: ${person.mentionCount}

Recent events involving them:
${eventsText}

Respond as JSON: {"trajectory": "improving|stable|declining|unknown", "opinion": "your genuine 1-sentence take"}`;

        try {
          const { text } = await aiService.generateAuxiliaryResponse(
            prompt,
            { temperature: 0.65, max_tokens: 150 },
            PEOPLE_TRAJECTORY_SYSTEM_PROMPT,
            userId,
            {
              family: "auxiliary",
              feature: "memory-reflection",
              userId,
              sourceService: "MemoryReflectionService",
            }
          );

          if (text) {
            const match = text.match(/\{[\s\S]*\}/);
            if (match) {
              const parsed = JSON.parse(match[0]);

              (person as any).recentEvents = recentEvents;
              if (parsed.trajectory) person.trajectory = parsed.trajectory;
              if (parsed.opinion) person.companionOpinion = parsed.opinion;

              await person.save();
              enhanced++;
            }
          }
        } catch {
          // Update events even if LLM fails
          (person as any).recentEvents = recentEvents;
          await person.save();
          enhanced++;
        }
      }

      return enhanced;
    } catch (error) {
      logger.warn("People graph enhancement failed", error);
      return 0;
    }
  }

  // -----------------------------------------------------------------------
  // User model — incremental update
  // -----------------------------------------------------------------------

  async updateUserModel(userId: string): Promise<boolean> {
    try {
      const userTimezone = await userStateService.getUserTimezone(userId);
      // Get or create the persistent model
      let model = await UserModel.findOne({ userId }).exec();
      const isFirstRun = !model;

      if (!model) {
        model = new UserModel({ userId });
        await model.save();
      }

      // Gather evidence: CRYSTALLIZED + strong CONSOLIDATED memories
      const memories = await MemoryV2.find({
        userId,
        isDeleted: { $ne: true },
        $or: [
          { storageTier: StorageTier.CRYSTALLIZED },
          { storageTier: StorageTier.CONSOLIDATED, baseStrength: { $gte: 0.5 } },
        ],
      })
        .sort({ importance: -1, baseStrength: -1 })
        .limit(50)
        .lean()
        .exec();

      if (memories.length < 3) return false;

      let memoryTexts = (memories as IMemoryV2[])
        .map((m) => {
          const typeLabel = m.cognitiveType || "unknown";
          const age = m.createdAt ? `, ${new Date(m.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: userTimezone })}` : "";
          return `[${typeLabel}${age}] ${m.text}`;
        })
        .join("\n");

      // Enhance with procedural patterns (Phase 6)
      try {
        const { ProceduralPattern } = await import("../models/procedural-pattern.model");
        const patterns = await ProceduralPattern.find({
          userId,
          isActive: true,
          strength: { $gte: 0.3 },
        }).lean();
        if (patterns.length > 0) {
          memoryTexts +=
            "\n" +
            patterns.map((p) => `[procedural] ${p.observation}`).join("\n");
        }
      } catch {
        // Non-critical
      }

      // Choose synthesis or update prompt
      const currentModelJson = isFirstRun
        ? null
        : JSON.stringify(
            {
              personalFacts: model.personalFacts,
              personalityTraits: model.personalityTraits,
              lifeSituation: model.lifeSituation?.narrative || "",
              emotionalPatterns: model.emotionalPatterns,
              goalsAndValues: model.goalsAndValues,
              communicationPreferences: model.communicationPreferences,
            },
            null,
            2
          );

      const prompt = isFirstRun
        ? `${formatTimeContext(userTimezone)}\n${USER_MODEL_SYNTHESIS_PROMPT}\n\nMemories:\n${memoryTexts}\n\nBuild the model as JSON with these domains: personalFacts (array of {key, value, confidence}), personalityTraits (array of {trait, evidence, confidence}), lifeSituation (string narrative), emotionalPatterns (array of {pattern, frequency, trigger?}), goalsAndValues (array of {item, type: "goal"|"value", importance}), communicationPreferences (array of {preference, evidence}).`
        : `${formatTimeContext(userTimezone)}\n${USER_MODEL_UPDATE_PROMPT}\n\nCurrent model:\n${currentModelJson}\n\nNew evidence from recent conversations:\n${memoryTexts}\n\nReturn the UPDATED model as JSON with the same structure. Only modify domains where the evidence warrants it.`;

      const { text } = await aiService.generateAuxiliaryResponse(
        prompt,
        { max_tokens: 1000, temperature: 0.3 },
        USER_MODEL_SYSTEM_PROMPT,
        userId,
        {
          family: "auxiliary",
          feature: "memory-reflection",
          userId,
          sourceService: "MemoryReflectionService",
        }
      );

      if (!text) return false;

      // Parse the updated model
      const match = text.match(/\{[\s\S]*\}/);
      if (!match) return false;

      let parsed: any;
      try {
        parsed = JSON.parse(match[0]);
      } catch {
        logger.warn("Failed to parse user model JSON");
        return false;
      }

      const now = new Date();

      // Apply updates to each domain. Schema marks several string fields as
      // required, so drop entries where the LLM omitted them rather than
      // coercing to "" (which fails validation and aborts the whole save).
      const nonEmpty = (v: any): v is string =>
        typeof v === "string" && v.trim().length > 0;

      if (Array.isArray(parsed.personalFacts)) {
        model.personalFacts = parsed.personalFacts
          .filter((f: any) => nonEmpty(f?.key) && nonEmpty(f?.value))
          .map((f: any) => ({
            key: f.key,
            value: f.value,
            confidence: Math.min(1, Math.max(0, f.confidence || 0.5)),
            lastUpdated: now,
          }));
      }

      if (Array.isArray(parsed.personalityTraits)) {
        model.personalityTraits = parsed.personalityTraits
          .filter((t: any) => nonEmpty(t?.trait))
          .map((t: any) => ({
            trait: t.trait,
            evidence: nonEmpty(t.evidence) ? t.evidence : "",
            confidence: Math.min(1, Math.max(0, t.confidence || 0.5)),
            lastUpdated: now,
          }));
      }

      if (typeof parsed.lifeSituation === "string" && parsed.lifeSituation.length > 0) {
        model.lifeSituation = { narrative: parsed.lifeSituation, lastUpdated: now };
      }

      if (Array.isArray(parsed.emotionalPatterns)) {
        model.emotionalPatterns = parsed.emotionalPatterns
          .filter((p: any) => nonEmpty(p?.pattern))
          .map((p: any) => ({
            pattern: p.pattern,
            frequency: nonEmpty(p.frequency) ? p.frequency : "sometimes",
            trigger: p.trigger,
            lastUpdated: now,
          }));
      }

      if (Array.isArray(parsed.goalsAndValues)) {
        model.goalsAndValues = parsed.goalsAndValues
          .filter((g: any) => nonEmpty(g?.item))
          .map((g: any) => ({
            item: g.item,
            type: g.type === "value" ? "value" : "goal",
            importance: Math.min(10, Math.max(1, g.importance || 5)),
            lastUpdated: now,
          }));
      }

      if (Array.isArray(parsed.communicationPreferences)) {
        model.communicationPreferences = parsed.communicationPreferences
          .filter((c: any) => nonEmpty(c?.preference))
          .map((c: any) => ({
            preference: c.preference,
            evidence: nonEmpty(c.evidence) ? c.evidence : "",
            lastUpdated: now,
          }));
      }

      await model.save();
      logger.info(
        `User model ${isFirstRun ? "created" : "updated"} for user ${userId}`
      );
      return true;
    } catch (error) {
      logger.warn("User model update failed", error);
      return false;
    }
  }

  // -----------------------------------------------------------------------
  // Narrative for prompt injection
  // -----------------------------------------------------------------------

  async getNarrativeForPrompt(userId: string): Promise<string | null> {
    try {
      const model = await UserModel.findOne({ userId }).lean().exec();
      if (!model) return null;

      // Check if cached narrative is fresh (less than 24h old)
      if (
        model.narrativeCache?.text &&
        model.narrativeCache.generatedAt &&
        Date.now() - new Date(model.narrativeCache.generatedAt).getTime() <
          24 * 60 * 60 * 1000
      ) {
        return model.narrativeCache.text;
      }

      // Regenerate
      return this._generateNarrative(userId);
    } catch (error) {
      logger.warn("Failed to get narrative for prompt", error);
      return null;
    }
  }

  private async _generateNarrative(userId: string): Promise<string | null> {
    const model = await UserModel.findOne({ userId }).exec();
    if (!model) return null;

    // Check if model has enough data
    const hasFacts = model.personalFacts.length > 0;
    const hasTraits = model.personalityTraits.length > 0;
    const hasLife = model.lifeSituation?.narrative?.length > 0;
    if (!hasFacts && !hasTraits && !hasLife) return null;

    const modelSummary = [
      model.personalFacts.length > 0
        ? `Facts: ${model.personalFacts.map((f) => `${f.key}: ${f.value}`).join(", ")}`
        : "",
      model.personalityTraits.length > 0
        ? `Traits: ${model.personalityTraits.map((t) => t.trait).join(", ")}`
        : "",
      hasLife ? `Life: ${model.lifeSituation.narrative}` : "",
      model.emotionalPatterns.length > 0
        ? `Patterns: ${model.emotionalPatterns.map((p) => p.pattern).join("; ")}`
        : "",
      model.goalsAndValues.length > 0
        ? `Values/Goals: ${model.goalsAndValues.map((g) => g.item).join(", ")}`
        : "",
      model.communicationPreferences.length > 0
        ? `Communication: ${model.communicationPreferences.map((c) => c.preference).join("; ")}`
        : "",
    ]
      .filter(Boolean)
      .join("\n");

    const { text } = await aiService.generateAuxiliaryResponse(
      `${formatTimeContext(await userStateService.getUserTimezone(userId))}\n${USER_MODEL_NARRATIVE_PROMPT}\n\nStructured understanding:\n${modelSummary}`,
      { max_tokens: 350, temperature: 0.7 },
      USER_MODEL_SYSTEM_PROMPT,
      userId,
      {
        family: "auxiliary",
        feature: "memory-reflection",
        userId,
        sourceService: "MemoryReflectionService",
      }
    );

    if (!text || text.length < 20) return null;

    // Cache the narrative
    await UserModel.updateOne(
      { userId },
      {
        $set: {
          "narrativeCache.text": text.trim(),
          "narrativeCache.generatedAt": new Date(),
        },
      }
    );

    return text.trim();
  }
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

export const memoryReflectionService = new MemoryReflectionService();
export default memoryReflectionService;
