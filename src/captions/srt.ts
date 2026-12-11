import type { CaptionPage } from "./pages.js";

function srtTime(ms: number): string {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000);
  const m = Math.floor((t % 3_600_000) / 60_000);
  const s = Math.floor((t % 60_000) / 1000);
  const r = t % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(r).padStart(3, "0")}`;
}

export function buildSrt(pages: CaptionPage[]): string {
  return pages
    .map((page, i) => {
      const text = page.lines.map((l) => l.texts.map((w) => w.text).join(" ")).join("\n");
      return `${i + 1}\n${srtTime(page.startMs)} --> ${srtTime(page.endMs)}\n${text}\n`;
    })
    .join("\n");
}
