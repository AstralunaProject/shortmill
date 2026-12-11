import { phonemize as espeakWasm } from "phonemizer";
import { ESPEAK_LANGUAGE, espeakToKokoro, type EspeakCli } from "./espeak.js";

/*
 * Text -> Kokoro phonemes.
 * The English path is a port of kokoro-js's internal phonemizer
 * (Apache-2.0, hexgrad / Xenova); other languages follow misaki's EspeakG2P.
 */

export const PUNCTUATION = ';:,.!?¡¿—…"«»“”(){}[]';
const PUNCT_CLASS = PUNCTUATION.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PUNCT_RE = new RegExp(`(\\s*[${PUNCT_CLASS}]+\\s*)+`, "g");
export const PUNCT_CHARS = new Set(PUNCTUATION.split(""));

function splitNum(match: string): string {
  if (match.includes(".")) return match;
  if (match.includes(":")) {
    const [h, m] = match.split(":").map(Number) as [number, number];
    if (m === 0) return `${h} o'clock`;
    if (m < 10) return `${h} oh ${m}`;
    return `${h} ${m}`;
  }
  const year = parseInt(match.slice(0, 4), 10);
  if (year < 1100 || year % 1000 < 10) return match;
  const left = match.slice(0, 2);
  const right = parseInt(match.slice(2, 4), 10);
  const suffix = match.endsWith("s") ? "s" : "";
  if (year % 1000 >= 100 && year % 1000 <= 999) {
    if (right === 0) return `${left} hundred${suffix}`;
    if (right < 10) return `${left} oh ${right}${suffix}`;
  }
  return `${left} ${right}${suffix}`;
}

function flipMoney(match: string): string {
  const bill = match[0] === "$" ? "dollar" : "pound";
  if (Number.isNaN(Number(match.slice(1)))) return `${match.slice(1)} ${bill}s`;
  if (!match.includes(".")) {
    const plural = match.slice(1) === "1" ? "" : "s";
    return `${match.slice(1)} ${bill}${plural}`;
  }
  const [b, c] = match.slice(1).split(".") as [string, string];
  const cents = parseInt(c.padEnd(2, "0"), 10);
  const coins = match[0] === "$" ? (cents === 1 ? "cent" : "cents") : cents === 1 ? "penny" : "pence";
  return `${b} ${bill}${b === "1" ? "" : "s"} and ${cents} ${coins}`;
}

function pointNum(match: string): string {
  const [a, b] = match.split(".") as [string, string];
  return `${a} point ${b.split("").join(" ")}`;
}

