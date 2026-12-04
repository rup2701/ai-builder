import assert from "node:assert/strict";
import { planChange, sectionsOf } from "../src/lib/agents/change-planner";
const ctx = { siteName: "Ledgerline", sections: sectionsOf({ blocks: [{ type: "hero" }, { type: "steps" }] }) };
assert.equal(ctx.sections.length, 2);
const u = { inputTokens: 1, outputTokens: 1, costUsd: 0 };
const good = await planChange(async () => ({ input: { title: "Tighter code and lighter step numbers", changes: ["Code lines closer together (line height 1.2)", "Step number circles light gray, dark text"], instruction: "In How it works, set the JSON line-height to 1.2. Make the step circles light gray with dark text, contrast at least 4.5 to 1." }, usage: u }), "x", ctx);
assert.equal(good.plan?.changes?.length, 2);
const bad = await planChange(async () => ({ input: { title: "t" }, usage: u }), "x", ctx);
assert.equal(bad.plan, null);
const err = await planChange(async () => { throw new Error("down"); }, "x", ctx);
assert.equal(err.plan, null); assert.equal(err.usage, null);
const dec = await planChange(async () => ({ input: { decline: "Sign-in cannot be changed here." }, usage: u }), "x", ctx);
assert.equal(dec.plan?.decline, "Sign-in cannot be changed here.");
assert.equal(dec.plan?.missing, undefined, "a decline with no missing feature files nothing");
// Something the Builder cannot do yet: the planner names it, so the route files a request and tells the owner.
const gap = await planChange(async (req) => { assert.match(req.system, /set "missing" to the feature in a few words/); return { input: { decline: "Member sign-in needs to be built; it is not something I can change on the page yet.", missing: "member sign-in" }, usage: u }; }, "x", ctx);
assert.deepEqual(gap.plan, { decline: "Member sign-in needs to be built; it is not something I can change on the page yet.", missing: "member sign-in" });
console.log("change-planner ok");
const sm = await planChange(async () => ({ input: { title: "New headline text", changes: ["Hero headline now reads Stop writing parsers"], instruction: "Change the hero headline text to Stop writing parsers.", size: "small" }, usage: u }), "x", ctx);
assert.equal(sm.plan?.size, "small");
const noSize = await planChange(async () => ({ input: { title: "New headline text", changes: ["Hero headline now reads Stop writing parsers"], instruction: "Change the hero headline text to Stop writing parsers." }, usage: u }), "x", ctx);
assert.equal(noSize.plan?.size, undefined); // missing size is treated as substantial by the caller
console.log("size ok");
let seen = "";
await planChange(async (req) => { seen = req.system; return { input: { decline: "That is already live: Tighter JSON. Nothing to change." }, usage: u }; }, "x", { ...ctx, applied: ["Tighter JSON and gray step numbers: line height 1.2"] });
assert.ok(seen.includes("already made and live") && seen.includes("Tighter JSON and gray step numbers"));
await planChange(async (req) => { seen = req.system; return { input: { decline: "That is already live: x." }, usage: u }; }, "x", ctx);
assert.ok(seen.includes("No changes have been made"));
console.log("applied ok");
import { pageContentOf } from "../src/lib/agents/change-planner";
assert.equal(pageContentOf(null), "");
assert.ok(pageContentOf({ blocks: [{ type: "pricing", plans: [{ name: "Starter", price: "$49" }] }] }).includes("Starter"));
assert.ok(pageContentOf({ blocks: [{ x: "y".repeat(5000) }] }, 100).length < 110);
let sys = "";
await planChange(async (req) => { sys = req.system; return { input: { decline: "x ok" }, usage: u }; }, "x", { ...ctx, content: '{"type":"pricing","plans":[{"name":"Starter","price":"$49"}]}' });
assert.ok(sys.includes('"price":"$49"') && sys.includes("may be a little behind"));
console.log("content ok");

const ans = await planChange(async () => ({ input: { answer: "That card is large on purpose: it is the big card in the benefits grid. Nothing was changed. Tell me if you want it the same size as the others." }, usage: u }), "why is this title bigger?", ctx);
assert.ok(ans.plan?.answer?.includes("Nothing was changed") && !ans.plan?.title);
let qsys = ""; await planChange(async (req) => { qsys = req.system; return { input: { answer: "Three plans." }, usage: u }; }, "how many plans?", ctx);
assert.ok(qsys.includes('set "answer"'));
console.log("answer ok");

await planChange(async (req) => { seen = req.system; return { input: { decline: "That is already live: x." }, usage: u }; }, "x", ctx);
assert.ok(seen.includes("Plain slips in the owner's text are fixed") && seen.includes("inside quotation marks stay exactly as typed"));
console.log("slips ok");

