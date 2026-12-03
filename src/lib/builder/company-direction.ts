import { COMPANY_LOOK_JSON } from "./site-pack.generated";
import { ICON_STYLES } from "./company-brief";

/**
 * Which of the company pack's three directions (Editorial, Precise, Ledger: runner vertical-packs/company/specs/look.json)
 * a company starts from, chosen by code from what the owner said: their visual words first, then their tone, then what the
 * company does. A plain reason comes with it, so Scout can say why. Pure: same words, same direction.
 */

export type DirectionName = "Editorial" | "Precise" | "Ledger";
export type Direction = { display: string; headings: string; labels: string; body: string; headingWeight: number; tabularNumbers: boolean; accent: string; feel: string; suits: string };
type LookJson = { defaultDirection: DirectionName; directions: Record<DirectionName, Direction> };

const look = JSON.parse(COMPANY_LOOK_JSON) as LookJson;
export const DIRECTIONS = look.directions;
export const DEFAULT_DIRECTION: DirectionName = look.defaultDirection ?? "Editorial";

// Words that point at a direction. Visual words are the strongest signal, then tone, then the kind of company.
const VISUAL: [DirectionName, RegExp][] = [
  ["Ledger", /\b(numbers?|figures?|tables?|ledger|tabular|spreadsheet|data[- ]?dense)\b/i],
  ["Editorial", /\b(serif|classic|editorial|magazine|elegant|literary|timeless|traditional|warm|soft|humanist)\b/i],
  ["Precise", /\b(sans|modern|clean|minimal(ist)?|tech(nical)?|geometric|sharp|crisp|bold|engineering|startup|swiss|grotesk|futuristic)\b/i],
];
const TONE: [DirectionName, RegExp][] = [
  ["Precise", /\b(bold|modern|confident|sharp|technical|direct|energetic|dynamic|innovative|cutting[- ]edge)\b/i],
  ["Ledger", /\b(precise|exact|meticulous|trustworthy and exact|numerical)\b/i],
  ["Editorial", /\b(calm|warm|friendly|approachable|expert|thoughtful|caring|kind|gentle|human)\b/i],
];
const KIND: [DirectionName, RegExp][] = [
  ["Ledger", /\b(account(ing|ants?)|bookkeep\w*|tax|finance|financial|cfo|audit\w*|payroll|invest\w*|wealth|insurance)\b/i],
  ["Precise", /\b(software|saas|apps?|mvps?|ai|tech(nology)?|engineer\w*|develop(ment|ers?)|digital|platforms?|studio|startups?|cloud|data|cyber\w*|devops|product)\b/i],
];

const first = (rules: [DirectionName, RegExp][], text: string | null | undefined) => (text ? rules.find(([, re]) => re.test(text))?.[0] ?? null : null);

/** The direction and why, from the owner's visual words, tone and what the company does (in that order). */
export function chooseDirection(o: { visual?: string | null; tone?: string | null; vertical?: string | null }): { direction: DirectionName; why: string } {
  const v = first(VISUAL, o.visual);
  if (v) return { direction: v, why: `from how you described the look ("${o.visual}")` };
  const t = first(TONE, o.tone);
  if (t) return { direction: t, why: `to match the feel you want (${o.tone})` };
  const k = first(KIND, o.vertical);
  if (k) return { direction: k, why: `because it suits what you do` };
  return { direction: DEFAULT_DIRECTION, why: "as a calm, versatile start" };
}

/** The icon style named in the owner's words, if any. */
export function iconStyleIn(text: string): (typeof ICON_STYLES)[number] | null {
  if (/\b(no icons|type only|just type|text only|no graphics|minimal graphics)\b/i.test(text)) return "type";
  if (/\billustrat\w*/i.test(text)) return "illustrations";
  if (/\bphoto\w*|\bpictures?\b|\bimages?\b/i.test(text)) return "photos";
  if (/\b(filled|solid|bold) icons?\b/i.test(text)) return "filled";
  if (/\b(line|outline|simple|thin|minimal) icons?\b|\bicons?\b/i.test(text)) return "line";
  return null;
}

/** Every web address in a message (sites the owner admires), with https:// added; email addresses are not sites. */
export function linksIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.replace(/\S+@\S+/g, " ").matchAll(/(https?:\/\/[^\s<>"',]+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<>"',]*)?)/gi)) {
    const raw = m[0].replace(/[.;:!?)]+$/, "");
    const url = /^https?:\/\//i.test(raw) ? raw.replace(/^http:/i, "https:") : `https://${raw}`;
    if (!out.includes(url)) out.push(url);
  }
  return out.slice(0, 6);
}

/** How a direction reads to an owner, in one line: "clean, modern headlines in Inter with labels in Space Grotesk". */
export function describeDirection(name: DirectionName): string {
  const d = DIRECTIONS[name];
  const headline = d.display === "Fraunces" ? `classic serif headlines in ${d.display}` : `clean, modern headlines in ${d.display}`;
  const labels = d.labels !== d.body ? ` with labels in ${d.labels}` : "";
  const numbers = d.tabularNumbers ? ", figures lined up in columns" : "";
  return `${headline}${labels}, text in ${d.body}${numbers}`;
}

// ---- fonts the owner names ----

