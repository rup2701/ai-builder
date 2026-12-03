import { importToCompanyBrief, type Consent } from "@/lib/builder/import-to-company-brief";
import type { ReadCompanyWebsite } from "@/lib/builder/read-website";
import type { CompanyBriefT } from "@/lib/builder/company-brief";
import { pushMsg } from "@/lib/workspace/state";
import type { WorkspaceState } from "@/lib/workspace/types";
import type { Interviewer } from "./interviewer";
import { ownerSaidYes, saidPrivateTest } from "./local-interviewer";

/**
 * The company flow (company pack v1): no interview. The owner gives the address of their website, the reader reads it, the owner
 * sees what was found and what was not, and says the site is theirs. Only then does code make the brief (importToCompanyBrief).
 * Every message here is fixed text filled with facts from the reading: no model writes anything, so nothing can be invented.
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

export const CONFIRM_QUESTION = "Is this your company's website, and are you happy for us to use its words for the new site? If you have a brand color, add it as a code, like #483d8b.";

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
      // The site already read, named again in an answer ("yes, example.com is ours"), is an answer, not a new address.
      const sameSite = link && prev.company?.snap && host(link) === host(prev.company.url);
      if (link && !sameSite) {
        const reads = prev.company?.reads ?? 0;
        if (reads >= MAX_READS) { bot("This project has read as many websites as it can. Start a new project to try another one."); return { state: s, usage: none }; }
        try {
          const r = await read(link);
          const preview = importToCompanyBrief(r.snap, { privateTest: true, by: "preview" }, { vertical: r.facts.kind || "small company" }, r.facts);
          s = { ...s, company: { url: link, snap: r.snap as unknown as Record<string, unknown>, facts: r.facts, reads: reads + 1 } };
          bot(`${foundText(preview.brief, r.snap.pages.length)}\n\n${CONFIRM_QUESTION}`);
          return { state: { ...s, phase: "intake" }, usage: { model: "company-reader", inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: r.costUsd } };
        } catch (e) {
          s = { ...s, company: { url: link, snap: prev.company?.snap, facts: prev.company?.facts, reads: reads + 1 } };
          bot(`${e instanceof Error && e.message ? e.message : "I could not read that website."} You can try the address again, or another page of the site.`);
          return { state: s, usage: none };
        }
      }

      const read0 = prev.company?.snap ? prev.company : null;
      if (!read0) { bot(NO.test(text) ? COMPANY_NO_SITE : COMPANY_ASK_LINK); return { state: s, usage: none }; }

      let consent: Consent | null = null;
      if (ctx?.isAdmin && saidPrivateTest(text, text)) consent = { privateTest: true, by: ctx.userEmail || "builder admin" };
      else if (ownerSaidYes(text, text)) consent = { ownerConfirmed: true, confirmedBy: ctx?.userEmail || "signed-in owner", quote: text.slice(0, 400) };
      if (!consent) {
        bot(NO.test(text)
          ? "That's fine. I only build from a website when its owner says it can be used. If it is your company's site, just say yes. Otherwise you can paste another link."
          : CONFIRM_QUESTION);
        return { state: s, usage: none };
      }
      try {
        const userTexts = s.msgs.filter((m) => m.kind === "user").map((m) => (m as { text: string }).text);
        const color = [...userTexts].reverse().map(colorIn).find(Boolean) ?? null;
        const facts = (read0.facts ?? {}) as { name?: string; kind?: string; address?: string; phone?: string; email?: string };
        const { brief } = importToCompanyBrief(read0.snap as never, consent, { vertical: facts.kind || "small company", ...(color ? { brand_color: color } : {}) }, facts);
        s = { ...s, phase: "summary", site: { brief: brief as unknown as Record<string, unknown> } };
        bot("privateTest" in consent
          ? `Saved as a private test: ${brief.content.name}. It will be built behind a login and never published. Press Build my site when you're ready.`
          : `Thank you. Your brief is saved: ${brief.content.name}, in your own words from your website.${color ? ` Your brand color ${color} will be the main color.` : ""} You can read it next to this chat. Press Build my site when you're ready.`);
        return { state: s, usage: none };
      } catch (e) {
        bot(`I could not make the brief: ${e instanceof Error ? e.message : "something went wrong"}`);
        return { state: s, usage: none };
      }
    },
  };
}
