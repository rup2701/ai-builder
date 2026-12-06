import { z } from "zod";
import { FIELD_TYPES, MAX_FIELDS } from "./site-form";

/**
 * The company pack's brief (runner vertical-packs/company): the company's own words read from its site, and a few onboarding
 * inputs that steer structure, tone and direction. The words are checked by the mapper (import-to-company-brief.ts) and again
 * on every built page by the runner's company check, so this schema checks shape and safety, not style.
 */

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "a color like #483d8b");
/** A font of the look library (runner consulting look.md). */
const LibraryFontName = z.enum(["Inter", "Inter Tight", "Manrope", "Space Grotesk", "Satoshi", "Fraunces", "Newsreader", "Source Serif 4"]);
const text = z.string().trim().min(1).max(4000);
const paras = z.array(text).max(30);
const https = z.string().regex(/^https:\/\/\S+$/).max(500);
const email = z.string().trim().email().max(120);

/**
 * What the company interview collects after the read (company-interviewer.ts), or is set by hand.
 * Required: vertical, visitor_goal, language. The rest are optional, and a missing one changes the output as content.md says
 * (no proof: the proof block is off; no tone: professional and approachable, marked assumed; no color: the direction's default).
 */
export const ICON_STYLES = ["line", "filled", "photos", "illustrations", "type"] as const;
export const CompanyOnboarding = z.object({
  vertical: z.string().trim().min(2).max(160),
  serves: z.array(z.string().trim().min(1).max(80)).max(8).default([]),
  /** The main button: email, call, visit (the contact page), book (the booking link) or form (the form on the contact page). */
  visitor_goal: z.enum(["email", "call", "visit", "book", "form"]),
  /** Where visitors book a call, when the owner gave it (or the site linked a booking service). */
  booking_url: https.nullable().default(null),
  /** A contact form on the contact page, whose messages are sent to the owner. */
  contact_form: z.boolean().default(false),
  /**
   * The owner's own buttons, in order, labels word for word (the first is the main button): each opens a way to get in touch
   * (`goal`) or a page (`page`, a path; null when the old site had none by that name). Empty: the main button follows visitor_goal.
   */
  buttons: z.array(z.object({
    label: z.string().trim().min(1).max(40),
    goal: z.enum(["email", "call", "visit", "book", "form"]).optional(),
    page: z.string().max(200).regex(/^\//).nullable().optional(),
  })).max(3).default([]),
  tone: z.string().trim().min(2).max(80).default("professional and approachable"),
  tone_assumed: z.boolean().default(true),
  brand_color: hex.nullable().default(null),
  language: z.literal("en"),
  proof_available: z.boolean().default(false),
  team_label: z.string().trim().min(1).max(30).nullable().default(null),
  /** The owner's own words about colors, fonts, icons or look. Steers the direction; never shown as a sentence. */
  visual: z.string().trim().min(2).max(400).nullable().default(null),
  /** Icons and graphics: line or filled icons, photos of real work, illustrations, or type only. */
  icons: z.enum(ICON_STYLES).nullable().default(null),
  /** Sites or brands the owner admires, as links or names: cues for the look, never their words or layout. */
  inspiration: z.array(z.string().trim().min(2).max(200)).max(6).default([]),
});
export type CompanyOnboardingT = z.infer<typeof CompanyOnboarding>;

const Item = z.object({ name: z.string().trim().min(1).max(120), text: paras });
/**
 * A section of the site, kept whole: its heading, its own paragraphs, and the cards inside it (a heading one level down on the
 * source page, such as a package, a step or a case study), each with its own words. `from` is the page it came from.
 */
/**
 * How the section looked on the source page (site-shapes.ts): a row of cards, with columns and whether they carried icons,
 * pictures or bullet lists, or an accordion. A hint for the build, never a layout it must copy.
 */
export const SourceShape = z.object({
  kind: z.enum(["cards", "accordion"]),
  count: z.number().int().min(2).max(40),
  columns: z.number().int().min(1).max(6).optional(),
  icons: z.boolean().optional(),
  pictures: z.boolean().optional(),
  bullets: z.boolean().optional(),
});
const Section = z.object({ heading: z.string().trim().min(1).max(160), text: paras, items: z.array(Item).max(40).optional(), from: z.string().max(200).optional(), shape: SourceShape.optional() });
/** A photo is a path in the site's public folder, from content.images (the owner's own image). */
const PhotoPath = z.string().regex(/^\/[\w./-]+\.(jpe?g|png|webp|svg)$/i).max(200);
/** Where an image came from: a web address, or a file the owner gave us ("owner file: <name>"). */
const ImageSource = z.union([https, z.string().regex(/^owner file: [\w .()-]+\.(jpe?g|png|webp|svg)$/i).max(200)]);
const Person = z.object({
  name: z.string().trim().min(1).max(120), role: z.string().max(120).nullable(), bio: paras, photo: PhotoPath.nullable().optional(),
  /** A short line for the home page, chosen by the owner from the bio, word for word (a sentence of it, not a new one). */
  summary: z.string().trim().min(1).max(400).nullable().optional(),
}).refine((p) => !p.summary || p.bio.some((b) => b.includes(p.summary!)), { message: "a summary must be words from the person's own bio" });

export const CompanyContent = z.object({
  name: z.string().trim().min(1).max(120),
  legal_name: z.string().trim().min(1).max(160).nullable(),
  intro: z.object({ kicker: z.string().max(120).nullable(), heading: z.string().max(160).nullable(), text: paras }),
  offerings: z.object({ heading: z.string().max(160).nullable(), items: z.array(Item).max(40), shape: SourceShape.optional() }),
  sections: z.array(Section).max(60),
  team: z.object({
    heading: z.string().max(160).nullable(),
    label: z.string().max(30).nullable(),
    people: z.array(Person).max(40),
    /** The wider team, in groups (a city, a department), under groups_heading. */
    groups_heading: z.string().max(160).nullable().optional(),
    groups: z.array(z.object({ heading: z.string().trim().min(1).max(120), people: z.array(Person).max(60) })).max(20).optional(),
  }),
  partners: z.object({ heading: z.string().max(160).nullable(), items: z.array(Item.extend({ link: https.nullable() })).max(40) }),
  careers: z.object({ heading: z.string().max(160).nullable(), subheading: z.string().max(160).nullable(), text: paras, roles: z.array(text).max(40), apply_email: email.nullable() }),
  contact: z.object({
    heading: z.string().max(160).nullable(),
    sections: z.array(Section).max(10),
    email: email.nullable(),
    phone: z.string().max(40).nullable(),
    address: z.string().max(300).nullable(),
    hours: z.array(z.string().max(120)).max(14),
    socials: z.array(z.object({ network: z.string().max(30), url: https })).max(10),
    /** The contact form of the current site (site-form.ts): its fields in the site's own words. The new site posts it to the Builder. */
    form: z.object({
      fields: z.array(z.object({
        name: z.string().regex(/^[a-z0-9_]{1,48}$/),
        label: z.string().trim().min(1).max(80),
        type: z.enum(FIELD_TYPES),
        required: z.boolean(),
        options: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
      })).min(1).max(MAX_FIELDS),
      submit: z.string().max(40).nullable(),
      page: z.string().max(200),
    }).nullable().optional(),
  }),
  proof: z.object({ results: z.array(text).max(20), clients: z.array(text).max(40), quotes: z.array(z.object({ quote: text, author: z.string().max(120).nullable() })).max(20) }),
  images: z.array(z.object({
    src: ImageSource, role: z.string().max(30), use: z.boolean(), note: z.string().max(200).optional(), file: PhotoPath.optional(), alt: z.string().max(200).optional(),
    /** Where the owner wants it, for example what-we-do/top. */
    place: z.string().max(60).optional(),
    /** Stock the owner chose: the licence and the credit shown under it. */
    license: z.string().max(120).optional(), credit: z.string().max(120).optional(),
  }).refine((i) => i.role !== "stock" || !i.use || (Boolean(i.license) && Boolean(i.credit)), { message: "a stock picture in use needs its licence and a credit" })).max(120),
});
export type CompanyContentT = z.infer<typeof CompanyContent>;

export const BLOCK_IDS = ["intro", "offerings", "story", "partners", "team", "careers", "contact", "proof"] as const;

export const CompanyBrief = z.object({
  schema_version: z.literal("1.0"),
  purpose: z.string().max(600),
  site: z.object({ name: z.string().trim().min(1).max(120), kind: z.literal("company"), source_url: https, language: z.literal("en") }),
  onboarding: CompanyOnboarding,
  consent: z.union([
    z.object({ owner_confirmed: z.literal(true), confirmed_by: z.string().min(1).max(200), at: z.string(), quote: z.string().max(400).optional() }),
    z.object({ private_test: z.literal(true), by: z.string().min(1).max(200), at: z.string() }),
  ]),
  private_test: z.boolean().optional(),
  look: z.object({
    mode: z.literal("light"),
    direction: z.enum(["Editorial", "Precise", "Ledger"]),
    accent: hex.nullable(),
    /**
     * Fonts the owner chose on top of the direction's (kept from their current site, or asked for): the start of the owner's
     * changes to the base look (look.json). Each is a font of the look library. A missing one is the direction's.
     */
    fonts: z.object({ display: LibraryFontName.optional(), headings: LibraryFontName.optional(), labels: LibraryFontName.optional(), body: LibraryFontName.optional() }).optional(),
    /** What the company's current site uses, read from its CSS: a fact for the owner to keep or change, not a choice. */
    site_brand: z.object({
      heading: z.string().max(80).nullable(), body: z.string().max(80).nullable(), labels: z.string().max(80).nullable(),
      accent: hex.nullable(), background: hex.nullable(), dark: z.boolean(),
    }).nullable().optional(),
    owner_choices: z.array(z.object({ part: z.string(), value: z.string(), owner_words: z.string() })),
    should_feel: z.array(z.string()).max(8),
    should_not_look_like: z.array(z.string()).max(8),
  }),
  blocks: z.object({ off: z.array(z.enum(BLOCK_IDS)) }),
  content: CompanyContent,
  // A page's text, or text copied from one of the owner's images (a team slide), with a note saying so.
  source: z.object({ pages: z.array(z.object({ url: https, text: z.string().max(50_000), note: z.string().max(300).optional() })).min(1).max(20) }),
  fixes: z.array(z.object({ where: z.string(), from: z.string(), to: z.string(), why: z.string() })),
  dropped: z.array(z.string()),
  not_found: z.array(z.string()),
  noticed: z.array(z.string()),
});
export type CompanyBriefT = z.infer<typeof CompanyBrief>;

/** Checks a company brief. The error names the first field that is wrong, in plain words for the admin who runs it. */
export function validateCompanyBrief(input: unknown): { ok: true; brief: CompanyBriefT } | { ok: false; error: string } {
  const r = CompanyBrief.safeParse(input);
  if (r.success) return { ok: true, brief: r.data };
  const i = r.error.issues[0];
  return { ok: false, error: `The company brief is not right at ${i.path.join(".") || "the top"}: ${i.message}` };
}
