import express from "express";
import { socialGraphService } from "../services/social-graph.service";


const router = express.Router();

// Auth applied at mount level in index.ts

/**
 * Get the user's social graph
 * GET /api/social-graph
 */
router.get("/", async (req, res) => {
  try {
    const userId = req.user!.id;
    const graph = await socialGraphService.getUserSocialGraph(userId);
    res.json(graph);
  } catch (error) {
    console.error("Error getting social graph:", error);
    res.status(500).json({ error: "Failed to get social graph" });
  }
});

/**
 * Update a social graph entry
 * PUT /api/social-graph/:entryId
 */
router.put("/:entryId", async (req, res) => {
  try {
    const userId = req.user!.id;
    const { entryId } = req.params;
    const updates = req.body;

    const entry = await socialGraphService.updatePerson(
      userId,
      entryId,
      updates
    );

    if (!entry) {
      return res.status(404).json({ error: "Entry not found" });
    }

    res.json(entry);
  } catch (error) {
    console.error("Error updating social graph entry:", error);
    res.status(500).json({ error: "Failed to update entry" });
  }
});

/**
 * Hide a social graph entry
 * DELETE /api/social-graph/:entryId
 */
router.delete("/:entryId", async (req, res) => {
  try {
    const userId = req.user!.id;
    const { entryId } = req.params;

    const success = await socialGraphService.hidePerson(userId, entryId);

    if (!success) {
      return res.status(404).json({ error: "Entry not found" });
    }

    res.json({ success: true });
  } catch (error) {
    console.error("Error hiding social graph entry:", error);
    res.status(500).json({ error: "Failed to hide entry" });
  }
});

/**
 * Regenerate AI summary for a person
 * POST /api/social-graph/:entryId/regenerate-summary
 */
router.post("/:entryId/regenerate-summary", async (req, res) => {
  try {
    const userId = req.user!.id;
    const { entryId } = req.params;

    const summary = await socialGraphService.generateRelationshipSummary(
      userId,
      entryId
    );

    if (summary === null) {
      return res.status(404).json({ error: "Entry not found" });
    }

    res.json({ summary });
  } catch (error) {
    console.error("Error regenerating summary:", error);
    res.status(500).json({ error: "Failed to regenerate summary" });
  }
});

export default router;
