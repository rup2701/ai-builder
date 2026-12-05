import { importToCompanyBrief, isOwnSitePicture, useSitePictures, MAX_SITE_IMAGES, type Consent } from "@/lib/builder/import-to-company-brief";
import type { ReadCompanyWebsite } from "@/lib/builder/read-website";
import { answerAside, fallbackAside, isAside } from "./scout-asides";
import type { Complete } from "./model-interviewer";
import { validateCompanyBrief, type CompanyBriefT } from "@/lib/builder/company-brief";
import { chooseDirection, describeDirection, directionForFont, fontsIn, iconStyleIn, linksIn, DEFAULT_DIRECTION } from "@/lib/builder/company-direction";
import { describeBrand, type SiteBrand } from "@/lib/builder/site-brand";
import { pushMsg } from "@/lib/workspace/state";
import type { CompanyAnswers, CompanyStep, WorkspaceState } from "@/lib/workspace/types";
import type { Interviewer, TurnContext } from "./interviewer";
import { saidPrivateTest } from "./local-interviewer";
import { BOOKING_LINK_QUESTION, bookingLinkIn, goalLine, GOAL_WORDS, readBookingLink, readGoal, suggestedGoal } from "./company-goal";

/**
 * The company flow: the owner names their company (the Home card) and gives the address of their website. Giving the link here is
 * their word that the site is theirs to use; that message is kept as the record, and nobody is asked again. The reader reads the
 * site, the owner sees what was found and what was not, and a short interview gathers what a site cannot say: what the company
 * does, who it serves, what a visitor should do first, how the new site should feel, and what to do differently. Then code makes
 * the brief (importToCompanyBrief). Every message here is fixed text filled with facts from the reading and the owner's answers:
 * no model writes anything, and code parses every answer, so nothing can be invented.
 */

export const COMPANY_OPENER =
  "Hi! I'll help you make a new website for your company.\n\nDo you have an existing site that can be used for content? If so, paste its link. I'll read it and keep your own words, and you'll see what I found before anything is built.";
export const COMPANY_ASK_LINK = "Do you have an existing site that can be used for content? If so, please paste its link (for example https://yourcompany.com). I'll read it and show you what I found.";

