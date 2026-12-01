import {
  VectorDocument,
  IVectorDocument,
} from "../models/vector-document.model";
import { embeddingService } from "./embedding.service";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("MongoVectorDbService");

/**
 * Interface for vector search results
 */
export interface VectorSearchResult {
  document: IVectorDocument;
  score: number;
}

/**
 * MongoDB-based vector database service with real embedding support.
 * Uses EmbeddingService for embedding generation with graceful fallback to keyword matching.
 */
class MongoVectorDbService {
  /**
   * Add a document to the vector database
   */
  async addDocument(
    userId: string,
    text: string,
    type: string,
    sourceId?: string,
    metadata?: Record<string, any>
  ): Promise<IVectorDocument> {
    const embedding = await embeddingService.embedText(text);

    const document = new VectorDocument({
      userId,
      text,
      embedding: embedding || [],
      metadata: {
        ...(metadata || {}),
        ...(embedding ? {} : { embeddingFailed: true }),
      },
      createdAt: new Date(),
      type,
      sourceId,
      ...(embedding && {
        embeddingDimension: embedding.length,
        embeddingProvider: embeddingService.getProviderName(),
      }),
    });

    await document.save();
    if (embedding) {
      logger.debug(`Added document to vector store: ${document._id} (embedding: real)`);
    } else {
      logger.warn(`Document ${document._id} stored WITHOUT embedding — will only be found via keyword search`);
    }
    return document;
  }

  /**
   * Add a document with a pre-computed embedding (avoids redundant embedding API call).
   */
  async addDocumentWithEmbedding(
    userId: string,
    text: string,
    type: string,
    embedding: number[],
    sourceId?: string,
    metadata?: Record<string, any>
  ): Promise<IVectorDocument> {
    const document = new VectorDocument({
      userId,
      text,
      embedding,
      metadata: metadata || {},
      createdAt: new Date(),
      type,
      sourceId,
      embeddingDimension: embedding.length,
      embeddingProvider: embeddingService.getProviderName(),
    });

    await document.save();
    logger.debug(
      `Added document to vector store (pre-embedded): ${document._id}`
    );
    return document;
  }

