import { Router } from "express";
import multer from "multer";
import { artifactService } from "../services/artifact.service";
import { hierarchicalMemoryService } from "../services/hierarchical-memory.service";
import { imageStorageService } from "../services/image-storage.service";
import { adminService } from "../services/admin.service";
import { failureLogService } from "../services/failure-log.service";
import { planService } from "../services/plan.service";
import { requirePlanFeature } from "../middlewares/rate-limit.middleware";

import { ArtifactType } from "../models/artifact.model";

const router = Router();

// Journal-first pivot: writing, editing, listing and keyword search are free
// and make no paid AI calls. Anything that calls the LLM or embeds text is
// behind the `journalAI` plan feature (or degrades to a free equivalent).

/** Mood check-in label ("calm", "heavy"). "" clears it on update. */
function parseMood(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  return raw.trim().toLowerCase().slice(0, 40);
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith("image/")) {
      cb(null, true);
    } else {
      cb(new Error("Only image files are allowed"));
    }
  },
});

const audioUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 }, // 25MB
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith("audio/")) {
      cb(null, true);
    } else {
      cb(new Error("Only audio files are allowed"));
    }
  },
});

// POST /upload — cover image upload, gated behind the journalImageUpload admin
// flag (admins bypass to dogfood). Must be before /:id.
router.post("/upload", upload.single("image"), async (req, res) => {
  try {
    const isAdmin = req.user.role === "admin";
    if (!isAdmin) {
      const settings = await adminService.getAppSettings();
      if (!settings.journalImageUploadEnabled) {
        return res.status(403).json({ error: "Image upload is not enabled" });
      }
    }
    if (!req.file) {
      return res.status(400).json({ error: "No image provided" });
    }
    const attachment = await imageStorageService.saveUploadedImage(
      req.file.buffer,
      req.file.mimetype,
      req.file.originalname
    );
    res.status(201).json(attachment);
  } catch (error) {
    console.error("Error uploading artifact image:", error);
    res.status(500).json({ error: "Failed to upload image" });
  }
});

// POST /voice-note — record a voice note: store audio locally + transcribe into
// a VOICE_NOTE entry. Gated by the `voiceNotes` plan feature (admins bypass).
// Must be before /:id. Accepts multipart field "audio", optional body fields:
// transcript (browser Web Speech), durationSec, title.
router.post(
  "/voice-note",
  requirePlanFeature("voiceNotes"),
  audioUpload.single("audio"),
  async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No audio provided" });
    }
    const durationRaw = req.body.durationSec;
    const durationSec = durationRaw != null ? Number(durationRaw) : undefined;
    const artifact = await artifactService.createVoiceNote(req.user.id, {
      buffer: req.file.buffer,
      mimeType: req.file.mimetype,
      durationSec:
        durationSec != null && Number.isFinite(durationSec)
          ? durationSec
          : undefined,
      providedTranscript:
        typeof req.body.transcript === "string" ? req.body.transcript : undefined,
      transcriptSource:
        req.body.transcriptSource === "native" ? "native" : undefined,
      title: typeof req.body.title === "string" ? req.body.title : undefined,
    });
    res.status(201).json(artifact);
  } catch (error) {
    console.error("Error creating voice note:", error);
    res.status(500).json({ error: "Failed to create voice note" });
  }
});

// POST /journal-from-voice — compose one written journal entry from recent
// voice notes + relevant memories. Gated by the `voiceNotes` plan feature
// (admins bypass). Must be before /:id.
router.post("/journal-from-voice", requirePlanFeature("voiceNotes"), async (req, res) => {
  try {
    const { voiceNoteIds, sinceHours } = req.body;
    const artifact = await artifactService.generateJournalFromVoiceNotes(
      req.user.id,
      {
        voiceNoteIds: Array.isArray(voiceNoteIds) ? voiceNoteIds : undefined,
        sinceHours: typeof sinceHours === "number" ? sinceHours : undefined,
      }
    );
    if (!artifact) {
      return res
        .status(422)
        .json({ error: "No transcribed voice notes to compose from yet" });
    }
    res.status(201).json(artifact);
  } catch (error) {
    console.error("Error composing journal from voice notes:", error);
    res
      .status(500)
      .json({ error: "Failed to compose journal from voice notes" });
  }
});

