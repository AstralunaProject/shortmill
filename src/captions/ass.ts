import type { CaptionPage } from "./pages.js";
import { cssToAss } from "./color.js";

export type CaptionPosition = "top" | "center" | "bottom";

export interface AssStyle {
  width: number;
  height: number;
  position: CaptionPosition;
  /** css color of the pill behind the active word (short-video-maker's captionBackgroundColor) */
  highlightColor?: string;
  textColor?: string;
  fontName: string;
  fontSize: number;
  uppercase: boolean;
  /** distance from the top/bottom edge for top/bottom positions */
  edgeMargin: number;
}

export const FONT_NAME = "Barlow Condensed ExtraBold";

export function defaultAssStyle(width: number, height: number, position: CaptionPosition = "center"): AssStyle {
  const portrait = height >= width;
  return {
    width,
    height,
    position,
    fontName: FONT_NAME,
    fontSize: portrait ? 110 : 128,
    uppercase: true,
    edgeMargin: 100,
  };
}

/** h:mm:ss.cc */
export function assTime(ms: number): string {
  const cs = Math.max(0, Math.round(ms / 10));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(c).padStart(2, "0")}`;
}

/** Keep user text from being read as ASS override tags. */
export function escapeAssText(text: string): string {
  return text.replace(/[{]/g, "(").replace(/[}]/g, ")").replace(/\\/g, "/").replace(/\s+/g, " ").trim();
}

const PILL_BORDER = 22;

/**
 * Build an ASS script with word-by-word highlighting:
 *  layer 0 - a pill (thick border in the highlight color) drawn only on the active word,
 *  layer 1 - a soft dark glow behind the whole line,
 *  layer 2 - the white text with a thin black outline.
 * All layers share the same \pos, so the pill sits exactly under the active word.
 */
export function buildAss(pages: CaptionPage[], style: AssStyle): string {
  const highlight = cssToAss(style.highlightColor, "blue");
  const text = cssToAss(style.textColor, "white");
  const x = Math.round(style.width / 2);
  let align = 5;
  let y = Math.round(style.height / 2);
  if (style.position === "top") {
    align = 8;
    y = style.edgeMargin + PILL_BORDER;
  } else if (style.position === "bottom") {
    align = 2;
    y = style.height - style.edgeMargin - PILL_BORDER;
  }
  const pos = `\\an${align}\\pos(${x},${y})`;
  const fmt = (word: string) => escapeAssText(style.uppercase ? word.toLocaleUpperCase() : word);

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${style.width}`,
    `PlayResY: ${style.height}`,
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "YCbCr Matrix: TV.709",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Cap,${style.fontName},${style.fontSize},&H${text.alpha.slice(2, 4)}${text.color.slice(2, 8)},&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,3,0,5,40,40,0,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];
  const events: string[] = [];

  pages.forEach((page, pageIndex) => {
    const next = pages[pageIndex + 1];
    // Keep the page up through short gaps so captions don't blink.
    const pageEnd = next ? Math.max(page.endMs, Math.min(next.startMs, page.endMs + 400)) : page.endMs + 200;
    const words = page.lines.flatMap((l) => l.texts);
    const lineTexts = page.lines.map((l) => l.texts.map((w) => fmt(w.text)).join(" "));
    const full = lineTexts.join("\\N");
    const start = assTime(page.startMs);
    const end = assTime(pageEnd);

    events.push(`Dialogue: 1,${start},${end},Cap,,0,0,0,,{${pos}\\1c&H000000&\\3c&H000000&\\bord5\\blur9\\1a&H60&\\3a&H60&}${full}`);
    events.push(`Dialogue: 2,${start},${end},Cap,,0,0,0,,{${pos}\\bord3}${full}`);

    let flat = 0;
    words.forEach((word, wordIndex) => {
      const nextWord = words[wordIndex + 1];
      const activeStart = Math.max(page.startMs, word.startMs);
      const activeEnd = nextWord ? Math.max(activeStart + 10, nextWord.startMs) : pageEnd;
      const hidden = `{\\1a&HFF&\\3a&HFF&}`;
      const shown = `{\\1a&H00&\\3a&H00&}`;
      let i = 0;
      const parts = page.lines.map((line) =>
        line.texts
          .map((w) => {
            const isActive = i++ === flat;
            return `${isActive ? shown : hidden}${fmt(w.text)}${isActive ? hidden : ""}`;
          })
          .join(" "),
      );
      flat += 1;
      events.push(
        `Dialogue: 0,${assTime(activeStart)},${assTime(activeEnd)},Cap,,0,0,0,,{${pos}\\bord${PILL_BORDER}\\3c${highlight.color}\\1c${highlight.color}\\blur0.6}${parts.join("\\N")}`,
      );
    });
  });

  return `${header.join("\n")}\n${events.join("\n")}\n`;
}
