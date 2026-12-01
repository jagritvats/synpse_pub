import { Router, Request, Response } from "express";
import { authMiddleware, requireApproved } from "../middlewares/auth.middleware";
import { folderService } from "../services/folder.service";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("FolderController");
const router = Router();

/**
 * @route   POST /api/folders
 * @desc    Create a new folder
 */
router.post("/", authMiddleware, requireApproved, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: "Unauthorized" });

    const { name, description, isIsolated, color, icon } = req.body;
    if (!name || typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ error: "Folder name is required" });
    }

    const folder = await folderService.createFolder(userId, {
      name: name.trim(),
      description: description?.trim(),
      isIsolated,
      color,
      icon,
    });

    res.status(201).json(folder);
  } catch (error: any) {
    if (error.message?.includes("50 words")) {
      return res.status(400).json({ error: error.message });
    }
    if (error.code === 11000) {
      return res.status(409).json({ error: "A folder with this name already exists" });
    }
    logger.error("Error creating folder:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * @route   GET /api/folders
 * @desc    Get all folders for the authenticated user
 */
router.get("/", authMiddleware, requireApproved, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: "Unauthorized" });

    const folders = await folderService.getUserFolders(userId);
    res.json(folders);
  } catch (error) {
    logger.error("Error fetching folders:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * @route   GET /api/folders/:folderId
 * @desc    Get a single folder
 */
router.get("/:folderId", authMiddleware, requireApproved, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: "Unauthorized" });

    const folder = await folderService.getFolder(req.params.folderId);
    if (!folder) return res.status(404).json({ error: "Folder not found" });
    if ((folder as any).userId !== userId) return res.status(403).json({ error: "Access denied" });

    res.json(folder);
  } catch (error) {
    logger.error("Error fetching folder:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * @route   PATCH /api/folders/:folderId
 * @desc    Update a folder
 */
router.patch("/:folderId", authMiddleware, requireApproved, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: "Unauthorized" });

    // Verify ownership
    const existing = await folderService.getFolder(req.params.folderId);
    if (!existing) return res.status(404).json({ error: "Folder not found" });
    if ((existing as any).userId !== userId) return res.status(403).json({ error: "Access denied" });

    const { name, description, isIsolated, color, icon, tags } = req.body;
    const updates: Record<string, any> = {};
    if (name !== undefined) updates.name = name.trim();
    if (description !== undefined) updates.description = description.trim();
    if (isIsolated !== undefined) updates.isIsolated = isIsolated;
    if (color !== undefined) updates.color = color;
    if (icon !== undefined) updates.icon = icon;
    if (tags !== undefined) updates.tags = tags;

    const folder = await folderService.updateFolder(req.params.folderId, updates);
    res.json(folder);
  } catch (error: any) {
    if (error.message?.includes("50 words")) {
      return res.status(400).json({ error: error.message });
    }
    logger.error("Error updating folder:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * @route   DELETE /api/folders/:folderId
 * @desc    Delete a folder (unfiles sessions, does NOT delete them)
 */
router.delete("/:folderId", authMiddleware, requireApproved, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: "Unauthorized" });

    const existing = await folderService.getFolder(req.params.folderId);
    if (!existing) return res.status(404).json({ error: "Folder not found" });
    if ((existing as any).userId !== userId) return res.status(403).json({ error: "Access denied" });

    await folderService.deleteFolder(req.params.folderId);
    res.json({ message: "Folder deleted. Sessions have been unfiled." });
  } catch (error) {
    logger.error("Error deleting folder:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

/**
 * @route   PATCH /api/folders/reorder
 * @desc    Bulk reorder folders
 */
router.patch("/reorder", authMiddleware, requireApproved, async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: "Unauthorized" });

    const { orderedIds } = req.body;
    if (!Array.isArray(orderedIds)) {
      return res.status(400).json({ error: "orderedIds array is required" });
    }

    await folderService.reorderFolders(userId, orderedIds);
    res.json({ message: "Folders reordered" });
  } catch (error) {
    logger.error("Error reordering folders:", error);
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
