import type { SiteSnapshot } from "./site-extract";
import type { PageShape, Shape } from "./site-shapes";
import type { ImportResult } from "./site-import";
import { CompanyOnboarding, validateCompanyBrief, type CompanyBriefT, type CompanyContentT, type CompanyOnboardingT } from "./company-brief";

/**
 * Turns what the website reader read into a company brief (runner vertical-packs/company). Code only, no model: the page text
 * is cut at its own headings, each heading is sorted into a part of the site (offerings, team, partners, careers, contact,
 * other sections) by its words, and every paragraph is kept exactly as written. The only changes are the mechanical fixes
 * listed in `fixes` (a missing apostrophe in a small fixed list, an empty heading, the copyright year); everything else that
 * looks off is listed in `noticed` and left as written. Page furniture (buttons, toggles, cookie notices, builder credits)
 * is listed in `dropped`. What the site does not give is listed in `not_found` and left out: nothing is invented.
 */

export type Consent = { ownerConfirmed: true; confirmedBy: string; quote?: string } | { privateTest: true; by: string };
/** A heading (sub: a heading inside a section on the source page, such as a card or a plan) or a paragraph. */
type Token = { h: string; sub?: boolean } | { p: string };
type Page = { url: string; text: string; shapes?: PageShape[] };

// ---- cleaning the reader's lines ----

/** Buttons, toggles and builder furniture: never content. */
const FURNITURE = /^(show more|show less|read more|accept|contact us|apply now|submit application|send|submit|learn more|powered by|name\*?|phone\*?|email\*?|menu|more)$/i;
const COPYRIGHT = /^copyright\s*©|^©\s*\d{4}/i;
/** Missing apostrophes that are never a word on their own. Anything less sure goes in `noticed`. */
const APOSTROPHES: [RegExp, string][] = [[/\btodays\b/g, "today's"], [/\bdont\b/g, "don't"], [/\bdoesnt\b/g, "doesn't"], [/\bisnt\b/g, "isn't"], [/\bdidnt\b/g, "didn't"], [/\barent\b/g, "aren't"]];
/** Wrong article before a word that sounds like "you": never right, so fixed like a missing apostrophe. */
const ARTICLES: [RegExp, string][] = [[/\b([Aa])n (unique|university|universal|uniform|union|unit|user|useful|usual|eulogy)\b/g, "$1 $2"]];

