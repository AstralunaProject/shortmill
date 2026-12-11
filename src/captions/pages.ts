import type { WordTiming } from "../schema.js";

/*
 * Caption paging, ported from short-video-maker's createCaptionPages
 * (MIT, (c) 2025 David Gyori) so captions break the same way.
 */

export interface CaptionLine {
  texts: WordTiming[];
}

export interface CaptionPage {
  startMs: number;
  endMs: number;
  lines: CaptionLine[];
}

export interface PagingOptions {
  lineMaxLength: number;
  lineCount: number;
  maxDistanceMs: number;
}

export function createCaptionPages(captions: WordTiming[], options: PagingOptions): CaptionPage[] {
  const { lineMaxLength, lineCount, maxDistanceMs } = options;
  const pages: CaptionPage[] = [];
  let page: CaptionPage = { startMs: 0, endMs: 0, lines: [] };
  let line: CaptionLine = { texts: [] };
  let pageEmpty = true;

  captions.forEach((caption, i) => {
    if (i > 0 && caption.startMs - page.endMs > maxDistanceMs) {
      if (line.texts.length > 0) page.lines.push(line);
      if (page.lines.length > 0) pages.push(page);
      page = { startMs: caption.startMs, endMs: caption.endMs, lines: [] };
      line = { texts: [] };
      pageEmpty = true;
    }

    const lineText = line.texts.map((t) => t.text).join(" ");
    if (line.texts.length > 0 && lineText.length + 1 + caption.text.length > lineMaxLength) {
      page.lines.push(line);
      line = { texts: [] };
      if (page.lines.length >= lineCount) {
        pages.push(page);
        page = { startMs: caption.startMs, endMs: caption.endMs, lines: [] };
        pageEmpty = true;
      }
    }

    line.texts.push({ text: caption.text, startMs: caption.startMs, endMs: caption.endMs });
    page.startMs = pageEmpty ? caption.startMs : Math.min(page.startMs, caption.startMs);
    page.endMs = Math.max(page.endMs, caption.endMs);
    pageEmpty = false;
  });

  if (line.texts.length > 0) page.lines.push(line);
  if (page.lines.length > 0) pages.push(page);
  return pages;
}
