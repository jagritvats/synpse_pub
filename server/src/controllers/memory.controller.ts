import { Request, Response, Router } from "express";
import {
  memoryService,
  MemoryType,
  MemoryCategory,
} from "../services/memory.service";

import { MemoryV2, CognitiveType, StorageTier, AssociationRelationType } from "../models/memory-v2.model";
import { MemoryAssociation } from "../models/memory-association.model";
import { Memory } from "../models/memory.model";
import Message from "../models/message.model";
import { mongoVectorDbService } from "../services/mongo-vector-db.service";
import { embeddingService } from "../services/embedding.service";
import { loggerFactory } from "../utils/logger.service";

const memoryLogger = loggerFactory.getLogger("MemoryController");

const router = Router();

/**
 * Get all memories for the authenticated user
 *
 * GET /api/memories?type=<memory_type>
 */
router.get("/", async (req: Request, res: Response) => {
  const userId = req.user.id;
  const type = req.query.type as MemoryType | undefined;

  // Validate memory type if provided
  if (type && !Object.values(MemoryType).includes(type)) {
    return res.status(400).json({
      success: false,
      message: "Invalid memory type",
    });
  }

  const memories = await memoryService.getUserMemories(userId, type);

  return res.status(200).json({
    success: true,
    data: memories,
  });
});

/**
 * Get AI-extracted insights for the authenticated user
 *
 * GET /api/memories/insights?page=1&limit=20&insightType=FACT
 */
