import { Request, Response, Router } from "express";
import {
  serendipityService,
  SerendipitySuggestion,
} from "../services/serendipity.service";


const router = Router();

// Define local interface for feedback structure
interface SuggestionFeedback {
  rating: number;
  comment?: string;
  actedOn: boolean;
}

/**
 * Controller for serendipity-related endpoints
 */
class SerendipityController {
  /**
   * Verify suggestion ownership. Returns the suggestion if owned, sends error response if not.
   */
  private async verifySuggestionOwnership(
    userId: string,
    suggestionId: string,
    res: Response
  ): Promise<any | null> {
    const suggestion =
      await serendipityService.getSuggestionById(suggestionId);
    if (!suggestion) {
      res.status(404).json({ error: "Suggestion not found" });
      return null;
    }
    if (suggestion.userId !== userId) {
      res.status(403).json({ error: "Not authorized to modify this suggestion" });
      return null;
    }
    return suggestion;
  }

  /**
   * Get existing serendipitous suggestions for the user
   */
  async getSuggestions(req: Request, res: Response): Promise<void> {
    const userId = req.user?.id;

    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const onlyUnseen = req.query.onlyUnseen === "true";
    const types = req.query.types
      ? (req.query.types as string).split(",")
      : undefined;
    const limit = req.query.limit
      ? parseInt(req.query.limit as string)
      : undefined;

    try {
      const suggestions = await serendipityService.getSuggestions(userId, {
        onlyUnseen,
        types,
        limit,
      });
      res.status(200).json(suggestions);
    } catch (error) {
      console.error("Error getting serendipity suggestions:", error);
      res.status(500).json({ error: "Failed to get suggestions" });
    }
  }

  /**
   * Generate new serendipitous suggestions for the user
   */
  async generateSuggestions(req: Request, res: Response): Promise<void> {
    const userId = req.user?.id;

    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    // Simplified validation - assumes service layer handles detailed validation
    const params = req.body.params || {};

    try {
      const suggestions = await serendipityService.generateSuggestions(
        userId,
        params
      );
      res.status(200).json(suggestions);
    } catch (error) {
      console.error("Error generating suggestions:", error);
      res.status(500).json({ error: "Failed to generate suggestions" });
    }
  }

  /**
   * Get cross-context connections for the user
   */
  async getCrossContextConnections(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user.id;
      const connections =
        await serendipityService.findCrossContextConnections(userId);
      res.json(Array.isArray(connections) ? connections : []);
    } catch (error) {
      console.error("Error getting cross-context connections:", error);
      res.status(500).json({ error: "Failed to get cross-context connections" });
    }
  }

  /**
   * Mark a suggestion as seen
   */
  async markAsSeen(req: Request, res: Response): Promise<void> {
    const userId = req.user?.id;
    const suggestionId = req.params.suggestionId;

    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    try {
      const suggestion = await this.verifySuggestionOwnership(userId, suggestionId, res);
      if (!suggestion) return;

      await serendipityService.markSuggestionAsSeen(suggestionId);
      res.status(200).json({ success: true });
    } catch (error) {
      console.error("Error marking suggestion as seen:", error);
      res.status(500).json({ error: "Failed to mark suggestion as seen" });
    }
  }

  /**
   * Mark a suggestion as acted on
   */
  async markAsActedOn(req: Request, res: Response): Promise<void> {
    const userId = req.user?.id;
    const suggestionId = req.params.suggestionId;

    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    try {
      const suggestion = await this.verifySuggestionOwnership(userId, suggestionId, res);
      if (!suggestion) return;

      await serendipityService.markSuggestionAsActedOn(suggestionId);
      res.status(200).json({ success: true });
    } catch (error) {
      console.error("Error marking suggestion as acted on:", error);
      res.status(500).json({ error: "Failed to mark suggestion as acted on" });
    }
  }

  /**
   * Delete a suggestion
   */
  async deleteSuggestion(req: Request, res: Response): Promise<void> {
    const userId = req.user?.id;
    const suggestionId = req.params.suggestionId;

    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    try {
      const suggestion = await this.verifySuggestionOwnership(userId, suggestionId, res);
      if (!suggestion) return;

      await serendipityService.deleteSuggestion(suggestionId);
      res.status(204).send();
    } catch (error) {
      console.error("Error deleting suggestion:", error);
      res.status(500).json({ error: "Failed to delete suggestion" });
    }
  }

  /**
   * Submit feedback for a suggestion
   */
  async recordFeedback(req: Request, res: Response): Promise<void> {
    const userId = req.user?.id;
    const suggestionId = req.params.suggestionId;
    const { rating, comment, actedOn } = req.body;

    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    if (typeof rating !== "number" || rating < 1 || rating > 5) {
      res
        .status(400)
        .json({ error: "Rating must be a number between 1 and 5" });
      return;
    }

    try {
      const suggestion = await this.verifySuggestionOwnership(userId, suggestionId, res);
      if (!suggestion) return;

      const feedback: SuggestionFeedback = {
        rating,
        comment,
        actedOn: actedOn === true,
      };

      await serendipityService.recordFeedback(suggestionId, feedback);
      res.json({ success: true });
    } catch (error) {
      console.error("Error recording feedback:", error);
      res.status(500).json({ error: "Failed to record feedback" });
    }
  }

  /**
   * Update suggestion metadata
   */
  async updateMetadata(req: Request, res: Response): Promise<void> {
    const userId = req.user?.id;
    const suggestionId = req.params.suggestionId;
    const { metadata } = req.body;

    if (!userId) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    if (!metadata || typeof metadata !== "object") {
      res.status(400).json({ error: "Metadata must be an object" });
      return;
    }

    try {
      const suggestion = await this.verifySuggestionOwnership(userId, suggestionId, res);
      if (!suggestion) return;

      await serendipityService.updateSuggestionMetadata(suggestionId, metadata);
      res.json({ success: true });
    } catch (error) {
      console.error("Error updating suggestion metadata:", error);
      res.status(500).json({ error: "Failed to update metadata" });
    }
  }
}

const controller = new SerendipityController();

// Define routes on the router instance
// Auth applied at mount level in index.ts

router.get("/suggestions", controller.getSuggestions.bind(controller));
router.post("/suggestions", controller.generateSuggestions.bind(controller));
router.post(
  "/suggestions/generate",
  controller.generateSuggestions.bind(controller)
);

router.get(
  "/cross-context",
  controller.getCrossContextConnections.bind(controller)
);

// Routes requiring ownership check (currently skipped)
router.put(
  "/suggestions/:suggestionId/seen",
  controller.markAsSeen.bind(controller)
);
router.put(
  "/suggestions/:suggestionId/acted",
  controller.markAsActedOn.bind(controller)
);
router.delete(
  "/suggestions/:suggestionId",
  controller.deleteSuggestion.bind(controller)
);
router.post(
  "/suggestions/:suggestionId/feedback",
  controller.recordFeedback.bind(controller)
);
router.put(
  "/suggestions/:suggestionId/metadata",
  controller.updateMetadata.bind(controller)
);

export default router; // Export the router instance