function normalizeEnglish(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/«/g, "“")
    .replace(/»/g, "”")
    .replace(/[“”]/g, '"')
    .replace(/\(/g, "«")
    .replace(/\)/g, "»")
    .replace(/、/g, ", ")
    .replace(/。/g, ". ")
    .replace(/！/g, "! ")
    .replace(/，/g, ", ")
    .replace(/：/g, ": ")
    .replace(/；/g, "; ")
    .replace(/？/g, "? ")
    .replace(/[^\S \n]/g, " ")
    .replace(/  +/, " ")
    .replace(/(?<=\n) +(?=\n)/g, "")
    .replace(/\bD[Rr]\.(?= [A-Z])/g, "Doctor")
    .replace(/\b(?:Mr\.|MR\.(?= [A-Z]))/g, "Mister")
    .replace(/\b(?:Ms\.|MS\.(?= [A-Z]))/g, "Miss")
    .replace(/\b(?:Mrs\.|MRS\.(?= [A-Z]))/g, "Mrs")
    .replace(/\betc\.(?! [A-Z])/gi, "etc")
    .replace(/\b(y)eah?\b/gi, "$1e'a")
    .replace(/\d*\.\d+|\b\d{4}s?\b|(?<!:)\b(?:[1-9]|1[0-2]):[0-5]\d\b(?!:)/g, splitNum)
    .replace(/(?<=\d),(?=\d)/g, "")
    .replace(/[$£]\d+(?:\.\d+)?(?: hundred| thousand| (?:[bm]|tr)illion)*\b|[$£]\d+\.\d\d?\b/gi, flipMoney)
    .replace(/\d*\.\d+/g, pointNum)
    .replace(/(?<=\d)-(?=\d)/g, " to ")
    .replace(/(?<=\d)S/g, " S")
    .replace(/(?<=[BCDFGHJ-NP-TV-Z])'?s\b/g, "'S")
    .replace(/(?<=X')S\b/g, "s")
    .replace(/(?:[A-Za-z]\.){2,} [a-z]/g, (m) => m.replace(/\./g, "-"))
    .replace(/(?<=[A-Z])\.(?=[A-Z])/gi, "-")
    .trim();
}

function normalizeOther(text: string): string {
  return text
    .replace(/[‘’]/g, "'")
    .replace(/«/g, "“")
    .replace(/»/g, "”")
    .replace(/\(/g, "«")
    .replace(/\)/g, "»")
    .replace(/[^\S \n]/g, " ")
    .replace(/  +/g, " ")
    .trim();
}

function splitOnPunctuation(text: string): { punct: boolean; text: string }[] {
  const parts: { punct: boolean; text: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(PUNCT_RE)) {
    const idx = m.index ?? 0;
    if (last < idx) parts.push({ punct: false, text: text.slice(last, idx) });
    if (m[0].length > 0) parts.push({ punct: true, text: m[0] });
    last = idx + m[0].length;
  }
  if (last < text.length) parts.push({ punct: false, text: text.slice(last) });
  return parts;
}

export function languageOfVoice(voice: string): string {
  return voice.charAt(0);
}

export function isSupportedLanguage(lang: string): boolean {
  return lang === "a" || lang === "b" || lang in ESPEAK_LANGUAGE;
}

export function needsEspeakCli(lang: string): boolean {
  return lang in ESPEAK_LANGUAGE;
}

/** Phonemize text for Kokoro. `lang` is the voice prefix: a, b, p, e, f, i, h. */
export async function phonemize(text: string, lang: string, espeak?: EspeakCli): Promise<string> {
  if (lang === "a" || lang === "b") {
    const parts = splitOnPunctuation(normalizeEnglish(text));
    const language = lang === "a" ? "en-us" : "en";
    const joined = (
      await Promise.all(parts.map(async (p) => (p.punct ? p.text : (await espeakWasm(p.text, language)).join(" "))))
    ).join("");
    let ps = joined
      .replace(/kəkˈoːɹoʊ/g, "kˈoʊkəɹoʊ")
      .replace(/kəkˈɔːɹəʊ/g, "kˈəʊkəɹəʊ")
      .replace(/ʲ/g, "j")
      .replace(/r/g, "ɹ")
      .replace(/x/g, "k")
      .replace(/ɬ/g, "l")
      .replace(/(?<=[a-zɹː])(?=hˈʌndɹɪd)/g, " ")
      .replace(/ z(?=[;:,.!?¡¿—…"«»“” ]|$)/g, "z");
    if (lang === "a") ps = ps.replace(/(?<=nˈaɪn)ti(?!ː)/g, "di");
    return ps.trim();
  }
  const language = ESPEAK_LANGUAGE[lang];
  if (!language) throw new Error(`Language "${lang}" is not supported`);
  if (!espeak) throw new Error("espeak-ng is required for non-English voices");
  const parts = splitOnPunctuation(normalizeOther(text));
  const spoken = parts.filter((p) => !p.punct).map((p) => p.text);
  const phonemes = await espeak.phonemizeLines(spoken, language);
  let k = 0;
  const joined = parts
    .map((p) => {
      if (p.punct) return p.text;
      const ps = espeakToKokoro(phonemes[k++] ?? "");
      // keep the spaces that surrounded the piece so word boundaries survive
      const lead = /^\s/.test(p.text) ? " " : "";
      const trail = /\s$/.test(p.text) ? " " : "";
      return `${lead}${ps}${trail}`;
    })
    .join("");
  return joined.replace(/«/g, "(").replace(/»/g, ")").replace(/\s+/g, " ").trim();
}
