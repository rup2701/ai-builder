import type { WorkspaceState } from "@/lib/workspace/types";
import { makeModelInterviewer } from "./model-interviewer";
import { anthropicChat, anthropicComplete } from "./anthropic";
import { makeSiteInterviewer } from "./site-interviewer";
import { makeLocalInterviewer } from "./local-interviewer";
import { readCompanySite, readRestaurantSite } from "@/lib/builder/read-website";
import { isCompany, isLocal } from "@/lib/builder/site-brief";
import { makeCompanyInterviewer } from "./company-interviewer";
import { intakeTurn, type TurnResult } from "@/lib/workspace/state";

/**
 * The interviewer reads one user message and returns the next workspace state.
 * The rule-based version is the fallback and the test double. A model version keeps this
 * signature: it receives the knowledge pack as cached context, fills the brief through the
 * schema in src/lib/builder/brief.ts, and anything the validator rejects is re-asked.
 */
/** Who is talking, for the places the interview records it (the restaurant owner's confirmation). */
export type TurnContext = { userEmail?: string; /** On the builder allow-list: may save a private test of a site that is not theirs. */ isAdmin?: boolean };

export interface Interviewer {
  turn(state: WorkspaceState, text: string, ctx?: TurnContext): Promise<TurnResult>;
  /** Label written to the usage log. */
  model: string;
}

export const ruleInterviewer: Interviewer = {
  model: "rules",
  turn: async (state, text) => intakeTurn(state, text),
};

export function getInterviewer(): Interviewer {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key || process.env.INTERVIEWER === "rules") return ruleInterviewer;
  const model = process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
  return makeModelInterviewer(anthropicComplete({ apiKey: key, model }), model);
}

/** The website interview needs the model; there is no rule-based version of it. */
export function getSiteInterviewer(): Interviewer | null {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const model = process.env.ANTHROPIC_MODEL || "claude-sonnet-5-5";
  const chat = anthropicChat({ apiKey: key, model });
  const site = makeSiteInterviewer(chat, model);
  const local = makeLocalInterviewer(chat, model, readRestaurantSite);
  // Answers to the owner's questions mid-interview are short: the fast model words them.
  const askModel = process.env.ANTHROPIC_IMPORT_MODEL || "claude-haiku-5-5";
  const company = makeCompanyInterviewer(readCompanySite, { complete: anthropicComplete({ apiKey: key, model: askModel, timeoutMs: 20_000, maxTokens: 400 }), model: askModel });
  // The restaurant pack has its own interview, and a company site has none (read, confirm, build); every other website pack uses the guide-driven one.
  return { model, turn: (state, text, ctx) => (isCompany(state.sitePack) ? company : isLocal(state.sitePack) ? local : site).turn(state, text, ctx) };
}
