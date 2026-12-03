import assert from "node:assert/strict";
import { importToCompanyBrief } from "../src/lib/builder/import-to-company-brief";
import { companyAccent, companyTile, companyTileChecks, COMPANY_LOOK } from "../src/lib/builder/company-tile";
import { contrast } from "../src/lib/builder/design-tokens";

/** The company tile: drawn by code from the company brief, with the company's own words, checked on the finished page. */
let failed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, e); }
}

const home = { url: "https://studio.example/", text: ["## Welcome to", "## Studio Example", "We build first products for founders.", "20+ Products Shipped",
  "## Our Services", "### MVP Development", "From idea to first release.", "### Design and Research", "What to build, and why.",
  "## Packages designed for doers", "Pick the one that fits.", "### Basic", "A prototype in four weeks.", "### Pro", "A full release."].join("\n") };
const owner = { ownerConfirmed: true as const, confirmedBy: "owner@studio.example" };
const snap = { rootUrl: "https://studio.example/", pages: [home], emails: ["hi@studio.example"], phones: [], socials: [], images: [] };

await test("the tile shows the company's own words in the company look, and passes its checks", () => {
  const { brief } = importToCompanyBrief(snap, owner, { vertical: "software studio", brand_color: "#483d8b" });
  const { html, tokens } = companyTile(brief);
  for (const w of ["Studio Example", "We build first products for founders.", "20+ Products Shipped", "MVP Development", "From idea to first release.", "Packages designed for doers", "hi@studio.example"]) assert.ok(html.includes(w), w);
  assert.ok(html.includes("Indicative preview"), "says it is a preview");
  assert.equal(tokens.accent, "#483D8B");
  assert.equal(tokens.frame, COMPANY_LOOK.frame);
  assert.match(html, /--section:128px/, "8rem sections");
  const checks = companyTileChecks(html, brief, tokens);
  assert.ok(checks.ok, JSON.stringify(checks.checks));
});

await test("a word that is not the company's own fails the check", () => {
  const { brief } = importToCompanyBrief(snap, owner, { vertical: "software studio" });
  const { html, tokens } = companyTile(brief);
  const bad = html.replace("</main>", "<p>Trusted by 500 companies</p></main>");
  const c = companyTileChecks(bad, brief, tokens).checks.find((x) => x.id === 1)!;
  assert.equal(c.ok, false);
  assert.match(c.detail, /Trusted by 500 companies/);
});

await test("an owner color that is too light is darkened in its hue until text and buttons read; no color gives a marked default", () => {
  const light = companyAccent("#9fb6ff");
  assert.notEqual(light.accent, "#9FB6FF");
  assert.ok(contrast(light.accent, COMPANY_LOOK.paper) >= 4.5 && contrast(light.accent, "#FFFFFF") >= 4.5);
  assert.match(light.note ?? "", /darkened/);
  const none = companyAccent(null);
  assert.equal(none.accent, COMPANY_LOOK.defaultAccent);
  assert.match(none.note ?? "", /default accent/);
  assert.equal(companyAccent("#483d8b").note, null, "a readable owner color is used as given");
});

await test("the tile's look is the runner's look.json, synced: one source for the tile and the build", async () => {
  const { COMPANY_LOOK_JSON } = await import("../src/lib/builder/site-pack.generated");
  const v = JSON.parse(COMPANY_LOOK_JSON);
  assert.equal(COMPANY_LOOK.frame, v.frame.max);
  assert.equal(COMPANY_LOOK.sectionDesktop, v.section.desktop);
  assert.equal(COMPANY_LOOK.paper, v.colors.paper);
  assert.equal(COMPANY_LOOK.display, v.fonts.display);
  const { brief } = importToCompanyBrief(snap, owner, { vertical: "software studio" });
  const { html } = companyTile(brief);
  assert.ok(html.includes(`--frame:${v.frame.max}px`) && html.includes(`--section:${v.section.desktop}px`) && html.includes(`--paper:${v.colors.paper}`), "the page's tokens are look.json's values");
});

await test("the tile draws the brief's direction: Precise sets Inter and Space Grotesk and a confident accent block; Ledger lines figures up", () => {
  const { brief } = importToCompanyBrief(snap, owner, { vertical: "software studio", brand_color: "#483d8b" });
  const precise = companyTile({ ...brief, look: { ...brief.look, direction: "Precise" } });
  assert.equal(precise.tokens.display, "Inter");
  assert.equal(precise.tokens.labels, "Space Grotesk");
  assert.ok(precise.html.includes('class="stats block-accent"'), "the stats sit on one accent block");
  assert.ok(precise.html.includes("family=Space+Grotesk"), "loads Space Grotesk");
  assert.ok(companyTileChecks(precise.html, { ...brief, look: { ...brief.look, direction: "Precise" } }, precise.tokens).ok);
  const ledger = companyTile({ ...brief, look: { ...brief.look, direction: "Ledger" } });
  assert.ok(ledger.html.includes("font-variant-numeric:tabular-nums"));
  assert.ok(!ledger.html.includes('class="stats block-accent"'), "Ledger keeps the accent sparing");
  const editorial = companyTile(brief);
  assert.equal(editorial.tokens.display, "Fraunces");
});

await test("fonts kept from the site sit on top of the direction, and Satoshi loads from Fontshare", () => {
  const { brief } = importToCompanyBrief(snap, owner, { vertical: "software studio", brand_color: "#126fff" });
  const b = { ...brief, look: { ...brief.look, direction: "Precise" as const, fonts: { display: "Satoshi" as const, headings: "Satoshi" as const, body: "Inter" as const, labels: "Space Grotesk" as const } } };
  const { html, tokens } = companyTile(b);
  assert.equal(tokens.display, "Satoshi");
  assert.ok(html.includes("api.fontshare.com/v2/css?f[]=satoshi@400,500,700"), "Satoshi from Fontshare");
  assert.ok(html.includes("family=Inter") && html.includes("family=Space+Grotesk"), "the rest from Google Fonts");
  assert.ok(companyTileChecks(html, b, tokens).ok);
});

if (failed) { console.log(`${failed} failed`); process.exit(1); }
