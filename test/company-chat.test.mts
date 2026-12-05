import assert from "node:assert/strict";
import { makeCompanyChat, checkReview, checkButtons, factsBlock, COMPANY_FALLBACK } from "../src/lib/agents/company-chat";
import type { Chat } from "../src/lib/agents/site-interviewer";
import type { CompanyRead } from "../src/lib/builder/read-website";
import { initialState } from "../src/lib/workspace/state";
import type { WorkspaceState } from "../src/lib/workspace/types";
import { COMPANY_INTERVIEW_MD } from "../src/lib/builder/site-pack.generated";

/**
 * The company interview held by the model from the pack's guide (company-chat.ts). The model is scripted here: each test says
 * which tools it calls, and checks what code does around it: the read and what was found, the review code writes and checks,
 * the save only after a review, and requests passed to the team once.
 */
let failed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, e); }
}

const HOME = [
  "## Welcome to",
  "## Halden Prints",
  "We print and frame photographs for artists and galleries across the north.",
  "## What we do",
  "## Fine art printing",
  "Archival prints on cotton rag paper, up to five feet wide.",
  "## Framing",
  "Hand-made frames in oak, ash and walnut.",
  "## Contact",
  "hello@halden.example",
].join("\n");
const GALLERY = ["## Gallery", "## Recent work", "Prints we made this year for local artists."].join("\n");
const snap = {
  rootUrl: "https://halden.example/",
  pages: [{ url: "https://halden.example/", title: "Halden Prints", text: HOME }, { url: "https://halden.example/gallery", title: "Gallery", text: GALLERY }],
  emails: ["hello@halden.example"], phones: [], socials: [], images: [],
  brand: { heading: { found: "Fraunces", font: "Fraunces" }, body: { found: "Inter", font: "Inter" }, labels: null, accent: "#1f4e79", accentFrom: "named", background: "#ffffff", dark: false },
};
const read = async (): Promise<CompanyRead> => ({ snap: snap as never, facts: { name: "Halden Prints", kind: "fine art printing and framing" }, costUsd: 0.003, inputTokens: 100, outputTokens: 50 });
const start = (): WorkspaceState => ({ ...initialState(), msgs: [], nextId: 1, phase: "intake", sitePack: "company" });
const bots = (s: WorkspaceState) => s.msgs.filter((m) => m.kind === "bot").map((m) => (m as { text: string }).text);
const last = (s: WorkspaceState) => bots(s).at(-1)!;

const usage = { inputTokens: 1000, outputTokens: 100, costUsd: 0.02 };
type Call = { name: string; input: unknown };
/** A model that answers each call with the next set of tool calls (or plain text, or an error). */
const script = (...turns: (Call[] | string | Error)[]) => {
  const calls: Parameters<Chat>[0][] = [];
  let i = 0;
  const chat: Chat = async (req) => {
    calls.push(JSON.parse(JSON.stringify(req)));
    const t = turns[Math.min(i++, turns.length - 1)];
    if (t instanceof Error) throw t;
    const toolUses = typeof t === "string" ? [] : t.map((c, k) => ({ id: `t${i}_${k}`, name: c.name, input: c.input }));
    return { text: typeof t === "string" ? t : "", toolUses, content: [...(typeof t === "string" ? [{ type: "text", text: t }] : []), ...toolUses.map((u) => ({ type: "tool_use", ...u }))], usage };
  };
  return { chat, calls };
};
const reply = (question: string, understood?: string): Call => ({ name: "reply", input: { question, ...(understood ? { understood } : {}) } });
const review = (over: Record<string, unknown> = {}): Call => ({
  name: "show_review",
  input: {
    what_you_do: "We print and frame photographs for artists", customers: ["local artists", "galleries"],
    buttons: [{ label: "Browse Gallery", does: "page", page: "/gallery" }, { label: "Contact Us", does: "email" }],
    first_step_words: "two buttons for CTA - Browse Gallery and Contact Us", tone: "warm and crafted",
    look: { keep_current: true }, done_differently: "put the gallery first", ...over,
  },
});

/** Opens the interview: the link, the read, and Scout's first question from the model. */
async function opened(chat: Chat) {
  const ai = makeCompanyChat(read, chat, "opus");
  const r = await ai.turn(start(), "halden.example");
  return { ai, s: r.state, r };
}

await test("the guide is synced in and holds the rules that made Joyride work", () => {
  assert.match(COMPANY_INTERVIEW_MD, /Never ask for something the site already says/);
  assert.match(COMPANY_INTERVIEW_MD, /pass_on_request/);
  assert.match(COMPANY_INTERVIEW_MD, /show_review/);
});

