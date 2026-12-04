import { contrast, hexToOklch, oklchToHex } from "./design-tokens";
import { parseHtml, visibleText, cssOf, parseCss, resolve, type TileCheck, type TileChecks } from "./tile-checks";
import type { CompanyBriefT } from "./company-brief";
import { COMPANY_LOOK_JSON } from "./site-pack.generated";
import { DIRECTIONS, DEFAULT_DIRECTION, type DirectionName } from "./company-direction";
import { FONT_LIBRARY } from "./site-brand";

/**
 * The style tile for a company site: the look a company build starts from, drawn by code from the company brief, with the
 * company's own words in it. No model and no design brief: the company pack's look is fixed by its rules (runner
 * vertical-packs/company/specs/look.md and the consulting pack's Editorial direction it builds on), and the brief adds
 * the owner's brand color and choices. Same brief, same page.
 *
 *   - Every color, font, size and spacing is a named token on :root (companyTokens below). The rules only use var(--...).
 *   - Every word is the company's own (from content), a fixed template word, or nothing: no sample text, no invented
 *     names or numbers. Long text is clamped by CSS, never cut, so it stays word for word.
 *   - The page says it is indicative: your words in the look the site starts from, not the final layout.
 *   - Media queries, not container queries: the Tiles view draws it in a frame that really is 1280 or 390 wide.
 *
 * Pure: no model, no database, no network.
 */

export const COMPANY_TILE_VERSION = 3;

/**
 * The company pack's base look, read from the runner's vertical-packs/company/specs/look.json (synced into the Builder by
 * npm run sync:site-pack). The same file is in every company build's specs, and a runner test keeps it the same as look.md,
 * so the tile and the build start from one source. Owner adjustments are changes on top, in the brief; never edited here.
 */
type LookJson = {
  colors: { paper: string; ink: string; inkSoft: string; rule: string; band: string; defaultAccent: string };
  fonts: { display: string; headings: string; labels: string; body: string; headingWeight: number };
  frame: { max: number; padDesktop: number; padPhone: number };
  section: { desktop: number; phone: number };
};
const look = JSON.parse(COMPANY_LOOK_JSON) as LookJson;
export const COMPANY_LOOK = {
  ...look.colors,
  display: look.fonts.display,
  body: look.fonts.body,
  headingWeight: look.fonts.headingWeight,
  frame: look.frame.max,
  padDesktop: look.frame.padDesktop,
  padPhone: look.frame.padPhone,
  sectionDesktop: look.section.desktop,
  sectionPhone: look.section.phone,
} as const;

export type CompanyTokens = {
  paper: string; ink: string; inkSoft: string; rule: string; band: string;
  accent: string; onAccent: string; accentNote: string | null;
  direction: DirectionName; display: string; labels: string; body: string; headingWeight: number; tabularNumbers: boolean;
  /** Precise uses the accent with confidence in one place (a solid block); Editorial and Ledger keep it sparing. */
  accentBlock: boolean; feel: string; icons: string | null;
  frame: number; padDesktop: number; padPhone: number; sectionDesktop: number; sectionPhone: number;
};

const WHITE = "#FFFFFF";

/**
 * The accent for links and the solid button: the owner's color, darkened in the same hue only when it would not read
 * as text on the background (4.5:1) or carry white text on a button (4.5:1). Look.md: an owner's choice is adjusted only for contrast.
 */
export function companyAccent(color: string | null | undefined, paper = COMPANY_LOOK.paper): { accent: string; note: string | null } {
  const given = color && /^#[0-9a-f]{6}$/i.test(color) ? color.toUpperCase() : null;
  const start = given ?? COMPANY_LOOK.defaultAccent;
  const ok = (h: string) => contrast(h, paper) >= 4.5 && contrast(h, WHITE) >= 4.5;
  if (ok(start)) return { accent: start, note: given ? null : "No brand color given: a default accent, to be replaced by yours." };
  const o = hexToOklch(start);
  for (let l = o.l - 0.01; l > 0.05; l -= 0.01) {
    const h = oklchToHex({ ...o, l }).toUpperCase();
    if (ok(h)) return { accent: h, note: `${start} was darkened to ${h} in the same hue so text and buttons stay readable.` };
  }
  return { accent: COMPANY_LOOK.ink, note: `${start} could not be made readable; the text color is used instead.` };
}

