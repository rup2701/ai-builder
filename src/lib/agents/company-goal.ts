/**
 * The company interview's "first step for visitors" question, read by code. Scout understands the whole answer before asking
 * anything: every way to get in touch the owner names is kept (the first one named is the main button, the rest are offered
 * too), an email address or a booking link in the answer is used, and words it cannot turn into a button yet are said back
 * and kept in the brief in the owner's own words, never refused.
 */
export const GOALS = ["email", "call", "visit", "book", "form"] as const;
export type Goal = (typeof GOALS)[number];

export const GOAL_WORDS: Record<Goal, string> = {
  email: "email you",
  call: "call you",
  visit: "visit you",
  book: "book a call with you",
  form: "send you a message with a form on your contact page",
};

/** Booking services whose links can go on a button. */
const BOOKING_HOST = /(^|\.)(calendly\.com|cal\.com|savvycal\.com|tidycal\.com|zcal\.co|acuityscheduling\.com|youcanbook\.me|setmore\.com|meetings\.hubspot\.com|calendar\.app\.google|calendar\.google\.com|outlook\.office365\.com|outlook\.office\.com|book\.squareup\.com|appointlet\.com|oncehub\.com|koalendar\.com)$/i;

export function isBookingLink(u: string): boolean {
  try {
    const url = new URL(u);
    if (url.protocol !== "https:") return false;
    if (/^(outlook\.office(365)?\.com)$/i.test(url.hostname)) return /bookings?/i.test(url.pathname);
    if (/^calendar\.google\.com$/i.test(url.hostname)) return /appointments|schedules/i.test(url.pathname);
    return BOOKING_HOST.test(url.hostname);
  } catch {
    return false;
  }
}

/** The first booking-service link among the links the read saw on the site. */
export const bookingLinkIn = (hrefs: string[]): string | null => hrefs.find(isBookingLink) ?? null;

export type GoalFacts = { email?: string | null; phone?: string | null; booking?: string | null };
export type GoalRead = {
  /** The main button. */
  goal: Goal;
  /** The other ways the owner named, offered on the contact page too. */
  also: Goal[];
  booking_url?: string;
  contact_email?: string;
  contact_form?: true;
  /** Booking was asked for and there is no link yet: Scout asks for it once. */
  needsLink?: boolean;
  /** What could not be used, in plain words, said back to the owner. */
  notes: string[];
  /** The owner's words had no way of getting in touch code knows: the suggestion was used. */
  unmatched?: boolean;
};

const BOOK = /\b(book(ing)?|consult(ation|ations)?|appointments?|schedul\w*|calendly|cal\.com|meetings?|demos?|(discovery|intro|strategy|sales|video|zoom) calls?)\b/i;
const BOOK_PHRASE = /\b(book|schedule|set up|arrange)\s+(a|an|the|your|our)?\s*(free\s+|quick\s+|short\s+|complimentary\s+)?(\w+\s+)?(call|chat|meeting|consultation|session)\b|\b(discovery|intro|strategy|sales|video|zoom) calls?\b/gi;
const FORM = /\b(forms?|fill\w*|message us|send (us |me )?a message|(get|request|ask for) a quote|quotes?|enquir\w*|inquir\w*)\b/i;
const EMAIL = /e-?mail|\bmail\b|\bwrite\b|[\w.+-]+@[\w-]+\.[\w.-]+/i;
const CALL = /\b(call|phone|ring|telephone|whatsapp)\b|\+?\d[\d\s().-]{7,}\d/i;
const VISIT = /\b(visit|in person|come (in|by|over|see)|walk[- ]?in|drop (by|in)|stop by|our (office|studio|shop))\b/i;
const YES = /^(yes|yeah|yep|yup|sure|ok|okay|sounds good|perfect|that works|go ahead|correct|right)\b/i;

