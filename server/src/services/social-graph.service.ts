import { SocialGraphEntry } from "../models/social-graph.model";
import User from "../models/user.model";
import { aiService } from "./ai.service";
import { userStateService } from "./user-state.service";
import { modelEnum } from "../constants/models";
import { loggerFactory } from "../utils/logger.service";
import {
  PEOPLE_EXTRACTION_PROMPT,
  PEOPLE_EXTRACTION_SYSTEM_PROMPT,
  PEOPLE_SUMMARY_PROMPT,
  PEOPLE_SUMMARY_SYSTEM_PROMPT,
} from "../constants/prompts";

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const logger = loggerFactory.getLogger("SocialGraphService");

/** Dry-run plan returned by `previewPeopleExtraction`. */
export interface PeopleExtractionPlan {
  conversationContext: string;
  llmRawResponse: string;
  parsedPeople: Array<{
    name: string;
    relationship: string;
    sentiment: string;
    facts: string[];
  }>;
  perPerson: Array<{
    incoming: {
      name: string;
      relationship: string;
      sentiment: string;
      facts: string[];
    };
    existing: null | {
      _id: string;
      name: string;
      relationship: string;
      sentiment: string;
      sentimentScore: number;
      keyFacts: string[];
      mentionCount: number;
      lastMentioned: Date;
    };
    plannedAction: "create" | "update";
    diff: {
      mentionCount: { from: number; to: number };
      addedKeyFacts: string[];
      relationship?: { from: string; to: string };
      sentiment?: { from: string; to: string };
    };
  }>;
}

class SocialGraphService {
  /**
   * Extract people mentions from conversation text using AI.
   * Thin wrapper over preview+apply so the dry-run tool and the live hot path
   * share one implementation.
   */
  async extractPeopleFromText(
    userId: string,
    userInput: string,
    recentMessages: Array<{ role: string; content: string }> = []
  ): Promise<void> {
    try {
      const plan = await this.previewPeopleExtraction(
        userId,
        userInput,
        recentMessages
      );
      if (!plan.parsedPeople.length) return;
      await this.applyPeoplePlan(userId, plan);
    } catch (error) {
      logger.warn(`People extraction failed for user ${userId}: ${error}`);
    }
  }

  /**
   * Compute what people-extraction WOULD write without touching the DB.
   * Returns the LLM raw text, the parsed people array, and per-person diffs
   * against the existing `SocialGraphEntry` rows. Used by the admin dry-run.
   */
  async previewPeopleExtraction(
    userId: string,
    userInput: string,
    recentMessages: Array<{ role: string; content: string }> = []
  ): Promise<PeopleExtractionPlan> {
    const conversationContext = recentMessages
      .slice(-6)
      .map((m) => `${m.role}: ${m.content}`)
      .join("\n");

    const prompt = `${PEOPLE_EXTRACTION_PROMPT}

Recent conversation:
${conversationContext}

Latest message from user:
${userInput}

JSON array:`;

    const response = await aiService.generateAuxiliaryResponse(
      prompt,
      { model: modelEnum.gemma3o4b, temperature: 0.3, max_tokens: 500 },
      PEOPLE_EXTRACTION_SYSTEM_PROMPT,
      userId,
      {
        family: "auxiliary",
        feature: "social-graph",
        userId,
        sourceService: "SocialGraphService",
      }
    );

    const llmRawResponse = response?.text || "";
    let extracted: Array<{
      name: string;
      relationship: string;
      sentiment: string;
      facts: string[];
    }> = [];

    try {
      const jsonMatch = llmRawResponse.match(/\[[\s\S]*\]/);
      if (jsonMatch) extracted = JSON.parse(jsonMatch[0]);
    } catch {
      logger.debug("Failed to parse people extraction JSON");
    }
    if (!Array.isArray(extracted)) extracted = [];

    const parsedPeople = extracted
      .filter((p) => p?.name && p.name.length >= 2)
      .map((p) => ({
        name: String(p.name).trim(),
        relationship: this.validateRelationship(String(p.relationship || "")),
        sentiment: this.validateSentiment(String(p.sentiment || "")),
        facts: Array.isArray(p.facts)
          ? p.facts.filter((f) => typeof f === "string").slice(0, 5)
          : [],
      }));

    // For each parsed person, look up existing entry + compute diff.
    const perPerson = await Promise.all(
      parsedPeople.map(async (person): Promise<PeopleExtractionPlan["perPerson"][number]> => {
        const existingRaw = await SocialGraphEntry.findOne({
          userId,
          name: {
            $regex: new RegExp(`^${this.escapeRegex(person.name)}$`, "i"),
          },
        })
          .lean()
          .exec();
        const existing = existingRaw as any;

        if (!existing) {
          return {
            incoming: person,
            existing: null,
            plannedAction: "create" as const,
            diff: {
              mentionCount: { from: 0, to: 1 },
              addedKeyFacts: person.facts,
            },
          };
        }
        const existingFacts = new Set<string>(
          (existing.keyFacts || []).map((f: string) => f.toLowerCase())
        );
        const addedKeyFacts = person.facts.filter(
          (f) => !existingFacts.has(f.toLowerCase())
        );
        return {
          incoming: person,
          existing: {
            _id: String(existing._id),
            name: existing.name,
            relationship: existing.relationship,
            sentiment: existing.sentiment,
            sentimentScore: existing.sentimentScore,
            keyFacts: existing.keyFacts || [],
            mentionCount: existing.mentionCount || 0,
            lastMentioned: existing.lastMentioned,
          },
          plannedAction: "update" as const,
          diff: {
            mentionCount: {
              from: existing.mentionCount || 0,
              to: (existing.mentionCount || 0) + 1,
            },
            addedKeyFacts,
            relationship:
              person.relationship !== "other" &&
              person.relationship !== existing.relationship
                ? { from: existing.relationship, to: person.relationship }
                : undefined,
            sentiment:
              person.sentiment !== existing.sentiment
                ? { from: existing.sentiment, to: person.sentiment }
                : undefined,
          },
        };
      })
    );

    return {
      conversationContext,
      llmRawResponse,
      parsedPeople,
      perPerson,
    };
  }