// POST /generate — AI-generate a journal entry (must be before /:id)
router.post("/generate", requirePlanFeature("journalAI"), async (req, res) => {
  try {
    const userId = req.user.id;
    const { sessionId, title } = req.body;

    // Standalone generation (no chat session) — write a styled entry drawn from
    // the user's recent journal + thinking activity.
    if (!sessionId) {
      const standalone = await artifactService.generateDailyReflection(userId, {
        allowEmpty: true,
      });
      if (!standalone) {
        return res
          .status(422)
          .json({ error: "Not enough recent activity to write an entry yet" });
      }
      return res.status(201).json(standalone);
    }

    const { default: Message } = await import(
      "../models/message.model"
    );
    const messages = await Message.find({
      sessionId,
      isDeleted: { $ne: true },
    })
      .sort({ timestamp: -1 })
      .limit(15)
      .lean();

    if (messages.length === 0) {
      return res
        .status(400)
        .json({ error: "No messages found for this session" });
    }

    const artifact = await artifactService.generateJournalEntry(
      userId,
      sessionId,
      messages.reverse(),
      { title }
    );
    res.status(201).json(artifact);
  } catch (error) {
    console.error("Error generating artifact:", error);
    void failureLogService.logFailure({
      failureType: "journal_save",
      context: "Failed to generate journal entry",
      errorMessage: (error as Error)?.message || "Unknown error",
      errorStack: (error as Error)?.stack,
      userId: req.user?.id,
      route: "POST /api/artifacts/generate",
      method: "POST",
      severity: "medium",
    });
    res.status(500).json({ error: "Failed to generate journal entry" });
  }
});

// GET /tags — must be before /:id to avoid route collision
router.get("/tags", async (req, res) => {
  try {
    const userId = req.user.id;
    const tags = await artifactService.getUserTags(userId);
    res.json({ tags });
  } catch (error) {
    console.error("Error fetching artifact tags:", error);
    res.status(500).json({ error: "Failed to fetch tags" });
  }
});

// GET /voice-transcribed-count?sinceHours=24 — count of recent voice notes with
// a usable transcript. Used by the journal UI to hide the Compose button when
// it would have nothing to compose from. Gated by `voiceNotes` plan feature.
// Must be before /:id.
router.get(
  "/voice-transcribed-count",
  requirePlanFeature("voiceNotes"),
  async (req, res) => {
    try {
      const sinceHoursRaw = req.query.sinceHours;
      const parsed =
        typeof sinceHoursRaw === "string" ? parseFloat(sinceHoursRaw) : NaN;
      const sinceHours =
        Number.isFinite(parsed) && parsed > 0 ? parsed : 24;
      const count = await artifactService.countRecentTranscribedVoiceNotes(
        req.user.id,
        sinceHours
      );
      res.json({ count });
    } catch (error) {
      console.error("Error counting transcribed voice notes:", error);
      res
        .status(500)
        .json({ error: "Failed to count transcribed voice notes" });
    }
  }
);

// GET /on-this-day — "looking back" resurfacing (before /:id)
router.get("/on-this-day", async (req, res) => {
  try {
    const artifacts = await artifactService.getOnThisDay(req.user.id);
    res.json({ artifacts });
  } catch (error) {
    console.error("Error fetching on-this-day artifacts:", error);
    res.status(500).json({ error: "Failed to fetch on-this-day" });
  }
});

// GET /moods — distinct moods for the filter (before /:id)
router.get("/moods", async (req, res) => {
  try {
    const moods = await artifactService.getUserMoods(req.user.id);
    res.json({ moods });
  } catch (error) {
    console.error("Error fetching artifact moods:", error);
    res.status(500).json({ error: "Failed to fetch moods" });
  }
});

// GET /search?q=&limit= — semantic search (before /:id). Embedding the query
// is paid, so plans without `journalAI` get free keyword search instead.
router.get("/search", async (req, res) => {
  try {
    const q = ((req.query.q as string) || "").trim();
    if (!q) return res.json({ artifacts: [] });
    const limit = req.query.limit
      ? parseInt(req.query.limit as string, 10)
      : 20;
    if (!(await planService.userHasFeature(req.user.id, "journalAI"))) {
      const { artifacts } = await artifactService.getUserArtifacts(req.user.id, {
        search: q,
        limit,
      });
      return res.json({ artifacts, mode: "keyword" });
    }
    const artifacts = await artifactService.searchArtifactsSemantic(
      req.user.id,
      q,
      limit
    );
    res.json({ artifacts, mode: "semantic" });
  } catch (error) {
    console.error("Error searching artifacts:", error);
    res.status(500).json({ error: "Failed to search artifacts" });
  }
});

// GET /digests?level=day|week|month|year — hierarchical summaries (before /:id)
router.get("/digests", async (req, res) => {
  try {
    const level = req.query.level as
      | "day"
      | "week"
      | "month"
      | "year"
      | undefined;
    const digests = await artifactService.listDigests(req.user.id, level);
    res.json({ digests });
  } catch (error) {
    console.error("Error listing digests:", error);
    res.status(500).json({ error: "Failed to list digests" });
  }
});

