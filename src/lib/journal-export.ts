import { IArtifact } from "./artifact-api";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function artifactMeta(a: IArtifact): string {
  const date = new Date(a.createdAt).toLocaleString("en-US", {
    dateStyle: "long",
    timeStyle: "short",
  });
  return [date, a.mood, a.type].filter(Boolean).join(" · ");
}

function artifactToMarkdown(a: IArtifact): string {
  const tags =
    a.tags && a.tags.length > 0 ? `\nTags: ${a.tags.join(", ")}` : "";
  return `# ${a.title}\n\n_${artifactMeta(a)}_${tags}\n\n${a.content}\n`;
}

/** Download one or more artifacts as a single Markdown file. */
export function downloadArtifactsMarkdown(
  artifacts: IArtifact[],
  filename = "journal-export.md"
): void {
  if (artifacts.length === 0) return;
  const md = artifacts.map(artifactToMarkdown).join("\n---\n\n");
  const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/** Open a print-friendly window for a single entry (Save as PDF from the print dialog). */
export function printArtifact(a: IArtifact): void {
  const w = window.open("", "_blank");
  if (!w) return;
  w.document.write(
    `<!doctype html><html><head><title>${escapeHtml(a.title)}</title>` +
      `<style>body{font-family:Georgia,'Times New Roman',serif;max-width:680px;margin:48px auto;padding:0 24px;line-height:1.7;color:#1a1a1a}` +
      `h1{font-size:1.6rem;margin-bottom:4px}.meta{color:#888;font-size:.85rem;margin-bottom:28px}` +
      `.content{white-space:pre-wrap}</style></head>` +
      `<body><h1>${escapeHtml(a.title)}</h1>` +
      `<div class="meta">${escapeHtml(artifactMeta(a))}</div>` +
      `<div class="content">${escapeHtml(a.content)}</div></body></html>`
  );
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);
}