  /**
   * Apply a previously-built plan. Used by both the live wrapper and the
   * admin "Apply live" path; the `tag` carries audit metadata in live admin
   * applies so we can attribute the change later.
   */
  async applyPeoplePlan(
    userId: string,
    plan: PeopleExtractionPlan,
    tag?: { adminAuditId: string; appliedBy: string }
  ): Promise<{ upserted: string[] }> {
    const upserted: string[] = [];
    for (const item of plan.perPerson || []) {
      const entry = await this.upsertPerson(
        userId,
        {
          name: item.incoming.name,
          relationship: item.incoming.relationship,
          sentiment: item.incoming.sentiment,
          keyFacts: item.incoming.facts,
        },
        tag
      );
      if (entry?._id) upserted.push(String(entry._id));
    }
    for (const item of plan.perPerson || []) {
      this._linkPersonToMemories(userId, item.incoming.name).catch(() => {});
    }
    logger.info(
      `Applied people plan for ${userId}: ${upserted.length} upserted${tag ? ` (audit=${tag.adminAuditId})` : ""}`
    );
    return { upserted };
  }

  /**
   * Create or update a person in the social graph
   */
  async upsertPerson(
    userId: string,
    personData: {
      name: string;
      relationship?: string;
      sentiment?: string;
      keyFacts?: string[];
    },
    tag?: { adminAuditId: string; appliedBy: string }
  ): Promise<any> {
    const existing = await SocialGraphEntry.findOne({
      userId,
      name: { $regex: new RegExp(`^${this.escapeRegex(personData.name)}$`, "i") },
    }).exec();

    if (existing) {
      // Update existing entry
      existing.mentionCount += 1;
      existing.lastMentioned = new Date();

      if (personData.relationship && personData.relationship !== "other") {
        existing.relationship = personData.relationship as any;
      }
      if (personData.sentiment) {
        existing.sentiment = personData.sentiment as any;
      }

      // Merge key facts (deduplicate, cap at 10)
      if (personData.keyFacts?.length) {
        const existingFacts = new Set(
          existing.keyFacts.map((f: string) => f.toLowerCase())
        );
        for (const fact of personData.keyFacts) {
          if (!existingFacts.has(fact.toLowerCase()) && existing.keyFacts.length < 10) {
            existing.keyFacts.push(fact);
            existingFacts.add(fact.toLowerCase());
          }
        }
      }

      // Add name alias if different casing
      if (
        !existing.aliases.includes(personData.name) &&
        existing.name !== personData.name
      ) {
        existing.aliases.push(personData.name);
      }

      if (tag) {
        existing.metadata = {
          ...(existing.metadata || {}),
          adminAuditId: tag.adminAuditId,
          appliedBy: tag.appliedBy,
        };
      }

      await existing.save();
      this._projectToKnowledgeGraph(userId, existing);
      return existing;
    } else {
      // Create new entry
      const entry = new SocialGraphEntry({
        userId,
        name: personData.name,
        relationship: personData.relationship || "other",
        sentiment: personData.sentiment || "neutral",
        sentimentScore: this.sentimentToScore(personData.sentiment || "neutral"),
        keyFacts: personData.keyFacts || [],
        firstMentioned: new Date(),
        lastMentioned: new Date(),
        metadata: tag
          ? { adminAuditId: tag.adminAuditId, appliedBy: tag.appliedBy }
          : undefined,
      });

      await entry.save();
      this._projectToKnowledgeGraph(userId, entry);
      return entry;
    }
  }