// GET /digests/drill-down?q=...&startLevel=year — generic→specific traversal
router.get("/digests/drill-down", requirePlanFeature("journalAI"), async (req, res) => {
  try {
    const q = ((req.query.q as string) || "").trim();
    if (!q) return res.status(400).json({ error: "Missing query (q)" });
    const startLevel = req.query.startLevel as
      | "year"
      | "month"
      | "week"
      | "day"
      | undefined;
    const result = await hierarchicalMemoryService.drillDown(req.user.id, q, {
      startLevel,
    });
    res.json(result);
  } catch (error) {
    console.error("Error drilling down digests:", error);
    res.status(500).json({ error: "Failed to drill down" });
  }
});

// GET /session/:sessionId
router.get("/session/:sessionId", async (req, res) => {
  try {
    const userId = req.user.id;
    const { sessionId } = req.params;
    const artifacts = await artifactService.getArtifactsBySession(
      userId,
      sessionId
    );
    res.json({ artifacts });
  } catch (error) {
    console.error("Error fetching session artifacts:", error);
    res.status(500).json({ error: "Failed to fetch session artifacts" });
  }
});

// GET /guided-prompts — tailored journaling prompts (must be before /:id).
// Tailoring is an LLM call; plans without `journalAI` get curated prompts.
router.get("/guided-prompts", async (req, res) => {
  try {
    const userId = req.user.id;
    if (!(await planService.userHasFeature(userId, "journalAI"))) {
      return res.json({ prompts: artifactService.getStaticGuidedPrompts(), tailored: false });
    }
    const prompts = await artifactService.generateGuidedPrompts(userId);
    res.json({ prompts, tailored: true });
  } catch (error) {
    console.error("Error generating guided prompts:", error);
    res.status(500).json({ error: "Failed to generate guided prompts" });
  }
});

// GET /export?ids=a,b,c&format=md — bulk markdown export (must be before /:id)
router.get("/export", async (req, res) => {
  try {
    const userId = req.user.id;
    const { ids, format } = req.query;
    if (format && format !== "md" && format !== "markdown") {
      return res
        .status(400)
        .json({ error: "Only markdown export is supported server-side" });
    }
    const idList = ids
      ? (ids as string)
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
    const markdown = await artifactService.exportArtifactsMarkdown(
      userId,
      idList
    );
    if (!markdown) {
      return res.status(404).json({ error: "No artifacts to export" });
    }
    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="journal-export.md"'
    );
    res.send(markdown);
  } catch (error) {
    console.error("Error exporting artifacts:", error);
    res.status(500).json({ error: "Failed to export artifacts" });
  }
});

// GET /:id/export?format=md — single-entry markdown export
router.get("/:id/export", async (req, res) => {
  try {
    const userId = req.user.id;
    const { format } = req.query;
    if (format && format !== "md" && format !== "markdown") {
      return res
        .status(400)
        .json({ error: "Only markdown export is supported server-side" });
    }
    const markdown = await artifactService.exportArtifactsMarkdown(userId, [
      req.params.id,
    ]);
    if (!markdown) {
      return res.status(404).json({ error: "Artifact not found" });
    }
    res.setHeader("Content-Type", "text/markdown; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      'attachment; filename="journal-entry.md"'
    );
    res.send(markdown);
  } catch (error) {
    console.error("Error exporting artifact:", error);
    res.status(500).json({ error: "Failed to export artifact" });
  }
});

// GET / — list with filters
router.get("/", async (req, res) => {
  try {
    const userId = req.user.id;
    const { type, tags, search, mood, isPinned, limit, offset } = req.query;

    const filters: Record<string, any> = {};
    if (type) filters.type = type as ArtifactType;
    if (tags) filters.tags = (tags as string).split(",").map((t) => t.trim());
    if (search) filters.search = search as string;
    if (mood) filters.mood = mood as string;
    if (isPinned !== undefined) filters.isPinned = isPinned === "true";
    if (limit) filters.limit = parseInt(limit as string, 10);
    if (offset) filters.offset = parseInt(offset as string, 10);

    const result = await artifactService.getUserArtifacts(userId, filters);
    res.json(result);
  } catch (error) {
    console.error("Error fetching artifacts:", error);
    res.status(500).json({ error: "Failed to fetch artifacts" });
  }
});

// GET /:id — single artifact
router.get("/:id", async (req, res) => {
  try {
    const userId = req.user.id;
    const artifact = await artifactService.getArtifact(req.params.id, userId);
    if (!artifact) {
      return res.status(404).json({ error: "Artifact not found" });
    }
    res.json(artifact);
  } catch (error) {
    console.error("Error fetching artifact:", error);
    res.status(500).json({ error: "Failed to fetch artifact" });
  }
});