router.get(
  "/insights",
  async (req: Request, res: Response) => {
    const userId = req.user.id;
    const page = Math.max(1, parseInt((req.query.page as string) || "1", 10));
    const limit = Math.min(100, Math.max(1, parseInt((req.query.limit as string) || "20", 10)));
    const insightType = req.query.insightType as string | undefined;
    const skip = (page - 1) * limit;

    try {
      const matchFilter: any = {
        userId,
        "metadata.source": "insight-extraction",
        isDeleted: { $ne: true },
      };
      if (insightType) {
        matchFilter["metadata.insightType"] = insightType;
      }

      const [insights, totalCount, typeCounts] = await Promise.all([
        Memory.find(matchFilter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .select("text type category importance createdAt metadata")
          .lean(),
        Memory.countDocuments(matchFilter),
        Memory.aggregate([
          {
            $match: {
              userId,
              "metadata.source": "insight-extraction",
              isDeleted: { $ne: true },
            },
          },
          { $group: { _id: "$metadata.insightType", count: { $sum: 1 } } },
        ]),
      ]);

      const stats = typeCounts.reduce(
        (acc: Record<string, number>, item: any) => {
          if (item._id) acc[item._id] = item.count;
          return acc;
        },
        {}
      );

      return res.json({
        success: true,
        data: {
          insights,
          total: totalCount,
          page,
          limit,
          stats,
        },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to fetch insights",
        error: (error as Error).message,
      });
    }
  }
);

/**
 * Search memories by text
 *
 * GET /api/memories/search?q=<search_term>
 */
router.get("/search", async (req: Request, res: Response) => {
  const userId = req.user.id;
  const searchTerm = (req.query.q as string) || "";

  const limit = Math.min(parseInt(req.query.limit as string) || 50, 50);
  // memoryService.searchMemories does not exist — using direct MongoDB query
  const memories = await Memory.find({ userId, text: { $regex: searchTerm, $options: 'i' }, isDeleted: { $ne: true } }).sort({ createdAt: -1 }).limit(limit).lean();

  return res.status(200).json({
    success: true,
    data: memories,
  });
});

/**
 * Semantic search in memories
 *
 * GET /api/memories/semantic-search?q=<search_term>&limit=<limit>
 */
router.get(
  "/semantic-search",
  async (req: Request, res: Response) => {
    const userId = req.user.id;
    const searchTerm = (req.query.q as string) || "";
    const limit = parseInt((req.query.limit as string) || "10", 10);

    try {
      // memoryService.semanticSearchMemories does not exist — using embedding + vector search
      const embedding = await embeddingService.embedText(searchTerm);
      const memories = embedding
        ? await mongoVectorDbService.searchSimilar(userId, searchTerm, "memory", limit)
        : [];

      return res.status(200).json({
        success: true,
        data: memories,
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Error performing semantic search",
        error: (error as Error).message,
      });
    }
  }
);

/**
 * Get a specific memory by ID
 *
 * GET /api/memories/:id
 */
router.get("/:id", async (req: Request, res: Response) => {
  const memoryId = req.params.id;
  const memory = await memoryService.getMemory(memoryId);

  if (!memory) {
    return res.status(404).json({
      success: false,
      message: "Memory not found",
    });
  }

  // Check if the memory belongs to the requesting user
  if (memory.userId !== req.user.id) {
    return res.status(403).json({
      success: false,
      message: "Access denied",
    });
  }

  return res.status(200).json({
    success: true,
    data: memory,
  });
});

/**
 * Create a new memory
 *
 * POST /api/memories
 */
router.post("/", async (req: Request, res: Response) => {
  const userId = req.user.id;
  const { text, type, source, metadata, importance } = req.body;

  if (!text || !type || !source) {
    return res.status(400).json({
      success: false,
      message: "Text, type, and source are required",
    });
  }

  // Validate memory type
  if (!Object.values(MemoryType).includes(type)) {
    return res.status(400).json({
      success: false,
      message: "Invalid memory type",
    });
  }

  try {
    const memory = await memoryService.addMemory(
      userId,
      text,
      type,
      source,
      metadata,
      importance
    );

    return res.status(201).json({
      success: true,
      data: memory,
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Failed to create memory",
      error: (error as Error).message,
    });
  }
});

/**
 * Update an existing memory
 *
 * PUT /api/memories/:id
 */
router.put("/:id", async (req: Request, res: Response) => {
  const memoryId = req.params.id;
  const { text, type, source, metadata, importance } = req.body;

  const existingMemory = await memoryService.getMemory(memoryId);

  if (!existingMemory) {
    return res.status(404).json({
      success: false,
      message: "Memory not found",
    });
  }

  // Check if the memory belongs to the requesting user
  if (existingMemory.userId !== req.user.id) {
    return res.status(403).json({
      success: false,
      message: "Access denied",
    });
  }

  // Validate memory type if provided
  if (type && !Object.values(MemoryType).includes(type as MemoryType)) {
    return res.status(400).json({
      success: false,
      message: "Invalid memory type",
    });
  }

  // Prepare updates
  const updates: Record<string, any> = {};

  if (text !== undefined) updates.text = text;
  if (type !== undefined) updates.type = type as MemoryType;
  if (source !== undefined) updates.source = source;
  if (metadata !== undefined) updates.metadata = metadata;
  if (importance !== undefined) updates.importance = importance;

  const updatedMemory = await memoryService.updateMemory(memoryId, updates);

  return res.status(200).json({
    success: true,
    data: updatedMemory,
  });
});

/**
 * Delete a memory
 *
 * DELETE /api/memories/:id
 */
router.delete("/:id", async (req: Request, res: Response) => {
  const memoryId = req.params.id;

  const existingMemory = await memoryService.getMemory(memoryId);

  if (!existingMemory) {
    return res.status(404).json({
      success: false,
      message: "Memory not found",
    });
  }

  // Check if the memory belongs to the requesting user
  if (existingMemory.userId !== req.user.id) {
    return res.status(403).json({
      success: false,
      message: "Access denied",
    });
  }

  try {
    const deleted = await memoryService.deleteMemory(memoryId);

    return res.status(200).json({
      success: deleted,
      message: deleted
        ? "Memory deleted successfully"
        : "Failed to delete memory",
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Error deleting memory",
      error: (error as Error).message,
    });
  }
});

/**
 * Generate a summary from recent memories
 *
 * GET /api/memories/summary
 */
router.get("/summary", async (req: Request, res: Response) => {
  const userId = req.user.id;
  const memories = await memoryService.getUserMemories(userId);

  if (memories.length === 0) {
    return res.status(200).json({
      success: true,
      data: "No memories available.",
    });
  }

  // memoryService.generateSummaryFromMemories does not exist — using simple join
  const summary = memories.map((m: any) => m.text).join("\n---\n");

  return res.status(200).json({
    success: true,
    data: summary,
  });
});

/**
 * Get all memories for a user
 */
export const getUserMemories = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const { type } = req.query;

    let memoryType: MemoryType | undefined = undefined;
    if (type && Object.values(MemoryType).includes(type as MemoryType)) {
      memoryType = type as MemoryType;
    }

    const memories = await memoryService.getUserMemories(userId, memoryType);

    return res.json({
      success: true,
      data: memories,
    });
  } catch (error) {
    console.error("Error getting user memories:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve memories",
      error: (error as Error).message,
    });
  }
};

/**
 * Get memories by category
 */
export const getMemoriesByCategory = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const { category } = req.params;

    if (
      !category ||
      !Object.values(MemoryCategory).includes(category as MemoryCategory)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid memory category",
      });
    }

    const limit = Math.min(parseInt(req.query.limit as string) || 50, 50);
    // memoryService.getMemoriesByCategory does not exist — using direct MongoDB query
    const memories = await Memory.find({ userId, category: category as MemoryCategory, isDeleted: { $ne: true } }).sort({ createdAt: -1 }).limit(limit).lean();

    return res.json({
      success: true,
      data: memories,
    });
  } catch (error) {
    console.error("Error getting memories by category:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to retrieve memories by category",
      error: (error as Error).message,
    });
  }
};

