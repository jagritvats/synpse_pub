import { v4 as uuidv4 } from "uuid";
import { FolderModel, IFolder } from "../models/folder.model";
import SessionModel from "../models/session.model";
import { Message } from "../models/message.model";
import { MemoryV2 } from "../models/memory-v2.model";
import { loggerFactory } from "../utils/logger.service";

const logger = loggerFactory.getLogger("FolderService");

class FolderService {
  async createFolder(
    userId: string,
    data: {
      name: string;
      description?: string;
      isIsolated?: boolean;
      color?: string;
      icon?: string;
    }
  ): Promise<IFolder> {
    const description = data.description ?? "";
    const wordCount = description.trim().split(/\s+/).filter(Boolean).length;
    if (wordCount > 50) {
      throw new Error("Folder description must be 50 words or fewer");
    }

    // Determine next sortOrder
    const maxSortDoc = await FolderModel.findOne({ userId })
      .sort({ sortOrder: -1 })
      .select("sortOrder")
      .lean();
    const sortOrder = (maxSortDoc?.sortOrder ?? -1) + 1;

    const folder = await FolderModel.create({
      _id: uuidv4(),
      userId,
      name: data.name,
      description,
      isIsolated: data.isIsolated ?? false,
      color: data.color,
      icon: data.icon,
      sortOrder,
    });

    logger.info(`Folder created: ${folder._id} for user ${userId}`);
    return folder;
  }

  async getFolder(folderId: string): Promise<IFolder | null> {
    return FolderModel.findById(folderId).lean().exec() as Promise<IFolder | null>;
  }

  async getUserFolders(userId: string): Promise<IFolder[]> {
    return FolderModel.find({ userId })
      .sort({ sortOrder: 1 })
      .lean()
      .exec() as Promise<IFolder[]>;
  }

  async updateFolder(
    folderId: string,
    updates: Partial<Pick<IFolder, "name" | "description" | "isIsolated" | "color" | "icon" | "tags" | "suggestedTags">>
  ): Promise<IFolder | null> {
    if (updates.description !== undefined) {
      const wordCount = updates.description.trim().split(/\s+/).filter(Boolean).length;
      if (wordCount > 50) {
        throw new Error("Folder description must be 50 words or fewer");
      }
    }

    return FolderModel.findByIdAndUpdate(folderId, { $set: updates }, { new: true })
      .lean()
      .exec() as Promise<IFolder | null>;
  }

  async deleteFolder(folderId: string): Promise<boolean> {
    // Unfile all sessions in this folder (including soft-deleted ones)
    await SessionModel.updateMany(
      { folderId },
      { $set: { folderId: null } }
    );

    // Unfile messages
    await Message.updateMany(
      { folderId },
      { $set: { folderId: null } }
    );

    const result = await FolderModel.findByIdAndDelete(folderId);
    if (result) {
      logger.info(`Folder deleted: ${folderId}`);
    }
    return !!result;
  }

  async moveSessionToFolder(
    sessionId: string,
    folderId: string | null
  ): Promise<void> {
    // Validate folder exists if non-null
    if (folderId) {
      const folder = await FolderModel.findById(folderId).lean();
      if (!folder) {
        throw new Error(`Folder ${folderId} not found`);
      }
    }

    // Update the session
    await SessionModel.findByIdAndUpdate(sessionId, { $set: { folderId } });

    // Bulk-update existing messages for this session
    await Message.updateMany(
      { sessionId },
      { $set: { folderId } }
    );

    // Bulk-update memories that originated from this session
    // Memories are linked via source field like "chat:<sessionId>"
    await MemoryV2.updateMany(
      {
        $or: [
          { source: `chat:${sessionId}` },
          { "metadata.sessionId": sessionId },
        ],
      },
      { $set: { folderId } }
    );

    logger.info(`Session ${sessionId} moved to folder ${folderId ?? "unfiled"}`);
  }

  async reorderFolders(
    userId: string,
    orderedIds: string[]
  ): Promise<void> {
    const ops = orderedIds.map((id, index) => ({
      updateOne: {
        filter: { _id: id, userId },
        update: { $set: { sortOrder: index } },
      },
    }));
    if (ops.length > 0) {
      await FolderModel.bulkWrite(ops);
    }
  }
}

export const folderService = new FolderService();
