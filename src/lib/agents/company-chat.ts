import { COMPANY_INTERVIEW_MD } from "@/lib/builder/site-pack.generated";
import { importToCompanyBrief } from "@/lib/builder/import-to-company-brief";
import type { ReadCompanyWebsite } from "@/lib/builder/read-website";
import { describeBrand } from "@/lib/builder/site-brand";
import { pushMsg, type TurnResult } from "@/lib/workspace/state";
import type { CompanyAnswers, WorkspaceState } from "@/lib/workspace/types";
import type { Interviewer, TurnContext } from "./interviewer";
import type { Tool } from "./model-interviewer";
import { attemptShape, MISSED_REPLY, REPLY, replyMessage, toMessages, type Chat, type ChatMessage } from "./site-interviewer";
import { factsFor, foundText, keptLookLine, makeCompanyInterviewer, parseAnswer, saveCompanyBrief, summary, type Facts } from "./company-interviewer";
import { GOAL_WORDS, GOALS, pageFor, readBookingLink, suggestedGoal, type Goal, type GoalButton } from "./company-goal";

/**
 * The company interview, held by the model from the pack's interview guide (vertical-packs/company/interview.md), the way the
 * waitlist interview is (RP, Dec 5: every pack runs from a guide, not a state machine; Joyride Opus is the bar). Code still does
 * everything around the conversation:
 * - before it: the welcome, reading the site and what was found (company-interviewer.ts), so the model starts from the facts;
 * - the review: the model calls show_review with the answers, code checks each one (the same readers the steps used) and shows
 *   its own summary, so the owner approves exactly what will be used;
 * - the save: only after a review was shown, and the brief is made by code from the site's own words (saveCompanyBrief);
 * - requests the build cannot do: the model calls pass_on_request, code files each once (the route emails the team);
 * - after the save: look changes before the build stay code (company-interviewer.ts).
 * The model only words the conversation. Without a model, or when it fails at the start, the code interview runs instead.
 */

const PASS_ON: Tool = {
  name: "pass_on_request",
  description: "Pass something the owner asked for, that the build cannot do yet, to the Appnomics team as a request. Then tell the owner plainly, and carry on.",
  input_schema: {
    type: "object",
    properties: {
      missing: { type: "string", description: "What is missing, in a few plain words, for example 'a members area with sign-in'." },
      words: { type: "string", description: "The owner's own words for it, as they wrote them." },
    },
    required: ["missing", "words"],
  },
};

const SHOW_REVIEW: Tool = {
  name: "show_review",
  description: "Show the owner the review of everything gathered. Code checks the answers and shows its own summary; if something is wrong you get the problems back.",
  input_schema: {
    type: "object",
    properties: {
      what_you_do: { type: "string", description: "What the company does, in one sentence the owner gave or agreed to." },
      customers: { type: "array", items: { type: "string" }, description: "The kinds of customers, a few words each. Empty when the owner skipped it." },
      buttons: {
        type: "array",
        description: "The buttons in order, the first being the main button. Labels exactly as the owner said or agreed.",
        items: {
          type: "object",
          properties: {
            label: { type: "string", description: "The button text, word for word, at most 40 characters." },
            does: { type: "string", enum: [...GOALS, "page"], description: "book: book a call. form: the contact form. email, call, visit (directions and the contact page). page: opens a page of the site." },
            page: { type: "string", description: "For page: the path of the page it opens, from the pages in the facts (for example /gallery)." },
          },
          required: ["label", "does"],
        },
      },
      first_step_words: { type: "string", description: "The owner's own words about the buttons or the first step, as they wrote them." },
      booking_url: { type: "string", description: "The booking link the owner gave, when a button books a call and the site had none." },
      contact_email: { type: "string", description: "An email address the owner typed for visitors to use, when it differs from the site's or the site has none." },
      tone: { type: "string", description: "A few words of tone, for example 'calm and expert'. Leave out when the owner skipped it." },
      look: {
        type: "object",
        properties: {
          keep_current: { type: "boolean", description: "True when the owner keeps the current site's fonts and colors (changes they named on top go in owner_words)." },
          owner_words: { type: "string", description: "The owner's words about the look: colors (a color code if given), fonts, icon style, sites they admire. Leave out when they had no preference." },
        },
        required: ["keep_current"],
      },
      done_differently: { type: "string", description: "What the owner wants done differently from the current site and any special request the build can do, in their words." },
      use_pictures: { type: "boolean", description: "Whether the pictures found on the current site go on the new one. Needed only when the facts say pictures were found." },
    },
    required: ["what_you_do", "customers", "buttons", "look"],
  },
};

