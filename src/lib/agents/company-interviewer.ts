import { importToCompanyBrief, type Consent } from "@/lib/builder/import-to-company-brief";
import type { ReadCompanyWebsite } from "@/lib/builder/read-website";
import { validateCompanyBrief, type CompanyBriefT } from "@/lib/builder/company-brief";
import { pushMsg } from "@/lib/workspace/state";
import type { CompanyAnswers, CompanyStep, WorkspaceState } from "@/lib/workspace/types";
import type { Interviewer } from "./interviewer";
import { saidPrivateTest } from "./local-interviewer";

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

export const STEPS: CompanyStep[] = ["about", "serves", "goal", "feel", "changes"];
const SKIP = /^(skip|no|none|nothing|nope|pass|not really|no thanks|n\/a|-)[\s.!]*$/i;
const YESISH = /^(yes|yeah|yep|yup|correct|right|that'?s right|exactly|sure|ok|okay)\b/i;
const wordCount = (t: string) => t.split(/\s+/).filter(Boolean).length;
/** Not an answer: a pause, a shrug or a question back. Asked again in one plain line, and nothing moves on. */
const FILLER = /^(h+m+|u+m+|uh+|maybe( later)?|later|idk|i don'?t know|not sure|dunno|what\??|why\??|\?+)[\s.!?]*$/i;
const unquote = (t: string) => t.trim().replace(/^["'“‘]+|["'”’]+$/g, "").replace(/[\s.]+$/, "").trim();

type Facts = { name: string; kind?: string; email?: string | null; phone?: string | null };
const suggestedGoal = (f: Facts): "email" | "call" | "visit" => (f.email ? "email" : f.phone ? "call" : "visit");
const GOAL_WORDS = { email: "email you", call: "call you", visit: "visit you" } as const;

/** The question for a step, filled with what the read found. */
export function question(step: CompanyStep, f: Facts): string {
  switch (step) {
    case "about":
      return f.kind
        ? `A few quick questions, so the new site fits ${f.name}.\n\nFirst, what does ${f.name} do, in a sentence? From your site it looks like: ${f.kind}. Say yes if that's right, or put it your own way. This steers the design; it won't be shown as text on your site.`
        : `A few quick questions, so the new site fits ${f.name}.\n\nFirst, what does ${f.name} do, in a sentence? For example: "We build the first version of software products for startup founders." This steers the design; it won't be shown as text on your site.`;
    case "serves":
      return "Who are your customers? List a few, for example: first-time founders, healthcare startups, clinics. Or say skip.";
    case "goal": {
      const g = suggestedGoal(f);
      const has = f.email ? "an email address" : f.phone ? "a phone number" : "no email or phone";
      return `What should a visitor do first: email you, call you, or visit you? Your site gives ${has}, so I'd suggest they ${GOAL_WORDS[g]}. Reply email, call or visit, or yes for ${g}.`;
    }
    case "feel":
      return "How should the new site feel, in a few words? For example: professional and approachable, bold and modern, or calm and warm. If you have a brand color, add its code too, like #483d8b. Or say skip.";
    case "changes":
      return "Last one: anything you'd like done differently from your current site? For example: \"add a light mode\", \"make it feel less corporate\", or \"put our case studies first\". Or say no.";
  }
}

/** Code reads the answer to a step: what to keep, or one plain line asking again. */
export function parseAnswer(step: CompanyStep, raw: string, f: Facts): { ok: true; set: Partial<CompanyAnswers> } | { ok: false; again: string } {
  const text = raw.trim();
  if (FILLER.test(text)) return { ok: false, again: step === "serves" ? "List a few kinds of customers, separated by commas, or say skip." : step === "goal" ? "Reply email, call or visit." : step === "about" ? `Please say in a sentence what ${f.name} does. It only steers the design.` : step === "feel" ? "A few words for how the site should feel, or say skip." : "Tell me what you'd like done differently, or say no." };
  switch (step) {
    case "about": {
      if (YESISH.test(text) && f.kind && wordCount(text) <= 4) return { ok: true, set: { vertical: f.kind } };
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
      const pick = /e-?mail|\bmail\b|\bwrite\b/i.test(text) ? "email" : /\bcall|phone|\bring\b/i.test(text) ? "call" : /visit|in person|come (in|by|over)|walk in/i.test(text) ? "visit" : YESISH.test(text) ? suggestedGoal(f) : null;
      if (!pick) return { ok: false, again: "Reply email, call or visit." };
      if (pick === "email" && !f.email) return { ok: false, again: "Your site has no email address yet, so visitors can't email you. Reply call or visit, or add your email to your site first." };
      return { ok: true, set: { visitor_goal: pick } };
    }
    case "feel": {
      const color = colorIn(text) ?? undefined;
      const tone = unquote(text.replace(/#[0-9a-f]{6}\b/gi, "").replace(/\b(our |the |my )?(brand )?colou?r( code)?( is)?\b:?/gi, "").replace(/\s*[,;]\s*$/, ""));
      if (SKIP.test(text) || (!tone && !color)) return { ok: true, set: {} };
      if (tone && tone.length > 80) return { ok: false, again: "A few words, please, like \"calm and warm\" or \"bold and modern\"." };
      return { ok: true, set: { ...(tone && tone.length >= 2 && !SKIP.test(tone) ? { tone } : {}), ...(color ? { brand_color: color } : {}) } };
    }
    case "changes": {
      if (SKIP.test(text)) return { ok: true, set: {} };
      return { ok: true, set: { changes: text.slice(0, 400) } };
    }
  }
}

/** What the brief now says, in one short message, so the owner sees what was understood before building. */
function savedText(b: CompanyBriefT, a: CompanyAnswers): string {
  const o = b.onboarding;
  const lines = [`Thank you. Your brief is saved: ${b.content.name}, in your own words from your website.`, "", `- What you do: ${o.vertical}`];
  if (o.serves.length) lines.push(`- Your customers: ${list(o.serves)}`);
  lines.push(`- Visitors will be invited to ${GOAL_WORDS[o.visitor_goal]}`);
  lines.push(`- The site should feel ${o.tone}${o.tone_assumed ? " (my default; say if you want something else)" : ""}`);
  if (o.brand_color) lines.push(`- Main color: ${o.brand_color}`);
  if (a.changes) lines.push(`- Done differently, as you asked: ${a.changes}`);
  lines.push("", "You can read it next to this chat. Press Build my site when you're ready.");
  return lines.join("\n");
}

export function makeCompanyInterviewer(read: ReadCompanyWebsite): Interviewer {
  return {
    model: "company-reader",
    async turn(prev, raw, ctx) {
      const text = raw.trim();
      if (!text) return { state: prev };
      let s: WorkspaceState = pushMsg(prev, { kind: "user", text });
      const bot = (t: string) => (s = pushMsg(s, { kind: "bot", text: t }));
      const none = { model: "company-reader", inputTokens: 0, outputTokens: 0, costUsd: 0 };

      if (prev.site?.brief) {
        bot(prev.site.build
          ? "Your site is built. To change something, use the change box next to the chat."
          : "Your brief is saved. Press Build my site when you're ready. To use a different website, start a new project.");
        return { state: s, usage: none };
      }

      const link = linkIn(text);
      // The site already read, named again in an answer, is an answer, not a new address. During the questions, only a message
      // that is mostly a link starts a new read, so "we are like basecamp.com" is an answer, not a request to read Basecamp.
      const sameSite = link && prev.company?.snap && host(link) === host(prev.company.url);
      const mostlyLink = wordCount(text) <= 6;
      if (link && !sameSite && (!prev.company?.step || mostlyLink)) {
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
      if (!read0) { bot(NO.test(text) ? COMPANY_NO_SITE : COMPANY_ASK_LINK); return { state: s, usage: none }; }

      const factsRaw = (read0.facts ?? {}) as { name?: string; siteName?: string; kind?: string; address?: string; phone?: string; email?: string };
      const snap = read0.snap as unknown as { emails?: string[]; phones?: string[] };
      const facts: Facts = { name: factsRaw.siteName || factsRaw.name || host(read0.url), kind: factsRaw.kind, email: snap.emails?.[0] ?? factsRaw.email ?? null, phone: snap.phones?.[0] ?? factsRaw.phone ?? null };
      const step = read0.step ?? "about";
      const parsed = parseAnswer(step, text, facts);
      if (!parsed.ok) { bot(parsed.again); return { state: s, usage: none }; }
      const answers: CompanyAnswers = { ...(read0.answers ?? {}), ...parsed.set };
      const next = STEPS[STEPS.indexOf(step) + 1];
      if (next) {
        s = { ...s, company: { ...read0, step: next, answers } };
        bot(question(next, facts));
        return { state: s, usage: none };
      }

      // All asked: make the brief. Giving the link was the owner's word; an admin who said it is a private test gets a private brief.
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
          ...(answers.tone ? { tone: answers.tone, tone_assumed: false } : {}),
          ...(answers.brand_color ? { brand_color: answers.brand_color } : {}),
        };
        const { siteName: _siteName, ...readerFacts } = factsRaw;
        let { brief } = importToCompanyBrief(read0.snap as never, consent, given, readerFacts);
        if (answers.changes) {
          brief = { ...brief, look: { ...brief.look, owner_choices: [...brief.look.owner_choices, { part: "what to do differently", value: answers.changes, owner_words: answers.changes }] } };
          const v = validateCompanyBrief(brief);
          if (!v.ok) throw new Error(v.error);
          brief = v.brief;
        }
        s = { ...s, phase: "summary", company: { ...read0, step: undefined, answers }, site: { brief: brief as unknown as Record<string, unknown> } };
        bot(privateTest
          ? `Saved as a private test: ${brief.content.name}. It will be built behind a login and never published. Press Build my site when you're ready.`
          : savedText(brief, answers));
        return { state: s, usage: none };
      } catch (e) {
        bot(`I could not make the brief: ${e instanceof Error ? e.message : "something went wrong"}`);
        return { state: s, usage: none };
      }
    },
  };
}
