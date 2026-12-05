import type { CompanyStep } from "@/lib/workspace/types";
import { isQuestion } from "@/lib/builder/site-change";
import type { Complete } from "./model-interviewer";

/**
 * When the owner asks something in the middle of the interview ("what is 0.9 text?", "why do you need this?"), Scout answers it
 * first and then asks the same question again: a question is never taken as the answer, and the interview never skips it
 * (RP, Dec 4: Scout should understand requirements, not behave like a chatbot). The model only words the answer, from what Scout
 * said and what the read found; code decides that it is a question, keeps the step, and says why each question is asked when the
 * model is not there.
 */

/** Why each question is asked, in plain words: the answer to "why do you ask?" and context for the model. */
export const STEP_PURPOSE: Record<CompanyStep, string> = {
  about: "What the company does steers the design: the kind of look, the words in the menu and how the pages are ordered.",
  serves: "Who the customers are steers the tone and which parts of the site lead.",
  goal: "The first step sets the main button: the one in the header, the opening and the closing section. Anything else named becomes a quieter second choice. It also decides what is built: a booking link, a contact form, an email link, a phone link or directions.",
  goalLink: "The booking link is where the main button sends visitors to pick a time.",
  tone: "The tone steers the type, spacing and color: how calm, bold or warm the site feels. It never changes the words, which stay the owner's own.",
  visual: "This sets the look: colors, fonts and icon style. Scout read the current site's own fonts and colors and offers to keep them; anything the owner names wins.",
  visualConfirm: "This is the look Scout suggests from the answers so far; the owner can keep it or change any part.",
  changes: "This is for anything the owner wants done differently from the current site, for example a section moved first or a lighter feel.",
  pictures: "These are the pictures found on the current site; yes puts them on the new site in the same places.",
  review: "This is the summary of everything understood, before the build starts.",
};

/** Is this message a question back to Scout, rather than an answer? A plain answer that happens to end in "?" can still be one. */
export const isAside = (text: string): boolean => isQuestion(text);

export type Aside = {
  /** The answer to the owner's question, in one to three plain sentences. */
  reply: string;
  /** The message also answers Scout's question (for example "can you use our blue, #122773?"): it is then read as the answer too. */
  alsoAnswer: boolean;
};

const TOOL = {
  name: "answer_owner",
  description: "Answer the owner's question in the middle of the website interview.",
  input_schema: {
    type: "object" as const,
    properties: {
      reply: { type: "string", description: "One to three short, plain, kind sentences that answer the question, using only what Scout said and the facts given. If a fact is unclear or looks wrong (for example a font name that is a number), say so plainly and that the owner can tell you what they want instead. No technical words." },
      also_answer: { type: "boolean", description: "True only when the message also gives an answer to Scout's question (a choice, a color, a font, a yes or no). False when it only asks something." },
    },
    required: ["reply", "also_answer"],
  },
};

/** Fixed words when the model is not there: why the question is asked, then the question again (added by the caller). */
export const fallbackAside = (step: CompanyStep): string => `Good question. ${STEP_PURPOSE[step]}`;

/** Asks the model to word the answer. null when it fails: the caller uses fallbackAside. */
export async function answerAside(
  complete: Complete,
  ctx: { siteName: string; step: CompanyStep; asked: string; facts: string },
  text: string,
): Promise<{ aside: Aside | null; usage: { inputTokens: number; outputTokens: number; costUsd: number } | null }> {
  const system = [
    `You are Scout, helping the owner of ${ctx.siteName} set up their new website. You are in the middle of a short interview.`,
    `Your last question to the owner was:\n"""\n${ctx.asked}\n"""`,
    `Why you ask it: ${STEP_PURPOSE[ctx.step]}`,
    `What you know from reading their current site:\n${ctx.facts || "(nothing more)"}`,
    "The owner replied with a question. Answer it plainly and kindly, as someone who understands their business, using only what is above. Never invent facts about the company. Do not ask your question again: it is repeated after your answer.",
  ].join("\n\n");
  try {
    const r = await complete({ system, user: `The owner wrote:\n"""\n${text}\n"""\n\nCall answer_owner.`, tool: TOOL as never });
    const i = r.input as { reply?: unknown; also_answer?: unknown };
    const reply = typeof i?.reply === "string" ? i.reply.trim() : "";
    if (reply.length < 3 || reply.length > 700) return { aside: null, usage: r.usage };
    return { aside: { reply, alsoAnswer: i.also_answer === true }, usage: r.usage };
  } catch {
    return { aside: null, usage: null };
  }
}