const SAVE_BRIEF: Tool = {
  name: "save_brief",
  description: "Save the brief from the review that was just shown. Call only after the owner approved that review.",
  input_schema: { type: "object", properties: {} },
};

const TOOLS = [REPLY, PASS_ON, SHOW_REVIEW, SAVE_BRIEF];
export const COMPANY_FALLBACK = "Sorry, something went wrong on my side. Please send that again.";
const REVIEW_START = "Here's the brief for ";
/** The review is the last thing Scout showed when its last message holds the summary's opening line. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** The facts the model starts from, in plain lines: what was read, the pages, the ways to get in touch, the look and pictures. */
export function factsBlock(f: Facts, found: string): string {
  const ways = [f.email ? `email ${f.email}` : null, f.phone ? `phone ${f.phone}` : null, f.booking ? `a booking link ${f.booking}` : null, f.form ? "a contact form" : null].filter(Boolean);
  return [
    `Company: ${f.name}${f.kind ? `. From its site it looks like: ${f.kind}` : ""}`,
    `What the reader found, already shown to the owner just before your first message (do not repeat it as a list):\n${found}`,
    `Pages on the site (path: title): ${(f.pages ?? []).slice(0, 30).map((p) => `${p.path}${p.title ? `: ${p.title}` : ""}`).join("; ") || "only the home page"}`,
    `Ways to get in touch on the site: ${ways.join(", ") || "none found"}. Without a choice from the owner, the main button would ${GOAL_WORDS[suggestedGoal(f)]}.`,
    f.brand ? `The current site's look, read from its styles: ${describeBrand(f.brand)}. Keeping it gives: ${keptLookLine(f.brand)}.` : "The current site's fonts and colors could not be read: ask what they would like, and suggest a look that fits if they have no preference.",
    f.pictures?.count ? `Pictures found on the site: ${f.pictures.count}${f.pictures.names.length ? `, for example ${f.pictures.names.join(", ")}` : ""}. Ask whether to use them.` : "No pictures were found on the site: do not ask about pictures.",
  ].join("\n\n");
}

function systemFor(f: Facts, found: string): string {
  return `You are Scout, the interview agent of Appnomics, an AI website builder. You talk with the owner of ${f.name} in plain, friendly words, and at the end their brief is saved for the build. The build never sees this conversation, only the brief.

Follow this interview guide (its topics, rules, special requests and review):

<interview_guide>
${COMPANY_INTERVIEW_MD}
</interview_guide>

<facts>
${factsBlock(f, found)}
</facts>

Tools:
- reply: every message to the owner goes through it, never plain text. understood: only when you interpreted their last message or chose something for them, one or two short lines they can correct; leave it out otherwise, and never start it with "Got it". question: the one thing you ask next, at most two short sentences. parts: only for a question with several parts.
- pass_on_request: for each request the build cannot do, once. In the same turn, tell the owner plainly why it cannot be built yet and that it is passed on: in reply, or, when you show the review in the same turn, in reply's understood.
- show_review: when you have enough. Code shows the owner its own summary, so do not write the review yourself.
- save_brief: only after the owner approved the review that was just shown.`;
}