// A restaurant page is described by its own sections, never the showcase fallback.
{
  const { sectionsOf, packNoteOf, siteNameOf, pageContentOf } = await import("../src/lib/agents/change-planner");
  const bukhara = { site: { name: "Bukhara", kind: "local-business" }, story: { body: "We started small." }, menu: { categories: [], highlights: [] }, images: { use_photos: false, gallery: [] }, links: {}, contact: {}, testimonials: [], catering: null, page_plan: { off: [] } };
  const secs = sectionsOf(bukhara);
  assert.ok(!secs.join(" ").includes("How it works") && !secs.join(" ").includes("Pricing"));
  assert.ok(secs.some((x) => /^About/.test(x)));
  assert.ok(!secs.some((x) => /Menu highlights/.test(x)), "an old site does not draw empty sections");
  assert.match(packNoteOf(bukhara), /Menu highlights \(not on the page/);
  assert.match(packNoteOf(bukhara), /built before placeholder blocks existed/);
  assert.equal(siteNameOf(bukhara), "Bukhara");
  assert.match(pageContentOf(bukhara), /Menu: none given yet/);
  const fresh = { ...bukhara, page_plan: { off: [], scaffold: true } };
  assert.ok(sectionsOf(fresh).some((x) => /^Menu highlights \(placeholder block/.test(x)));
  assert.match(packNoteOf(fresh), /already on the page/);
  assert.equal(packNoteOf({ blocks: [] }), "", "other packs get no restaurant note");
}

// A design change gets Scout's take and the dials; a wording change does not, even if the model writes them.
const design = await planChange(async () => ({ input: {
  title: "Faint graph behind the hero", size: "substantial",
  changes: ["The hero gets small light dots joined by faint lines, drifting slowly"],
  instruction: "Add a decorative canvas behind the hero: about 40 light dots, hairline links between close dots, slow drift, pauses off screen, still for reduced motion.",
  take: "Nice idea. The hero already has a moving headline and a spinning cube, so I'll keep the graph faint and slow so it sits behind them.",
  dials: ["How many dots: about 40", "How faint the lines are: very faint", "Speed: a slow drift"],
}, usage: u }), "add a faint graph like Obsidian behind the hero", ctx);
assert.match(design.plan?.take ?? "", /spinning cube/);
assert.equal(design.plan?.dials?.length, 3);
const wording = await planChange(async () => ({ input: {
  title: "New headline text", size: "small", changes: ["Hero headline now reads Stop writing parsers"], instruction: "Change the hero headline text to Stop writing parsers.",
  take: "Good change.", dials: ["Headline: Stop writing parsers"],
}, usage: u }), "x", ctx);
assert.equal(wording.plan?.take, undefined, "no take for a wording change");
assert.equal(wording.plan?.dials, undefined, "no dials for a wording change");
let tsys = ""; await planChange(async (req) => { tsys = req.system; return { input: { answer: "That is fine." }, usage: u }; }, "x", ctx);
assert.ok(tsys.includes('"take"') && /never turn a doable design idea down/i.test(tsys), "the prompt asks for a take that shapes, never refuses");
console.log("take and dials ok");

// ---- company sites: the real page, never the waitlist default (RP, Dec 4: Fast-track MVP was called the closing call to action) ----
import { pageSections } from "../src/lib/builder/page-sections";
import { isQuestion } from "../src/lib/builder/site-change";
{
  const html = `<html><body><header>Menu</header><main>
    <section data-block="intro" id="top"><h1>From Napkin Sketch to Launch in 12 Weeks</h1></section>
    <section data-block="story" data-variant="statement" class="section-pad bg-band"><div><h2>AI-Driven, Scalable Digital Experiences.</h2><section><h3>Inner</h3></section></div></section>
    <section data-block="story" class="section-pad bg-accent text-white" id="fast-track"><h2>Fast-track MVP. AI-Powered Acceleration.</h2></section>
    <section data-block="contact" data-closing="true" class="on-accent bg-accent text-white"><h2>Your Idea. AI-Accelerated Pixels.</h2></section>
  </main><footer>CreativeGray</footer></body></html>`;
  assert.deepEqual(pageSections(html), [
    `1. "From Napkin Sketch to Launch in 12 Weeks" (the opening (hero), id #top)`,
    `2. "AI-Driven, Scalable Digital Experiences." (a section, on a light grey band)`,
    `3. "Fast-track MVP. AI-Powered Acceleration." (a section, id #fast-track, on the accent color)`,
    `4. "Your Idea. AI-Accelerated Pixels." (the closing call to action, on the accent color)`,
    "5. the footer",
  ]);
  assert.deepEqual(pageSections("<html><body><form>Sign in</form><footer>x</footer></body></html>"), [], "a login page says nothing about the site");

  const company = { site: { kind: "company" }, content: { intro: { heading: "From Napkin Sketch" }, contact: { heading: "Your Idea." }, sections: [
    { heading: "Fast-track MVP. AI-Powered Acceleration.", from: "/", text: ["Complete engineering documentation"], items: [] },
    { heading: "The Origin Story", from: "/about", text: ["We started"] },
  ] } };
  const s = sectionsOf(company);
  assert.ok(s.includes(`"Fast-track MVP. AI-Powered Acceleration."`));
  assert.ok(!s.some((x) => /How it works|Pricing|product preview/.test(x)), "never the waitlist default for a company site");
  assert.ok(!s.some((x) => /Origin Story/.test(x)), "only the home page's sections");
  assert.match(pageContentOf(company), /\/about "The Origin Story": We started/);
  assert.deepEqual(sectionsOf({ site: { kind: "product-showcase" } }), [], "another pack with nothing to go by gets no list");

  let sys = ""; await planChange(async (req) => { sys = req.system; return { input: { answer: "ok here." }, usage: u }; }, "x", { siteName: "CG", sections: pageSections(html) });
  assert.match(sys, /Fast-track MVP/);
  assert.match(sys, /the change is to that section and only that one/);
  let none = ""; await planChange(async (req) => { none = req.system; return { input: { answer: "ok here." }, usage: u }; }, "x", { siteName: "CG", sections: [] });
  assert.match(none, /never assume a section from a usual page layout/);

  for (const q of ["can the hero be white", "why is this section bigger?", "What font is the heading", "can you make it bigger?", "Is the logo sharp"]) assert.ok(isQuestion(q), q);
  for (const a of ["make it bigger", "Do not touch the footer", "do NOT change closing CTA background, change the background of the section before it to white", "white background please"]) assert.ok(!isQuestion(a), a);
  console.log("company page sections ok");
}
