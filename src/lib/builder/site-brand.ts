import * as cheerio from "cheerio";
import { hexToOklch, luminance } from "./design-tokens";
import { safeFetchCss, type FetchDeps } from "./safe-fetch";

/**
 * A company's own brand, read from its current site's CSS: the heading, body and label fonts, the accent color, and whether
 * the background is dark. Every value is read from their stylesheets (custom properties resolved, @font-face families,
 * the rules for body and h1), never guessed. Fonts are matched to the look library (runner consulting look.md: Inter,
 * Inter Tight, Manrope, Space Grotesk, Satoshi, Fraunces, Newsreader, Source Serif 4); one outside it is kept by name and
 * mapped to the nearest library font, and the note says so.
 */

export const FONT_LIBRARY = ["Inter", "Inter Tight", "Manrope", "Space Grotesk", "Satoshi", "Fraunces", "Newsreader", "Source Serif 4"] as const;
export type LibraryFont = (typeof FONT_LIBRARY)[number];

export type SiteBrand = {
  /** The fonts as the site names them, and the library font each one maps to. */
  heading: { found: string; font: LibraryFont } | null;
  body: { found: string; font: LibraryFont } | null;
  labels: { found: string; font: LibraryFont } | null;
  /** The site's accent, as written in its CSS. */
  accent: string | null;
  /** Where the accent came from: a variable the site names accent, primary or brand (sure), or the most used vivid color (a guess). */
  accentFrom: "named" | "most used" | null;
  /** The page background the site opens on, and whether it is dark. */
  background: string | null;
  dark: boolean;
};

const GENERIC = /^(inherit|initial|unset|sans-serif|serif|monospace|system-ui|-apple-system|blinkmacsystemfont|ui-sans-serif|ui-serif|ui-monospace|arial|helvetica|helvetica neue|segoe ui|roboto|times new roman|georgia|apple color emoji|segoe ui emoji|cursive|fantasy)$/i;
const SERIF = /serif|garamond|playfair|merriweather|lora|baskerville|cormorant|caslon|bodoni|didot|crimson|spectral|libre|newsreader|fraunces|ibm plex serif|pt serif|noto serif/i;
const MONO = /mono|code|courier/i;

const titleCase = (s: string) => s.split(/[-_\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ");

/** The library font a site font maps to: itself when it is in the library, else the nearest by kind. */
export function libraryFont(name: string): LibraryFont {
  const hit = FONT_LIBRARY.find((f) => f.toLowerCase() === name.toLowerCase());
  if (hit) return hit;
  if (/sans/i.test(name)) return /grotesk|grotesque|archivo|space/i.test(name) ? "Space Grotesk" : "Inter";
  if (SERIF.test(name)) return /fraunces|playfair|bodoni|didot|cormorant/i.test(name) ? "Fraunces" : "Newsreader";
  if (MONO.test(name) || /grotesk|grotesque|archivo|azeret/i.test(name)) return "Space Grotesk";
  if (/geometric|manrope|poppins|montserrat|dm sans|outfit|sora|urbanist|plus jakarta/i.test(name)) return "Manrope";
  return "Inter";
}

/** The first real family in a font-family value, or the name a font variable carries (--font-space-grotesk is Space Grotesk). */
function familyIn(value: string, varName?: string): string | null {
  for (const part of value.split(",")) {
    let f = part.trim().replace(/^["']|["']$/g, "").trim();
    // next/font's hashed names: '__Space_Grotesk_a1b2c3' is Space Grotesk.
    const next = /^__(.+?)_[0-9a-f]{4,}$/i.exec(f);
    if (next) f = next[1].replace(/_/g, " ");
    if (!f || f.startsWith("var(") || GENERIC.test(f) || /fallback/i.test(f)) continue;
    // A size, a weight or a line height is not a font: "0.9", "1.2rem", "600" (Dec 4: Scout said "0.9 text").
    if (/^[\d.+-]/.test(f) || !/[a-z]{2}/i.test(f)) continue;
    // A self-hosted font's internal name: "satoshi_local", "Inter-Variable", "satoshi-regular" are Satoshi and Inter.
    f = f.replace(/[_-](local|variable|var|regular|medium|bold|webfont|vf|font)$/i, "");
    return /[_-]/.test(f) || f === f.toLowerCase() ? titleCase(f) : f;
  }
  const v = varName && /^--font-(?!-)(.+)$/i.exec(varName);
  return v ? titleCase(v[1]) : null;
}

type Vars = Map<string, string[]>;

function readVars(css: string): Vars {
  const vars: Vars = new Map();
  for (const m of css.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)) vars.set(m[1], [...(vars.get(m[1]) ?? []), m[2].trim()]);
  return vars;
}

/** A value with var(--x) replaced by the variable's first value, a few levels deep; the last variable name is kept for fonts. */
function resolveValue(value: string, vars: Vars, depth = 0): { value: string; lastVar?: string } {
  const m = /var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)/.exec(value);
  if (!m || depth > 6) return { value };
  const next = vars.get(m[1])?.[0];
  if (next === undefined) return m[2] ? resolveValue(m[2], vars, depth + 1) : { value, lastVar: m[1] };
  const r = resolveValue(value.replace(m[0], next), vars, depth + 1);
  return { value: r.value, lastVar: r.lastVar ?? m[1] };
}

function fontOf(value: string, vars: Vars): string | null {
  const r = resolveValue(value, vars);
  return familyIn(r.value, r.lastVar);
}

const HEX = /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b/gi;
const full = (h: string) => (h.length === 4 ? `#${h[1]}${h[1]}${h[2]}${h[2]}${h[3]}${h[3]}` : h).toUpperCase();
const vivid = (h: string) => hexToOklch(h).c >= 0.08;

/** The brand in a page's CSS (its stylesheets and inline styles). Pure. */
export function readBrand(css: string): SiteBrand {
  const vars = readVars(css);
  const varFont = (re: RegExp) => {
    for (const [name, values] of vars) if (re.test(name) && /font/i.test(name) && !/size|weight|height|spacing|style|scale|smooth/i.test(name)) { const f = fontOf(values[0], vars); if (f) return f; }
    return null;
  };
  const ruleValue = (selector: RegExp, prop: string) => {
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!m[1].split(",").some((s) => selector.test(s.trim()))) continue;
      const d = new RegExp(`(?:^|;)\\s*${prop}\\s*:\\s*([^;]+)`, "i").exec(m[2]);
      if (d) return d[1].trim();
    }
    return null;
  };
  const bodyRule = ruleValue(/^(html|body|:root)$/i, "font-family");
  const h1Rule = ruleValue(/^h1$/i, "font-family");
  const headingFound = varFont(/heading|display|title|headline/i) ?? (h1Rule ? fontOf(h1Rule, vars) : null);
  const bodyFound = (bodyRule ? fontOf(bodyRule, vars) : null) ?? varFont(/main|body|base|text|sans/i);
  const labelsFound = varFont(/alt|label|accent|mono|secondary|eyebrow/i);
  const pick = (f: string | null) => (f ? { found: f, font: libraryFont(f) } : null);

  // The accent: a color variable named for it, else the most used vivid color.
  let accent: string | null = null;
  let accentFrom: SiteBrand["accentFrom"] = null;
  for (const [name, values] of vars) {
    if (!/accent|primary|brand|highlight/i.test(name) || /font|text-on|on-/i.test(name)) continue;
    const hex = resolveValue(values[0], vars).value.match(HEX)?.[0];
    if (hex && vivid(full(hex))) { accent = full(hex); accentFrom = "named"; break; }
  }
  if (!accent) {
    const counts = new Map<string, number>();
    for (const m of css.matchAll(HEX)) { const h = full(m[0]); if (vivid(h)) counts.set(h, (counts.get(h) ?? 0) + 1); }
    accent = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    accentFrom = accent ? "most used" : null;
  }

  // The background the page opens on: the body rule's, resolved through variables.
  const bg = ruleValue(/^(html|body)$/i, "background(?:-color)?");
  const bgHex = bg ? resolveValue(bg, vars).value.match(HEX)?.[0] : (vars.get("--background")?.[0].match(HEX)?.[0] ?? null);
  const background = bgHex ? full(bgHex) : null;
  const dark = background ? luminance(background) < 0.2 : false;
  return { heading: pick(headingFound), body: pick(bodyFound), labels: pick(labelsFound && labelsFound !== bodyFound ? labelsFound : null), accent, accentFrom, background, dark };
}