/** The buttons the model gave, checked: labels kept word for word, each way usable with what the site gives, pages that exist. */
export function checkButtons(raw: unknown, f: Facts, extra: { email?: string; booking?: string | null }): { set: Partial<CompanyAnswers>; problems: string[] } {
  const problems: string[] = [];
  const notes: string[] = [];
  const pages = f.pages ?? [];
  const buttons: GoalButton[] = [];
  for (const b of (Array.isArray(raw) ? raw : []).slice(0, 3) as { label?: unknown; does?: unknown; page?: unknown }[]) {
    const label = str(b?.label, 60);
    if (!label) continue;
    if (label.length > 40) { problems.push(`buttons: "${label}" is longer than 40 characters; ask the owner for a shorter label.`); continue; }
    if (b.does === "page") {
      const path = str(b.page, 200);
      const known = pages.find((p) => p.path === path)?.path;
      buttons.push({ label, page: known ?? pageFor(label, pages) });
    } else if ((GOALS as readonly string[]).includes(b.does as string)) {
      buttons.push({ label, goal: b.does as Goal });
    } else problems.push(`buttons: "${label}" needs what it does (book, form, email, call, visit or page).`);
  }
  if (!buttons.length && !problems.length) problems.push("buttons: at least one button is needed: ask the owner what a visitor should do first, or suggest one.");
  const ways = [...new Set(buttons.flatMap((b) => (b.goal ? [b.goal] : [])))];
  // A way that needs something the site does not give is said plainly, as the goal reader does; the next way leads.
  const usable = ways.filter((g) => {
    if (g === "email" && !(extra.email ?? f.email)) { notes.push("Your site gives no email address, so I can't put email on a button yet. Type it here any time and I'll add it."); return false; }
    if (g === "call" && !f.phone) { notes.push("Your site gives no phone number, so I can't put a call button on it yet."); return false; }
    return true;
  });
  const kept = buttons.filter((b) => !b.goal || usable.includes(b.goal));
  const [goal, ...also] = usable.length ? usable : [suggestedGoal(f)];
  const booking = usable.includes("book") ? (extra.booking ?? f.booking ?? null) : undefined;
  return {
    problems,
    set: {
      visitor_goal: goal, goal_also: also, contact_form: usable.includes("form") || Boolean(f.form),
      ...(booking !== undefined ? { booking_url: booking } : {}),
      ...(kept.length ? { buttons: kept } : {}),
      goal_notes: notes,
    },
  };
}

/**
 * The answers the model gave at the review, checked by code with the same readers the code interview uses. Returns the answers
 * to save, or the problems to send back to the model in plain words.
 */
export function checkReview(input: unknown, f: Facts, prior: CompanyAnswers = {}): { ok: true; answers: CompanyAnswers } | { ok: false; problems: string[] } {
  const i = (input ?? {}) as Record<string, unknown>;
  const problems: string[] = [];
  let a: CompanyAnswers = { ...(prior.brand_color ? { brand_color: prior.brand_color } : {}) };
  const take = (field: string, r: ReturnType<typeof parseAnswer>) => {
    if (r.ok) a = { ...a, ...r.set };
    else problems.push(`${field}: ${r.again}`);
  };

  take("what_you_do", parseAnswer("about", str(i.what_you_do, 400), f, a));
  const customers = (Array.isArray(i.customers) ? i.customers : []).map((c) => str(c, 80)).filter((c) => c.length >= 2).slice(0, 8);
  a = { ...a, serves: customers };

  const email = str(i.contact_email, 120);
  if (email && !EMAIL.test(email)) problems.push(`contact_email: "${email}" is not an email address.`);
  let booking: string | null | undefined;
  const bookingRaw = str(i.booking_url, 300);
  if (bookingRaw) {
    const r = readBookingLink(bookingRaw);
    if (r.ok) booking = r.booking_url;
    else problems.push(`booking_url: ${r.again}`);
  }
  const b = checkButtons(i.buttons, f, { email: email && EMAIL.test(email) ? email : undefined, booking });
  problems.push(...b.problems);
  a = { ...a, ...b.set, ...(email && EMAIL.test(email) ? { contact_email: email } : {}) };
  const words = str(i.first_step_words, 400);
  if (words) a.goal_words = words;
  else if (a.buttons?.length) a.goal_words = a.buttons.map((x) => x.label).join(", ");

  const tone = str(i.tone, 200);
  if (tone) take("tone", parseAnswer("tone", tone, f, a));

  const look = (i.look ?? {}) as { keep_current?: unknown; owner_words?: unknown };
  const lookWords = str(look.owner_words, 400);
  const keep = look.keep_current === true && Boolean(f.brand);
  take("look", parseAnswer("visual", keep ? `keep it${lookWords ? `. ${lookWords}` : ""}` : lookWords || "you decide", f, a));

  const changes = str(i.done_differently, 400);
  if (changes) a.changes = changes;

  if (f.pictures?.count) {
    if (typeof i.use_pictures !== "boolean") problems.push(`use_pictures: ${f.pictures.count} pictures were found on the site; ask the owner whether to use them.`);
    else a.pictures = i.use_pictures ? "all" : "none";
  }
  return problems.length ? { ok: false, problems } : { ok: true, answers: a };
}