  /**
   * Mirror a person into the general knowledge graph as a PERSON node.
   * One-way + best-effort: the social tab never depends on the graph, and a
   * lazy import keeps the dependency one-directional (no circular import).
   */
  private _projectToKnowledgeGraph(userId: string, entry: any): void {
    import("./knowledge-graph.service")
      .then(({ knowledgeGraphService }) =>
        knowledgeGraphService.projectPersonNode(userId, entry)
      )
      .catch((err) => logger.debug(`Knowledge graph projection failed: ${err}`));
  }

  /**
   * Get the full social graph for a user
   */
  async getUserSocialGraph(userId: string): Promise<any[]> {
    return SocialGraphEntry.find({ userId, isHidden: false })
      .sort({ mentionCount: -1 })
      .exec();
  }

  /**
   * Update a person entry (user corrections)
   */
  async updatePerson(
    userId: string,
    entryId: string,
    updates: {
      name?: string;
      relationship?: string;
      sentiment?: string;
      keyFacts?: string[];
      isConfirmedByUser?: boolean;
    }
  ): Promise<any> {
    const entry = await SocialGraphEntry.findOne({
      _id: entryId,
      userId,
    }).exec();

    if (!entry) return null;

    if (updates.name) entry.name = updates.name;
    if (updates.relationship) entry.relationship = updates.relationship as any;
    if (updates.sentiment) {
      entry.sentiment = updates.sentiment as any;
      entry.sentimentScore = this.sentimentToScore(updates.sentiment);
    }
    if (updates.keyFacts) entry.keyFacts = updates.keyFacts.slice(0, 10);
    if (updates.isConfirmedByUser !== undefined) {
      entry.isConfirmedByUser = updates.isConfirmedByUser;
    }

    await entry.save();
    return entry;
  }

  /**
   * Hide a person from the social graph
   */
  async hidePerson(userId: string, entryId: string): Promise<boolean> {
    const result = await SocialGraphEntry.updateOne(
      { _id: entryId, userId },
      { $set: { isHidden: true } }
    ).exec();
    return result.modifiedCount > 0;
  }

  /**
   * Annotate a social graph entry with `linkedUser` when a Synpse user matches
   * the person's name (case-insensitive, exact match on User.name).
   */
  async findLinkedUser(
    names: string[]
  ): Promise<{ username: string; name: string } | null> {
    for (const candidate of names) {
      const trimmed = (candidate || "").trim();
      if (!trimmed) continue;
      const user = await User.findOne(
        { name: { $regex: `^${escapeRegex(trimmed)}$`, $options: "i" } },
        { username: 1, name: 1 }
      )
        .lean()
        .exec();
      if (user) {
        return { username: (user as any).username, name: (user as any).name || trimmed };
      }
    }
    return null;
  }

  /**
   * Return social graph entries (people from the user's chats) annotated with
   * a `linkedUser` field when the person's name matches a Synpse user.
   * Skips hidden entries and entries with too few mentions to matter.
   */
  async getGraphPeopleWithUserMatches(
    userId: string,
    limit: number = 20
  ): Promise<any[]> {
    const entries = await SocialGraphEntry.find({
      userId,
      isHidden: false,
      mentionCount: { $gte: 2 },
    })
      .sort({ mentionCount: -1 })
      .limit(limit)
      .exec();

    if (entries.length === 0) return [];

    return Promise.all(
      entries.map(async (entry: any) => {
        const linkedUser = await this.findLinkedUser([
          entry.name,
          ...(entry.aliases || []),
        ]);
        return {
          _id: entry._id,
          name: entry.name,
          aliases: entry.aliases,
          relationship: entry.relationship,
          sentiment: entry.sentiment,
          sentimentScore: entry.sentimentScore,
          mentionCount: entry.mentionCount,
          lastMentioned: entry.lastMentioned,
          keyFacts: entry.keyFacts,
          aiSummary: entry.aiSummary,
          linkedUser,
        };
      })
    );
  }

  /**
   * Get people not mentioned for a given number of days
   */
  async getStaleRelationships(
    userId: string,
    daysSince: number = 14
  ): Promise<any[]> {
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - daysSince);

