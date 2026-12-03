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
