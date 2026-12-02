// Makes a company brief from a company's website, by hand (the company pack, before the Builder flow is switched on).
// Reads the site with the website reader, maps it with the company mapper, adds the onboarding inputs, checks the brief and
// saves it where the runner reads briefs. Prints counts and lists, never the site's long text. Saves nothing to the database.
//
//   node --env-file=.env --import tsx scripts/import-company.mts --url https://example.com \
//     --onboarding <onboarding.json> --owner-confirmed "<who confirmed>" --out ../appnomics-runner/briefs/company-<name>.json
//   --private-test "<who>" instead of --owner-confirmed for a site whose owner has not been asked (the brief is marked private).
//   --no-model skips the reader's model step (the structure comes from code either way; the model only adds the business kind).
import { readFile, writeFile } from "node:fs/promises";
import { anthropicComplete } from "../src/lib/agents/anthropic";
import { crawlSite } from "../src/lib/builder/site-extract";
import { mapSnapshot } from "../src/lib/builder/site-import";
import { importToCompanyBrief, type Consent } from "../src/lib/builder/import-to-company-brief";

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : undefined; };
const url = arg("url");
const out = arg("out");
const owner = arg("owner-confirmed");
const test = arg("private-test");
if (!url || !out || (!owner && !test)) {
  console.error("Usage: scripts/import-company.mts --url <https://...> --out <file.json> (--owner-confirmed <who> | --private-test <who>) [--onboarding <file.json>] [--no-model]");
  process.exit(1);
}
if (!/\/briefs\/company-[\w.-]+\.json$/.test(out)) throw new Error("Save company briefs as briefs/company-<name>.json in the runner, which git ignores.");

const onboarding = arg("onboarding") ? JSON.parse(await readFile(arg("onboarding")!, "utf8")) : {};
const consent: Consent = owner ? { ownerConfirmed: true, confirmedBy: owner } : { privateTest: true, by: test! };

const started = Date.now();
const snap = await crawlSite(url);
let result: Awaited<ReturnType<typeof mapSnapshot>>["result"] | undefined;
let cost = 0;
if (!process.argv.includes("--no-model")) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set (use --env-file=.env, or --no-model).");
  const model = process.env.ANTHROPIC_IMPORT_MODEL || "claude-haiku-5-5";
  const mapped = await mapSnapshot(anthropicComplete({ apiKey, model, timeoutMs: 40_000, maxTokens: 2000 }), snap, anthropicComplete({ apiKey, model, timeoutMs: 50_000, maxTokens: 8000 }), "catalog");
  result = mapped.result;
  cost = mapped.usage?.costUsd ?? 0;
}
const { brief, notFound } = importToCompanyBrief(snap, consent, onboarding, result);
await writeFile(out, JSON.stringify(brief, null, 2) + "\n");

const c = brief.content;
console.log(JSON.stringify({
  saved: out,
  pagesRead: snap.pages.map((p) => new URL(p.url).pathname),
  name: c.name,
  counts: { offerings: c.offerings.items.length, sections: c.sections.length, people: c.team.people.length, partners: c.partners.items.length, contactSections: c.contact.sections.length, hours: c.contact.hours.length },
  blocksOff: brief.blocks.off,
  fixes: brief.fixes.map((f) => `${f.where}: ${f.why}`),
  dropped: brief.dropped,
  notFound,
  noticed: brief.noticed,
  readerCostUsd: Math.round(cost * 10000) / 10000,
  seconds: Math.round((Date.now() - started) / 100) / 10,
}, null, 2));
