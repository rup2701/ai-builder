import { anthropicComplete } from "@/lib/agents/anthropic";
import { crawlSite, type SiteSnapshot } from "./site-extract";
import { mapSnapshot, type ImportResult } from "./site-import";

/** What reading a website gives back, and what the reading cost. */
export type ReadOutcome = { result: ImportResult; costUsd: number; inputTokens: number; outputTokens: number };
export type ReadWebsite = (url: string) => Promise<ReadOutcome>;

/** What reading a company's website gives back: the pages as text (for the company mapper) and the reader's facts (name, kind, contact). */
export type CompanyRead = {
  snap: CompanySnap;
  facts: { name?: string; kind?: string; address?: string; phone?: string; email?: string };
  costUsd: number; inputTokens: number; outputTokens: number;
};
export type ReadCompanyWebsite = (url: string) => Promise<CompanyRead>;
export type CompanySnap = Pick<SiteSnapshot, "rootUrl" | "pages" | "emails" | "phones" | "socials" | "images" | "brand" | "contactForm">;

/**
 * What the interview keeps of a read: each page's words and the shapes of its sections (card rows, accordions), the contact form,
 * and the brand. The mapper reads the shapes and the form from here, so nothing it needs may be left out (Dec 4: shapes and the form
 * were read but dropped here, so no build got them).
 */
export function companySnap(snap: SiteSnapshot): CompanySnap {
  return {
    rootUrl: snap.rootUrl,
    pages: snap.pages.map((p) => ({ url: p.url, title: p.title, text: p.text, ...(p.shapes?.length ? { shapes: p.shapes } : {}) })),
    emails: snap.emails, phones: snap.phones, socials: snap.socials, images: snap.images, brand: snap.brand ?? null,
    ...(snap.contactForm ? { contactForm: snap.contactForm } : {}),
  };
}

/**
 * The reader for a company: the same crawl as every other pack, and the same model step for the business facts. The company mapper
 * (import-to-company-brief.ts) then cuts the pages at their own headings, by code. Pictures are kept as addresses only.
 */
export const readCompanySite: ReadCompanyWebsite = async (url) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("Reading websites is not switched on yet.");
  const snap = await crawlSite(url);
  const model = process.env.ANTHROPIC_IMPORT_MODEL || "claude-haiku-5-5";
  const { result, usage } = await mapSnapshot(anthropicComplete({ apiKey, model, timeoutMs: 40_000, maxTokens: 2000 }), snap, anthropicComplete({ apiKey, model, timeoutMs: 50_000, maxTokens: 8000 }), "catalog");
  return {
    // The brand (the site's own fonts and colors) comes along, so the interview can offer to keep it.
    snap: companySnap(snap),
    facts: { name: result.name, kind: result.kind, address: result.address, phone: result.phone, email: result.email },
    costUsd: usage?.costUsd ?? 0, inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0,
  };
};

/**
 * The reader for a restaurant: fetches the owner's own pages and copies out what they say (menu, hours, pictures with their own captions).
 * Same reading the admin import route does, kept here so the interview can call it. Errors from fetching (ImportError) pass through with their plain message.
 */
export const readRestaurantSite: ReadWebsite = async (url) => {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("Reading websites is not switched on yet.");
  const snap = await crawlSite(url);
  const model = process.env.ANTHROPIC_IMPORT_MODEL || "claude-haiku-5-5";
  const { result, usage } = await mapSnapshot(
    anthropicComplete({ apiKey, model, timeoutMs: 40_000, maxTokens: 2000 }),
    snap,
    anthropicComplete({ apiKey, model, timeoutMs: 50_000, maxTokens: 8000 }),
    "menu",
  );
  return { result, costUsd: usage?.costUsd ?? 0, inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 };
};
