import express from "express";
import { knowledgeGraphService } from "../services/knowledge-graph.service";
import { KnowledgeNodeType } from "../models/knowledge-node.model";

const router = express.Router();

// Auth applied at mount level in index.ts

function parseType(raw: any): KnowledgeNodeType | undefined {
  if (typeof raw !== "string") return undefined;
  const t = raw.trim().toLowerCase();
  return (Object.values(KnowledgeNodeType) as string[]).includes(t)
    ? (t as KnowledgeNodeType)
    : undefined;
}

/**
 * Get the user's knowledge graph (nodes + edges).
 * GET /api/knowledge-graph?type=concept
 */
router.get("/", async (req, res) => {
  try {
    const userId = req.user!.id;
    const type = parseType(req.query.type);
    const includeHidden = req.query.includeHidden === "true";
    const graph = await knowledgeGraphService.getGraph(userId, {
      type,
      includeHidden,
    });
    res.json(graph);
  } catch (error) {
    console.error("Error getting knowledge graph:", error);
    res.status(500).json({ error: "Failed to get knowledge graph" });
  }
});

/**
 * Get a single node.
 * GET /api/knowledge-graph/:nodeId
 */
router.get("/:nodeId", async (req, res) => {
  try {
    const userId = req.user!.id;
    const node = await knowledgeGraphService.getNode(userId, req.params.nodeId);
    if (!node) return res.status(404).json({ error: "Node not found" });
    res.json(node);
  } catch (error) {
    console.error("Error getting knowledge node:", error);
    res.status(500).json({ error: "Failed to get node" });
  }
});

/**
 * Update a node (user correction).
 * PUT /api/knowledge-graph/:nodeId
 */
router.put("/:nodeId", async (req, res) => {
  try {
    const userId = req.user!.id;
    const { label, description, tags } = req.body || {};
    const node = await knowledgeGraphService.updateNode(userId, req.params.nodeId, {
      label,
      description,
      tags,
    });
    if (!node) return res.status(404).json({ error: "Node not found" });
    res.json(node);
  } catch (error) {
    console.error("Error updating knowledge node:", error);
    res.status(500).json({ error: "Failed to update node" });
  }
});

/**
 * Hide a node.
 * DELETE /api/knowledge-graph/:nodeId
 */
router.delete("/:nodeId", async (req, res) => {
  try {
    const userId = req.user!.id;
    const success = await knowledgeGraphService.hideNode(userId, req.params.nodeId);
    if (!success) return res.status(404).json({ error: "Node not found" });
    res.json({ success: true });
  } catch (error) {
    console.error("Error hiding knowledge node:", error);
    res.status(500).json({ error: "Failed to hide node" });
  }
});

export default router;