// POST / — create
router.post("/", async (req, res) => {
  try {
    const userId = req.user.id;
    const { type, title, content, tags, sessionId, coverImage } = req.body;
    const mood = parseMood(req.body?.mood);

    if (!title || !content) {
      return res.status(400).json({ error: "Title and content are required" });
    }

    const artifact = await artifactService.createArtifact(userId, {
      type: type || ArtifactType.JOURNAL_ENTRY,
      title,
      content,
      tags,
      sessionId,
      coverImage,
      ...(mood ? { mood } : {}),
    });

    res.status(201).json(artifact);
  } catch (error) {
    console.error("Error creating artifact:", error);
    void failureLogService.logFailure({
      failureType: "journal_save",
      context: "Failed to save journal/artifact entry",
      errorMessage: (error as Error)?.message || "Unknown error",
      errorStack: (error as Error)?.stack,
      userId: req.user?.id,
      route: "POST /api/artifacts",
      method: "POST",
      severity: "high",
    });
    res.status(500).json({ error: "Failed to create artifact" });
  }
});

// PUT /:id — update
router.put("/:id", async (req, res) => {
  try {
    const userId = req.user.id;
    const { title, content, tags, type, coverImage } = req.body;
    const mood = parseMood(req.body?.mood);

    const artifact = await artifactService.updateArtifact(
      req.params.id,
      userId,
      { title, content, tags, type, coverImage, ...(mood !== undefined ? { mood } : {}) }
    );

    if (!artifact) {
      return res.status(404).json({ error: "Artifact not found" });
    }
    res.json(artifact);
  } catch (error) {
    console.error("Error updating artifact:", error);
    res.status(500).json({ error: "Failed to update artifact" });
  }
});

// DELETE /:id — soft delete
router.delete("/:id", async (req, res) => {
  try {
    const userId = req.user.id;
    const deleted = await artifactService.deleteArtifact(req.params.id, userId);
    if (!deleted) {
      return res.status(404).json({ error: "Artifact not found" });
    }
    res.json({ success: true });
  } catch (error) {
    console.error("Error deleting artifact:", error);
    res.status(500).json({ error: "Failed to delete artifact" });
  }
});

// POST /:id/reply — append a user reply (co-written / dialogue)
router.post("/:id/reply", async (req, res) => {
  try {
    const userId = req.user.id;
    const { content } = req.body || {};
    if (!content || typeof content !== "string" || !content.trim()) {
      return res.status(400).json({ error: "content is required" });
    }
    const artifact = await artifactService.addReply(
      req.params.id,
      userId,
      content,
      "user"
    );
    if (!artifact) {
      return res.status(404).json({ error: "Artifact not found" });
    }
    res.json(artifact);
  } catch (error) {
    console.error("Error adding reply:", error);
    res.status(500).json({ error: "Failed to add reply" });
  }
});

// POST /:id/rewrite — restyle an entry in a new voice (LLM)
router.post("/:id/rewrite", requirePlanFeature("journalAI"), async (req, res) => {
  try {
    const userId = req.user.id;
    const { pov, tone, length } = req.body || {};

    const POVS = [
      "first_person_companion",
      "third_person",
      "second_person",
      "letter",
      "dialogue",
    ];
    const TONES = ["warm", "reflective", "candid", "poetic", "analytical", "playful"];
    const LENGTHS = ["brief", "medium", "expansive"];

    if (pov !== undefined && !POVS.includes(pov)) {
      return res.status(400).json({ error: "Invalid pov" });
    }
    if (tone !== undefined && !TONES.includes(tone)) {
      return res.status(400).json({ error: "Invalid tone" });
    }
    if (length !== undefined && !LENGTHS.includes(length)) {
      return res.status(400).json({ error: "Invalid length" });
    }

    const artifact = await artifactService.rewriteArtifact(req.params.id, userId, {
      pov,
      tone,
      length,
    });
    if (!artifact) {
      return res.status(404).json({ error: "Artifact not found" });
    }
    res.json(artifact);
  } catch (error) {
    console.error("Error rewriting artifact:", error);
    res.status(500).json({ error: "Failed to rewrite entry" });
  }
});

// POST /:id/pin — toggle pin
router.post("/:id/pin", async (req, res) => {
  try {
    const userId = req.user.id;
    const artifact = await artifactService.togglePin(req.params.id, userId);
    if (!artifact) {
      return res.status(404).json({ error: "Artifact not found" });
    }
    res.json(artifact);
  } catch (error) {
    console.error("Error toggling pin:", error);
    res.status(500).json({ error: "Failed to toggle pin" });
  }
});

export default router;
