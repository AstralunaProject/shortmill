import { describe, expect, it } from "vitest";
import { alignToReference, distributeByWeight, normalizeToken, splitWords } from "../../src/captions/align.js";
import { assTime, buildAss, defaultAssStyle, escapeAssText } from "../../src/captions/ass.js";
import { cssToAss, isCssColor } from "../../src/captions/color.js";
import { createCaptionPages } from "../../src/captions/pages.js";
import { buildSrt } from "../../src/captions/srt.js";

const w = (text: string, startMs: number, endMs: number) => ({ text, startMs, endMs });

describe("caption pages", () => {
  it("breaks lines at the max length like short-video-maker", () => {
    const words = ["one", "two", "three", "four", "five", "six"].map((t, i) => w(t, i * 300, i * 300 + 250));
    const pages = createCaptionPages(words, { lineMaxLength: 10, lineCount: 1, maxDistanceMs: 1000 });
    expect(pages.map((p) => p.lines.map((l) => l.texts.map((x) => x.text).join(" ")))).toEqual([["one two"], ["three four"], ["five six"]]);
    expect(pages[1]!.startMs).toBe(600);
  });

  it("starts a new page after a long pause", () => {
    const pages = createCaptionPages([w("a", 0, 100), w("b", 2000, 2100)], { lineMaxLength: 20, lineCount: 1, maxDistanceMs: 1000 });
    expect(pages).toHaveLength(2);
  });
});

describe("ass", () => {
  it("formats time in centiseconds", () => {
    expect(assTime(0)).toBe("0:00:00.00");
    expect(assTime(61_234)).toBe("0:01:01.23");
    expect(assTime(3_600_000)).toBe("1:00:00.00");
  });

  it("escapes override braces and backslashes", () => {
    expect(escapeAssText("a {\\b1} c\\N")).toBe("a (/b1) c/N");
  });

  it("converts css colors to BGR", () => {
    expect(cssToAss("#ff8000", "white").color).toBe("&H0080FF&");
    expect(cssToAss("blue", "white").color).toBe("&HFF0000&");
    expect(cssToAss("rgba(255, 0, 0, 0.5)", "white").alpha).toBe("&H80&");
    expect(cssToAss("not-a-color", "white").color).toBe("&HFFFFFF&");
    expect(isCssColor("#abc")).toBe(true);
  });

  it("draws the pill only under the active word", () => {
    const pages = createCaptionPages([w("hello", 0, 400), w("world", 450, 900)], { lineMaxLength: 20, lineCount: 1, maxDistanceMs: 1000 });
    const ass = buildAss(pages, { ...defaultAssStyle(1080, 1920, "bottom"), highlightColor: "#00ff00" });
    const pill = ass.split("\n").filter((l) => l.startsWith("Dialogue: 0,"));
    expect(pill).toHaveLength(2);
    expect(pill[0]).toContain("\\3c&H00FF00&");
    expect(pill[0]).toMatch(/\{\\1a&H00&\\3a&H00&\}HELLO\{\\1a&HFF&\\3a&HFF&\} \{\\1a&HFF&\\3a&HFF&\}WORLD/);
    expect(pill[1]).toMatch(/\{\\1a&HFF&\\3a&HFF&\}HELLO \{\\1a&H00&\\3a&H00&\}WORLD/);
    expect(ass).toContain("\\an2\\pos(540,1798)");
    expect(ass.split("\n").filter((l) => l.startsWith("Dialogue: 2,"))).toHaveLength(1);
  });

  it("writes srt pages", () => {
    const pages = createCaptionPages([w("hi", 0, 500), w("there", 500, 1200)], { lineMaxLength: 20, lineCount: 1, maxDistanceMs: 1000 });
    expect(buildSrt(pages)).toBe("1\n00:00:00,000 --> 00:00:01,200\nhi there\n");
  });
});

describe("word timing", () => {
  it("keeps punctuation-only tokens with the previous word", () => {
    expect(splitWords("Wait — what?  Really ...")).toEqual(["Wait —", "what?", "Really ..."]);
    expect(splitWords("— Hi there")).toEqual(["— Hi", "there"]);
  });

  it("normalizes tokens for comparison", () => {
    expect(normalizeToken("Coração,")).toBe("coracao");
  });

  it("spreads words over speech only", () => {
    const out = distributeByWeight(["aaaa", "bbbb"], [{ startMs: 0, endMs: 1000 }, { startMs: 2000, endMs: 3000 }], 3000);
    expect(out[0]!.startMs).toBe(0);
    expect(out[0]!.endMs).toBe(1000);
    expect(out[1]!.startMs).toBeGreaterThanOrEqual(2000);
    expect(out[1]!.endMs).toBe(3000);
  });

  it("aligns the written text to recognized words", () => {
    const recognized = [w("Shortmill", 0, 400), w("makes", 450, 700), w("the", 720, 800), w("videos", 820, 1200), w("now", 1300, 1500)];
    const out = alignToReference(splitWords("Short-mill makes videos, now!"), recognized, 1600);
    expect(out.map((x) => x.text)).toEqual(["Short-mill", "makes", "videos,", "now!"]);
    expect(out[2]!.startMs).toBe(820);
    expect(out[3]!.startMs).toBe(1300);
    for (let i = 1; i < out.length; i++) expect(out[i]!.startMs).toBeGreaterThanOrEqual(out[i - 1]!.startMs);
  });

  it("fills words the recognizer missed", () => {
    const out = alignToReference(["one", "two", "three"], [w("one", 0, 300), w("three", 900, 1200)], 1300);
    expect(out[1]!.startMs).toBeGreaterThanOrEqual(300);
    expect(out[1]!.endMs).toBeLessThanOrEqual(900);
  });
});
