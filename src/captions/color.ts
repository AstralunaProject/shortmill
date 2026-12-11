/** CSS color -> ASS color. ASS stores &HBBGGRR& with a separate alpha (00 = opaque). */
const NAMED: Record<string, string> = {
  black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", lime: "#00ff00", blue: "#0000ff",
  yellow: "#ffff00", cyan: "#00ffff", aqua: "#00ffff", magenta: "#ff00ff", fuchsia: "#ff00ff",
  orange: "#ffa500", purple: "#800080", pink: "#ffc0cb", hotpink: "#ff69b4", deeppink: "#ff1493",
  gray: "#808080", grey: "#808080", silver: "#c0c0c0", maroon: "#800000", navy: "#000080",
  teal: "#008080", olive: "#808000", gold: "#ffd700", crimson: "#dc143c", indigo: "#4b0082",
  violet: "#ee82ee", coral: "#ff7f50", tomato: "#ff6347", orangered: "#ff4500", dodgerblue: "#1e90ff",
  royalblue: "#4169e1", deepskyblue: "#00bfff", limegreen: "#32cd32", springgreen: "#00ff7f",
  chartreuse: "#7fff00", turquoise: "#40e0d0", darkorange: "#ff8c00", firebrick: "#b22222",
  slateblue: "#6a5acd", mediumpurple: "#9370db", blueviolet: "#8a2be2", darkviolet: "#9400d3",
  transparent: "#00000000",
};

export interface AssColor {
  /** &HBBGGRR& */
  color: string;
  /** &HAA& where 00 is opaque and FF is invisible */
  alpha: string;
}

function hex2(n: number): string {
  return Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0").toUpperCase();
}

function parseRgb(input: string): [number, number, number, number] | null {
  const value = input.trim().toLowerCase();
  const named = NAMED[value];
  if (named) return parseRgb(named);
  let m = /^#([0-9a-f]{3,4})$/.exec(value);
  if (m) {
    const [r, g, b, a = "f"] = m[1]!.split("");
    return [parseInt(r! + r, 16), parseInt(g! + g, 16), parseInt(b! + b, 16), parseInt(a + a, 16) / 255];
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(value);
  if (m) {
    const h = m[1]!;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), m[2] ? parseInt(m[2], 16) / 255 : 1];
  }
  m = /^rgba?\(\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(value);
  if (m) {
    const channel = (v: string) => (v.endsWith("%") ? (parseFloat(v) / 100) * 255 : parseFloat(v));
    const alpha = m[4] === undefined ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : parseFloat(m[4]);
    return [channel(m[1]!), channel(m[2]!), channel(m[3]!), Math.max(0, Math.min(1, alpha))];
  }
  return null;
}

export function cssToAss(input: string | undefined, fallback: string): AssColor {
  const rgba = (input && parseRgb(input)) || parseRgb(fallback)!;
  const [r, g, b, a] = rgba;
  return { color: `&H${hex2(b)}${hex2(g)}${hex2(r)}&`, alpha: `&H${hex2(255 - a * 255)}&` };
}

export function isCssColor(input: string): boolean {
  return parseRgb(input) !== null;
}
