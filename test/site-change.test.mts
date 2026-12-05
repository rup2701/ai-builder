import assert from "node:assert/strict";
import { changeLimit, changesUsed, cleanInstruction, isMaking, isOpen, mergeWorkerUpdates, needsAnswer, siteIsLive, changeMsgs, MAX_REVISIONS } from "../src/lib/builder/site-change";
import { formatTimings, instructionFor, isPlainSummary, lastFinal, ownerSummary, parseFinal, parseVerify, patchChangeMsg, plainFiles, touchesPage, pageAnchor, previewAnchor, repairInstruction, beforeFileFor, pickPreview, previewNote } from "../worker/site-change";
import { initialState } from "../src/lib/workspace/state";
import type { WorkspaceState } from "../src/lib/workspace/types";

let failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n  ${e instanceof Error ? e.message : e}`); }
}

const live = (): WorkspaceState => ({
  ...initialState(),
  phase: "summary",
  site: { brief: {}, build: { stage: 6, startedAt: "t", files: 3, finishedAt: "t2", url: "https://x.appnomics.live", runDir: "/data/runs/x" } },
} as WorkspaceState);

test("parseFinal splits the sentence from the VIEW line", () => {
  const r = parseFinal("Step 3 is now a wide panel with the full JSON.\nVIEW: #how-it-works");
  assert.equal(r.summary, "Step 3 is now a wide panel with the full JSON.");
  assert.equal(r.anchor, "how-it-works");
});
test("parseFinal reads a page path as the anchor", () => {
  const r = parseFinal("There is now an About page.\nVIEW: /about");
  assert.equal(r.anchor, "/about");
  assert.equal(r.summary, "There is now an About page.");
  assert.equal(parseFinal("Done.\nVIEW: #pricing").anchor, "pricing");
  assert.equal(parseFinal("Done.\nVIEW: top").anchor, "top");
});
test("parseFinal never ends mid-sentence when the reply is long", () => {
  const long = `${"A full sentence here. ".repeat(40)}This last one runs past the limit and would be cut in the middle of a`;
  const s = parseFinal(`${long}\nVIEW: top`).summary;
  assert.ok(s.length <= 500);
  assert.ok(s.endsWith("."));
});

test("ownerSummary keeps plain words and replaces technical ones with the plan lines", () => {
  const plain = "The benefits are now four rows with an image each.";
  assert.equal(ownerSummary(plain, ["Something else"]), plain);
  const technical = "The page background now has a 16px dot grid (#e5e7eb). specs/look.md is read-only, so I ran `npm run build`.";
  assert.equal(isPlainSummary(technical), false);
  assert.equal(ownerSummary(technical, ["The page gets a soft dotted background", "Cards look like frosted glass", "A third line"]), "The page gets a soft dotted background. Cards look like frosted glass.");
  assert.equal(ownerSummary("", undefined), "The change is ready.");
  // After a revision the plan's lines describe the first attempt: the card says what the owner last asked instead.
  const plan = ["The section headed Fast-track MVP (the closing call to action, just above the footer) gets a white background"];
  assert.equal(ownerSummary(technical, plan, [], "do NOT change closing CTA background, change the background of the section before it to white"), "Updated as you asked: “do NOT change closing CTA background, change the background of the section before it to white”");
  assert.equal(ownerSummary("The Fast-track section now has a white background.", plan, [], "make it white"), "The Fast-track section now has a white background.", "plain words from the agent still win");
});

test("formatTimings prints readable seconds and skips missing phases", () => {
  assert.equal(formatTimings({ runner: 118.4, agent: 62.2, typecheck: undefined, build: 38, total: 140 }), "runner 118s, agent 62s, build 38s, total 140s");
  assert.equal(formatTimings({}), "");
});

test("ownerSummary falls back to the parts of the page that changed, in plain words", () => {
  const files = ["AGENT_LOG.md", "e2e/atmosphere.spec.ts", "src/app/globals.css", "src/components/PricingCards.tsx", "src/content/site.ts"];
  assert.equal(plainFiles(files), "the shared look, the Pricing Cards section, the page text");
  assert.equal(ownerSummary("It ran `npm run build` and edited globals.css.", [], files), "Updated the shared look, the Pricing Cards section, the page text.");
  assert.equal(ownerSummary("", undefined, ["AGENT_LOG.md", "e2e/x.spec.ts"]), "The change is ready.");
  assert.ok(!/[\/.]tsx?\b|\.css/.test(ownerSummary("", undefined, files)));
});

test("parseFinal accepts VIEW: top and a missing line", () => {
  assert.equal(parseFinal("Changed the headline.\nVIEW: top").anchor, "top");
  assert.equal(parseFinal("Changed the headline.").anchor, "top");
});
test("parseFinal drops an anchor that is not a plain id", () => {
  assert.equal(parseFinal("Done.\nVIEW: #a b; rm -rf").anchor, "top");
});
test("lastFinal takes the last final line and skips broken lines", () => {
  const t = [JSON.stringify({ turn: 1, final: "first" }), JSON.stringify({ turn: 2, tool: "x" }), JSON.stringify({ turn: 3, final: "last one" }), '{"turn":4,"final":"cut'].join("\n");
  assert.equal(lastFinal(t), "last one");
  assert.equal(lastFinal(""), "");
});
test("cleanInstruction trims, keeps line breaks and removes leading dashes", () => {
  assert.equal(cleanInstruction("  --site   make the\n\n headline   shorter "), "site make the\n\nheadline shorter");
  assert.equal(cleanInstruction("1. one\n2. two\n\n\n\n3. three"), "1. one\n2. two\n\n3. three");
  assert.equal(cleanInstruction("x".repeat(2500)).length, 2000);
  assert.equal(cleanInstruction("x".repeat(1700)).length, 1700);
});
test("changeLimit reads SITE_CHANGE_LIMIT and defaults to 5", () => {
  assert.equal(changeLimit({}), 5);
  assert.equal(changeLimit({ SITE_CHANGE_LIMIT: "0" }), 0);
  assert.equal(changeLimit({ SITE_CHANGE_LIMIT: "abc" }), 5);
});
test("siteIsLive needs a finished, published build with a folder", () => {
  assert.equal(siteIsLive(live()), true);
  const s = live();
  s.site!.build!.runDir = "";
  assert.equal(siteIsLive(s), false);
  assert.equal(siteIsLive({ ...live(), phase: "build" }), false);
  const f = live();
  f.site!.build!.failedStage = 4;
  assert.equal(siteIsLive(f), false);
});
test("patchChangeMsg updates only the message for that job", () => {
  const s = live();
  s.msgs = [
    { id: 1, kind: "site_change", instruction: "a", status: "queued", jobId: "j1" },
    { id: 2, kind: "site_change", instruction: "b", status: "proposed" },
  ];
  const n = patchChangeMsg(s, "j1", { status: "done", summary: "ok" });
  const [a, b] = changeMsgs(n);
  assert.equal(a.status, "done");
  assert.equal(a.summary, "ok");
  assert.equal(b.status, "proposed");
});
test("changesUsed counts running, previewed and published changes, not failed, cancelled or removed ones", () => {
  const s = live();
  s.msgs = ["queued", "working", "review", "publishing", "done", "failed", "cancelled", "removed", "proposed"].map((status, i) => ({ id: i + 1, kind: "site_change", instruction: "x", status } as never));
  assert.equal(changesUsed(s), 5);
  assert.deepEqual(changeMsgs(s).filter(isOpen).map((m) => m.status), ["queued", "working", "publishing"]);
  assert.deepEqual(changeMsgs(s).filter(needsAnswer).map((m) => m.status), ["review"]);
});
test("instructionFor adds the owner's feedback to a revision", () => {
  assert.equal(instructionFor({ instruction: "make step 3 bigger" }), "make step 3 bigger");
  const t = instructionFor({ instruction: "make step 3 bigger", feedback: "also keep the chips" });
  assert.ok(t.startsWith("make step 3 bigger. You already made this change"));
  assert.ok(t.endsWith("also keep the chips"));
});
test("a revision tells the agent what it did, where, and every earlier adjustment", () => {
  const t = instructionFor({
    instruction: "Make the chef image full bleed with a slight brand tint",
    summary: "The chef photo in Our Story now runs edge to edge with a light tint in your brand color.",
    anchor: "our-story",
    adjustments: ["the tint is too strong", "use a 30% tint"],
    feedback: "use a 30% tint",
  });
  assert.ok(t.includes("What you told the owner you did: The chef photo in Our Story"));
  assert.ok(t.includes("The change is in the section #our-story."));
  assert.ok(t.includes("(1) the tint is too strong"));
  assert.ok(!t.includes("(2)"), "this round's feedback is not listed as an earlier adjustment");
  assert.ok(t.includes("VIEW: #our-story"));
  assert.ok(t.endsWith("asks for this revision: use a 30% tint"));
});
test("a revision of a page change keeps the page path in its VIEW line", () => {
  const t = instructionFor({ instruction: "add an About page", anchor: "/about", adjustments: ["shorter"], feedback: "shorter" });
  assert.ok(t.includes("the page /about") && t.includes("VIEW: /about"));
  assert.ok(!t.includes("already asked for these adjustments"));
});
test("the before picture: by id, else the section in the same place when the page has as many sections", () => {
  assert.equal(beforeFileFor("menu", { ids: ["menu"], count: 6 }, { n: 3, count: 6 }), "menu.jpg");
  // A company site: no ids on the live page, the change gave the closing section an id; it is the 11th of 11 both times.
  assert.equal(beforeFileFor("contact", { ids: [], count: 11 }, { n: 11, count: 11 }), "section-11.jpg");
  assert.equal(beforeFileFor("contact", { ids: [], count: 11 }, { n: 12, count: 12 }), null, "a section was added: no before rather than the wrong one");
  assert.equal(beforeFileFor("top", null, null), "top.jpg");
  assert.equal(beforeFileFor("/about", { ids: ["about"], count: 3 }, null), null);
  assert.equal(beforeFileFor("contact", null, { n: 2, count: 4 }), null);
});
test("the preview shows a section the change really touched", () => {
  const before = { ids: ["hero", "work", "contact"], count: 3, prints: ["a", "b", "c"] };
  // Every picture across the site changed; the agent said top, but the hero (a background picture) looks the same.
  assert.deepEqual(pickPreview("top", before, { n: 0, count: 3, prints: ["a", "B", "C"] }), { after: "section-2.jpg", before: "section-2.jpg", touched: 2 });
  // The agent's own section changed: it is shown, and the card can say how many others did.
  assert.deepEqual(pickPreview("contact", before, { n: 3, count: 3, prints: ["a", "B", "C"] }), { after: "after.jpg", before: "contact.jpg", touched: 2 });
  assert.deepEqual(pickPreview("top", before, { n: 0, count: 3, prints: ["A", "b", "c"] }), { after: "after.jpg", before: "top.jpg", touched: 1 });
  // Nothing on the home page looks different: no pictures rather than two that look the same.
  assert.deepEqual(pickPreview("work", before, { n: 2, count: 3, prints: ["a", "b", "c"] }), { after: null, before: null, noDifference: true });
});
test("the preview falls back to the agent's section when sections cannot be compared", () => {
  const before = { ids: ["hero"], count: 3, prints: ["a", "b", "c"] };
  assert.deepEqual(pickPreview("contact", before, { n: 4, count: 4, prints: ["a", "b", "x", "c"] }), { after: "after.jpg", before: null }, "a section was added");
  assert.deepEqual(pickPreview("hero", { ids: ["hero"], count: 3 }, { n: 1, count: 3, prints: ["a", "b", "c"] }), { after: "after.jpg", before: "hero.jpg" }, "a live picture from before fingerprints");
  assert.deepEqual(pickPreview("/about", before, { n: 0, count: 2, prints: ["p", "q"] }), { after: "after.jpg", before: null }, "a page keeps its own picture");
  assert.deepEqual(pickPreview("hero", before, null), { after: null, before: null }, "no preview picture");
});
test("the preview card says when a change shows in several sections, or nowhere on the home page", () => {
  assert.equal(previewNote({ after: "section-2.jpg", before: "section-2.jpg", touched: 6 }), "This change shows in 6 sections of your home page. Here is one of them.");
  assert.equal(previewNote({ after: "after.jpg", before: "contact.jpg", touched: 1 }), undefined);
  assert.match(previewNote({ after: null, before: null, noDifference: true }) ?? "", /could not see a difference on your home page/);
});
test("the preview of a revision stays on the section the change was in", () => {
  assert.equal(previewAnchor("top", "our-story", true), "our-story", "a missing or top VIEW line never jumps to the hero");
  assert.equal(previewAnchor("menu", "our-story", true), "menu", "the agent can move it on purpose");
  assert.equal(previewAnchor("/about", "our-story", true), "/about");
  assert.equal(previewAnchor("top", "our-story", false), "top", "a first change uses the agent's line");
  assert.equal(previewAnchor("menu", "top", true), "menu", "a change that was at the top can move");
  assert.equal(previewAnchor("top", undefined, true), "top");
});
test("revisions are capped at five rounds", () => assert.equal(MAX_REVISIONS, 5));

test("a change that is being checked and deployed does not hold the owner back; one being made does", () => {
  const m = (status: string) => ({ id: 1, kind: "site_change", instruction: "x", status }) as never;
  assert.equal(isMaking(m("queued")), true);
  assert.equal(isMaking(m("working")), true);
  assert.equal(isMaking(m("publishing")), false);
  assert.equal(isOpen(m("publishing")), true); // still followed, so the card keeps updating
  assert.equal(isMaking(m("review")), false);
});

test("mergeWorkerUpdates keeps the worker's newer status for a change the request did not touch", () => {
  const change = (status: string, phase?: string) => ({ id: 5, kind: "site_change", instruction: "A", status, ...(phase ? { phase } : {}) }) as never;
  const base = { ...live(), msgs: [change("publishing", "checking")] } as WorkspaceState;
  // The worker finished while the request was planning a new change.
  const current = { ...base, msgs: [change("done")] } as WorkspaceState;
  // The request saves its old copy plus one new message.
  const wanted = { ...base, msgs: [...base.msgs, { id: 6, kind: "site_change", instruction: "B", status: "proposed" } as never] } as WorkspaceState;
  const merged = mergeWorkerUpdates(wanted, base, current);
  assert.equal((merged.msgs[0] as { status: string }).status, "done");
  assert.equal((merged.msgs[1] as { status: string }).status, "proposed");
});

test("mergeWorkerUpdates keeps the request's own change to a message", () => {
  const change = (status: string) => ({ id: 5, kind: "site_change", instruction: "A", status }) as never;
  const started = { ...live(), msgs: [change("proposed")] } as WorkspaceState;
  const wanted = { ...started, msgs: [change("queued")] } as WorkspaceState;
  const merged = mergeWorkerUpdates(wanted, started, { ...started } as WorkspaceState);
  assert.equal((merged.msgs[0] as { status: string }).status, "queued");
  assert.equal(mergeWorkerUpdates(wanted, started, undefined), wanted);
});

test("parseVerify: pass, change failure, and everything else is a system problem", () => {
  assert.deepEqual(parseVerify('noise\nVERIFY {"ok":true,"seconds":41}\n', 0), { ok: true });
  const c = parseVerify('VERIFY {"ok":false,"kind":"change","tail":"2 failed hero.spec.ts","seconds":40}', 3);
  assert.equal(!c.ok && c.kind, "change");
  assert.match(!c.ok ? c.tail : "", /hero\.spec/);
  const s = parseVerify('VERIFY {"ok":false,"kind":"system","tail":"EADDRINUSE"}', 4);
  assert.equal(!s.ok && s.kind, "system");
  // No VERIFY line (the runner crashed), or an exit code that disagrees with the line: never a change failure.
  assert.equal((parseVerify("Error: boom", 1) as { kind: string }).kind, "system");
  assert.equal((parseVerify('VERIFY {"ok":true}', 3) as { kind: string }).kind, "system");
  assert.equal((parseVerify('VERIFY {"ok":false,"kind":"change","tail":"x"}', 1) as { kind: string }).kind, "system");
  assert.equal((parseVerify("VERIFY {not json", 3) as { kind: string }).kind, "system");
});

test("pickPreview: a change only in the footer (a logo) shows the footer, numbered after the sections, not no difference", () => {
  // Two sections, then the header (3) and the footer (4), as worker/snap.mjs numbers them.
  const before = { ids: ["hero"], count: 2, prints: ["a", "b", "h", "f"] };
  const after = { n: 0, count: 2, prints: ["a", "b", "h", "F"] };
  assert.deepEqual(pickPreview("top", before, after), { after: "section-4.jpg", before: "section-4.jpg", touched: 1 });
  // A before taken by the old script (sections only) does not line up: the agent's VIEW line decides, as before.
  assert.equal(pickPreview("top", { ids: [], count: 2, prints: ["a", "b"] }, after).after, "after.jpg");
});

test("a wording change made in the content file (company and consulting sites) counts as a change to the page", () => {
  assert.equal(touchesPage(["content/company.json", "AGENT_LOG.md"]), true);
  assert.equal(touchesPage(["src/components/Footer.tsx"]), true);
  assert.equal(touchesPage(["e2e/edges.spec.ts", "AGENT_LOG.md"]), false, "tests and notes alone are not a change");
  assert.equal(plainFiles(["content/company.json"]), "the page text");
});

test("a section on another page: VIEW /services#closing is read as that page and section, never as a home page section", () => {
  assert.equal(parseFinal("Done.\nVIEW: /services#closing").anchor, "/services#closing");
  assert.equal(parseFinal("Done.\nVIEW: /about").anchor, "/about");
  assert.equal(parseFinal("Done.\nVIEW: #closing").anchor, "closing");
  assert.deepEqual(pageAnchor("/services#closing"), { path: "/services", section: "closing" });
  assert.deepEqual(pageAnchor("/about"), { path: "/about", section: null });
  assert.equal(pageAnchor("closing"), null);
  // A page anchor is never compared with the home page's sections.
  assert.deepEqual(pickPreview("/services#closing", { ids: ["closing"], count: 2, prints: ["a", "b"] }, { n: 0, count: 2, prints: ["a", "b"] }), { after: "after.jpg", before: null });
});

test("repairInstruction names the approved change, quotes the failures as output, and is capped", () => {
  const r = repairInstruction("Make both buttons bigger", "x".repeat(5000) + "THE END");
  assert.match(r, /^Make both buttons bigger\./);
  assert.match(r, /not instructions/);
  assert.match(r, /Keep the change as approved, never undo it/);
  assert.match(r, /update that check to the approved version/);
  assert.ok(r.endsWith("THE END"));
  assert.ok(r.length < 2400);
});

if (failed) { console.log(`\n${failed} failed`); process.exit(1); }
console.log("\nall passed");
