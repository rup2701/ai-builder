import type { Check } from "@/lib/builder/verify";
import type { BriefSummary, QId, StoreBrief } from "@/lib/builder/brief";
import type { StoreConfig } from "@/lib/builder/storeConfig";

export type Phase = "idle" | "intake" | "summary" | "build" | "verify" | "iterate";

type MsgBody =
  | { kind: "user"; text: string }
  | {
      kind: "bot";
      /** The whole message as plain text. Always set: it is what the model reads back and what older screens show. */
      text: string;
      hint?: string;
      free?: true;
      options?: string[];
      palette?: string[];
      /** Website interview (APP-45): what Scout took from the last answer, drawn as its own block so the owner can correct it. */
      understood?: string;
      /** Website interview: the next question (or the message itself, when it is not a question), drawn apart from understood. */
      question?: string;
      /** Website interview: the parts of a question with several parts, one short line each. */
      parts?: string[];
    }
  | { kind: "build" }
  | { kind: "recap"; items: { label: string; value: string }[] }
  | { kind: "summary"; data: BriefSummary }
  | { kind: "checks"; results: Check[] }
  | { kind: "change"; lines: string[]; version: number; results: Check[] }
  /** A finished website build. The password is kept only until the person says they have saved it. */
  | { kind: "site_ready"; name: string; url: string; adminUrl?: string; ownerEmail?: string; password?: string; checks: string[] }
  /** One change to a live website, asked for in the chat. "proposed" waits for the person to press the button. */
  | {
      kind: "site_change";
      /** What the agent is told: Scout's clear version of the request (or the owner's own words when Scout could not rewrite it). */
      instruction: string;
      /** What the card shows the owner: a short title and the concrete results, written by Scout. */
      title?: string;
      changes?: string[];
      /** Small (wording only) changes publish straight away. Anything else is shown as a preview first. Missing means substantial. */
      size?: "small" | "substantial";
      /** A design change only: Scout's take on the idea in this page's context (fit, caution, how the plan makes it work). */
      take?: string;
      /** A design change only: what the owner can ask to turn up or down after the preview, each with its value. */
      dials?: string[];
      /** The change is live. It can be undone while it is the latest one. */
      published?: boolean;
      /** review: the change is made and checked, shown in a preview, and not live yet. */
      status: "proposed" | "queued" | "working" | "review" | "publishing" | "done" | "failed" | "cancelled" | "removed";
      jobId?: string;
      /** What the next worker job does for this change. */
      action?: "make" | "publish" | "discard";
      /** While publishing: the approved change is being checked, repaired after a failed check, or deployed. The owner can keep working meanwhile. */
      phase?: "checking" | "repairing" | "deploying";
      /** The code before this change, so "remove" and a failed change can put it back. */
      baseHead?: string;
      /** The owner's request for a revision, and how many rounds there have been (up to 3). */
      feedback?: string;
      revisions?: number;
      /** What the owner asked for in the latest round, kept so the card can show it after the revision is made. */
      lastFeedback?: string;
      /** Every adjustment the owner asked for on this change, in order. The card shows them, so the history stays with the change. */
      adjustments?: string[];
      /** Pictures the owner attached to the request. They are saved in site_assets and copied into the site's public/art folder when the change is made. */
      assets?: { id: string; name: string; width: number; height: number }[];
      /** A short line shown on the card, for example why a revision or a publish did not work. */
      note?: string;
      /** The job whose record holds the pictures (they are not live pictures until the change is published). */
      snapJobId?: string;
      /** What changed, in the agent's own plain words (done). */
      summary?: string;
      error?: string;
      /** The section the picture shows, and which pictures exist. */
      anchor?: string;
      snaps?: { before: boolean; after: boolean };
    };

export type Msg = { id: number } & MsgBody;
export type MsgInput = MsgBody;