const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
const titleLike = (s: string) => words(s) <= 12 && !/[.!?:]$/.test(s.trim());
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** One page's lines as headings and paragraphs, with truncated copies and run-together lines removed. */
export function tokens(text: string): Token[] {
  const lines = text.split("\n").map((l) => l.replace(/​/g, "").trim()).filter(Boolean);
  const all = lines.map((l) => l.replace(/^#{2,3} /, ""));
  const head = lines.map((l) => /^#{2,3} /.test(l));
  const sub = lines.map((l) => l.startsWith("### "));
  // A short card set in two pieces ("20+" and "Products Shipped") comes as the whole line, then its pieces. The whole line is the
  // reading a visitor sees, so it stays and the pieces go (the reverse of a long card run together, below).
  const short = (s: string) => words(s) <= 6;
  const wholeOfNext = all.map((t, i) => !head[i] && i + 2 < all.length && !head[i + 1] && !head[i + 2] && short(all[i + 1]) && short(all[i + 2])
    && (t === `${all[i + 1]} ${all[i + 2]}` || t === all[i + 1] + all[i + 2]));
  const pieceOfWhole = all.map((_, i) => (i >= 1 && wholeOfNext[i - 1]) || (i >= 2 && wholeOfNext[i - 2]));
  // First, lines that are only other lines run together (a card's whole text in one string).
  const runTogether = all.map((t, i) => {
    if (head[i] || wholeOfNext[i]) return false;
    let rest = t;
    for (const o of [...new Set(all.filter((o, j) => j !== i && o.length >= 3 && o.length < t.length))].sort((a, b) => b.length - a.length)) if (rest.includes(o)) rest = rest.replace(o, "");
    return rest !== t && rest.replace(/[\s|·-]/g, "").length <= 3;
  });
  // A heading set in pieces (a hero line in two spans) is followed by the same pieces as lines of their own: the heading keeps them.
  const pieceOfHeading = all.map((t, i) => !head[i] && [1, 2, 3].some((d) => i - d >= 0 && head[i - d] && all[i - d].length > t.length && all[i - d].includes(t)));
  const out: Token[] = [];
  all.forEach((t, i) => {
    if (runTogether[i] || pieceOfHeading[i] || pieceOfWhole[i]) return;
    // A cut-short copy before a "Show More" toggle: another real line starts with it.
    if (!head[i] && all.some((o, j) => j !== i && !runTogether[j] && o.length > t.length && o.startsWith(t))) return;
    out.push(head[i] ? (sub[i] ? { h: t, sub: true } : { h: t }) : { p: t });
  });
  return out;
}

// ---- sorting headings into parts of the site ----

type Part = "offerings" | "team" | "partners" | "careers" | "contact" | "drop";
const GROUPS: [Part, RegExp][] = [
  ["drop", /^this website uses cookies/i],
  ["offerings", /^(what we do|what we offer|our services|services|our solutions|solutions|our products|products|our offerings)[!.]?$/i],
  ["team", /^(about us|our team|the team|team|our founders|founders|leadership|meet the team|our people|who we are)[!.]?$/i],
  ["partners", /^(our (product |technology )?partners|partners|product partners)[!.]?$/i],
  ["careers", /^(we'?re hiring|careers|join (our|the) team|jobs|work with us)[!.]?$/i],
  ["contact", /^(contact( us)?|get in touch|let us help|hours|opening hours|better yet, see us in person|find us|visit us)[!.]?$/i],
];
const partOf = (h: string): Part | null => GROUPS.find(([, re]) => re.test(h.replace(/[’‘]/g, "'").trim()))?.[0] ?? null;
const LEGAL = /\b(pvt\.? ltd|private limited|ltd|llc|inc|gmbh|limited|plc|llp|pty)\.?$/i;
const PERSON = /^[A-Z][a-zA-Z'’-]+(?: [A-Z][a-zA-Z'’.-]+){1,3}$/;

export type Mapped = {
  content: CompanyContentT;
  fixes: CompanyBriefT["fixes"];
  dropped: string[];
  noticed: string[];
};

/** The parts of the site from the pages read, word for word. The first page is the home page. */
export function mapPages(pages: Page[], extra: { name?: string; title?: string; email?: string; phone?: string; address?: string; socials?: { network: string; url: string }[] } = {}): Mapped {
  const fixes: CompanyBriefT["fixes"] = [];
  const dropped = new Set<string>();
  const noticed: string[] = [];
  const c: CompanyContentT = {
    name: "", legal_name: null,
    intro: { kicker: null, heading: null, text: [] },
    offerings: { heading: null, items: [] },
    sections: [],
    team: { heading: null, label: null, people: [] },
    partners: { heading: null, items: [] },
    careers: { heading: null, subheading: null, text: [], roles: [], apply_email: null },
    contact: { heading: null, sections: [], email: extra.email ?? null, phone: extra.phone ?? null, address: extra.address ?? null, hours: [], socials: extra.socials ?? [] },
    proof: { results: [], clients: [], quotes: [] },
    images: [],
  };
  const fix = (where: string, s: string) => {
    let out = s;
    for (const [re, to] of APOSTROPHES) out = out.replace(re, to);
    const apostrophe = out !== s;
    const before = out;
    for (const [re, to] of ARTICLES) out = out.replace(re, to);
    const article = out !== before;
    if (out !== s) fixes.push({ where, from: s, to: out, why: [apostrophe ? "A missing apostrophe." : "", article ? "A instead of an before a word that starts with a you sound." : ""].filter(Boolean).join(" ") });
    return out;
  };
  const partnerParas: { p: string; under: string | null }[] = [];
  const partnerNames: string[] = [];

  pages.forEach((page, pageIndex) => {
    const path = (() => { try { return new URL(page.url).pathname; } catch { return "/"; } })();
    const home = pageIndex === 0;
    let part: Part | "intro" | "section" | null = home ? "intro" : null;
    let item: string | null = null;
    let section: { heading: string; text: string[]; items?: { name: string; text: string[] }[]; from?: string; shape?: Shape } | null = null;
    // How a section looked on the page (cards, columns, icons, an accordion), by its heading: each recorded shape is used once.
    const shapes = [...(page.shapes ?? [])];
    const shapeOf = (h: string): { shape?: Shape } => {
      const i = shapes.findIndex((x) => plain(x.heading) === plain(h));
      return i < 0 ? {} : { shape: shapes.splice(i, 1)[0].shape };
    };
    // A card inside the current section (a heading one level down on the source page): its paragraphs go to it.
    let card: { name: string; text: string[] } | null = null;
    let hoursNext = false;
    const toks = tokens(page.text);
    // Heading levels are only a hint: a page that uses one level for everything is read as before, each heading its own block.
    const levels = toks.some((x) => "h" in x && x.sub) && toks.some((x) => "h" in x && !x.sub);
    // Every heading on a contact page is about getting in touch, except a FAQ, which is a section of its own.
    const contactPage = !home && /contact|get-in-touch|reach-us/i.test(path);
    for (let t of toks) {
      // A short label ending in a colon ("Includes:", "Who it's for:") introduces the lines under it: it is text, not a heading.
      if ("h" in t && /:$/.test(t.h.trim()) && words(t.h) <= 5) t = { p: t.h };
      if ("h" in t) {
        const h = t.h;
        const isSub = levels && t.sub === true;
        hoursNext = false;
        if (LEGAL.test(h) && words(h) <= 8) { c.legal_name ??= h; continue; }
        const g = partOf(h);
        if (g === "drop") { dropped.add("cookie notice"); part = "drop" as Part; continue; }
        if (g && (home || g === "contact")) {
          if (g === part) {
            // A second heading of the same kind inside a part: a subheading (Join Our Team under We're Hiring!) or a contact section.
            if (g === "careers") c.careers.subheading ??= h;
            if (g === "contact") { if (/^(opening )?hours$/i.test(h)) hoursNext = true; else c.contact.sections.push((section = { heading: h, text: [] })); }
            continue;
          }
          part = g; item = null; section = null; card = null;
          if (g === "offerings" && !c.offerings.heading) { c.offerings.heading = h; const s = shapeOf(h); if (s.shape) c.offerings.shape = s.shape; }
          if (g === "team") c.team.heading ??= h;
          if (g === "partners") c.partners.heading ??= h;
          if (g === "careers") c.careers.heading ??= h;
          if (g === "contact") {
            if (/^(opening )?hours$/i.test(h)) hoursNext = true;
            else if (/^contact( us)?$/i.test(h)) c.contact.heading ??= h;
            else c.contact.sections.push((section = { heading: h, text: [] }));
          }
          continue;
        }
        if (part === "intro") {
          if (!c.intro.heading && !c.intro.kicker && words(h) <= 3 && !(extra.name && plain(h) === plain(extra.name))) c.intro.kicker = h;
          else if (!c.intro.heading) c.intro.heading = h;
          else { part = "section"; c.sections.push((section = { heading: h, text: [], ...(home ? {} : { from: path }), ...shapeOf(h) })); }
          continue;
        }
        // On a page with heading levels, a section heading ends a part whose items are cards (offerings, partners); a card heading
        // stays in it. Without levels, every heading in the part is an item, as before.
        const endsPart = levels && !isSub && (part === "offerings" || part === "partners");
        if (part === "offerings" && !endsPart) { c.offerings.items.push({ name: h, text: [] }); item = h; continue; }
        if (part === "team" && PERSON.test(h)) { c.team.people.push({ name: h, role: null, bio: [] }); item = h; continue; }
        if (part === "partners" && !endsPart) { if (!partnerNames.includes(h)) partnerNames.push(h); item = h; continue; }
        // A FAQ is a section of its own wherever it sits, with its questions as cards; a card inside it stays in it.
        const faq = /\bfaqs?\b|questions/i.test(h);
        if (!faq && (part === "contact" || contactPage) && !(isSub && part === "section")) {
          part = "contact"; card = null;
          c.contact.sections.push((section = { heading: h, text: [] }));
          continue;
        }
        // A card inside a section (a package, a step, a case study) stays with its section, with its own words.
        if (isSub && part === "section" && section) {
          (section.items ??= []).push((card = { name: h, text: [] }));
          continue;
        }
        // Any other heading starts a section of its own, kept whole.
        part = "section"; item = null; card = null;
        c.sections.push((section = { heading: h, text: [], ...(home ? {} : { from: path }), ...shapeOf(h) }));
        continue;
      }
      // A paragraph.
      const raw = t.p;
      if (FURNITURE.test(raw)) { dropped.add(/^powered by$/i.test(raw) ? "the Powered by line" : `the "${raw}" ${/show (more|less)/i.test(raw) ? "toggle" : "button"}`); continue; }
      if (COPYRIGHT.test(raw)) {
        if (!fixes.some((f) => f.where === "footer")) fixes.push({ where: "footer", from: raw, to: "the current year", why: "The copyright year is written by the site each year." });
        continue;
      }
      if (/^this site is protected by recaptcha/i.test(raw)) { dropped.add("the reCAPTCHA notice"); continue; }
      if (part === ("drop" as Part)) continue;
      if (extra.email && raw.toLowerCase() === extra.email.toLowerCase()) continue; // shown as the contact email
      if (hoursNext) { c.contact.hours.push(raw); continue; }
      const p = fix(part ?? "page", raw);
      if (part === "intro") c.intro.text.push(p);
      else if (part === "offerings" && item) c.offerings.items[c.offerings.items.length - 1].text.push(p);
      // Text under a services heading with no service cards (their names may be tabs or buttons the reader cannot keep): it is
      // kept, in order, as a section under that heading, rather than set aside. Nothing is guessed.
      else if (part === "offerings") {
        if (!section || section.heading !== c.offerings.heading) c.sections.push((section = { heading: c.offerings.heading ?? "Services", text: [], ...(home ? {} : { from: path }), ...(c.offerings.shape ? { shape: c.offerings.shape } : {}) }));
        section.text.push(p);
      }
      else if (part === "team") {
        const person = c.team.people[c.team.people.length - 1];
        // A short line with no full stop after the last bio is an empty heading (a team block with no members): dropped, and listed.
        if (person && titleLike(p) && person.bio.length) fixes.push({ where: "team", from: p, to: "(left out)", why: "An empty heading: the source has no team members under it." });
        else if (person) person.bio.push(p);
        else noticed.push(`A line under ${c.team.heading ?? "the team"} has no person: "${p.slice(0, 80)}". It is left out.`);
      } else if (part === "partners") partnerParas.push({ p, under: item });
      else if (part === "careers") c.careers.text.push(p);
      else if (part === "contact") (section ?? (c.contact.sections[c.contact.sections.length - 1] ??= { heading: c.contact.heading ?? "Contact", text: [] })).text.push(p);
      else if (card) card.text.push(p);
      else if (section) section.text.push(p);
      else noticed.push(`A line on ${path} sits under no heading and is left out: "${p.slice(0, 80)}".`);
    }
  });

  // Partners: the reader can lose a card's heading (a builder's hidden copies of the names), so text goes to the partner it names;
  // text that names none continues the partner before it, except a title-like line, which starts the one partner still without text.
  if (partnerNames.length) {
    const texts = new Map(partnerNames.map((n) => [n, [] as string[]]));
    let current: string | null = null;
    const names = (p: string) => partnerNames.filter((n) => new RegExp(`\\b${plain(n).replace(/ /g, "\\s+")}`, "i").test(plain(p)));
    for (const [i, { p, under }] of partnerParas.entries()) {
      const named = names(p);
      // Partners still without text, leaving out the current one and any that a later paragraph names.
      const later = new Set(partnerParas.slice(i + 1).flatMap((x) => names(x.p)));
      const empty = partnerNames.filter((n) => !texts.get(n)!.length && n !== current && !later.has(n));
      if (named.length === 1) current = named[0];
      else if (titleLike(p) && empty.length === 1 && current) {
        noticed.push(`The text starting "${p.slice(0, 60)}" names no partner; it was matched to ${empty[0]}, the one partner with no other text. Please check.`);
        current = empty[0];
      } else current ??= under;
      if (current) texts.get(current)!.push(p);
    }
    // In the order their text appears on the site (a lost heading can put a name early); names with no text last.
    const firstAt = (n: string) => { const t = texts.get(n)!; return t.length ? partnerParas.findIndex((x) => x.p === t[0]) : Infinity; };
    c.partners.items = [...partnerNames].sort((a, b) => firstAt(a) - firstAt(b)).map((n) => ({ name: n, text: texts.get(n)!, link: null }));
  }

  c.name = companyName(pages[0]?.url, [c.intro.heading, extra.name, c.legal_name, ...titleParts(extra.title)]);
  if (!c.contact.email && extra.email) c.contact.email = extra.email;
  c.careers.apply_email = c.careers.heading ? c.contact.email : null;
  // A section is kept when it has words of its own or cards; a card with no words of its own (a plan name alone) is kept too.
  c.sections = c.sections.filter((s) => s.text.length || s.items?.length);
  c.contact.sections = c.contact.sections.filter((s) => s.text.length);
  // Short stat lines in the hero ("20+ Products Shipped", "$8M+ Raised by Founders", "80% Still Operating") are the company's own
  // results with numbers: they move, word for word, from the intro to proof.results.
  const stats = c.intro.text.filter(isStat);
  if (stats.length) {
    c.proof.results.push(...stats);
    c.intro.text = c.intro.text.filter((t) => !isStat(t));
  }
  fitLimits(c, dropped);
  return { content: c, fixes, dropped: [...dropped], noticed };
}

/** A short line that leads with a figure and says what it counts: "20+ Products Shipped", "$8M+ Raised", "80% Still Operating". */
export const isStat = (t: string): boolean => words(t) <= 6 && /^[$€£₹]?\d[\d,.]*\s?(%|\+|[KkMmBb]\+?|x)?\s+[A-Za-z]/.test(t.trim());

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** The pieces of a page title: "AI-Accelerated MVP Development Studio | CreativeGray" gives both sides. */
export const titleParts = (title?: string | null): string[] => (title ?? "").split(/\s[|–—·:-]\s|\s\|\s?|\|/).map((s) => s.trim()).filter((s) => s.length >= 2 && s.length <= 80);

/**
 * The company's name, as the site writes it. The hero heading is often the name (Whitecube Learning Solutions), but a modern
 * site leads with a promise ("From Napkin Sketch to Launch in 12 Weeks") and writes the name in the page title or the copyright
 * line. The candidate that matches the site's own address wins (creativegray.co: CreativeGray); with no match, the hero heading,
 * then the reader's name, then the legal name, as before. The name is still the site's own words: one of the candidates, unchanged.
 */
export function companyName(siteUrl: string | undefined, candidates: (string | null | undefined)[]): string {
  const list = candidates.map((s) => (s ?? "").trim()).filter((s) => s.length >= 2 && s.length <= 120);
  let label = "";
  try { label = squash(new URL(siteUrl ?? "").hostname.replace(/^www\./, "").split(".")[0]); } catch { /* no address */ }
  if (label.length >= 3) {
    // Compared without the legal ending and spaces; the first candidate that matches wins, so the hero still leads when it is the name.
    const matches = (s: string) => { const q = squash(s.replace(LEGAL, "")); return q.length >= 3 && (label.startsWith(q) || q.startsWith(label)); };
    const hit = list.find(matches);
    if (hit) return hit;
  }
  return list[0] ?? "";
}

/**
 * Keeps at most `max` items, sharing them out between groups (pages) in turn, so each page keeps its first sections before any page
 * keeps more; the kept items stay in their original order. The rest go to `onLeft`, to be listed as dropped.
 */
export function fairShare<T>(list: T[], max: number, group: (x: T) => string, onLeft: (left: T[]) => void): T[] {
  if (list.length <= max) return list;
  const byGroup = new Map<string, number[]>();
  list.forEach((x, i) => { const g = group(x); byGroup.set(g, [...(byGroup.get(g) ?? []), i]); });
  const keepIdx = new Set<number>();
  for (let round = 0; keepIdx.size < max; round++) {
    let added = false;
    for (const idxs of byGroup.values()) {
      if (keepIdx.size >= max) break;
      if (round < idxs.length) { keepIdx.add(idxs[round]); added = true; }
    }
    if (!added) break;
  }
  onLeft(list.filter((_, i) => !keepIdx.has(i)));
  return list.filter((_, i) => keepIdx.has(i));
}

/** The most of each part a company brief holds (company-brief.ts). A big site can give more; the rest is listed as dropped, never cut silently. */
/** Pictures kept from a site: enough for a portfolio page, under the brief's limit of 40. */
/** The pictures a company brief keeps from the site: enough for a full gallery (24 cut General Creative Services' gallery short). */
export const MAX_SITE_IMAGES = 100;
export const LIMITS = { pages: 20, pageChars: 50_000, paragraphChars: 4000, sections: 60, paragraphs: 30, items: 40, people: 40, groupPeople: 60, groups: 20, contactSections: 10, hours: 14, socials: 10, roles: 40 } as const;

/** The longest a name (a card, a person, a group) and a heading may be in the brief (company-brief.ts). */
export const LENGTHS = { name: 120, heading: 160, kicker: 120, hours: 120, author: 120, role: 120 } as const;

/**
 * Titles too long to be titles, from sites that put a whole line in a heading tag (a menu of services in an h3). The words are
 * never cut: a card whose name is too long becomes text, after the card before it or in its section's text; a section heading
 * too long becomes the first line of its text, under the section before it on the same page, or under the page's name. Only
 * what has no text to go to (a person's name, a line of opening hours) is left out, and listed in `dropped`.
 * Without this, one long heading on one page made the whole brief fail.
 */
export function fitLengths(c: CompanyContentT, dropped: Set<string>): void {
  const short = (t: string) => `"${t.slice(0, 60)}${t.length > 60 ? "…" : ""}"`;
  type Item = CompanyContentT["offerings"]["items"][number];
  type Sec = CompanyContentT["sections"][number];

  // A card with a name too long: its name and text go to the card before it, or to `spill` when it is the first.
  const items = <I extends Item>(list: I[], spill: (lines: string[]) => boolean, where: string): I[] => {
    const out: I[] = [];
    for (const i of list) {
      if (i.name.length <= LENGTHS.name) { out.push(i); continue; }
      const lines = [i.name, ...i.text];
      const prev = out[out.length - 1];
      if (prev) out[out.length - 1] = { ...prev, text: [...prev.text, ...lines] };
      else if (!spill(lines)) dropped.add(`a line too long to be a title in ${where}, with its text: ${short(i.name)}`);
    }
    return out;
  };
  const pageName = (from: string | undefined) => {
    const last = (from ?? "/").replace(/^\/|\/$/g, "").split("/").pop() ?? "";
    return last ? last.split("-").filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(" ").slice(0, LENGTHS.heading) : "Home";
  };
  const sections = (list: Sec[]): Sec[] => {
    const out: Sec[] = [];
    for (const s0 of list) {
      // A first card too long to be a card: its lines go after the section's own text.
      const spilled: string[] = [];
      const kept = s0.items ? items(s0.items, (lines) => (spilled.push(...lines), true), `"${s0.heading.slice(0, 60)}"`) : undefined;
      let s: Sec = { ...s0, text: [...s0.text, ...spilled], ...(kept ? { items: kept } : {}) };
      if (s.items && !s.items.length) delete s.items;
      if (s.heading.length > LENGTHS.heading) {
        const prev = out[out.length - 1];
        if (prev && prev.from === s.from) {
          out[out.length - 1] = { ...prev, text: [...prev.text, s.heading, ...s.text], items: [...(prev.items ?? []), ...(s.items ?? [])] };
          if (!out[out.length - 1].items?.length) delete out[out.length - 1].items;
          continue;
        }
        s = { ...s, heading: pageName(s.from), text: [s.heading, ...s.text] };
      }
      out.push(s);
    }
    return out;
  };

  if (c.intro.kicker && c.intro.kicker.length > LENGTHS.kicker) { c.intro.text = [c.intro.kicker, ...c.intro.text]; c.intro.kicker = null; }
  if (c.intro.heading && c.intro.heading.length > LENGTHS.heading) { c.intro.text = [c.intro.heading, ...c.intro.text]; c.intro.heading = null; }
  c.sections = sections(c.sections);
  c.contact.sections = sections(c.contact.sections);
  // Services and partners have no text of their own to take a long line, so it is listed instead.
  c.offerings.items = items(c.offerings.items, () => false, "your services");
  c.partners.items = items(c.partners.items, () => false, "your partners");
  for (const part of [c.offerings, c.partners, c.team, c.careers, c.contact] as { heading: string | null }[]) {
    if (part.heading && part.heading.length > LENGTHS.heading) { dropped.add(`a heading too long to be a heading: ${short(part.heading)}`); part.heading = null; }
  }
  if (c.team.groups_heading && c.team.groups_heading.length > LENGTHS.heading) { dropped.add(`a heading too long to be a heading: ${short(c.team.groups_heading)}`); c.team.groups_heading = null; }
  if (c.careers.subheading && c.careers.subheading.length > LENGTHS.heading) { c.careers.text = [c.careers.subheading, ...c.careers.text]; c.careers.subheading = null; }
  // People: a role too long is the first line of their bio; a name too long is not a name, and the person is listed.
  type P = CompanyContentT["team"]["people"][number];
  const people = (list: P[]): P[] => list.flatMap((p) => {
    if (p.name.length > LENGTHS.name) { dropped.add(`a team entry whose name is too long to be a name: ${short(p.name)}`); return []; }
    return [p.role && p.role.length > LENGTHS.role ? { ...p, role: null, bio: [p.role, ...p.bio] } : p];
  });
  c.team.people = people(c.team.people);
  if (c.team.groups) c.team.groups = c.team.groups.flatMap((g) => {
    if (g.heading.length > LENGTHS.name) { dropped.add(`a team group whose heading is too long: ${short(g.heading)}`); return []; }
    return [{ ...g, people: people(g.people) }];
  });
  const hours = c.contact.hours.filter((h) => h.length > LENGTHS.hours);
  if (hours.length) { dropped.add(`opening-hours lines too long to be hours: ${hours.map(short).join(", ")}`); c.contact.hours = c.contact.hours.filter((h) => h.length <= LENGTHS.hours); }
  c.proof.quotes = c.proof.quotes.map((q) => (q.author && q.author.length > LENGTHS.author ? (dropped.add(`a quote's author line, too long to be a name: ${short(q.author)}`), { ...q, author: null }) : q));
}

/**
 * Keeps each part of the content within the brief's limits, in the site's own order, and says in `dropped` what was left out
 * (by heading or name, so the owner can ask for it back). Without this, one long page made the whole brief fail.
 */
export function fitLimits(c: CompanyContentT, dropped: Set<string>): void {
  const keep = <T>(list: T[], max: number, what: string, name: (x: T) => string | null | undefined): T[] => {
    if (list.length <= max) return list;
    const rest = list.slice(max).map(name).filter((n): n is string => Boolean(n));
    const shown = rest.slice(0, 6).map((n) => `"${n.slice(0, 60)}"`).join(", ");
    dropped.add(`${list.length - max} more ${what} than a site page holds${shown ? `: ${shown}${rest.length > 6 ? " and others" : ""}` : ""}`);
    return list.slice(0, max);
  };
  const paras = (text: string[], where: string) => {
    const long = text.filter((p) => p.length > LIMITS.paragraphChars);
    if (long.length) dropped.add(`${long.length} very long ${long.length === 1 ? "paragraph" : "paragraphs"} in ${where} (over ${LIMITS.paragraphChars} characters), starting "${long[0].slice(0, 60)}"`);
    return keep(text.filter((p) => p.length <= LIMITS.paragraphChars), LIMITS.paragraphs, `paragraphs in ${where}`, (p) => p);
  };
  const person = (p: CompanyContentT["team"]["people"][number]) => ({ ...p, bio: paras(p.bio, p.name) });

  fitLengths(c, dropped);
  c.intro.text = paras(c.intro.text, "the introduction");
  // More sections than fit: every page keeps its share (the home page is not allowed to crowd out About or Contact), in the site's order.
  c.sections = fairShare(c.sections, LIMITS.sections, (s) => s.from ?? "/", (left) => {
    const shown = left.slice(0, 6).map((s) => `"${s.heading.slice(0, 60)}"`).join(", ");
    dropped.add(`${left.length} more sections than a site page holds: ${shown}${left.length > 6 ? " and others" : ""}`);
  }).map((s) => ({
    ...s,
    text: paras(s.text, `"${s.heading}"`),
    ...(s.items ? { items: keep(s.items, LIMITS.items, `cards in "${s.heading}"`, (i) => i.name).map((i) => ({ ...i, text: paras(i.text, i.name) })) } : {}),
  }));
  c.offerings.items = keep(c.offerings.items, LIMITS.items, "services", (i) => i.name).map((i) => ({ ...i, text: paras(i.text, i.name) }));
  c.partners.items = keep(c.partners.items, LIMITS.items, "partners", (i) => i.name).map((i) => ({ ...i, text: paras(i.text, i.name) }));
  c.team.people = keep(c.team.people, LIMITS.people, "people", (p) => p.name).map(person);
  if (c.team.groups) c.team.groups = keep(c.team.groups, LIMITS.groups, "team groups", (g) => g.heading).map((g) => ({ ...g, people: keep(g.people, LIMITS.groupPeople, `people in ${g.heading}`, (p) => p.name).map(person) }));
  c.careers.text = paras(c.careers.text, "careers");
  c.careers.roles = keep(c.careers.roles, LIMITS.roles, "job roles", (r) => r);
  c.contact.sections = keep(c.contact.sections, LIMITS.contactSections, "contact blocks", (s) => s.heading).map((s) => ({ ...s, text: paras(s.text, `"${s.heading}"`) }));
  c.contact.hours = keep(c.contact.hours, LIMITS.hours, "opening-hours lines", (h) => h);
  c.contact.socials = keep(c.contact.socials, LIMITS.socials, "social links", (s) => s.network);
}

/**
 * Image addresses from the reader: kept for the record, never used until the owner says so (use: false; the interview asks).
 * Each keeps the page it was on as its place and the heading above it in its note, so the build can put it back where it was.
 */
function images(snap: Pick<SiteSnapshot, "images">): CompanyContentT["images"] {
  return (snap.images ?? []).filter((i) => /^https:\/\//.test(i.src)).slice(0, MAX_SITE_IMAGES).map((i) => {
    const small = /rs=w:(\d+)/.exec(i.src);
    const logo = /\.svg\b/i.test(i.src);
    const where = i.near ? `, under the heading "${i.near.slice(0, 100)}"` : "";
    const note = logo ? "The logo file" : /\/stock\//.test(i.src) ? `A stock picture${small ? `, ${small[1]} px wide` : ""}${where}` : `A picture from the site${where}`;
    return {
      src: i.src.slice(0, 500), role: logo ? "logo" : "picture", use: false, note: note.slice(0, 200),
      ...(i.alt ? { alt: i.alt.slice(0, 200) } : {}),
      ...(i.page ? { place: i.page.slice(0, 60) } : {}),
    };
  });
}

/**
 * A picture from the site the owner can say yes to: not a logo, and not a website builder's stock picture (GoDaddy's /stock/
 * library), whose licence belongs to that builder and does not come with the words.
 */
export const isOwnSitePicture = (i: { src: string; role?: string }) => (i.role ?? "picture") === "picture" && /^https:\/\//.test(i.src) && !/\.svg\b/i.test(i.src) && !/\/stock\//.test(i.src);

/**
 * The owner said yes to the pictures from their site: each is marked for use, with the file the build will find it at
 * (/site/picture-01.webp, ...; the worker downloads it there before the build) and its page kept as its place.
 */
export function useSitePictures(content: CompanyContentT): CompanyContentT {
  let n = 0;
  return {
    ...content,
    images: content.images.map((i) => {
      if (!isOwnSitePicture(i)) return i;
      n += 1;
      return { ...i, use: true, file: `/site/picture-${String(n).padStart(2, "0")}.webp` };
    }),
  };
}

/** The look from the onboarding inputs: Editorial, the brand color as an owner choice. */
function look(o: CompanyOnboardingT): CompanyBriefT["look"] {
  return {
    mode: "light",
    direction: "Editorial",
    accent: o.brand_color,
    owner_choices: o.brand_color ? [{ part: "accent", value: o.brand_color, owner_words: "Our brand color, set at onboarding." }] : [],
    should_feel: ["established", o.tone.includes("approachable") ? "approachable" : "clear", "calm"],
    should_not_look_like: ["a corporate firm", "a SaaS landing page", "a website-builder template"],
  };
}

/** Onboarding inputs with the site's own facts filling what was not set: visitor goal from the contact details, vertical from the reader. */
export function onboardingFor(given: Partial<CompanyOnboardingT>, content: CompanyContentT, readerKind?: string): CompanyOnboardingT {
  const visitor_goal = given.visitor_goal ?? (content.contact.email ? "email" : content.contact.phone ? "call" : "visit");
  const vertical = given.vertical ?? readerKind;
  if (!vertical) throw new Error("Say what kind of company this is (onboarding vertical): the site did not say.");
  const r = CompanyOnboarding.safeParse({ ...given, vertical, visitor_goal, language: "en", tone_assumed: given.tone ? (given.tone_assumed ?? false) : true });
  if (!r.success) { const i = r.error.issues[0]; throw new Error(`The onboarding input ${i.path.join(".")} is not right: ${i.message}`); }
  return r.data;
}

/**
 * The company brief from a crawl. The caller must pass proof that the owner (or someone they allowed) said the site can be used.
 * `result` is the reader's mapped result when there is one (the business name and facts the model copied); the structure comes from the page text.
 */
export function importToCompanyBrief(snap: Pick<SiteSnapshot, "rootUrl" | "pages" | "emails" | "phones" | "socials" | "images"> & Partial<Pick<SiteSnapshot, "contactForm">> & { brand?: SiteSnapshot["brand"] }, consent: Consent, given: Partial<CompanyOnboardingT> = {}, result?: Pick<ImportResult, "name" | "kind" | "address" | "phone" | "email">): { brief: CompanyBriefT; notFound: string[] } {
  const isTest = "privateTest" in consent && consent.privateTest === true && !!consent.by;
  const isOwner = "ownerConfirmed" in consent && consent.ownerConfirmed === true && !!consent.confirmedBy;
  if (!isTest && !isOwner) throw new Error("The owner has not confirmed that this site can be used.");
  // The brief keeps at most 20 pages of at most 50,000 characters as the source record. The words are taken from that same text,
  // so the company check can always find every sentence in the source; what did not fit is listed as dropped.
  const pages = snap.pages.slice(0, LIMITS.pages).map((p) => ({ url: p.url, text: p.text.slice(0, LIMITS.pageChars), ...(p.shapes?.length ? { shapes: p.shapes } : {}) }));
  const cut = [
    ...snap.pages.slice(LIMITS.pages).map((p) => `the page ${p.url} (the brief holds ${LIMITS.pages} pages)`),
    ...snap.pages.slice(0, LIMITS.pages).filter((p) => p.text.length > LIMITS.pageChars).map((p) => `the end of the page ${p.url} (over ${LIMITS.pageChars} characters)`),
  ];
  const mapped = mapPages(pages, {
    name: result?.name, title: snap.pages[0]?.title, email: snap.emails[0] ?? result?.email, phone: snap.phones[0] ?? result?.phone, address: result?.address,
    socials: snap.socials.filter((s) => /^https:\/\//.test(s.url)).map((s) => ({ network: s.network, url: s.url })),
  });
  const c = { ...mapped.content, images: images(snap) };
  // The current site's contact form, field for field, so the new site can offer the same one.
  if (snap.contactForm) c.contact = { ...c.contact, form: snap.contactForm };
  if (!c.name) throw new Error("The site gave no name, so there is nothing to build from yet.");
  const onboarding = onboardingFor(given, c, result?.kind);
  c.team.label = onboarding.team_label;
  if (onboarding.visitor_goal === "email" && !c.contact.email) throw new Error("The visitor goal is email, but the site gives no email address.");

  const notFound: string[] = [];
  const miss = (cond: boolean, what: string) => { if (cond) notFound.push(what); };
  miss(!c.proof.results.length, "results with numbers");
  miss(!c.proof.clients.length, "client names");
  miss(!c.proof.quotes.length, "testimonials");
  miss(!c.contact.address, "street address");
  miss(!c.contact.phone, "phone number");
  miss(onboarding.visitor_goal === "book" && !onboarding.booking_url, "booking link");
  miss(c.team.people.length > 0, "team photos");
  miss(c.team.people.length > 0 && c.team.people.every((p) => !p.role), "team roles");
  miss(c.partners.items.length > 0, "partner logos");
  miss(c.partners.items.some((p) => !p.link), "partner links");
  miss(!c.images.some((i) => i.role === "picture" && !/stock/i.test(i.note ?? "")), "pictures of your own (the site has only stock pictures)");
  // Services written as text under a services heading (no named cards) still count as what you offer.
  miss(!c.offerings.items.length && !c.sections.some((s) => c.offerings.heading && s.heading === c.offerings.heading), "what you offer");
  miss(!c.team.people.length, "your team");
  if (c.contact.sections.some((s) => /in person|visit/i.test(s.heading)) && !c.contact.address) mapped.noticed.push(`"${c.contact.sections.find((s) => /in person|visit/i.test(s.heading))!.heading}" invites a visit, but the site gives no address.`);
  if (c.careers.heading && !c.careers.roles.length) mapped.dropped.push("the job application form (it sent to the old site's form service): applications now go by email");

  const off: CompanyBriefT["blocks"]["off"] = [];
  if (!c.proof.results.length && !c.proof.clients.length && !c.proof.quotes.length) off.push("proof");
  if (!c.offerings.items.length) off.push("offerings");
  if (!c.sections.length) off.push("story");
  if (!c.partners.items.length) off.push("partners");
  if (!c.team.people.length) off.push("team");
  if (!c.careers.text.length) off.push("careers");

  const by = isTest ? (consent as { by: string }).by : (consent as { confirmedBy: string }).confirmedBy;
  const at = new Date().toISOString();
  const brief = {
    schema_version: "1.0" as const,
    purpose: isTest
      ? `Private test: a brief from a public website (${snap.rootUrl}) to try the tool. The owner has not been asked, so it must not be published.`
      : `A company site rebuilt from the owner's own website (${snap.rootUrl}), used with the owner's confirmation. The words are the company's own, copied as written; anything the site did not give is left out and listed under not_found.`,
    site: { name: c.name, kind: "company" as const, source_url: snap.rootUrl, language: "en" as const },
    onboarding,
    consent: isTest ? { private_test: true as const, by, at } : { owner_confirmed: true as const, confirmed_by: by, at, ...((consent as { quote?: string }).quote ? { quote: (consent as { quote?: string }).quote } : {}) },
    ...(isTest ? { private_test: true } : {}),
    look: { ...look(onboarding), site_brand: snap.brand ? { heading: snap.brand.heading?.found ?? null, body: snap.brand.body?.found ?? null, labels: snap.brand.labels?.found ?? null, accent: snap.brand.accent, background: snap.brand.background, dark: snap.brand.dark } : null },
    blocks: { off },
    content: c,
    source: { pages },
    fixes: mapped.fixes,
    dropped: [...new Set([...mapped.dropped, ...cut])],
    not_found: notFound,
    noticed: mapped.noticed,
  };
  const v = validateCompanyBrief(brief);
  if (!v.ok) throw new Error(v.error);
  return { brief: v.brief, notFound };
}