const emailIn = (t: string) => /[\w.+-]+@[\w-]+(\.[\w-]+)+/.exec(t)?.[0] ?? null;
const linkIn = (t: string) => {
  const m = /(https?:\/\/[^\s<>"']+|\b(?:[a-z0-9-]+\.)+[a-z]{2,}\/[^\s<>"']*)/i.exec(t.replace(/\S+@\S+/g, " "));
  if (!m) return null;
  const raw = m[0].replace(/[.,;:!?)]+$/, "");
  return /^https?:\/\//i.test(raw) ? raw.replace(/^http:/i, "https:") : `https://${raw}`;
};

export function suggestedGoal(f: GoalFacts): Goal {
  return f.booking ? "book" : f.email ? "email" : f.phone ? "call" : "visit";
}

/** Reads the owner's answer to the first-step question. Never refuses: what cannot be used is said in `notes`. */
export function readGoal(raw: string, f: GoalFacts): GoalRead {
  const text = raw.trim();
  const notes: string[] = [];
  const email = emailIn(text);
  const link = linkIn(text);
  const booking = link && isBookingLink(link) ? link : null;
  // "Book a call" is booking, not a phone call: booking phrases are taken out before looking for a phone call.
  const rest = text.replace(BOOK_PHRASE, " booking ");
  const at = (re: RegExp, s: string) => { const m = re.exec(s); return m ? m.index : -1; };
  const found = ([
    ["book", Math.min(...[at(BOOK, rest), booking ? text.indexOf(link!) : -1].filter((i) => i >= 0).concat(Infinity))],
    ["form", at(FORM, rest)],
    ["email", at(EMAIL, rest)],
    ["call", at(CALL, rest.replace(/\bbooking\b/g, " "))],
    ["visit", at(VISIT, rest)],
  ] as [Goal, number][]).filter(([, i]) => i >= 0 && i !== Infinity).sort((a, b) => a[1] - b[1]).map(([g]) => g);

  let ways = found;
  let unmatched = false;
  if (!ways.length) {
    ways = [suggestedGoal(f)];
    unmatched = !YES.test(text);
  }
  // A way that needs something the site does not give: said plainly, and the next way is the main button.
  const usable = ways.filter((g) => {
    if (g === "email" && !(email ?? f.email)) { notes.push("Your site gives no email address, so I can't put email on a button yet. Type it here any time and I'll add it."); return false; }
    if (g === "call" && !f.phone) { notes.push("Your site gives no phone number, so I can't put a call button on it yet."); return false; }
    return true;
  });
  if (!usable.length) usable.push(f.email || email ? "email" : f.phone ? "call" : "visit");
  const [goal, ...also] = usable;
  const bookingUrl = booking ?? (usable.includes("book") ? f.booking ?? null : null);
  return {
    goal,
    also,
    ...(bookingUrl ? { booking_url: bookingUrl } : {}),
    ...(email ? { contact_email: email } : {}),
    ...(usable.includes("form") ? { contact_form: true as const } : {}),
    ...(usable.includes("book") && !bookingUrl ? { needsLink: true } : {}),
    notes,
    ...(unmatched ? { unmatched } : {}),
  };
}

/** The answer to "what's your booking link": a link, or later. Anything else is asked once more, with why. */
export function readBookingLink(raw: string): { ok: true; booking_url: string | null } | { ok: false; again: string } {
  const text = raw.trim();
  const link = linkIn(text);
  if (link) return { ok: true, booking_url: link };
  if (/^(later|not yet|skip|no|none|i don'?t have (one|it)( yet)?|don'?t have (one|it)|n\/a|-)\b/i.test(text)) return { ok: true, booking_url: null };
  return { ok: false, again: "I need the link itself to put it on the button: it starts with https:// (for example https://calendly.com/your-name). Or say later, and the button goes to your contact page until you add it." };
}

export const BOOKING_LINK_QUESTION =
  "What's your booking link? Paste it from Calendly, Cal.com, Google Calendar or wherever people book time with you. If you don't have one yet, say later: the button goes to your contact page until you add it.";

/** The first step in one line, for the summary and for What I understood. */
export function goalLine(a: { visitor_goal?: Goal; goal_also?: Goal[]; booking_url?: string | null }): string {
  const g = a.visitor_goal ?? "email";
  const main = g === "book" ? `${GOAL_WORDS.book}${a.booking_url ? ` (at ${a.booking_url.replace(/^https:\/\//, "")})` : " (your booking link to come; until then the button goes to your contact page)"}` : GOAL_WORDS[g];
  const also = (a.goal_also ?? []).filter((x) => x !== g);
  return also.length ? `${main}. They can also ${also.map((x) => GOAL_WORDS[x]).join(", or ")}` : main;
}