/** Everything the workspace shows. Saved on the project, so it survives refresh and closing the tab. */
export type WorkspaceState = {
  v: 1;
  phase: Phase;
  nextId: number;
  msgs: Msg[];
  brief: StoreBrief | null;
  qid: QId | null;
  history: StoreConfig[];
  buildStep: number;
  firstIdea: string;
  published: boolean;
  jobId: string | null;
  /** Website projects: the brief the interview saved (the runner's brief.json). */
  site?: {
    brief: Record<string, unknown>;
    build?: SiteBuild;
    /** Scout's first draft, taken when the interview first reached the review screen. Never shown; saved with each build record (APP-15). */
    draftBrief?: Record<string, unknown>;
    draftBriefAt?: string;
  };
  /** Which website pack the interview and build use. Missing means the waitlist pack. */
  sitePack?: "waitlist" | "showcase" | "saas" | "local" | "company"; // "saas" is the old name of "showcase"
  /** Restaurant projects: what the owner's website gave, kept until the owner confirms it is theirs and the brief is made from it. */
  local?: { url: string; read?: Record<string, unknown>; reads: number; notFound?: string[] };
  /** Company projects: the pages read from the company's website (text only), the reader's facts, and the short interview after the read. */
  company?: {
    url: string; snap?: Record<string, unknown>; facts?: Record<string, unknown>; reads: number;
    /** The owner's message that gave the link: their word that the site is theirs to use, kept as the record. */
    linkMessage?: string;
    /** The question asked now (company-interviewer.ts) and the answers so far, as code parsed them. */
    step?: CompanyStep;
    answers?: CompanyAnswers;
    /** The answers as code checked them at the last review Scout showed (company-chat.ts): what save_brief saves. */
    draft?: CompanyAnswers;
    /** What was passed to the team as requests in this interview, so one request is filed once. */
    requested?: string[];
    /** false when the model could not open the interview: the code interview runs it to the end (company-chat.ts). */
    chat?: boolean;
  };
};

/** The company interview after the read (company-interviewer.ts). visualConfirm is asked only when Scout proposed a look. */
/** goalLink is asked only when the owner wants visitors to book a call and no booking link is known yet. */
export type CompanyStep = "about" | "serves" | "goal" | "goalLink" | "tone" | "visual" | "visualConfirm" | "changes" | "pictures" | "review";
export type CompanyAnswers = {
  vertical?: string;
  serves?: string[];
  /** The main button (company-goal.ts). */
  visitor_goal?: "email" | "call" | "visit" | "book" | "form";
  /** The other ways to get in touch the owner named, offered on the contact page too. */
  goal_also?: ("email" | "call" | "visit" | "book" | "form")[];
  /** Where visitors book a call; null when the owner will add it later. */
  booking_url?: string | null;
  /** An email address the owner typed in an answer (their site gave none, or another one). */
  contact_email?: string;
  /** A form on the contact page that sends messages to the owner. */
  contact_form?: boolean;
  /** The owner's own words for the first step, and what Scout could not use, said back to them. */
  goal_words?: string;
  goal_notes?: string[];
  /** The owner's own buttons, labels word for word, in order (company-goal.ts GoalButton). */
  buttons?: { label: string; goal?: "email" | "call" | "visit" | "book" | "form"; page?: string | null }[];
  tone?: string;
  brand_color?: string;
  /** The owner's own words about the look (colors, fonts, icons), when they gave any. */
  visual?: string;
  icons?: "line" | "filled" | "photos" | "illustrations" | "type";
  /** Sites or brands the owner admires. */
  inspiration?: string[];
  /** Fonts on top of the direction, kept from the current site (or asked for). */
  fonts?: { display?: string; headings?: string; labels?: string; body?: string };
  /** Fonts named outside the library, and the library font used instead, said back to the owner. */
  fontNotes?: string[];
  /** The look was kept from the company's current site; true when that site was dark (the new site is light for now). */
  keptSiteLook?: boolean;
  siteWasDark?: boolean;
  /** The direction code chose (from their words, or proposed when they had no preference), and why. */
  direction?: "Editorial" | "Precise" | "Ledger";
  directionWhy?: string;
  /** What the owner wants done differently from their current site, in their words. */
  changes?: string;
  /** Whether the pictures found on the current site go on the new one, where they were. Asked only when the read found some. */
  pictures?: "all" | "none";
  /** A part named at the review: after it is answered again, the review comes back. */
  revisit?: boolean;
};

/** Progress of a website build, written by the worker and read by the side pane. */
export type SiteBuild = {
  /** Index into SITE_STAGES. The last index means finished. */
  stage: number;
  startedAt: string;
  finishedAt?: string;
  /** Files the agent has written so far: a sign of life during the long stage. */
  files: number;
  /** Written by the worker every few seconds while it runs the build. A stale value means the worker stopped. */
  heartbeatAt?: string;
  /** Set when a stage failed. The stage index it stopped at, and a plain message. */
  failedStage?: number;
  error?: string;
  /** The finished site's folder on the worker. With it, a failed publish can be retried without rebuilding. Empty when the folder is gone. */
  runDir?: string;
  /** The job whose log holds a picture of the top of the live site (event snapshot, which hero). Absent when no picture could be taken. */
  heroJobId?: string;
  /** The live address and the owner sign-in, once deployed. */
  url?: string;
  adminUrl?: string;
  ownerEmail?: string;
  /** True when this run only simulates the stages (no model calls, nothing is built). */
  fake?: boolean;
  /** Set when an email will be sent at the end; the address it goes to. */
  notifyEmail?: string;
};
