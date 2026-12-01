import * as fs from "fs/promises";
import * as path from "path";

export interface AuditLogEntry {
  timestamp: string;
  source: string;
  userId?: string;
  sessionId?: string;
  model: string;
  provider: string;
  promptSummary: string;
  responseSummary: string;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  durationMs: number;
  runId: string;
  error?: string;
}

const LOGS_DIR = path.resolve(process.cwd(), "logs");
const MAX_SUMMARY_LENGTH = 500;

class AIAuditLoggerService {
  private dirReady = false;

  private async ensureDir(): Promise<void> {
    if (this.dirReady) return;
    await fs.mkdir(LOGS_DIR, { recursive: true });
    this.dirReady = true;
  }

  private getFilePath(): string {
    const date = new Date().toISOString().slice(0, 10);
    return path.join(LOGS_DIR, `ai-audit-${date}.jsonl`);
  }

  async writeEntry(entry: AuditLogEntry): Promise<void> {
    try {
      await this.ensureDir();
      const line = JSON.stringify({
        ...entry,
        promptSummary: entry.promptSummary.slice(0, MAX_SUMMARY_LENGTH),
        responseSummary: entry.responseSummary.slice(0, MAX_SUMMARY_LENGTH),
      }) + "\n";
      await fs.appendFile(this.getFilePath(), line, "utf-8");
    } catch {
      // Audit logging must never break AI responses
    }
  }
}

export const aiAuditLogger = new AIAuditLoggerService();