export function companyTokens(brief: Pick<CompanyBriefT, "look" | "onboarding">): CompanyTokens {
  const L = COMPANY_LOOK;
  const { accent, note } = companyAccent(brief.look.accent ?? brief.onboarding.brand_color);
  // The brief's direction (chosen by code from what the owner said) sets the fonts and how the accent is used.
  const name = (brief.look.direction in DIRECTIONS ? brief.look.direction : DEFAULT_DIRECTION) as DirectionName;
  const d = DIRECTIONS[name];
  return {
    paper: L.paper, ink: L.ink, inkSoft: L.inkSoft, rule: L.rule, band: L.band,
    accent, onAccent: WHITE, accentNote: note,
    // Fonts the owner kept from their site (or asked for) sit on top of the direction's: the owner's change to the base look.
    direction: name, display: brief.look.fonts?.display ?? d.display, labels: brief.look.fonts?.labels ?? d.labels, body: brief.look.fonts?.body ?? d.body, headingWeight: d.headingWeight, tabularNumbers: d.tabularNumbers,
    accentBlock: /confident/i.test(d.accent), feel: d.feel, icons: brief.onboarding.icons ?? null,
    frame: L.frame, padDesktop: L.padDesktop, padPhone: L.padPhone, sectionDesktop: L.sectionDesktop, sectionPhone: L.sectionPhone,
  };
}