/** The stylesheets a page links (its own site's, and Google Fonts), at most three, as absolute addresses. */
export function stylesheetsOf(html: string, pageUrl: string): { links: string[]; inline: string } {
  const $ = cheerio.load(html);
  const host = new URL(pageUrl).hostname;
  const links: string[] = [];
  $('link[rel~="stylesheet"][href]').each((_, el) => {
    try {
      const u = new URL($(el).attr("href")!, pageUrl);
      if (u.protocol === "https:" && (u.hostname === host || u.hostname.endsWith(`.${host.replace(/^www\./, "")}`)) && !links.includes(u.toString())) links.push(u.toString());
    } catch { /* not an address */ }
  });
  const inline = $("style").map((_, el) => $(el).text()).get().join("\n");
  return { links: links.slice(0, 3), inline };
}

/** Reads the brand from a home page: its inline styles and up to three of its own stylesheets. Never throws: no brand is null. */
export async function siteBrand(html: string, pageUrl: string, deps: FetchDeps = {}): Promise<SiteBrand | null> {
  try {
    const { links, inline } = stylesheetsOf(html, pageUrl);
    const sheets = await Promise.all(links.map((l) => safeFetchCss(l, deps).catch(() => "")));
    const brand = readBrand([inline, ...sheets].join("\n"));
    // Only a brand the site states counts: its own fonts, or an accent it names. A builder's noise (a most-used color with no
    // fonts, as on a GoDaddy site) is not offered as the company's brand.
    return brand.heading || brand.body || brand.accentFrom === "named" ? brand : null;
  } catch {
    return null;
  }
}

/** The brand in plain words for the owner: "Satoshi headlines with Inter text and Space Grotesk labels, a blue accent (#126FFF), on a dark background". */
export function describeBrand(b: SiteBrand): string {
  const fonts = [b.heading ? `${b.heading.found} headlines` : null, b.body ? `${b.body.found} text` : null, b.labels ? `${b.labels.found} labels` : null].filter(Boolean);
  const parts = [fonts.length ? fonts.join(" with ").replace(/ with ([^,]+) with /, " with $1 and ") : null, b.accent ? `${colorWord(b.accent)} accent (${b.accent})` : null, b.background ? `on a ${b.dark ? "dark" : "light"} background` : null].filter(Boolean);
  return parts.join(", ");
}

/** A color's everyday name from its hue, for "a blue accent". */
export function colorWord(hex: string): string {
  const { h, c, l } = hexToOklch(hex);
  if (c < 0.04) return l > 0.6 ? "light grey" : "dark grey";
  // OKLCH hues: red near 25, orange 55, yellow 105, green 145, teal 190, blue 260, purple 305, pink 350.
  const names: [number, string][] = [[40, "red"], [75, "orange"], [125, "yellow"], [170, "green"], [215, "teal"], [280, "blue"], [325, "purple"], [355, "pink"], [360, "red"]];
  return names.find(([max]) => h < max)![1];
}