/**
 * Add a new memory
 */
export const addMemory = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const {
      text,
      type = MemoryType.MEDIUM_TERM,
      source,
      metadata,
      importance = 5,
    } = req.body;

    if (!text) {
      return res.status(400).json({
        success: false,
        message: "Text is required",
      });
    }

    if (!source) {
      return res.status(400).json({
        success: false,
        message: "Source is required",
      });
    }

    const memory = await memoryService.addMemory(
      userId,
      text,
      type as MemoryType,
      source,
      metadata,
      importance
    );

    return res.status(201).json({
      success: true,
      data: memory,
    });
  } catch (error) {
    console.error("Error adding memory:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to add memory",
      error: (error as Error).message,
    });
  }
};

/**
 * Add AI-generated memory
 */
export const addAIGeneratedMemory = async (req: Request, res: Response) => {
  try {
    const { userId } = req.params;
    const {
      text,
      type = MemoryType.MEDIUM_TERM,
      category = MemoryCategory.FACT,
      importance = 7,
      relatedMemories = [],
    } = req.body;

    if (!text) {
      return res.status(400).json({
        success: false,
        message: "Text is required",
      });
    }

    const memory = await memoryService.addAIGeneratedMemory(
      userId,
      text,
      type as MemoryType,
      category as MemoryCategory,
      importance,
      relatedMemories
    );

    return res.status(201).json({
      success: true,
      data: memory,
    });
  } catch (error) {
    console.error("Error adding AI-generated memory:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to add AI-generated memory",
      error: (error as Error).message,
    });
  }
};

// ---------------------------------------------------------------------------
// V2 Endpoints
// ---------------------------------------------------------------------------

/**
 * Get memories in V2 format with episodic context, tags, and emotional tags.
 *
 * GET /api/memories/v2?cognitiveType=<type>&storageTier=<tier>&page=1&limit=20
 */
router.get(
  "/v2",
  async (req: Request, res: Response) => {
    try {
      const userId = req.user!.id;
      const page = Math.max(1, parseInt((req.query.page as string) || "1", 10));
      const limit = Math.min(100, Math.max(1, parseInt((req.query.limit as string) || "20", 10)));
      const skip = (page - 1) * limit;

      const filter: any = { userId, isDeleted: { $ne: true } };
      if (req.query.cognitiveType) filter.cognitiveType = req.query.cognitiveType;
      if (req.query.storageTier) filter.storageTier = req.query.storageTier;

      const [memories, total] = await Promise.all([
        MemoryV2.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .lean(),
        MemoryV2.countDocuments(filter),
      ]);

      return res.json({
        success: true,
        data: { memories, total, page, limit },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to fetch V2 memories",
        error: (error as Error).message,
      });
    }
  }
);

/**
 * Get only episodic memories with structured context.
 *
 * GET /api/memories/episodes?page=1&limit=20
 */
router.get(
  "/episodes",
  async (req: Request, res: Response) => {
    try {
      const userId = req.user!.id;
      const page = Math.max(1, parseInt((req.query.page as string) || "1", 10));
      const limit = Math.min(100, Math.max(1, parseInt((req.query.limit as string) || "20", 10)));
      const skip = (page - 1) * limit;

      const filter = {
        userId,
        cognitiveType: "episodic",
        isDeleted: { $ne: true },
      };

      const [episodes, total] = await Promise.all([
        MemoryV2.find(filter)
          .sort({ createdAt: -1 })
          .skip(skip)
          .limit(limit)
          .select("text episodicContext emotionalTags tags importance createdAt metadata")
          .lean(),
        MemoryV2.countDocuments(filter),
      ]);

      return res.json({
        success: true,
        data: { episodes, total, page, limit },
      });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to fetch episodes",
        error: (error as Error).message,
      });
    }
  }
);

/**
 * Add or remove tags on a memory.
 *
 * PUT /api/memories/:id/tags
 * Body: { add?: string[], remove?: string[] }
 */
router.put(
  "/:id/tags",
  async (req: Request, res: Response) => {
    try {
      const memoryId = req.params.id;
      const userId = req.user!.id;
      const { add, remove } = req.body;

      // Verify ownership
      const v2Memory = await MemoryV2.findById(memoryId).lean();
      if (!v2Memory) {
        return res.status(404).json({ success: false, message: "Memory not found" });
      }
      if (v2Memory.userId !== userId) {
        return res.status(403).json({ success: false, message: "Access denied" });
      }

      const updates: any = {};
      if (add && Array.isArray(add) && add.length > 0) {
        updates.$addToSet = { tags: { $each: add } };
      }
      if (remove && Array.isArray(remove) && remove.length > 0) {
        updates.$pull = { tags: { $in: remove } };
      }

      if (Object.keys(updates).length === 0) {
        return res.status(400).json({ success: false, message: "Provide 'add' or 'remove' arrays" });
      }

      // Apply add first, then remove (two ops if both)
      if (updates.$addToSet) {
        await MemoryV2.findByIdAndUpdate(memoryId, { $addToSet: updates.$addToSet });
      }
      if (updates.$pull) {
        await MemoryV2.findByIdAndUpdate(memoryId, { $pull: updates.$pull });
      }

      const updated = await MemoryV2.findById(memoryId).lean();
      return res.json({ success: true, data: updated });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to update tags",
        error: (error as Error).message,
      });
    }
  }
);