const PREVIEW_NOTE = "Indicative preview: your own words in the look your new site starts from. The final layout is designed in the build.";
/** Fixed words the tile may show besides the company's own. The check allows these and nothing else. */
export const COMPANY_TEMPLATE_WORDS = [
  "Home", "What we do", "About", "Contact", "Email us", "Call us", "Visit us", "Book a call", "Send a message", "Get in touch",
  PREVIEW_NOTE,
  "The look", "Display and headings", "Labels and body", "Background", "Text", "Accent", "Band",
  "Results", "Partners", "Team", "Services", "Your sections", "Direction", "Icons and graphics",
  // The directions, their fonts and feel (look.json), and the icon styles, as the look strip names them.
  ...Object.keys(DIRECTIONS), ...Object.values(DIRECTIONS).flatMap((d) => [d.display, d.labels, d.body, d.feel]), ...FONT_LIBRARY,
  "Simple line icons", "Bold filled icons", "Photos of real work", "Illustrations", "Type only, no icons",
];
const ICON_WORDS: Record<string, string> = { line: "Simple line icons", filled: "Bold filled icons", photos: "Photos of real work", illustrations: "Illustrations", type: "Type only, no icons" };
const fontFamily = (name: string) => name === "Fraunces" ? "family=Fraunces:opsz,wght@9..144,600" : `family=${name.replace(/ /g, "+")}:wght@400;500;600`;
/** Satoshi comes from Fontshare, not Google Fonts (look-base.md); everything else in the library from Google Fonts. */
const FONTSHARE = new Set(["Satoshi"]);
function fontLinks(names: string[]): string {
  const all = [...new Set(names)];
  const google = all.filter((n) => !FONTSHARE.has(n));
  const share = all.filter((n) => FONTSHARE.has(n));
  return [
    google.length ? `<link href="https://fonts.googleapis.com/css2?${google.map(fontFamily).join("&")}&display=swap" rel="stylesheet">` : "",
    share.length ? `<link href="https://api.fontshare.com/v2/css?${share.map((n) => `f[]=${n.toLowerCase()}@400,500,700`).join("&")}&display=swap" rel="stylesheet">` : "",
  ].join("");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const GOAL_LABEL = { email: "Email us", call: "Call us", visit: "Visit us", book: "Book a call", form: "Send a message" } as const;

type Card = { name: string; text: string[] };
/** The block of cards the tile shows first: the services when they are named, else the first section that has cards. */
function firstCards(c: CompanyBriefT["content"]): { heading: string; label: string; cards: Card[] } | null {
  if (c.offerings.items.length) return { heading: c.offerings.heading ?? "Services", label: "Services", cards: c.offerings.items.slice(0, 3) };
  const s = c.sections.find((x) => (x.items?.length ?? 0) >= 2);
  return s ? { heading: s.heading, label: "Your sections", cards: s.items!.slice(0, 3) } : null;
}

/** The second block: a section with its own words (and cards, if it has them), different from the first. */
function secondSection(c: CompanyBriefT["content"], skip: string | null) {
  return c.sections.find((s) => s.heading !== skip && (s.text.length || (s.items?.length ?? 0))) ?? null;
}

/** The tile's page for a company brief. */
export function companyTile(brief: CompanyBriefT): { html: string; tokens: CompanyTokens } {
  const t = companyTokens(brief);
  const c = brief.content;
  const goal = GOAL_LABEL[brief.onboarding.visitor_goal] ?? "Get in touch";
  const first = firstCards(c);
  const second = secondSection(c, first?.label === "Your sections" ? first.heading : null);
  const names = c.partners.items.length ? { label: "Partners", heading: c.partners.heading, names: c.partners.items.map((p) => p.name) }
    : c.team.people.length ? { label: "Team", heading: c.team.heading, names: c.team.people.map((p) => p.name) } : null;
  const p = (s: string, cls = "") => `<p${cls ? ` class="${cls}"` : ""}>${esc(s)}</p>`;
  const swatch = (name: string, hex: string) => `<li><span class="sw" style="background:${hex}"></span><span class="sw-name">${esc(name)}</span><code>${hex}</code></li>`;

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(c.name)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
${fontLinks([t.display, t.labels, t.body])}
<style>
:root{--paper:${t.paper};--ink:${t.ink};--ink-soft:${t.inkSoft};--rule:${t.rule};--band:${t.band};--accent:${t.accent};--on-accent:${t.onAccent};
--display:"${t.display}",${t.display === "Fraunces" ? "Georgia,serif" : "system-ui,sans-serif"};--labels:"${t.labels}",system-ui,sans-serif;--body:"${t.body}",system-ui,sans-serif;--heading-weight:${t.headingWeight};
--frame:${t.frame}px;--pad:${t.padDesktop}px;--section:${t.sectionDesktop}px;--h1:96px;--h2:56px;--h3:26px;--lead:22px;--text:17px}
@media (max-width:767px){:root{--pad:${t.padPhone}px;--section:${t.sectionPhone}px;--h1:48px;--h2:36px;--h3:22px;--lead:19px;--text:16px}}
*{box-sizing:border-box}html,body{margin:0}body{background:var(--paper);color:var(--ink);font-family:var(--body);font-size:var(--text);line-height:1.6;overflow-x:hidden${t.tabularNumbers ? ";font-variant-numeric:tabular-nums" : ""}}
.frame{max-width:var(--frame);margin:0 auto;padding:0 var(--pad)}
.note{background:var(--band);color:var(--ink-soft);font-size:13px;padding:10px 0;text-align:center}
header .frame{display:flex;align-items:center;justify-content:space-between;gap:24px;height:72px}
.word{font-family:var(--display);font-weight:var(--heading-weight);font-size:22px;letter-spacing:-.01em}
nav{display:flex;align-items:center;gap:28px;font-size:15px;color:var(--ink-soft)}
.btn{display:inline-flex;align-items:center;min-height:44px;padding:0 20px;background:var(--accent);color:var(--on-accent);font-weight:600;font-size:15px;border-radius:2px;text-decoration:none}
.label{display:inline-flex;align-items:center;gap:10px;font-family:var(--labels);font-size:13px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:var(--ink-soft)}
.label::before{content:"";width:9px;height:9px;border:2px solid var(--accent)}
h1,h2{font-family:var(--display);font-weight:var(--heading-weight);letter-spacing:-.015em;margin:0}
h1{font-size:var(--h1);line-height:1;max-width:14ch;margin-top:20px}
h2{font-size:var(--h2);line-height:1.05;margin-top:14px}
h3{font-family:var(--display);font-weight:var(--heading-weight);font-size:var(--h3);line-height:1.2;margin:0 0 10px}
.hero{padding:var(--section) 0}
.lead{font-size:var(--lead);line-height:1.5;color:var(--ink-soft);max-width:34ch;margin:28px 0 0;border-top:2px solid var(--ink);padding-top:24px}
.stats{display:flex;flex-wrap:wrap;gap:28px 48px;margin:32px 0 0;padding:0;list-style:none}
.stats li{font-family:var(--display);font-weight:var(--heading-weight);font-size:24px}
.stats.block-accent{background:var(--accent);color:var(--on-accent);padding:28px 32px;gap:20px 56px}
.actions{margin-top:36px}
section.block{padding:var(--section) 0}
section.band{background:var(--band)}
section.ruled{border-top:1px solid var(--rule)}
.cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));border-top:2px solid var(--ink);margin-top:40px}
.cards>div{padding:32px 32px 32px 0;border-bottom:1px solid var(--rule)}
.cards>div+div{padding-left:32px;border-left:1px solid var(--rule)}
.cards p{color:var(--ink-soft);margin:0;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden}
.split{display:grid;grid-template-columns:4fr 8fr;gap:40px}
.split .body p{margin:0 0 14px;max-width:62ch;color:var(--ink-soft);display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden}
.names{display:flex;flex-wrap:wrap;gap:12px 40px;margin:32px 0 0;padding:0;list-style:none;font-family:var(--display);font-weight:var(--heading-weight);font-size:28px}
.look{display:grid;grid-template-columns:1fr 1fr;gap:40px;margin-top:32px}
.look ul{list-style:none;margin:0;padding:0;display:grid;gap:10px}
.look li{display:flex;align-items:center;gap:12px;font-size:14px}
.sw{width:28px;height:28px;border:1px solid var(--rule);display:inline-block}
.sw-name{min-width:84px}
code{font-size:13px;color:var(--ink-soft)}
.type-display{font-family:var(--display);font-weight:var(--heading-weight);font-size:40px;line-height:1.1}
.type-body{font-size:17px;color:var(--ink-soft)}
footer{background:var(--band);padding:80px 0 48px}
footer .word{font-size:24px}footer p{color:var(--ink-soft);max-width:40ch;font-size:15px}
a{color:var(--accent)}
@media (max-width:767px){nav{display:none}.cards{grid-template-columns:1fr}.cards>div,.cards>div+div{padding:24px 0;border-left:0}.split,.look{grid-template-columns:1fr}.names{font-size:22px}}
</style></head><body>
<div class="note"><div class="frame">${esc(PREVIEW_NOTE)}</div></div>
<header><div class="frame"><span class="word">${esc(c.name)}</span><nav><span>Home</span><span>What we do</span><span>About</span><span>Contact</span><a class="btn" href="#">${goal}</a></nav></div></header>
<main>
<section class="hero"><div class="frame">
${c.intro.kicker ? `<p class="label">${esc(c.intro.kicker)}</p>` : ""}
<h1>${esc(c.intro.heading ?? c.name)}</h1>
${c.intro.text[0] ? p(c.intro.text[0], "lead") : ""}
${c.proof.results.length ? `<ul class="stats${t.accentBlock ? " block-accent" : ""}">${c.proof.results.slice(0, 4).map((r) => `<li>${esc(r)}</li>`).join("")}</ul>` : ""}
<div class="actions"><a class="btn" href="#">${goal}</a></div>
</div></section>
${first ? `<section class="block band"><div class="frame"><p class="label">${esc(first.label)}</p><h2>${esc(first.heading)}</h2>
<div class="cards">${first.cards.map((k) => `<div><h3>${esc(k.name)}</h3>${k.text[0] ? p(k.text[0]) : ""}</div>`).join("")}</div></div></section>` : ""}
${second ? `<section class="block"><div class="frame split"><div><p class="label">Your sections</p><h2>${esc(second.heading)}</h2></div>
<div class="body">${second.text.slice(0, 2).map((x) => p(x)).join("")}${(second.items ?? []).slice(0, 3).map((k) => `<h3>${esc(k.name)}</h3>${k.text[0] ? p(k.text[0]) : ""}`).join("")}</div></div></section>` : ""}
${names ? `<section class="block band"><div class="frame"><p class="label">${esc(names.label)}</p>${names.heading ? `<h2>${esc(names.heading)}</h2>` : ""}<ul class="names">${names.names.slice(0, 8).map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div></section>` : ""}
<section class="block ruled"><div class="frame"><p class="label">The look</p>
<div class="look"><ul>${swatch("Background", t.paper)}${swatch("Text", t.ink)}${swatch("Accent", t.accent)}${swatch("Band", t.band)}</ul>
<div><p class="label">Direction</p><p class="type-display">${esc(t.direction)}</p><p class="type-body">${esc(t.feel)}</p>
<p class="label">Display and headings</p><p class="type-display">${esc(t.display)}</p><p class="label">Labels and body</p><p class="type-body">${esc(t.labels)}</p>${t.labels !== t.body ? `<p class="type-body">${esc(t.body)}</p>` : ""}${t.icons ? `<p class="label">Icons and graphics</p><p class="type-body">${esc(ICON_WORDS[t.icons])}</p>` : ""}</div></div></div></section>
</main>
<footer><div class="frame"><span class="word">${esc(c.name)}</span>${c.intro.text[0] ? p(c.intro.text[0]) : ""}${c.contact.email ? `<p><a href="#">${esc(c.contact.email)}</a></p>` : ""}</div></footer>
</body></html>`;
  return { html, tokens: t };
}

/** Every string the company gave, the place the tile's words may come from. */
export function companySources(brief: CompanyBriefT): string[] {
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(brief.content);
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
const HEX = /#[0-9a-f]{6}\b/gi;

/**
 * The checks on a company tile, read from the finished page:
 *   1. Every visible word is the company's own or a fixed template word (font names and color codes in the look strip too).
 *   2. One accent: every color on :root is a token of the company look or the accent.
 *   3. Readable: body text and the accent reach 4.5:1 on the background, and the button text 4.5:1 on the accent.
 */
export function companyTileChecks(html: string, brief: CompanyBriefT, t: CompanyTokens): TileChecks {
  const root = parseHtml(html);
  const src = companySources(brief).map(norm);
  const fixed = new Set(COMPANY_TEMPLATE_WORDS.map(norm));
  const bad: string[] = [];
  for (const { text } of visibleText(root)) {
    const n = norm(text);
    if (fixed.has(n) || /^#[0-9a-f]{6}$/i.test(text) || src.some((s) => s.includes(n))) continue;
    bad.push(text);
  }
  const words: TileCheck = { id: 1, name: "Every word is the company's own", ok: !bad.length, detail: bad.length ? `Not from the company or the template: ${bad.slice(0, 5).map((b) => `"${b}"`).join(", ")}` : "Every visible word is the company's own wording or a fixed template word." };

  const { vars } = parseCss(cssOf(root));
  const allowed = new Set([t.paper, t.ink, t.inkSoft, t.rule, t.band, t.accent, t.onAccent].map((h) => h.toUpperCase()));
  const colors = Object.values(vars).flatMap((v) => resolve(v, vars).match(HEX) ?? []).map((h) => h.toUpperCase());
  const extra = [...new Set(colors.filter((h) => !allowed.has(h)))];
  const one: TileCheck = { id: 2, name: "One accent", ok: !extra.length, detail: extra.length ? `Colors outside the look: ${extra.join(", ")}` : `One accent (${t.accent}); everything else is a neutral of the company look.` };

  const pairs: [string, string, string][] = [["body text", t.ink, t.paper], ["soft text", t.inkSoft, t.paper], ["soft text on a band", t.inkSoft, t.band], ["the accent as text", t.accent, t.paper], ["button text", t.onAccent, t.accent]];
  const low = pairs.filter(([, a, b]) => contrast(a, b) < 4.5).map(([n, a, b]) => `${n} ${contrast(a, b).toFixed(1)}:1`);
  const readable: TileCheck = { id: 3, name: "Readable", ok: !low.length, detail: low.length ? `Below 4.5:1: ${low.join(", ")}` : "Text, the accent and the button text all reach 4.5:1." };

  const checks = [words, one, readable];
  return { ok: checks.every((c) => c.ok), checks };
}