/** Common fonts outside the look library, and the library font that stands in for each (look-base.md: the nearest in the library). */
const NEAREST: Record<string, string> = {
  helvetica: "Inter", arial: "Inter", roboto: "Inter", "open sans": "Inter", lato: "Inter", "source sans": "Inter", "sf pro": "Inter", "ibm plex sans": "Inter", "noto sans": "Inter",
  poppins: "Manrope", montserrat: "Manrope", "dm sans": "Manrope", outfit: "Manrope", "plus jakarta sans": "Manrope", sora: "Manrope", urbanist: "Manrope", nunito: "Manrope", raleway: "Manrope", "work sans": "Manrope",
  "general sans": "Satoshi", "clash display": "Satoshi", "cabinet grotesk": "Satoshi",
  "archivo": "Space Grotesk", "schibsted grotesk": "Space Grotesk", "ibm plex mono": "Space Grotesk", "jetbrains mono": "Space Grotesk",
  "playfair display": "Fraunces", playfair: "Fraunces", "dm serif": "Fraunces", "cormorant": "Fraunces",
  georgia: "Newsreader", merriweather: "Newsreader", lora: "Newsreader", "libre baskerville": "Newsreader", garamond: "Source Serif 4", "eb garamond": "Source Serif 4", "pt serif": "Source Serif 4",
};
const LIBRARY = ["Inter Tight", "Inter", "Manrope", "Space Grotesk", "Satoshi", "Fraunces", "Newsreader", "Source Serif 4"];
const SERIF_LIBRARY = new Set(["Fraunces", "Newsreader", "Source Serif 4"]);

export type NamedFonts = { fonts: { display?: string; headings?: string; labels?: string; body?: string }; notes: string[] };

/**
 * The fonts an owner names in a message, as library fonts, with the role each is for. "Manrope for headlines and Inter for
 * text" is followed exactly; otherwise the first font named is for headlines and the second for text. A common font outside the
 * library is replaced by the nearest one, and a note says so. Empty when no font is named.
 */
export function fontsIn(text: string): NamedFonts {
  const lower = text.toLowerCase();
  const found: { at: number; len: number; name: string; asked: string }[] = [];
  const taken: [number, number][] = [];
  const free = (a: number, b: number) => !taken.some(([x, y]) => a < y && b > x);
  // Longer names first, so "Inter Tight" is not read as "Inter".
  const candidates = [...LIBRARY.map((n) => [n.toLowerCase(), n, n] as const), ...Object.entries(NEAREST).map(([k, v]) => [k, v, k] as const)].sort((a, b) => b[0].length - a[0].length);
  for (const [key, name, asked] of candidates) {
    for (const m of lower.matchAll(new RegExp(`\\b${key.replace(/[-\s]+/g, "[-\\s]?")}\\b`, "g"))) {
      const at = m.index ?? 0;
      if (!free(at, at + m[0].length)) continue;
      taken.push([at, at + m[0].length]);
      // A font the owner turns down ("not Fraunces", "instead of Satoshi", "rather than Inter") is not one they want.
      if (/\b(not|no|instead of|rather than|than|except|without|replace|replacing|swap out|drop)\s+(the\s+)?$/.test(lower.slice(Math.max(0, at - 24), at))) continue;
      found.push({ at, len: m[0].length, name, asked: LIBRARY.includes(asked) ? asked : asked.replace(/\b\w/g, (c) => c.toUpperCase()) });
    }
  }
  found.sort((a, b) => a.at - b.at);
  const notes = [...new Set(found.filter((f) => f.asked !== f.name).map((f) => `${f.asked} isn't in our font library; I'll use ${f.name}, the closest`))];
  if (!found.length) return { fonts: {}, notes };
  // A role said next to a font wins: "Manrope for headlines", "body in Inter", "labels: Space Grotesk".
  // The role said right next to a font: "Manrope for headlines", "headlines in Manrope", "body: Inter", "inter-tight headings".
  const ROLES: ["display" | "body" | "labels", string][] = [["display", "headlines?|headings?|titles?|display"], ["body", "body|text|paragraphs?|copy"], ["labels", "labels?|eyebrows?|tags?|captions?"]];
  const roleOf = (at: number, len: number): "display" | "body" | "labels" | null => {
    const after = lower.slice(at + len, at + len + 24);
    const before = lower.slice(Math.max(0, at - 24), at);
    for (const [role, words] of ROLES) {
      if (new RegExp(`^\\s*(for|in|as|on)?\\s*(the\\s+|our\\s+|all\\s+)?(${words})\\b`).test(after)) return role;
      if (new RegExp(`\\b(${words})\\s*(in|:|=|with|using|set in|should be)?\\s*$`).test(before)) return role;
    }
    return null;
  };
  const fonts: NamedFonts["fonts"] = {};
  const unassigned: string[] = [];
  for (const f of found) {
    const role = roleOf(f.at, f.len);
    if (role === "display" && !fonts.display) { fonts.display = f.name; fonts.headings = f.name; }
    else if (role === "body" && !fonts.body) fonts.body = f.name;
    else if (role === "labels" && !fonts.labels) fonts.labels = f.name;
    else unassigned.push(f.name);
  }
  for (const n of unassigned) {
    if (!fonts.display) { fonts.display = n; fonts.headings = n; }
    else if (!fonts.body) fonts.body = n;
  }
  return { fonts, notes };
}

/** The direction a headline font points to: a serif is Editorial, anything else Precise. */
export const directionForFont = (font: string): DirectionName => (SERIF_LIBRARY.has(font) ? "Editorial" : "Precise");