/**
 * Get all unique tags for the authenticated user.
 *
 * GET /api/memories/tags
 */
router.get(
  "/tags",
  async (req: Request, res: Response) => {
    try {
      const userId = req.user!.id;

      const tags = await MemoryV2.distinct("tags", {
        userId,
        isDeleted: { $ne: true },
      });

      return res.json({ success: true, data: tags });
    } catch (error) {
      return res.status(500).json({
        success: false,
        message: "Failed to fetch tags",
        error: (error as Error).message,
      });
    }
  }
);

/**
 * Correct a wrong fact from an assistant message.
 * Creates a high-importance correction memory and weakens contradicting ones.
 *
 * POST /api/memories/correct
 */
router.post(
  "/correct",
  async (req: Request, res: Response) => {
    try {
      const userId = req.user!.id;
      const { messageId, originalContent, correction } = req.body;

      if (!messageId || !correction) {
        return res.status(400).json({
          success: false,
          message: "messageId and correction are required",
        });
      }

      // Verify the message exists and is an assistant message
      const message = await Message.findById(messageId).lean();
      if (!message) {
        return res.status(404).json({ success: false, message: "Message not found" });
      }
      if (message.role !== "assistant") {
        return res.status(400).json({ success: false, message: "Can only correct assistant messages" });
      }

      const contentToSearch = originalContent || message.content;

      // 1. Create correction memory
      const correctionMemory: any = await MemoryV2.create({
        userId,
        text: correction,
        cognitiveType: CognitiveType.SEMANTIC,
        storageTier: StorageTier.CONSOLIDATED,
        source: "user-correction",
        originRole: "user",
        importance: 9,
        baseStrength: 0.85,
        activationLevel: 1.0,
        accessCount: 1,
        tags: ["user-correction"],
        metadata: {
          correctedMessageId: messageId,
          originalContent: contentToSearch.slice(0, 500),
          correctionTimestamp: new Date().toISOString(),
        },
      });

      memoryLogger.info(`Created correction memory ${correctionMemory._id} for user ${userId}`);

      // 2. Embed correction for future retrieval
      const embedding = await embeddingService.embedText(correction);
      if (embedding) {
        await mongoVectorDbService.addDocumentWithEmbedding(
          userId,
          correction,
          "memory",
          embedding,
          correctionMemory._id.toString()
        ).catch(() => {}); // non-blocking
      }

      // 3. Find semantically similar memories to weaken
      let memoriesAffected = 0;
      try {
        const similarResults = await mongoVectorDbService.searchSimilar(
          userId,
          contentToSearch,
          "memory",
          10
        );

        const contradictingIds = similarResults
          .filter((r) => r.score > 0.6 && r.document.sourceId)
          .map((r) => r.document.sourceId!.toString())
          .filter((id) => id !== correctionMemory._id.toString());

        for (const memId of contradictingIds) {
          // Create CONTRADICTS association
          await MemoryAssociation.createBidirectional(
            userId,
            correctionMemory._id.toString(),
            memId,
            AssociationRelationType.CONTRADICTS,
            0.8
          );

          // Immediately weaken the contradicting memory
          const result = await MemoryV2.findOneAndUpdate(
            { _id: memId, userId },
            [
              {
                $set: {
                  baseStrength: {
                    $max: [0, { $subtract: ["$baseStrength", 0.3] }],
                  },
                },
              },
            ],
            { new: true }
          );

          if (result) {
            memoriesAffected++;
            // Soft-delete if too weak
            if (result.baseStrength < 0.1) {
              await MemoryV2.updateOne({ _id: memId }, { isDeleted: true });
            }
          }
        }
      } catch (err) {
        memoryLogger.warn("Error finding contradicting memories (non-fatal):", err);
      }

      memoryLogger.info(
        `Correction ${correctionMemory._id}: weakened ${memoriesAffected} contradicting memories`
      );

      return res.json({
        success: true,
        correctionId: correctionMemory._id,
        memoriesAffected,
      });
    } catch (error) {
      memoryLogger.error("Error processing memory correction:", error);
      return res.status(500).json({
        success: false,
        message: "Failed to process correction",
        error: (error as Error).message,
      });
    }
  }
);

// Add default export for the router
export default router;