/** The company's name in a first message like the Home card's ("A new website for my company, CreativeGray"), or null. */
export function companyNameIn(text: string): string | null {
  const m = /\b(?:my|our) (?:company|business|firm|studio|agency)\s*[,:-]?\s*(?:called|named|is)?\s*([^\n.!?]{2,60})$/i.exec(text.trim());
  const name = m?.[1].trim().replace(/^["'“‘]|["'”’]$/g, "");
  return name && !/^(a|an|the)\s/i.test(name) && !linkIn(name) ? name : null;
}

/**
 * Scout's first reply: a warm welcome before anything is asked, by name when the owner gave it, then the one question.
 * Later reminders use the shorter COMPANY_ASK_LINK.
 */
export function companyWelcome(name: string | null): string {
  return `${name ? `Welcome, ${name}!` : "Welcome!"} I'm Scout, and I'll help you make your new website.\n\nDo you have an existing site we can use for content? Paste its link and I'll read it, keep your own words, and show you what I found before anything is built.`;
}
/** No site yet: the company pack builds from an existing site for now, so say so plainly instead of asking for a link again. */
export const COMPANY_NO_SITE = "Thanks. For now I make company websites from an existing site's content, so I need a site to read. Starting without one is coming soon. If you have a page anywhere (an old site, or a page on another platform), paste its link and I'll use that.";
const MAX_READS = 3;
const NO = /\b(no|not|nope|never|don'?t|isn'?t|cannot|can'?t)\b/i;

/** The first web address in a message, with https:// added when it is missing. */
export function linkIn(text: string): string | null {
  // An email address is not a link: take them out first, so its domain is not read as one.
  const m = /(https?:\/\/[^\s<>"']+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s<>"']*)?)/i.exec(text.replace(/\S+@\S+/g, " "));
  if (!m) return null;
  const raw = m[0].replace(/[.,;:!?)]+$/, "");
  return /^https?:\/\//i.test(raw) ? raw.replace(/^http:/i, "https:") : `https://${raw}`;
}

/** A brand color the owner typed, as #rrggbb. */
export const colorIn = (text: string): string | null => /#[0-9a-f]{6}\b/i.exec(text)?.[0].toLowerCase() ?? null;

const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };

/** A page's address as an owner would say it: "/" is Home, "/mvp-packages" is MVP Packages. */
const pageName = (from: string) => from === "/" ? "Home" : from.replace(/^\/|\/$/g, "").split("/").pop()!.split("-").map((w) => (/^(mvp|faq|ai|seo)$/i.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))).join(" ");

/** What was found, in a few short lines, from the brief code made. Names and counts only: the owner sees what was understood. */
export function foundText(b: CompanyBriefT, pages: number): string {
  const c = b.content;
  const lines = [`I read ${pages} page${pages === 1 ? "" : "s"} of ${host(b.site.source_url)}. Here is what I found:`, `- ${c.name}`];
  if (c.proof.results.length) lines.push(`- Your results: ${list(c.proof.results.slice(0, 4))}`);
  if (c.offerings.items.length) lines.push(`- What you offer: ${list(c.offerings.items.map((i) => i.name))}`);
  else if (c.offerings.heading && c.sections.some((s) => s.heading === c.offerings.heading)) lines.push(`- Your services, as written under "${c.offerings.heading}"`);
  if (c.team.people.length) lines.push(`- Your team: ${list(c.team.people.map((p) => p.name))}`);
  if (c.partners.items.length) lines.push(`- Partners: ${list(c.partners.items.map((p) => p.name))}`);
  // Each page with what it holds, so the owner sees every page was read: "MVP Packages: Packages designed for doers. (3 cards), ...".
  const byPage = new Map<string, CompanyBriefT["content"]["sections"]>();
  for (const s of c.sections) byPage.set(s.from ?? "/", [...(byPage.get(s.from ?? "/") ?? []), s]);
  if (byPage.size) {
    lines.push(`- ${c.sections.length} section${c.sections.length === 1 ? "" : "s"} about your work, page by page:`);
    for (const [from, ss] of byPage) {
      const shown = ss.slice(0, 3).map((s) => `${s.heading.length > 48 ? `${s.heading.slice(0, 45).trimEnd()}…` : s.heading}${s.items?.length ? ` (${s.items.length} card${s.items.length === 1 ? "" : "s"})` : ""}`);
      lines.push(`  - ${pageName(from)}: ${shown.join("; ")}${ss.length > 3 ? ` and ${ss.length - 3} more` : ""}`);
    }
  }
  const reach = [c.contact.email ? "your email" : "", c.contact.phone ? "your phone number" : "", c.contact.hours.length ? "your opening hours" : "", c.careers.text.length ? "a note for people who want to join you" : ""].filter(Boolean);
  if (reach.length) lines.push(`- ${list(reach).replace(/^./, (x) => x.toUpperCase())}`);
  if (b.not_found.length) lines.push("", `Not on your site, so I'll leave it out (you can add it later): ${list(b.not_found)}.`);
  return lines.join("\n");
}

// ---- the short interview after the read ----

/** The questions in order. visualConfirm comes only after Scout proposed a look; review always ends it. */
export const STEPS: CompanyStep[] = ["about", "serves", "goal", "tone", "visual", "changes", "pictures", "review"];

/** The step after this one: pictures is asked only when the read found some. */
function stepAfter(step: CompanyStep, f: Facts): CompanyStep | undefined {
  const next = STEPS[STEPS.indexOf(step) + 1];
  return next === "pictures" && !f.pictures?.count ? stepAfter(next, f) : next;
}
const SKIP = /^(skip|no|none|nothing|nope|pass|not really|no thanks|n\/a|-)[\s.!]*$/i;
const YESISH = /^(yes|yeah|yep|yup|correct|right|that'?s (right|it|correct)|exactly|spot on|sure|ok|okay|sounds good|looks good|perfect|great|love it|go ahead|save( it)?)\b/i;
/**
 * A yes to a suggestion, said in a sentence ("yes you got it right", "that's right, spot on"), and not a yes that goes on
 * to change it ("yes, but we also do audits"). Short or long, it takes the suggestion; a "but" or "actually" makes it an answer.
 */
const takesSuggestion = (text: string) => YESISH.test(text.trim()) && !/\b(but|except|actually|however|though|although|also|instead|rather)\b/i.test(text) && wordCount(text) <= 12;
/** No preference about the look: Scout proposes one. */
const NO_PREFERENCE = /^(not really|no( preference)?|none|nothing|skip|you (choose|decide|pick)|up to you|surprise me|suggest( one| something)?|i don'?t know|no idea|not sure)[\s.!]*$/i;
/** Not an answer: a pause, a shrug or a question back. Asked again in one plain line, and nothing moves on. */
const FILLER = /^(h+m+|u+m+|uh+|maybe( later)?|later|idk|dunno|what\??|why\??|\?+)[\s.!?]*$/i;
const wordCount = (t: string) => t.split(/\s+/).filter(Boolean).length;
const unquote = (t: string) => t.trim().replace(/^["'“‘]+|["'”’]+$/g, "").replace(/[\s.]+$/, "").trim();

/** pictures: how many pictures the read found (not logos), and a few of their names to say back. */
/** booking: a booking-service link (Calendly and the like) the read found on the site. */
export type Facts = { name: string; kind?: string; email?: string | null; phone?: string | null; booking?: string | null; form?: boolean; pages?: { path: string; title?: string }[]; brand?: SiteBrand | null; pictures?: { count: number; names: string[] } };

/** The pages the read found, as paths and titles, so an owner's button can open one ("Browse Gallery" opens /gallery). */
export function pagesOf(snap: unknown): { path: string; title?: string }[] {
  const pages = ((snap as { pages?: { url: string; title?: string }[] } | null)?.pages ?? []);
  return pages.flatMap((p) => { try { return [{ path: new URL(p.url).pathname.replace(/\/+$/, "") || "/", ...(p.title ? { title: p.title.slice(0, 80) } : {}) }]; } catch { return []; } });
}

/** The pictures the read found, counted and named from their alt text, for the pictures question. */
export function picturesFound(snap: unknown): { count: number; names: string[] } {
  // The same pictures the brief keeps (the first MAX_SITE_IMAGES web addresses), so the count said is the count used.
  const all = ((snap as { images?: { src: string; alt?: string }[] } | null)?.images ?? []).filter((i) => /^https:\/\//.test(i.src)).slice(0, MAX_SITE_IMAGES);
  const images = all.filter((i) => isOwnSitePicture(i));
  const names = [...new Set(images.map((i) => (i.alt ?? "").trim()).filter((a) => a.length >= 3 && a.length <= 60))].slice(0, 3);
  return { count: images.length, names };
}
const SERIF_FONTS = ["Fraunces", "Newsreader", "Source Serif 4"];

/**
 * The company's current look, kept: its fonts (as library fonts) on top of the direction their headline font points to, and its
 * accent unless the owner gave a color. A dark site is kept on a light background for now (a dark mode comes later).
 */
function keepSiteLook(b: SiteBrand, a: CompanyAnswers): Partial<CompanyAnswers> {
  const heading = b.heading?.font;
  const fonts = { ...(heading ? { display: heading, headings: heading } : {}), ...(b.body ? { body: b.body.font } : {}), ...(b.labels ? { labels: b.labels.font } : {}) };
  const direction = heading && SERIF_FONTS.includes(heading) ? "Editorial" : heading || b.body ? "Precise" : (a.direction ?? DEFAULT_DIRECTION);
  return {
    fonts, direction, directionWhy: "from your current site", keptSiteLook: true, siteWasDark: b.dark,
    ...(a.brand_color ? {} : b.accent ? { brand_color: b.accent.toLowerCase() } : {}),
    icons: a.icons ?? "line",
  };
}
const ICON_PHRASE = { line: "simple line icons", filled: "bold filled icons", photos: "photos of real work", illustrations: "illustrations", type: "type only, no icons" } as const;

/** The look in one plain line: the direction, its type, the accent and the icons. */
function lookLine(a: CompanyAnswers): string {
  const dir = a.direction ?? DEFAULT_DIRECTION;
  const accent = a.brand_color ? `your color ${a.brand_color} as the one accent` : "one accent color, a default until you give me yours";
  // Fonts kept from the site (or asked for) are said as they are; otherwise the direction's own type.
  const f = a.fonts ?? {};
  const type = f.display || f.body
    ? `${f.display ?? describeDirection(dir)} headlines${f.body ? ` with ${f.body} text` : ""}${f.labels && f.labels !== f.body ? ` and ${f.labels} labels` : ""}`
    : describeDirection(dir);
  const light = a.keptSiteLook && a.siteWasDark ? ", on a light background for now (a dark mode comes later)" : "";
  return `${dir}: ${type}, ${accent}, ${ICON_PHRASE[a.icons ?? "line"]}${light}`;
}

/** The labelled summary the owner reviews before anything is saved. */
export function summary(f: Facts, a: CompanyAnswers): string {
  const lines = [`Here's the brief for ${f.name}:`, "", `- What you do: ${a.vertical ?? "(not given)"}`];
  if (a.serves?.length) lines.push(`- Your customers: ${list(a.serves)}`);
  lines.push(`- First step for visitors: ${goalLine(a)}`);
  for (const n of a.goal_notes ?? []) lines.push(`  - ${n}`);
  if (a.contact_form) lines.push("- Contact form: on your contact page, messages come to your email");
  lines.push(`- Tone and style: ${a.tone ?? "professional and approachable (my default)"}`);
  lines.push(`- Visual design: ${lookLine(a)}`);
  if (a.inspiration?.length) lines.push(`- Looks you admire: ${list(a.inspiration.map((u) => u.replace(/^https?:\/\//, "")))}`);
  if (a.changes) lines.push(`- Done differently: ${a.changes}`);
  const pics = f.pictures?.count ?? 0;
  if (pics) lines.push(`- Pictures: ${a.pictures === "all" ? `the ${pics} from your current site, where they were` : "none from your current site for now"}`);
  lines.push("", `Does this look right? Say yes to save it, or name the part to change: what you do, customers, first step, tone, visual design, done differently${pics ? " or pictures" : ""}.`);
  return lines.join("\n");
}

/** The question for a step, filled with what the read found and what was said. */
export function question(step: CompanyStep, f: Facts, a: CompanyAnswers = {}): string {
  switch (step) {
    case "about":
      return f.kind
        ? `A few quick questions, so the new site fits ${f.name}.\n\nFirst, what does ${f.name} do, in a sentence? From your site it looks like: ${f.kind}. Say yes if that's right, or put it your own way. This steers the design; it won't be shown as text on your site.`
        : `A few quick questions, so the new site fits ${f.name}.\n\nFirst, what does ${f.name} do, in a sentence? For example: "We build the first version of software products for startup founders." This steers the design; it won't be shown as text on your site.`;
    case "serves":
      return "Who are your customers? List a few, for example: first-time founders, healthcare startups, clinics. Or say skip.";
    case "goal": {
      const g = suggestedGoal(f);
      const has = f.booking ? "a booking link" : f.email ? "an email address" : f.phone ? "a phone number" : "no email or phone";
      const form = f.form ? " Your site has a contact form, so the new one keeps it, and messages come to your email." : "";
      return `What should a visitor do first? For example: book a call with you, send you a message through a form, email you, call you, or visit you. Name more than one if you like; the first is the main button.${form} Your site gives ${has}, so I'd suggest they ${GOAL_WORDS[g]}. Say yes for that, or tell me in your own words.`;
    }
    case "goalLink":
      return BOOKING_LINK_QUESTION;
    case "tone":
      return "How should your site sound and feel? For example: confident and warm, calm and expert, or bold and playful. Or say skip.";
    case "visual":
      return f.brand
        ? `Now the look. Your current site uses ${describeBrand(f.brand)}. Keep that look, or tell me what you'd like instead: colors, fonts or icons. You can also paste sites or brands whose look you admire.`
        : "Now the look. Any preferences for colors, fonts or icons? Or websites and brands whose look you admire? Paste links if you like. If not, just say not really and I'll suggest a look.";
    case "visualConfirm":
      return `Here's what I'd suggest, ${a.directionWhy ?? "as a start"}: ${lookLine(a)}. Sounds good, or would you change anything?`;
    case "changes":
      return `${f.pictures?.count ? "Anything" : "Last one: anything"} you'd like done differently from your current site? For example: "add a light mode", "make it feel less corporate", or "put our case studies first". Or say no.`;
    case "pictures": {
      const n = f.pictures?.count ?? 0;
      const names = f.pictures?.names.length ? `, such as ${list(f.pictures.names)}` : "";
      return `Last one: I found ${n} picture${n === 1 ? "" : "s"} on your site${names}. Shall I use them on the new site, in the same places? Say yes, or no to leave them out for now (you can add pictures later).`;
    }
    case "review":
      return summary(f, a);
  }
}

/** The look from the owner's own words: colors, sites they admire, icon style, and the direction their words point to. */
function readVisual(text: string, a: CompanyAnswers): Partial<CompanyAnswers> {
  const colors = [...text.matchAll(/#[0-9a-f]{6}\b/gi)].map((m) => m[0].toLowerCase());
  const links = linksIn(text);
  const words = unquote(text.replace(/#[0-9a-f]{6}\b/gi, "").replace(/(https?:\/\/\S+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\S*)/gi, "").replace(/\s{2,}/g, " ").replace(/^[\s,;.]+|[\s,;.]+$/g, ""));
  const icons = iconStyleIn(text) ?? a.icons ?? undefined;
  const chosen = chooseDirection({ visual: words || null, tone: a.tone, vertical: a.vertical });
  return {
    ...(colors[0] ? { brand_color: colors[0] } : {}),
    ...(links.length ? { inspiration: links } : {}),
    ...(words.length >= 2 ? { visual: words.slice(0, 400) } : {}),
    ...(icons ? { icons } : {}),
    direction: chosen.direction, directionWhy: chosen.why,
  };
}

/**
 * Fonts the owner named win over everything else read from the same answer: they become the fonts on top of the direction, and
 * the headline font sets the direction (a serif is Editorial, anything else Precise). A font outside the library is replaced by
 * the nearest, and the note says so in What I understood.
 */
function withNamedFonts(text: string, set: Partial<CompanyAnswers>): Partial<CompanyAnswers> {
  const named = fontsIn(text);
  if (!Object.keys(named.fonts).length) return set;
  const fonts = { ...(set.fonts ?? {}), ...named.fonts };
  const head = fonts.display ?? fonts.headings;
  return {
    ...set, fonts,
    ...(head ? { direction: directionForFont(head), directionWhy: "from the fonts you named" } : {}),
    ...(named.notes.length ? { fontNotes: named.notes } : { fontNotes: undefined }),
  };
}

/**
 * A look change after the brief is saved and before the build: fonts by name, a color code, an icon style, or the style in
 * words that point to a direction. Applied to the saved brief as the owner's change (look.fonts, look.accent, look.direction,
 * an owner choice in their words) and checked; null when the message asks no look change code can read.
 */
export function lookChange(saved: Record<string, unknown>, text: string, prior: CompanyAnswers): { brief: CompanyBriefT; answers: CompanyAnswers } | null {
  const v0 = validateCompanyBrief(saved);
  if (!v0.ok) return null;
  const brief = v0.brief;
  const named = fontsIn(text);
  const color = colorIn(text);
  const icons = iconStyleIn(text);
  const words = /\b(serif|classic|editorial|magazine|elegant|sans|modern|clean|minimal|technical|geometric|bold|numbers|figures|tabular)\b/i.test(text) ? chooseDirection({ visual: text }) : null;
  if (!Object.keys(named.fonts).length && !color && !icons && !words) return null;
  // Start from what the brief holds now, then apply the change.
  const start: CompanyAnswers = {
    ...prior, direction: brief.look.direction, brand_color: brief.look.accent ?? prior.brand_color, icons: brief.onboarding.icons ?? prior.icons,
    fonts: { ...(brief.look.fonts ?? {}) }, fontNotes: undefined,
  };
  let next: CompanyAnswers = { ...start, ...(color ? { brand_color: color } : {}), ...(icons ? { icons } : {}) };
  // Style words change the direction, and drop the old fonts unless they named one: "more classic" means the serif.
  if (words && !Object.keys(named.fonts).length) next = { ...next, direction: words.direction, fonts: words.direction !== start.direction ? {} : next.fonts };
  next = { ...next, ...withNamedFonts(text, next) };
  const fonts = Object.fromEntries(Object.entries(next.fonts ?? {}).filter(([, f]) => f)) as NonNullable<CompanyBriefT["look"]["fonts"]>;
  const updated = {
    ...brief,
    onboarding: { ...brief.onboarding, ...(next.icons ? { icons: next.icons } : {}), ...(color ? { brand_color: color } : {}) },
    look: {
      ...brief.look,
      direction: next.direction ?? brief.look.direction,
      accent: next.brand_color ?? brief.look.accent,
      fonts: Object.keys(fonts).length ? fonts : undefined,
      owner_choices: [...brief.look.owner_choices, { part: "look changed after the summary", value: lookLine(next), owner_words: text.slice(0, 400) }],
    },
  };
  const v = validateCompanyBrief(updated);
  return v.ok ? { brief: v.brief, answers: next } : null;
}

const PICTURES_AGAIN = "Say yes to use the pictures from your site where they were, or no to leave them out for now.";

/** Code reads the answer to a step: what to keep, or one plain line asking again. */
export function parseAnswer(step: CompanyStep, raw: string, f: Facts, a: CompanyAnswers = {}): { ok: true; set: Partial<CompanyAnswers>; propose?: boolean; askLink?: boolean } | { ok: false; again: string } {
  const text = raw.trim();
  if (FILLER.test(text)) return { ok: false, again: step === "serves" ? "List a few kinds of customers, separated by commas, or say skip." : step === "goal" ? "Tell me in a few words how visitors should reach you first: for example book a call, a form, email or phone. Or say yes for my suggestion." : step === "goalLink" ? BOOKING_LINK_QUESTION : step === "about" ? `Please say in a sentence what ${f.name} does. It only steers the design.` : step === "review" ? "Say yes to save the brief, or name the part to change." : step === "pictures" ? PICTURES_AGAIN : "Tell me in a few words, or say skip." };
  switch (step) {
    case "about": {
      if (f.kind && takesSuggestion(text)) return { ok: true, set: { vertical: f.kind } };
      const v = unquote(text);
      if (v.length < 3 || SKIP.test(v)) return { ok: false, again: `Please say in a sentence what ${f.name} does. It only steers the design.` };
      if (v.length > 160) return { ok: false, again: "That's a lot to fit: please put it in one shorter sentence, up to about 25 words." };
      return { ok: true, set: { vertical: v } };
    }
    case "serves": {
      if (SKIP.test(text)) return { ok: true, set: { serves: [] } };
      const items = text.split(/[,;\n]|\band\b|&/i).map(unquote).filter((x) => x.length >= 2 && x.length <= 80).slice(0, 8);
      if (!items.length) return { ok: false, again: "List a few kinds of customers, separated by commas, or say skip." };
      return { ok: true, set: { serves: items } };
    }
    case "goal": {
      // Understood first, never refused: every way named is kept, and what cannot be used is said back (company-goal.ts).
      const g = readGoal(text, f);
      return {
        ok: true,
        askLink: g.needsLink === true,
        set: {
          visitor_goal: g.goal, goal_also: g.also, contact_form: Boolean(g.contact_form || f.form),
          ...(g.booking_url ? { booking_url: g.booking_url } : {}),
          ...(g.contact_email ? { contact_email: g.contact_email } : {}),
          goal_words: text.slice(0, 400),
          ...(g.buttons ? { buttons: g.buttons } : {}),
          goal_notes: [...g.notes, ...(g.unmatched ? [`I couldn't turn "${unquote(text).slice(0, 80)}" into a button I can make yet, so for now visitors will be invited to ${GOAL_WORDS[g.goal]}. I've kept your words in the brief and passed them to the Appnomics team as a request.`] : [])],
        },
      };
    }
    case "goalLink": {
      const r = readBookingLink(text);
      return r.ok ? { ok: true, set: { booking_url: r.booking_url } } : { ok: false, again: r.again };
    }
    case "tone": {
      if (SKIP.test(text)) return { ok: true, set: {} };
      const color = colorIn(text) ?? undefined;
      const tone = unquote(text.replace(/#[0-9a-f]{6}\b/gi, "").replace(/\b(our |the |my )?(brand )?colou?r( code)?( is)?\b:?/gi, "").replace(/\s*[,;]\s*$/, ""));
      if (tone.length > 80) return { ok: false, again: "A few words, please, like \"calm and warm\" or \"bold and modern\"." };
      return { ok: true, set: { ...(tone.length >= 2 ? { tone } : {}), ...(color ? { brand_color: color } : {}) } };
    }
    case "visual": {
      // Their current site's look, kept: "keep it", "yes", or keep with extras ("keep it, but add illustrations, we like ideo.com").
      if (f.brand && (takesSuggestion(text) || /\b(keep|same|as (it )?is|stay)\b/i.test(text))) {
        const kept = keepSiteLook(f.brand, a);
        const extra = readVisual(text, { ...a, ...kept });
        return { ok: true, set: withNamedFonts(text, { ...kept, visual: text.slice(0, 400), ...(extra.brand_color ? { brand_color: extra.brand_color } : {}), ...(extra.inspiration ? { inspiration: extra.inspiration } : {}), ...(iconStyleIn(text) ? { icons: iconStyleIn(text)! } : {}) }) };
      }
      // No preference, with a site that has a look: propose keeping it.
      if (f.brand && NO_PREFERENCE.test(text)) return { ok: true, set: keepSiteLook(f.brand, a), propose: true };
      // No preference: Scout proposes a look from the tone and what the company does, and asks if it sounds good.
      if (NO_PREFERENCE.test(text)) {
        const chosen = chooseDirection({ tone: a.tone, vertical: a.vertical });
        return { ok: true, set: { direction: chosen.direction, directionWhy: chosen.why, icons: a.icons ?? "line" }, propose: true };
      }
      return { ok: true, set: withNamedFonts(text, readVisual(text, a)) };
    }
    case "visualConfirm": {
      if (takesSuggestion(text)) return { ok: true, set: {} };
      // Anything else is the owner's own take on the look: read it like an answer to the visual question.
      return { ok: true, set: withNamedFonts(text, readVisual(text, a)) };
    }
    case "changes": {
      if (SKIP.test(text)) return { ok: true, set: {} };
      return { ok: true, set: { changes: text.slice(0, 400) } };
    }
    case "pictures": {
      if (SKIP.test(text) || /^(no|nope|don'?t|leave (them )?out)\b/i.test(text)) return { ok: true, set: { pictures: "none" } };
      if (takesSuggestion(text) || /\b(use|keep|include) (them|those|all|the pictures|the photos|the images)\b/i.test(text)) return { ok: true, set: { pictures: "all" } };
      return { ok: false, again: PICTURES_AGAIN };
    }
    case "review":
      return takesSuggestion(text) ? { ok: true, set: {} } : { ok: false, again: "Say yes to save the brief, or name the part to change: what you do, customers, first step, tone, visual design or done differently." };
  }
}

/**
 * What code took from an answer, in one or two plain lines, for the "What I understood" block. Only when code interpreted
 * something (a yes to a suggestion, a list split into items, a color pulled out, a default, a look read from words), never
 * when it would only repeat the owner's words back.
 */
export function understoodFrom(step: CompanyStep, text: string, set: Partial<CompanyAnswers>, a: CompanyAnswers, f: Facts): string | null {
  const same = (x: string) => x.trim().toLowerCase().replace(/[.!\s]+$/, "") === text.trim().toLowerCase().replace(/[.!\s]+$/, "");
  switch (step) {
    case "about":
      return set.vertical && !same(set.vertical) ? `${f.name}: ${set.vertical}. I'll use that to steer the design.` : null;
    case "serves":
      if (!set.serves) return null;
      return set.serves.length ? `Your customers: ${list(set.serves)}.` : "No customers listed: the design takes its cues from what you do.";
    case "goal":
      if (!set.visitor_goal) return null;
      {
        const asked = set.visitor_goal === "form" || (set.goal_also ?? []).includes("form");
        const formLine = !set.contact_form ? [] : asked ? ["Messages from the form come to your email."] : ["Your contact form stays on the contact page, and messages come to your email."];
        return [`Visitors will be invited to ${goalLine(a)}.`, ...(set.goal_notes ?? []), ...formLine].join(" ");
      }
    case "goalLink":
      return set.booking_url ? `Your booking link: ${set.booking_url.replace(/^https:\/\//, "")}. The main button opens it.` : "No booking link yet: the button goes to your contact page until you add it. Just paste it to me any time.";
    case "tone":
      if (!set.tone && !set.brand_color) return "No tone given: I'll go with professional and approachable, and you can change it at the end.";
      return set.brand_color ? `${set.tone ? `Tone: ${set.tone}. ` : ""}Brand color: ${set.brand_color}, the one accent.` : null;
    case "visual":
    case "visualConfirm":
      return lookUnderstood(a);
    case "pictures":
      return set.pictures === "all"
        ? `Your ${f.pictures?.count ?? 0} pictures go on the new site, where they were on your current one.`
        : "No pictures from your current site for now: those places are set in type, and you can add pictures later.";
    default:
      return null;
  }
}

/** The look as code read it, for What I understood. */
function lookUnderstood(a: CompanyAnswers): string {
  return `Look: ${lookLine(a)}.${a.fontNotes?.length ? ` ${a.fontNotes.map((n) => n[0].toUpperCase() + n.slice(1)).join(". ")}.` : ""}${a.inspiration?.length ? ` Sites you admire, for cues only: ${list(a.inspiration.map((u) => u.replace(/^https?:\/\//, "").replace(/\/$/, "")))}.` : ""}`;
}

/** The part of the brief the owner names at the review, as the step that asks it again. */
export function partNamed(text: string): CompanyStep | null {
  const t = text.toLowerCase();
  if (/picture|photo|image/.test(t)) return "pictures";
  if (/visual|look|design|colou?r|font|icon|brand|inspiration|admire/.test(t)) return "visual";
  if (/tone|feel|sound|style/.test(t)) return "tone";
  if (/customer|audience|serve|client/.test(t)) return "serves";
  if (/first step|visitor|e-?mail|\bcall|visit|\bbook|\bforms?\b|booking link|button/.test(t)) return "goal";
  if (/what (you|we) do|about|description|business/.test(t)) return "about";
  if (/differ|change|light mode/.test(t)) return "changes";
  return null;
}

/** What Scout knows from the read, in plain lines, for answering the owner's questions (scout-asides.ts). */
export function factsLines(f: Facts, a: CompanyAnswers = {}): string {
  return [
    `Company: ${f.name}${f.kind ? ` (${f.kind})` : ""}`,
    f.email ? `Email on the site: ${f.email}` : null,
    f.phone ? `Phone on the site: ${f.phone}` : null,
    f.booking ? `Booking link on the site: ${f.booking}` : null,
    f.form ? "The site has a contact form." : null,
    f.brand ? `The current site's look, as read from its styles: ${describeBrand(f.brand)}` : null,
    f.pictures?.count ? `Pictures found: ${f.pictures.count}` : null,
    f.pages?.length ? `Pages: ${f.pages.map((p) => p.title || p.path).slice(0, 12).join(", ")}` : null,
    a.visitor_goal ? `First step chosen so far: ${goalLine(a)}` : null,
  ].filter(Boolean).join("\n");
}


type CompanyRead0 = NonNullable<WorkspaceState["company"]>;

/** What the read found, as the facts the questions, the goal reader and the model's context use. */
export function factsFor(read0: CompanyRead0): Facts {
  const factsRaw = (read0.facts ?? {}) as { name?: string; siteName?: string; kind?: string; phone?: string; email?: string };
  const snap = read0.snap as unknown as { emails?: string[]; phones?: string[]; linksSeen?: { href: string }[]; actions?: { url: string }[] };
  return { name: factsRaw.siteName || factsRaw.name || host(read0.url), kind: factsRaw.kind, email: snap.emails?.[0] ?? factsRaw.email ?? null, phone: snap.phones?.[0] ?? factsRaw.phone ?? null, form: Boolean((read0.snap as unknown as { contactForm?: unknown }).contactForm), pages: pagesOf(read0.snap), booking: bookingLinkIn([...(snap.actions ?? []).map((x) => x.url), ...(snap.linksSeen ?? []).map((x) => x.href)]), brand: (read0.snap as unknown as { brand?: SiteBrand | null }).brand ?? null, pictures: picturesFound(read0.snap) };
}

/** The suggested look when the owner keeps their current site's, in one line, for the model's context. */
export const keptLookLine = (b: SiteBrand, a: CompanyAnswers = {}): string => lookLine({ ...a, ...keepSiteLook(b, a) });

/**
 * Makes and saves the brief from the answers: the site's own words by code, the owner's answers as onboarding and owner choices.
 * Giving the link was the owner's word; an admin who said it is a private test gets a private brief. Throws nothing: a brief that
 * cannot be made is said plainly in the chat.
 */
export function saveCompanyBrief(s: WorkspaceState, read0: CompanyRead0, answers: CompanyAnswers, ctx?: TurnContext): WorkspaceState {
  const bot = (t: string) => (s = pushMsg(s, { kind: "bot", text: t }));
  const factsRaw = (read0.facts ?? {}) as { name?: string; siteName?: string; kind?: string; address?: string; phone?: string; email?: string };
  const snap = read0.snap as unknown as { emails?: string[] };
  const userTexts = s.msgs.filter((m) => m.kind === "user").map((m) => (m as { text: string }).text);
  const privateTest = Boolean(ctx?.isAdmin) && userTexts.some((t) => saidPrivateTest(t, t));
  const consent: Consent = privateTest
    ? { privateTest: true, by: ctx?.userEmail || "builder admin" }
    : { ownerConfirmed: true, confirmedBy: ctx?.userEmail || "signed-in owner", quote: (read0.linkMessage ?? read0.url).slice(0, 400) };
  try {
    const given = {
      vertical: answers.vertical ?? factsRaw.kind ?? "small company",
      ...(answers.serves ? { serves: answers.serves } : {}),
      ...(answers.visitor_goal ? { visitor_goal: answers.visitor_goal } : {}),
      ...(answers.booking_url ? { booking_url: answers.booking_url } : {}),
      ...(answers.contact_form ? { contact_form: true } : {}),
      ...(answers.buttons?.length ? { buttons: answers.buttons } : {}),
      ...(answers.tone ? { tone: answers.tone, tone_assumed: false } : {}),
      ...(answers.brand_color ? { brand_color: answers.brand_color } : {}),
      ...(answers.visual ? { visual: answers.visual } : {}),
      ...(answers.icons ? { icons: answers.icons } : {}),
      ...(answers.inspiration ? { inspiration: answers.inspiration } : {}),
    };
    const { siteName: _siteName, ...readerFacts } = factsRaw;
    // An email the owner typed in an answer comes first, so it is the contact email and the main button can use it.
    const readSnap = answers.contact_email ? { ...(read0.snap as object), emails: [answers.contact_email, ...(snap.emails ?? [])] } : read0.snap;
    let { brief } = importToCompanyBrief(readSnap as never, consent, given, readerFacts);
    // Pictures the owner said yes to: marked for use, each with the file the build finds it at, where it was on the old site.
    if (answers.pictures === "all") brief = { ...brief, content: useSitePictures(brief.content) };
    // The direction code chose, and the owner's own words, as owner choices on top of the base look.
    const direction = answers.direction ?? chooseDirection({ visual: answers.visual, tone: answers.tone, vertical: answers.vertical }).direction;
    const choices = [...brief.look.owner_choices];
    if (answers.visual && !answers.keptSiteLook) choices.push({ part: "visual style", value: lookLine(answers), owner_words: answers.visual });
    if (answers.inspiration?.length) choices.push({ part: "looks admired", value: `cues only, never their words or layout: ${answers.inspiration.join(", ")}`, owner_words: answers.inspiration.join(", ") });
    if (answers.changes) choices.push({ part: "what to do differently", value: answers.changes, owner_words: answers.changes });
    if (answers.goal_words) choices.push({ part: "first step for visitors", value: goalLine(answers), owner_words: answers.goal_words });
    if (answers.pictures === "all") choices.push({ part: "pictures", value: "use the pictures from the current site (content.images with use: true), each on the page in its place and near the heading its note names", owner_words: "A yes to Scout's pictures question" });
    if (answers.keptSiteLook) choices.push({ part: "kept from the current site", value: lookLine(answers), owner_words: answers.visual ?? "Sounds good (Scout proposed keeping the current look)" });
    const v = validateCompanyBrief({ ...brief, look: { ...brief.look, direction, owner_choices: choices, ...(answers.fonts && Object.keys(answers.fonts).length ? { fonts: answers.fonts } : {}) } });
    if (!v.ok) throw new Error(v.error);
    brief = v.brief;
    s = { ...s, phase: "summary", company: { ...read0, step: undefined, answers }, site: { brief: brief as unknown as Record<string, unknown> } };
    bot(privateTest
      ? `Saved as a private test: ${brief.content.name}. It will be built behind a login and never published. Press Build my site when you're ready.`
      : `Saved. The brief for ${brief.content.name} is ready, with your words from your website and the look we agreed: ${lookLine(answers)}. You can read it next to this chat. Press Build my site when you're ready.`);
    return s;
  } catch (e) {
    bot(`I could not make the brief: ${e instanceof Error ? e.message : "something went wrong"}`);
    return s;
  }
}

/** ask: the model that words answers to the owner's questions mid-interview; without it, Scout says why the question is asked. */
export function makeCompanyInterviewer(read: ReadCompanyWebsite, ask?: { complete: Complete; model: string }): Interviewer {
  return {
    model: "company-reader",
    async turn(prev, raw, ctx) {
      const text = raw.trim();
      if (!text) return { state: prev };
      let s: WorkspaceState = pushMsg(prev, { kind: "user", text });
      const bot = (t: string) => (s = pushMsg(s, { kind: "bot", text: t }));
      const none = { model: "company-reader", inputTokens: 0, outputTokens: 0, costUsd: 0 };

      if (prev.site?.brief) {
        if (prev.site.build) { bot("Your site is built. To change something, use the change box next to the chat."); return { state: s, usage: none }; }
        // Saved, not built yet: a change to the look (fonts, a color, icons, or the style in words) goes straight into the brief.
        const changed = lookChange(prev.site.brief, text, prev.company?.answers ?? {});
        if (changed) {
          s = { ...s, site: { ...prev.site, brief: changed.brief as unknown as Record<string, unknown> }, ...(prev.company ? { company: { ...prev.company, answers: changed.answers } } : {}) };
          const said = `Look: ${lookLine(changed.answers)}.${changed.answers.fontNotes?.length ? ` ${changed.answers.fontNotes.map((n) => n[0].toUpperCase() + n.slice(1)).join(". ")}.` : ""}`;
          const q = "Your brief is updated. Anything else about the look? Otherwise press Build my site when you're ready.";
          s = pushMsg(s, { kind: "bot", text: `${said}\n\n${q}`, understood: said, question: q });
          return { state: s, usage: none };
        }
        bot("Your brief is saved. Until you build, I can still change the look: name fonts, a color code, an icon style, or describe the style. Press Build my site when you're ready. To use a different website, start a new project.");
        return { state: s, usage: none };
      }

      const link = linkIn(text);
      // A link reads the company's site only before the questions start. Once they have, every link is an answer: a site the
      // owner admires ("ideo.com"), or a detail ("we are like basecamp.com"), never a new site to read. A different company
      // site is a new project. (A short answer with a link used to start a new read and lose the interview.)
      const sameSite = link && prev.company?.snap && host(link) === host(prev.company.url);
      if (link && !sameSite && !prev.company?.step) {
        const reads = prev.company?.reads ?? 0;
        if (reads >= MAX_READS) { bot("This project has read as many websites as it can. Start a new project to try another one."); return { state: s, usage: none }; }
        try {
          const r = await read(link);
          const preview = importToCompanyBrief(r.snap, { privateTest: true, by: "preview" }, { vertical: r.facts.kind || "small company" }, r.facts);
          const color = colorIn(text);
          const c = preview.brief.content;
          s = { ...s, company: { url: link, snap: r.snap as unknown as Record<string, unknown>, facts: { ...r.facts, siteName: c.name }, reads: reads + 1, linkMessage: text, step: "about", answers: color ? { brand_color: color } : {} } };
          bot(`${foundText(preview.brief, r.snap.pages.length)}\n\n${question("about", { name: c.name, kind: r.facts.kind, email: c.contact.email, phone: c.contact.phone })}`);
          return { state: { ...s, phase: "intake" }, usage: { model: "company-reader", inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: r.costUsd } };
        } catch (e) {
          s = { ...s, company: { url: link, snap: prev.company?.snap, facts: prev.company?.facts, reads: reads + 1, linkMessage: prev.company?.linkMessage, step: prev.company?.step, answers: prev.company?.answers } };
          bot(`${e instanceof Error && e.message ? e.message : "I could not read that website."} You can try the address again, or another page of the site.`);
          return { state: s, usage: none };
        }
      }

      const read0 = prev.company?.snap ? prev.company : null;
      if (!read0) {
        // The first reply welcomes the owner (by name when they gave it) before asking; a later one is the short reminder.
        const first = !prev.msgs.some((m) => m.kind === "user");
        bot(NO.test(text) && !first ? COMPANY_NO_SITE : first ? companyWelcome(companyNameIn(text)) : COMPANY_ASK_LINK);
        return { state: s, usage: none };
      }

      const facts = factsFor(read0);
      const step = read0.step ?? "about";
      const prior = read0.answers ?? {};
      // At the review, naming a part asks that question again; once answered, the review comes back.
      if (step === "review") {
        const part = takesSuggestion(text) ? null : partNamed(text);
        if (part) {
          s = { ...s, company: { ...read0, step: part, answers: { ...prior, revisit: true } } };
          bot(question(part, facts, prior));
          return { state: s, usage: none };
        }
      }
      // A question back is answered first, and the same question is asked again: never taken as the answer, never skipped. With
      // the model, it also says when the message answers the question too; without it, only a plain what/why/how question waits.
      if (isAside(text) && (ask || /^(what|why|how|which|who|where|when)\b.*\?\s*$/i.test(text.trim()))) {
        const asked = question(step, facts, prior);
        const r = ask ? await answerAside(ask.complete, { siteName: facts.name, step, asked, facts: factsLines(facts, prior) }, text) : { aside: null, usage: null };
        const usage = r.usage ? { model: ask!.model, ...r.usage } : none;
        if (!r.aside?.alsoAnswer) {
          const reply = r.aside?.reply ?? fallbackAside(step);
          s = pushMsg(s, { kind: "bot", text: `${reply}\n\n${asked}`, question: asked });
          return { state: s, usage };
        }
        bot(r.aside.reply);
      }
      const parsed = parseAnswer(step, text, facts, prior);
      if (!parsed.ok) { bot(parsed.again); return { state: s, usage: none }; }
      const answers: CompanyAnswers = { ...prior, ...parsed.set };
      // Booking a call, with no link yet: say what was understood, then ask for the link once.
      if (step === "goal" && parsed.askLink) {
        s = { ...s, company: { ...read0, step: "goalLink", answers } };
        const said = understoodFrom(step, text, parsed.set, answers, facts);
        const q = question("goalLink", facts, answers);
        s = pushMsg(s, said ? { kind: "bot", text: `${said}\n\n${q}`, understood: said, question: q } : { kind: "bot", text: q });
        return { state: s, usage: none };
      }
      // Scout proposed a look (no preference given): ask if it sounds good before moving on.
      if (step === "visual" && parsed.propose) {
        s = { ...s, company: { ...read0, step: "visualConfirm", answers } };
        bot(question("visualConfirm", facts, answers));
        return { state: s, usage: none };
      }
      const after = step === "visualConfirm" ? "visual" : step === "goalLink" ? "goal" : step;
      const next: CompanyStep | undefined = answers.revisit && step !== "review" ? "review" : stepAfter(after, facts);
      if (next) {
        const { revisit: _revisit, ...kept } = answers;
        const nextAnswers = next === "review" ? kept : answers;
        s = { ...s, company: { ...read0, step: next, answers: nextAnswers } };
        // What code took from the answer, drawn as "What I understood" above the next question, so a misreading is caught at once.
        const said = understoodFrom(step, text, parsed.set, nextAnswers, facts);
        const q = question(next, facts, nextAnswers);
        s = pushMsg(s, said ? { kind: "bot", text: `${said}\n\n${q}`, understood: said, question: q } : { kind: "bot", text: q });
        // A way to get in touch Scout cannot make yet goes to the team as a request (the route files it).
        const asked = step === "goal" && parsed.set.goal_notes?.some((n) => n.includes("passed them to the Appnomics team"));
        return { state: s, usage: none, ...(asked ? { requests: [{ missing: "a way for visitors to get in touch", words: text.slice(0, 400) }] } : {}) };
      }

      // All asked: make the brief.
      return { state: saveCompanyBrief(s, read0, answers, ctx), usage: none };
    },
  };
}