await test("after the read, the owner sees what was found (code) and then Scout's own first question (model), with the facts in its context", async () => {
  const { chat, calls } = script([reply("From your site, Halden Prints prints and frames photographs for artists and galleries. Is that right, and who do you mostly work with?")]);
  const { s, r } = await opened(chat);
  const b = bots(s);
  assert.match(b.at(-2)!, /I read 2 pages of halden\.example/);
  assert.match(b.at(-1)!, /prints and frames photographs/);
  assert.ok(s.company?.snap && s.company.step, "the interview has started");
  assert.equal(calls.length, 1);
  assert.match(calls[0].system, /Pages on the site \(path: title\): \/: Halden Prints; \/gallery: Gallery/);
  assert.match(calls[0].system, /Keeping it gives: /);
  assert.equal(calls[0].messages.at(-1)!.role, "user", "the conversation ends with the owner");
  assert.ok((r.usage?.costUsd ?? 0) > 0.02, "the read and the model call are both counted");
});

await test("if the model fails to open, the code interview's first question stays and the code interview carries on", async () => {
  const { chat } = script(new Error("overloaded"));
  const { ai, s } = await opened(chat);
  assert.match(last(s), /what does Halden Prints do, in a sentence\?/);
  assert.equal(s.company?.chat, false);
  const next = await ai.turn(s, "yes");
  assert.match(last(next.state), /Who are your customers\?/);
});

await test("a turn goes through the reply tool: what Scout understood and its next question", async () => {
  const { chat } = script([reply("Open")], [reply("What should a visitor do first?", "Your customers: local artists and galleries.")]);
  const { ai, s } = await opened(chat);
  const r = await ai.turn(s, "artists and galleries mostly");
  const m = r.state.msgs.at(-1) as { understood?: string; question?: string };
  assert.equal(m.understood, "Your customers: local artists and galleries.");
  assert.equal(m.question, "What should a visitor do first?");
});

