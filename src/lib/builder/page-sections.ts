import * as cheerio from "cheerio";
import { safeFetchHtml, type FetchDeps } from "./safe-fetch";

/**
 * The sections of a built page as the owner sees them, top to bottom, for Scout's change planner: each section's heading, what
 * kind of block it is, its id, and whether it sits on the accent color or a grey band. Read from the live page, so a request
 * that names a section ("the Fast-track MVP section") is matched to that section and not to a guess.
 *
 * Code reads; nothing here is written by a model. A page that cannot be read gives an empty list, and the planner then uses
 * the brief's headings (or the owner's words alone), never a made-up page.
 */

const BLOCK_WORDS: Record<string, string> = {
  intro: "the opening (hero)", offerings: "services", story: "a section", partners: "partners", team: "team",
  careers: "careers", contact: "contact", proof: "results and clients",
};
const MAX_SECTIONS = 30;

const clean = (t: string) => t.replace(/\s+/g, " ").trim();

/** The page's top-level sections, in order, as plain lines. */
export function pageSections(html: string): string[] {
  const $ = cheerio.load(html);
  const out: string[] = [];
  const top = $("section").filter((_, el) => $(el).parents("section").length === 0);
  top.each((i, el) => {
    if (out.length >= MAX_SECTIONS) return;
    const s = $(el);
    const heading = clean(s.find("h1,h2,h3").first().text()).slice(0, 120);
    const block = s.attr("data-block");
    const id = s.attr("id");
    const cls = ` ${s.attr("class") ?? ""} `;
    const look = /\s(bg-accent|on-accent)\s/.test(cls) ? "on the accent color" : /\sbg-band\s/.test(cls) ? "on a light grey band" : "";
    const what = s.attr("data-closing") === "true" ? "the closing call to action" : block ? BLOCK_WORDS[block] ?? block : "";
    const facts = [what, id ? `id #${id}` : "", look].filter(Boolean).join(", ");
    out.push(`${i + 1}. ${heading ? `"${heading}"` : "(no heading)"}${facts ? ` (${facts})` : ""}`);
  });
  // A page with no sections (a login page in front of a private site) says nothing about the site.
  if (!out.length) return [];
  if ($("footer").length) out.push(`${out.length + 1}. the footer`);
  return out;
}

/** Reads the live home page and returns its sections; an empty list when it cannot be read in a few seconds (a private site behind a login, a slow host). */
export async function readPageSections(url: string, deps: FetchDeps = {}, timeoutMs = 6000): Promise<string[]> {
  const fetchImpl: typeof fetch = (input, init) => (deps.fetchImpl ?? fetch)(input, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  try {
    const { html } = await Promise.race([
      safeFetchHtml(url, { ...deps, fetchImpl }),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("slow")), timeoutMs + 500)),
    ]);
    return pageSections(html);
  } catch {
    return [];
  }
}