/** The last thing Scout showed was the review: save_brief saves only an approved review, never one that was not seen. */
const reviewWasLast = (s: WorkspaceState) => {
  const last = [...s.msgs].reverse().find((m) => m.kind === "bot") as { text?: string } | undefined;
  return Boolean(last?.text?.includes(REVIEW_START) && last.text.includes("Does this look right?"));
};

/** What was found, as the owner saw it after the read (the same list the code interview shows). */
function foundFor(company: NonNullable<WorkspaceState["company"]>): string {
  const { siteName: _n, ...facts } = (company.facts ?? {}) as Record<string, unknown> & { kind?: string };
  const snap = company.snap as never as { pages: unknown[] };
  const preview = importToCompanyBrief(snap as never, { privateTest: true, by: "preview" }, { vertical: facts.kind || "small company" }, facts as never);
  return foundText(preview.brief, snap.pages.length);
}

export function makeCompanyChat(read: ReadCompanyWebsite, chat: Chat, model: string): Interviewer {
  const code = makeCompanyInterviewer(read);

  /** One model turn: up to four calls, so a tool that needs a follow-up (a request passed on, a review with problems) gets one. */
  async function talk(s: WorkspaceState, convo: ChatMessage[], ctx: TurnContext | undefined, opts: { owner?: string; first?: boolean }): Promise<TurnResult & { ok: boolean }> {
    const company = s.company!;
    const f = factsFor(company);
    const system = systemFor(f, foundFor(company));
    let tokensIn = 0, tokensOut = 0, cost = 0;
    const usage = () => ({ model, inputTokens: tokensIn, outputTokens: tokensOut, costUsd: cost });
    const requests: { missing: string; words: string }[] = [];
    let requested = [...(company.requested ?? [])];
    const fails: string[] = [];
    let nudged = false;
    const withCompany = (st: WorkspaceState, extra: Partial<NonNullable<WorkspaceState["company"]>>): WorkspaceState => ({ ...st, company: { ...st.company!, ...extra, requested } });
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const r = await chat({ system, messages: convo, tools: TOOLS });
        tokensIn += r.usage.inputTokens; tokensOut += r.usage.outputTokens; cost += r.usage.costUsd;
        const results: { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean }[] = [];
        let said: ReturnType<typeof replyMessage> = null;
        let review: CompanyAnswers | null = null;
        let save = false;
        for (const t of r.toolUses) {
          if (t.name === REPLY.name) {
            said = replyMessage(t.input, { first: opts.first, owner: opts.owner });
            results.push({ type: "tool_result", tool_use_id: t.id, ...(said ? { content: "Shown to the owner." } : { content: "question is required: the message to show the owner.", is_error: true }) });
          } else if (t.name === PASS_ON.name) {
            const i = (t.input ?? {}) as { missing?: unknown; words?: unknown };
            const missing = str(i.missing, 120), words = str(i.words, 400);
            if (!missing) { results.push({ type: "tool_result", tool_use_id: t.id, content: "missing is required.", is_error: true }); continue; }
            if (!requested.includes(missing.toLowerCase())) { requests.push({ missing, words: words || missing }); requested = [...requested, missing.toLowerCase()]; }
            results.push({ type: "tool_result", tool_use_id: t.id, content: "Passed to the team. Tell the owner plainly in your reply, then carry on." });
          } else if (t.name === SHOW_REVIEW.name) {
            const c = checkReview(t.input, f, company.answers);
            if (c.ok) { review = c.answers; results.push({ type: "tool_result", tool_use_id: t.id, content: "The review is shown to the owner." }); }
            else results.push({ type: "tool_result", tool_use_id: t.id, content: `Not shown. Ask the owner about these, in plain words:\n${c.problems.join("\n")}`, is_error: true });
          } else if (t.name === SAVE_BRIEF.name) {
            if (company.draft && reviewWasLast(s)) { save = true; results.push({ type: "tool_result", tool_use_id: t.id, content: "Saved." }); }
            else results.push({ type: "tool_result", tool_use_id: t.id, content: "Not saved: show the review with show_review and wait for the owner to approve it.", is_error: true });
          }
        }
        if (save) return { ok: true, state: saveCompanyBrief(withCompany(s, {}), company, company.draft!, ctx), usage: usage(), requests };
        if (review) {
          // Code's own summary. Requests passed on are said plainly before the question, and anything Scout said with the review
          // (why a request cannot be built yet) comes first.
          const sum = summary(f, review);
          const cut = sum.lastIndexOf("\n\nDoes this look right?");
          const asks = requested.length ? `\n\nNot in this build yet, so passed to the Appnomics team as ${requested.length === 1 ? "a request" : "requests"}: ${requested.join("; ")}.` : "";
          const lead = said?.understood ? `${said.understood}\n\n` : "";
          const text = `${lead}${sum.slice(0, cut)}${asks}${sum.slice(cut)}`;
          return { ok: true, state: pushMsg(withCompany(s, { draft: review }), { kind: "bot", text }), usage: usage(), requests };
        }
        if (said) return { ok: true, state: pushMsg(withCompany(s, {}), said), usage: usage(), requests };
        if (r.toolUses.length) {
          fails.push(`attempt ${attempt + 1}: tools with no message (${attemptShape(r)})`);
          convo.push({ role: "assistant", content: r.content }, { role: "user", content: results });
          continue;
        }
        if (r.text && !nudged && attempt < 3) {
          fails.push(`attempt ${attempt + 1}: plain text with no reply call (${attemptShape(r)})`);
          nudged = true;
          convo.push({ role: "assistant", content: r.content }, { role: "user", content: MISSED_REPLY });
          continue;
        }
        if (r.text) return { ok: true, state: pushMsg(withCompany(s, {}), replyMessage({ question: r.text })!), usage: usage(), requests };
        fails.push(`attempt ${attempt + 1}: empty (${attemptShape(r)})`);
      }
      throw new Error(`No usable answer in four attempts. ${fails.join("; ")}`);
    } catch (err) {
      console.error("company interviewer failed:", err instanceof Error ? err.message : err);
      return { ok: false, state: withCompany(s, {}), usage: { model: "company-fallback", inputTokens: tokensIn, outputTokens: tokensOut, costUsd: cost }, requests };
    }
  }

  return {
    model,
    async turn(prev, raw, ctx) {
      const text = raw.trim();
      if (!text) return { state: prev };
      const started = Boolean(prev.company?.snap && prev.company.step);
      // Before the read, the read itself, and after the brief is saved: code (company-interviewer.ts).
      if (prev.site?.brief || !started) {
        const r = await code.turn(prev, raw, ctx);
        const fresh = r.state.company?.snap && r.state.company.step && (r.state.company.reads ?? 0) > (prev.company?.reads ?? 0);
        if (!fresh || prev.site?.brief) return r;
        // A fresh read: the owner sees what was found (code), and Scout opens the interview from it. If the model fails, the code
        // interview's first question stays, and the code interview carries on.
        const s0 = pushMsg({ ...prev, company: r.state.company, phase: "intake" }, { kind: "user", text });
        const t = await talk(s0, toMessages(s0), ctx, { first: true });
        if (!t.ok) return { ...r, state: { ...r.state, company: { ...r.state.company!, chat: false } } };
        const said = t.state.msgs[t.state.msgs.length - 1];
        const found = foundFor(r.state.company!);
        const s1 = pushMsg(pushMsg(s0, { kind: "bot", text: found }), said);
        return { state: { ...s1, company: t.state.company }, usage: { ...t.usage!, inputTokens: t.usage!.inputTokens + (r.usage?.inputTokens ?? 0), outputTokens: t.usage!.outputTokens + (r.usage?.outputTokens ?? 0), costUsd: t.usage!.costUsd + (r.usage?.costUsd ?? 0) }, ...(t.requests?.length ? { requests: t.requests } : {}) };
      }
      // The model could not open this interview: the code interview carries on to the end.
      if (prev.company?.chat === false) return code.turn(prev, raw, ctx);
      const s = pushMsg(prev, { kind: "user", text });
      const t = await talk(s, toMessages(s), ctx, { owner: text });
      if (!t.ok) return { state: pushMsg(t.state, { kind: "bot", text: COMPANY_FALLBACK }), usage: t.usage, ...(t.requests?.length ? { requests: t.requests } : {}) };
      return { state: t.state, usage: t.usage, ...(t.requests?.length ? { requests: t.requests } : {}), ...(t.action ? { action: t.action } : {}) };
    },
  };
}
