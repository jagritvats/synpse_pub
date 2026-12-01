import { Request, Response, Router } from "express";

import { IVectorDocument } from "../models/vector-document.model";
import { mongoVectorDbService } from "../services/mongo-vector-db.service";

const router = Router();

class VectorDbController {
  private getAuthenticatedUserId(req: Request, res: Response): string | null {
    const userId = req.user?.id;

    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return null;
    }

    return userId;
  }

  private verifyUserAccess(req: Request, res: Response): string | null {
    const authenticatedUserId = this.getAuthenticatedUserId(req, res);
    if (!authenticatedUserId) {
      return null;
    }

    if (req.params.userId !== authenticatedUserId) {
      res.status(403).json({ error: "Forbidden" });
      return null;
    }

    return authenticatedUserId;
  }

  private async verifyDocumentOwnership(
    req: Request,
    res: Response
  ): Promise<IVectorDocument | null> {
    const authenticatedUserId = this.getAuthenticatedUserId(req, res);
    if (!authenticatedUserId) {
      return null;
    }

    const { documentId } = req.params;
    const document = await mongoVectorDbService.getDocument(documentId);

    if (!document) {
      res.status(404).json({ error: "Document not found" });
      return null;
    }

    if (document.userId !== authenticatedUserId) {
      res.status(403).json({ error: "Forbidden" });
      return null;
    }

    return document;
  }

  // POST /:userId/documents
  async addDocument(req: Request, res: Response): Promise<void> {
    try {
      const userId = this.verifyUserAccess(req, res);
      if (!userId) {
        return;
      }

      const { text, type, sourceId, metadata } = req.body;

      if (!text || !type) {
        res.status(400).json({ error: "Text and type are required" });
        return;
      }

      const document = await mongoVectorDbService.addDocument(
        userId,
        text,
        type,
        sourceId,
        metadata
      );
      res.status(201).json(document);
    } catch (error) {
      console.error("Error adding document to vector DB:", error);
      res
        .status(500)
        .json({
          error: "Failed to add document to vector DB",
          details: (error as Error).message,
        });
    }
  }

  // GET /:userId/search
  async searchSimilar(req: Request, res: Response): Promise<void> {
    try {
      const userId = this.verifyUserAccess(req, res);
      if (!userId) {
        return;
      }

      const { query, type } = req.query;
      const limit = parseInt(req.query.limit as string) || 5;

      if (!query) {
        res.status(400).json({ error: "Query is required" });
        return;
      }

      const results = await mongoVectorDbService.searchSimilar(
        userId,
        query as string,
        type as string,
        limit
      );
      res.json(results);
    } catch (error) {
      console.error("Error searching vector DB:", error);
      res
        .status(500)
        .json({
          error: "Failed to search vector DB",
          details: (error as Error).message,
        });
    }
  }

  // GET /documents/:documentId
  async getDocument(req: Request, res: Response): Promise<void> {
    try {
      const document = await this.verifyDocumentOwnership(req, res);
      if (!document) {
        return;
      }

      res.json(document);
    } catch (error) {
      console.error("Error getting document from vector DB:", error);
      res
        .status(500)
        .json({
          error: "Failed to get document from vector DB",
          details: (error as Error).message,
        });
    }
  }

  // PUT /documents/:documentId
  async updateDocument(req: Request, res: Response): Promise<void> {
    try {
      const existingDocument = await this.verifyDocumentOwnership(req, res);
      if (!existingDocument) {
        return;
      }

      const { text, metadata } = req.body;

      if (!text && !metadata) {
        res
          .status(400)
          .json({ error: "Either text or metadata must be provided" });
        return;
      }

      const document = await mongoVectorDbService.updateDocument(
        existingDocument.id,
        {
          text,
          metadata,
        }
      );
      if (!document) {
        res.status(404).json({ error: "Document not found" });
        return;
      }
      res.json(document);
    } catch (error) {
      console.error("Error updating document in vector DB:", error);
      res
        .status(500)
        .json({
          error: "Failed to update document in vector DB",
          details: (error as Error).message,
        });
    }
  }

  // DELETE /documents/:documentId
  async deleteDocument(req: Request, res: Response): Promise<void> {
    try {
      const document = await this.verifyDocumentOwnership(req, res);
      if (!document) {
        return;
      }

      const success = await mongoVectorDbService.deleteDocument(document.id);
      if (!success) {
        res
          .status(404)
          .json({ error: "Document not found or could not be deleted" });
        return;
      }
      res.status(204).send();
    } catch (error) {
      console.error("Error deleting document from vector DB:", error);
      res
        .status(500)
        .json({
          error: "Failed to delete document from vector DB",
          details: (error as Error).message,
        });
    }
  }

  // DELETE /:userId/documents
  async deleteUserDocuments(req: Request, res: Response): Promise<void> {
    try {
      const userId = this.verifyUserAccess(req, res);
      if (!userId) {
        return;
      }

      const { type } = req.query;
      const deletedCount = await mongoVectorDbService.deleteUserDocuments(
        userId,
        type as string
      );
      res.json({ deletedCount });
    } catch (error) {
      console.error("Error deleting user documents from vector DB:", error);
      res
        .status(500)
        .json({
          error: "Failed to delete user documents from vector DB",
          details: (error as Error).message,
        });
    }
  }

  // GET /:userId/count
  async countUserDocuments(req: Request, res: Response): Promise<void> {
    try {
      const userId = this.verifyUserAccess(req, res);
      if (!userId) {
        return;
      }

      const { type } = req.query;
      const count = await mongoVectorDbService.countUserDocuments(
        userId,
        type as string
      );
      res.json({ count });
    } catch (error) {
      console.error("Error counting user documents in vector DB:", error);
      res
        .status(500)
        .json({
          error: "Failed to count user documents in vector DB",
          details: (error as Error).message,
        });
    }
  }
}

const controller = new VectorDbController();

// Auth applied at mount level in index.ts
router.post("/:userId/documents", controller.addDocument.bind(controller));
router.get("/:userId/search", controller.searchSimilar.bind(controller));
router.get("/documents/:documentId", controller.getDocument.bind(controller));
router.put(
  "/documents/:documentId",
  controller.updateDocument.bind(controller)
);
router.delete(
  "/documents/:documentId",
  controller.deleteDocument.bind(controller)
);
router.delete(
  "/:userId/documents",
  controller.deleteUserDocuments.bind(controller)
);
router.get("/:userId/count", controller.countUserDocuments.bind(controller));

export default router;