    return SocialGraphEntry.find({
      userId,
      isHidden: false,
      lastMentioned: { $lt: cutoff },
      mentionCount: { $gte: 3 }, // Only for people mentioned enough to matter
    })
      .sort({ mentionCount: -1 })
      .limit(5)
      .exec();
  }

  /**
   * Generate an AI summary for a person
   */
  async generateRelationshipSummary(
    userId: string,
    entryId: string
  ): Promise<string | null> {
    const entry = await SocialGraphEntry.findOne({
      _id: entryId,
      userId,
    }).exec();

    if (!entry) return null;

    const userTimezone = await userStateService.getUserTimezone(userId);
    const prompt = `${PEOPLE_SUMMARY_PROMPT}

Name: ${entry.name}
Relationship: ${entry.relationship}
Sentiment: ${entry.sentiment}
Times mentioned: ${entry.mentionCount}
Key facts: ${entry.keyFacts.join(", ") || "none"}
First mentioned: ${entry.firstMentioned.toLocaleDateString("en-US", { timeZone: userTimezone })}
Last mentioned: ${entry.lastMentioned.toLocaleDateString("en-US", { timeZone: userTimezone })}

Summary:`;

    const response = await aiService.generateAuxiliaryResponse(
      prompt,
      { temperature: 0.7, max_tokens: 100 },
      PEOPLE_SUMMARY_SYSTEM_PROMPT,
      userId,
      {
        family: "auxiliary",
        feature: "social-graph",
        userId,
        sourceService: "SocialGraphService",
      }
    );

    if (response?.text) {
      entry.aiSummary = response.text.trim();
      await entry.save();
      return entry.aiSummary;
    }

    return null;
  }

  /**
   * Get top people for context injection (sorted by mention count)
   */
  async getTopPeople(userId: string, limit: number = 8): Promise<any[]> {
    return SocialGraphEntry.find({ userId, isHidden: false })
      .sort({ mentionCount: -1 })
      .limit(limit)
      .exec();
  }

  // ─── Helpers ─────────────────────────────────────────────────────

  private validateRelationship(rel: string): string {
    const valid = [
      "friend", "family", "colleague", "partner",
      "acquaintance", "mentor", "other",
    ];
    return valid.includes(rel) ? rel : "other";
  }

  private validateSentiment(sent: string): string {
    const valid = ["positive", "negative", "neutral", "mixed"];
    return valid.includes(sent) ? sent : "neutral";
  }

  private sentimentToScore(sentiment: string): number {
    switch (sentiment) {
      case "positive": return 8;
      case "negative": return 3;
      case "mixed": return 5;
      default: return 5;
    }
  }

  /**
   * Link recent memories mentioning a person via PERSON_LINK associations.
   * Enables spreading activation to surface related memories about the same person.
   */
  private async _linkPersonToMemories(
    userId: string,
    personName: string
  ): Promise<void> {
    try {
      const { default: MemoryV2 } = await import("../models/memory-v2.model");
      const { MemoryAssociation } = await import(
        "../models/memory-association.model"
      );
      const { AssociationRelationType } = await import(
        "../models/memory-v2.model"
      );

      const escapedName = this.escapeRegex(personName);
      const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);

      const mentioningMemories = await MemoryV2.find({
        userId,
        isDeleted: { $ne: true },
        createdAt: { $gte: cutoff },
        $or: [
          { text: { $regex: new RegExp(escapedName, "i") } },
          { "episodicContext.who": { $regex: new RegExp(escapedName, "i") } },
        ],
      })
        .sort({ createdAt: -1 })
        .limit(5)
        .lean();

      if (mentioningMemories.length < 2) return;

      for (let i = 0; i < mentioningMemories.length - 1; i++) {
        for (let j = i + 1; j < mentioningMemories.length; j++) {
          const sourceId = (mentioningMemories[i] as any)._id?.toString();
          const targetId = (mentioningMemories[j] as any)._id?.toString();
          if (sourceId && targetId) {
            await (MemoryAssociation as any)
              .createBidirectional(
                userId,
                sourceId,
                targetId,
                AssociationRelationType.PERSON_LINK,
                0.7
              )
              .catch(() => {}); // Dedup handled by upsert
          }
        }
      }

      logger.debug(
        `Linked ${mentioningMemories.length} memories for person "${personName}"`
      );
    } catch (error) {
      logger.debug(`Person-memory linking failed for ${personName}: ${error}`);
    }
  }

  private escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }
}

export const socialGraphService = new SocialGraphService();