await test("show_review: code checks the answers and shows its own summary, with the owner's button labels word for word", async () => {
  const { chat } = script([reply("Open")], [review()]);
  const { ai, s } = await opened(chat);
  const r = await ai.turn(s, "keep the look, gallery first please");
  const text = last(r.state);
  assert.match(text, /^Here's the brief for Halden Prints/);
  assert.match(text, /"Browse Gallery" \(opens \/gallery\), then "Contact Us" \(lets visitors email you\)/);
  assert.match(text, /Done differently: put the gallery first/);
  assert.equal(r.state.company?.draft?.buttons?.[0].label, "Browse Gallery");
  assert.ok(!r.state.site?.brief, "nothing saved until the owner approves");
});

await test("a review with problems is not shown: the model gets them back and asks the owner", async () => {
  const { chat, calls } = script([reply("Open")], [review({ buttons: [{ label: "Click here to see every single print we have ever made", does: "page" }] })], [reply("What would you like the gallery button to say, in a few words?")]);
  const { ai, s } = await opened(chat);
  const r = await ai.turn(s, "a button to the gallery");
  assert.match(last(r.state), /gallery button to say/);
  assert.ok(!r.state.company?.draft);
  const back = JSON.stringify(calls[2].messages.at(-1));
  assert.match(back, /longer than 40 characters/);
});

await test("save_brief saves only right after a review the owner saw, and the brief carries the buttons and owner words", async () => {
  const { chat } = script([reply("Open")], [{ name: "save_brief", input: {} }], [reply("Before I save, here's one more thing: who are your customers?")], [review()], [{ name: "save_brief", input: {} }]);
  const { ai, s } = await opened(chat);
  const early = await ai.turn(s, "just save it");
  assert.ok(!early.state.site?.brief, "no review yet, so nothing is saved");
  const shown = await ai.turn(early.state, "artists and galleries");
  assert.match(last(shown.state), /^Here's the brief/);
  const saved = await ai.turn(shown.state, "yes save it");
  const brief = saved.state.site?.brief as { onboarding: { buttons: { label: string; page?: string | null }[]; vertical: string }; look: { owner_choices: { part: string; owner_words: string }[] } } | undefined;
  assert.ok(brief, "saved");
  assert.equal(saved.state.phase, "summary");
  assert.deepEqual(brief.onboarding.buttons.map((b) => b.label), ["Browse Gallery", "Contact Us"]);
  assert.equal(brief.onboarding.buttons[0].page, "/gallery");
  assert.ok(brief.look.owner_choices.some((c) => c.part === "what to do differently" && c.owner_words === "put the gallery first"));
  assert.ok(brief.look.owner_choices.some((c) => c.part === "first step for visitors" && /Browse Gallery and Contact Us/.test(c.owner_words)));
  assert.match(last(saved.state), /^Saved\. The brief for/);
});

await test("a request the build cannot do is passed to the team once, and the owner is told", async () => {
  const pass = { name: "pass_on_request", input: { missing: "a members area with sign-in", words: "can artists log in to see their orders?" } };
  const { chat } = script([reply("Open")], [pass, reply("A members area needs sign-in, which I can't build yet. I've passed it to the Appnomics team as a request. Meanwhile, what should a visitor do first?")], [pass], [reply("Noted again. What should a visitor do first?")]);
  const { ai, s } = await opened(chat);
  const r1 = await ai.turn(s, "can artists log in to see their orders?");
  assert.deepEqual(r1.requests, [{ missing: "a members area with sign-in", words: "can artists log in to see their orders?" }]);
  assert.match(last(r1.state), /passed it to the Appnomics team/);
  const r2 = await ai.turn(r1.state, "and log in for orders please");
  assert.equal(r2.requests, undefined, "the same request is filed once");
});

await test("a request passed on with the review: Scout's reason comes first, and the review names the request before its question", async () => {
  const pass = { name: "pass_on_request", input: { missing: "artist sign-in to see orders", words: "can artists log in?" } };
  const { chat } = script([reply("Open")], [pass, reply("Here it is.", "Sign-in needs accounts, which the build can't make yet, so I've passed it on."), review()]);
  const { ai, s } = await opened(chat);
  const r = await ai.turn(s, "can artists log in? also gallery first");
  const t = last(r.state);
  assert.match(t, /^Sign-in needs accounts/);
  assert.match(t, /passed to the Appnomics team as a request: artist sign-in to see orders\.\n\nDoes this look right\?/);
  assert.equal(r.requests?.length, 1);
});

await test("plain text instead of the reply tool is nudged once, then shown; a model that keeps failing says sorry and keeps the owner's message", async () => {
  const { chat, calls } = script([reply("Open")], "What should a visitor do first?", "What should a visitor do first?");
  const { ai, s } = await opened(chat);
  const r = await ai.turn(s, "artists");
  assert.equal(last(r.state), "What should a visitor do first?");
  assert.match(JSON.stringify(calls[2].messages.at(-1)), /reply tool/);
  const { chat: down } = script([reply("Open")], new Error("timeout"));
  const o = await opened(down);
  const f = await o.ai.turn(o.s, "artists");
  assert.equal(last(f.state), COMPANY_FALLBACK);
  assert.equal((f.state.msgs.at(-2) as { text: string }).text, "artists");
});

await test("checkButtons: a page button finds its page by name, a way the site cannot give is said plainly and the next leads", () => {
  const f = { name: "X", email: null, phone: null, pages: [{ path: "/", title: "Home" }, { path: "/portfolio", title: "Portfolio" }] };
  const b = checkButtons([{ label: "Call us", does: "call" }, { label: "Browse Gallery", does: "page" }, { label: "Send a message", does: "form" }], f, {});
  assert.equal(b.set.visitor_goal, "form");
  assert.deepEqual(b.set.buttons?.map((x) => x.label), ["Browse Gallery", "Send a message"]);
  assert.equal(b.set.buttons?.[0].page, "/portfolio");
  assert.match(b.set.goal_notes!.join(" "), /no phone number/);
  assert.ok(checkButtons([], f, {}).problems[0].startsWith("buttons: at least one"));
});

await test("checkReview: pictures must be answered when some were found; the look keeps the current site's fonts and color", () => {
  const f = { name: "Halden", kind: "printing", email: "a@b.co", pages: [], brand: snap.brand as never, pictures: { count: 3, names: [] } };
  const input = review().input;
  const r = checkReview(input, f);
  assert.equal(r.ok, false);
  assert.match((r as { problems: string[] }).problems.join(" "), /use_pictures: 3 pictures/);
  const ok = checkReview({ ...(input as object), use_pictures: true }, f);
  assert.ok(ok.ok);
  const a = (ok as { answers: { pictures?: string; keptSiteLook?: boolean; brand_color?: string; fonts?: { display?: string } } }).answers;
  assert.equal(a.pictures, "all");
  assert.equal(a.keptSiteLook, true);
  assert.equal(a.brand_color, "#1f4e79");
  assert.equal(a.fonts?.display, "Fraunces");
});

await test("factsBlock says what the site gives and what it does not, so the model never asks for what is known", () => {
  const t = factsBlock({ name: "Halden", pages: [{ path: "/" }], email: "a@b.co", pictures: { count: 0, names: [] } }, "I read 1 page.");
  assert.match(t, /Ways to get in touch on the site: email a@b\.co/);
  assert.match(t, /do not ask about pictures/);
  assert.match(t, /could not be read/);
});

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("all passed");