  /**
   * Search for documents similar to the query text.
   * Uses cosine similarity when embeddings are available, falls back to keyword matching.
   * Optimized: only loads docs with real embeddings, caps candidate pool.
   */
  async searchSimilar(
    userId: string,
    queryText: string,
    type?: string,
    limit: number = 5
  ): Promise<VectorSearchResult[]> {
    const query: any = { userId, isDeleted: { $ne: true } };
    if (type) query.type = type;

    const queryEmbedding = await embeddingService.embedText(queryText);
    const keywords = queryText
      .toLowerCase()
      .split(/\s+/)
      .filter((k) => k.length > 3);

    let documents: IVectorDocument[];

    if (queryEmbedding) {
      // Optimized path: only fetch docs with real embeddings (skip failed ones)
      // Cap at 200 most recent to prevent unbounded O(n)
      documents = await VectorDocument.find({
        ...query,
        "metadata.embeddingFailed": { $ne: true },
        embedding: { $exists: true, $ne: [] },
      })
        .sort({ createdAt: -1 })
        .limit(200)
        .exec();
    } else {
      // Keyword-only fallback: only need text field, cap at 100
      documents = await VectorDocument.find(query)
        .select("text sourceId metadata type userId")
        .sort({ createdAt: -1 })
        .limit(100)
        .exec();
    }

    if (documents.length === 0) return [];

    const results = documents.map((doc) => {
      let embeddingScore = 0;
      let keywordScore = 0;

      // Cosine similarity (only if both embeddings exist and have matching dimensions)
      if (
        queryEmbedding &&
        doc.embedding &&
        doc.embedding.length > 0 &&
        doc.embedding.length === queryEmbedding.length
      ) {
        embeddingScore = this.cosineSimilarity(queryEmbedding, doc.embedding);
      }

      // Keyword matching as secondary signal
      const textContent = doc.text.toLowerCase();
      keywords.forEach((keyword) => {
        if (textContent.includes(keyword)) {
          keywordScore += 0.2;
        }
      });
      keywordScore = Math.min(keywordScore, 1); // Cap at 1

      // Hybrid scoring: weight embeddings heavily when available
      const score =
        queryEmbedding &&
        doc.embedding &&
        doc.embedding.length === queryEmbedding.length
          ? 0.7 * embeddingScore + 0.3 * keywordScore
          : keywordScore; // keyword-only fallback

      return { document: doc, score };
    });

    return results
      .filter((result) => result.score > 0.1)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  /**
   * Get a document by ID
   */
  async getDocument(id: string): Promise<IVectorDocument | null> {
    return VectorDocument.findById(id).exec();
  }

  /**
   * Delete a document by ID
   */
  async deleteDocument(id: string): Promise<boolean> {
    try {
      const result = await VectorDocument.findByIdAndDelete(id).exec();
      return !!result;
    } catch (error) {
      logger.error(`Error deleting vector document ${id}:`, error);
      return false;
    }
  }

  /**
   * Delete all documents for a user of a specific type
   */
  async deleteUserDocuments(userId: string, type?: string): Promise<number> {
    try {
      const query: any = { userId };
      if (type) query.type = type;
      const result = await VectorDocument.deleteMany(query).exec();
      return result.deletedCount || 0;
    } catch (error) {
      logger.error("Error deleting user vector documents:", error);
      return 0;
    }
  }

  /**
   * Count documents for a user
   */
  async countUserDocuments(userId: string, type?: string): Promise<number> {
    const query: any = { userId };
    if (type) query.type = type;
    return VectorDocument.countDocuments(query).exec();
  }

  /**
   * Update a document's text and regenerate embedding
   */
  async updateDocument(
    id: string,
    updates: {
      text?: string;
      metadata?: Record<string, any>;
    }
  ): Promise<IVectorDocument | null> {
    try {
      const doc = await VectorDocument.findById(id).exec();
      if (!doc) return null;

      if (updates.text) {
        doc.text = updates.text;
        const embedding = await embeddingService.embedText(updates.text);
        if (embedding) {
          doc.embedding = embedding;
          doc.embeddingDimension = embedding.length;
          doc.embeddingProvider = embeddingService.getProviderName();
        }
      }

      if (updates.metadata) {
        doc.metadata = { ...doc.metadata, ...updates.metadata };
      }

      await doc.save();
      return doc;
    } catch (error) {
      logger.error(`Error updating vector document ${id}:`, error);
      return null;
    }
  }

  /**
   * Upsert a document keyed by (type, sourceId) with a pre-computed embedding.
   * Used for directory-style entities (e.g. social profiles) where re-indexing
   * should REPLACE the prior vector rather than append a duplicate.
   */
  async upsertDocumentWithEmbedding(
    userId: string,
    text: string,
    type: string,
    embedding: number[],
    sourceId: string,
    metadata?: Record<string, any>
  ): Promise<IVectorDocument | null> {
    const doc = await VectorDocument.findOneAndUpdate(
      { type, sourceId },
      {
        $set: {
          userId,
          text,
          embedding,
          metadata: metadata || {},
          type,
          sourceId,
          isDeleted: false,
          embeddingDimension: embedding.length,
          embeddingProvider: embeddingService.getProviderName(),
        },
        $setOnInsert: { createdAt: new Date() },
      },
      { upsert: true, new: true }
    ).exec();
    return doc as IVectorDocument | null;
  }

  /**
   * Hard-delete all documents matching (type, sourceId). Used to drop an entity
   * from a directory index (e.g. when a user disables matchmaking).
   */
  async deleteBySource(type: string, sourceId: string): Promise<number> {
    try {
      const result = await VectorDocument.deleteMany({ type, sourceId }).exec();
      return result.deletedCount || 0;
    } catch (error) {
      logger.error(`Error deleting vector docs for ${type}/${sourceId}:`, error);
      return 0;
    }
  }

  /**
   * Search ACROSS users for documents of a given type, ranked by cosine
   * similarity to a pre-computed query embedding. Unlike {@link searchSimilar}
   * (which is scoped to a single userId), this powers directory/discovery
   * features. Caps the candidate pool to bound the in-memory cosine pass.
   */
  async searchByEmbedding(
    embedding: number[],
    opts: {
      type: string;
      limit?: number;
      excludeUserId?: string;
      candidatePool?: number;
    }
  ): Promise<VectorSearchResult[]> {
    const { type, limit = 10, excludeUserId, candidatePool = 500 } = opts;
    if (!embedding || embedding.length === 0) return [];

    const query: any = {
      type,
      isDeleted: { $ne: true },
      "metadata.embeddingFailed": { $ne: true },
      embedding: { $exists: true, $ne: [] },
    };
    if (excludeUserId) query.userId = { $ne: excludeUserId };

    const documents = await VectorDocument.find(query)
      .sort({ createdAt: -1 })
      .limit(candidatePool)
      .exec();

    if (documents.length === 0) return [];

    const results = documents
      .filter(
        (doc) =>
          doc.embedding &&
          doc.embedding.length > 0 &&
          doc.embedding.length === embedding.length
      )
      .map((doc) => ({
        document: doc,
        score: this.cosineSimilarity(embedding, doc.embedding),
      }));

    return results
      .filter((r) => r.score > 0.1)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  /**
   * Compute cosine similarity between two vectors.
   */
  private cosineSimilarity(a: number[], b: number[]): number {
    if (a.length !== b.length) return 0;
    let dot = 0,
      normA = 0,
      normB = 0;
    for (let i = 0; i < a.length; i++) {
      dot += a[i] * b[i];
      normA += a[i] * a[i];
      normB += b[i] * b[i];
    }
    return dot / (Math.sqrt(normA) * Math.sqrt(normB) + 1e-8);
  }
}

// Create singleton instance
export const mongoVectorDbService = new MongoVectorDbService();
