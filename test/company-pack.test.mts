import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fitLengths, importToCompanyBrief, mapPages, tokens, useSitePictures, MAX_SITE_IMAGES } from "../src/lib/builder/import-to-company-brief";
import { validateCompanyBrief } from "../src/lib/builder/company-brief";
import { companyPicturesWanted, fetchCompanyPictures, withoutPictures } from "../src/lib/builder/company-pictures";
import { makeCompanyInterviewer, linkIn, colorIn, picturesFound, COMPANY_ASK_LINK, COMPANY_NO_SITE } from "../src/lib/agents/company-interviewer";
import type { CompanyRead } from "../src/lib/builder/read-website";
import { briefCard, companyCard, isCompany, normalizePack } from "../src/lib/builder/site-brief";
import { extractPage, originalImage, planSubpages } from "../src/lib/builder/site-extract";
import { checklist, companyReadyText, packFor } from "../worker/site-build";
import { initialState } from "../src/lib/workspace/state";
import type { WorkspaceState } from "../src/lib/workspace/types";

/**
 * The company pack (runner vertical-packs/company): a made-up company whose pages, as the website reader returns them, have the
 * same quirks as a real website-builder site: cut-short copies before a Show More toggle, a card's text run together in one line,
 * a partner heading lost to the builder's hidden copies of the names, an empty heading, a copyright line and a cookie notice.
 */
let failed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, e); }
}

const BIO = "Mira taught reading for twelve years before starting Larkfield. She writes most of our programmes and still visits a classroom every week.";
const HOME = [
  "## Welcome to",
  "## Larkfield Learning",
  "We write reading programmes that todays teachers enjoy using.",
  "Contact Us",
  "## What we do",
  "## Reading programmes",
  "Graded books and lesson plans for ages five to eleven.",
  "## Teacher workshops",
  "Half-day sessions on phonics and reading for pleasure.",
  "## About Us",
  "## Mira Holt",
  BIO.slice(0, 60),
  "Show More",
  BIO,
  "Show Less",
  "## Tom Reyes",
  "Tom runs our workshops and the school visits.",
  "Meet our team of Experts",
  "## Our Partners",
  "## Brightpage",
  "## Inkwell Press",
  "The Brightpage app gives each child books at the right level. Brightpage is used in many schools.",
  "## Storyloop",
  "Storyloop turns a printed book into an audio story.",
  "Award-winning children's books in print and digital",
  "Our books are chosen by teachers, for teachers. Whatever you need in class, we have a title for it.",
  "We're Hiring!Join Our TeamIf you would like to work with us, write to us and attach your CV.",
  "## We're Hiring!",
  "## Join Our Team",
  "If you would like to work with us, write to us and attach your CV.",
  "Contact UsBetter yet, see us in person!We love visitors, so drop in during office hours.Larkfield Learning Ltdhello@larkfield.example",
  "## Better yet, see us in person!",
  "We love visitors, so drop in during office hours.",
  "## Larkfield Learning Ltd",
  "hello@larkfield.example",
  "Copyright © 2021 Larkfield Learning - All Rights Reserved.Powered by",
  "Copyright © 2021 Larkfield Learning - All Rights Reserved.",
  "Powered by",
  "## This website uses cookies.",
  "We use cookies to analyze website traffic.",
  "Accept",
].join("\n");
const CONTACT = ["## Contact Us", "## Let us help!", "Tell us what you need and we will reply soon.", "## Larkfield Learning Ltd", "## Hours", "Monday - Friday: 9am - 5pm", "Saturday - Sunday: Closed", "Copyright © 2021 Larkfield Learning - All Rights Reserved."].join("\n");
const WORK = ["About UsWhy we do it!We think every child should love a book.", "## About Us", "## Why we do it!", "We think every child should love a book."].join("\n");
const pages = [
  { url: "https://larkfield.example/", title: "Larkfield", text: HOME },
  { url: "https://larkfield.example/contact-us", title: "Contact", text: CONTACT },
  { url: "https://larkfield.example/what-we-do", title: "What we do", text: WORK },
];
const snap = { rootUrl: "https://larkfield.example/", pages, emails: ["hello@larkfield.example"], phones: [], socials: [{ network: "linkedin", url: "https://www.linkedin.com/company/larkfield" }], images: [{ src: "https://img.example/stock/1/:/rs=w:365,h:365", alt: "" }] };
const owner = { ownerConfirmed: true as const, confirmedBy: "owner@larkfield.example" };
const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.values(v).flatMap(strings) : []);

await test("cut-short copies and lines run together are dropped; the full lines stay", () => {
  const t = tokens(HOME).map((x) => ("h" in x ? `# ${x.h}` : x.p));
  assert.ok(!t.includes(BIO.slice(0, 60)), "the cut-short bio is gone");
  assert.equal(t.filter((x) => x === BIO).length, 1, "the full bio stays once");
  assert.ok(!t.some((x) => x.startsWith("We're Hiring!Join")), "a card run together into one line is gone");
  assert.ok(t.includes("Copyright © 2021 Larkfield Learning - All Rights Reserved."), "the real copyright line stays, so it can be listed as a fix");
});

await test("the pages are sorted into the parts of the site, word for word", () => {
  const { content: c } = mapPages(pages, { email: "hello@larkfield.example" });
  assert.equal(c.name, "Larkfield Learning");
  assert.equal(c.legal_name, "Larkfield Learning Ltd");
  assert.deepEqual(c.intro, { kicker: "Welcome to", heading: "Larkfield Learning", text: ["We write reading programmes that today's teachers enjoy using."] });
  assert.deepEqual(c.offerings.items.map((i) => i.name), ["Reading programmes", "Teacher workshops"]);
  assert.deepEqual(c.team.people.map((p) => [p.name, p.role, p.bio]), [["Mira Holt", null, [BIO]], ["Tom Reyes", null, ["Tom runs our workshops and the school visits."]]]);
  assert.deepEqual(c.careers, { heading: "We're Hiring!", subheading: "Join Our Team", text: ["If you would like to work with us, write to us and attach your CV."], roles: [], apply_email: "hello@larkfield.example" });
  assert.equal(c.contact.heading, "Contact Us");
  assert.deepEqual(c.contact.sections.map((s) => s.heading), ["Better yet, see us in person!", "Let us help!"]);
  assert.deepEqual(c.contact.hours, ["Monday - Friday: 9am - 5pm", "Saturday - Sunday: Closed"]);
  assert.deepEqual(c.sections, [{ heading: "Why we do it!", text: ["We think every child should love a book."], from: "/what-we-do" }], "another page's sections are kept whole; an empty one is dropped");
});

await test("partner text goes to the partner it names, even when the reader lost a heading", () => {
  const { content: c, noticed } = mapPages(pages);
  const by = Object.fromEntries(c.partners.items.map((p) => [p.name, p.text]));
  assert.deepEqual(by["Brightpage"], ["The Brightpage app gives each child books at the right level. Brightpage is used in many schools."]);
  assert.deepEqual(by["Storyloop"], ["Storyloop turns a printed book into an audio story."]);
  assert.deepEqual(by["Inkwell Press"], ["Award-winning children's books in print and digital", "Our books are chosen by teachers, for teachers. Whatever you need in class, we have a title for it."]);
  assert.deepEqual(c.partners.items.map((p) => p.name), ["Brightpage", "Storyloop", "Inkwell Press"], "in the order their text appears");
  assert.ok(noticed.some((n) => /Inkwell Press/.test(n) && /check/i.test(n)), "the match is listed for the owner to check");
});

await test("only the listed mechanical fixes are made, and furniture is listed as dropped", () => {
  const { fixes, dropped } = mapPages(pages);
  assert.deepEqual(fixes.map((f) => f.where), ["intro", "team", "footer"]);
  assert.equal(fixes[1].from, "Meet our team of Experts");
  assert.match(fixes[2].from, /^Copyright © 2021/);
  for (const d of ["the \"Contact Us\" button", "the \"Show More\" toggle", "the Powered by line", "cookie notice", "the \"Accept\" button"]) assert.ok(dropped.includes(d), d);
});

await test("the reader keeps the space between pieces of text set in separate elements, and nowhere else", () => {
  const p = extractPage('<html><title>AI-Accelerated MVP Development Studio | CreativeGray</title><body><h1><span>From Napkin Sketch</span><span>to Launch in 12 Weeks</span></h1><div><span>20+</span><span>Products Shipped</span></div><p><span>$</span><span>20.00</span></p><p>Ap<b>pnomics</b> builds sites.</p></body></html>', "https://creativegray.co/").page.text;
  assert.match(p, /^## From Napkin Sketch to Launch in 12 Weeks$/m);
  assert.match(p, /^20\+ Products Shipped$/m);
  assert.match(p, /^\$20\.00$/m, "a price stays together");
  assert.match(p, /^Appnomics builds sites\.$/m, "a styled part of a word stays in the word");
});

await test("the name is the candidate that matches the site address; a hero that is a promise is not the name", () => {
  const home = { url: "https://creativegray.co/", text: "## From Napkin Sketch to Launch in 12 Weeks\nFrom Napkin Sketch\nto Launch in 12 Weeks\nWe build MVPs for founders who need to launch fast." };
  const { content: c } = mapPages([home], { title: "AI-Accelerated MVP Development Studio | CreativeGray" });
  assert.equal(c.name, "CreativeGray");
  assert.equal(c.intro.heading, "From Napkin Sketch to Launch in 12 Weeks", "the hero stays the hero");
  assert.ok(!c.intro.text.includes("From Napkin Sketch") && !c.intro.text.includes("to Launch in 12 Weeks"), "the heading's pieces are not kept as paragraphs too");
  // A hero that is the name still wins, as on Whitecube and Larkfield.
  assert.equal(mapPages(pages).content.name, "Larkfield Learning");
});

await test("a line too long to be a title never fails the brief: it becomes text, word for word (allisonbliss.com)", () => {
  // A menu of services in an h3 (174 characters) used to become a card name and fail the whole brief at items.0.name.
  const menu = "♦ Business & Marketing Services ♦ Social Media Management ♦ Publicity ♦ Websites ♦ Content ♦ Design ♦ Walks With Bliss ♦ More . . . Enterprise and Entrepreneurial Businesses.";
  const banner = `Total marketing services for every kind of business, from the first plan to the last post, ${"with care and with patience, ".repeat(3)}every single day.`;
  const store = { url: "https://larkfield.example/store/", text: [
    "## Store", "Total Marketing Services. Total Bliss.",
    `### ${menu}`, "Social Media Management and Publicity for small businesses.",
    "### Company Profile | $27.99", "Answer a few questions and get a company profile.",
    `## ${banner}`, "Everything you need to grow, in one place.",
  ].join("\n") };
  const { brief } = importToCompanyBrief({ ...snap, pages: [...pages, store] }, owner, { vertical: "marketing agency" });
  const v = validateCompanyBrief(brief);
  assert.ok(v.ok, v.ok ? "" : v.error);
  const s = brief.content.sections.filter((x) => x.from === "/store/");
  const all = s.flatMap((x) => [x.heading, ...x.text, ...(x.items ?? []).flatMap((i) => [i.name, ...i.text])]);
  assert.ok(all.includes(menu), "the long line is kept, word for word");
  assert.ok(all.includes(banner), "the long section heading is kept, word for word");
  assert.ok(s.every((x) => (x.items ?? []).every((i) => i.name.length <= 120) && x.heading.length <= 160));
  assert.ok(s.some((x) => x.items?.some((i) => i.name === "Company Profile | $27.99")), "a real card after it is still a card");
});

await test("long names elsewhere: a role becomes bio, a name too long and long hours are listed, never a failed brief", () => {
  const { brief } = importToCompanyBrief(snap, owner, { vertical: "education services" });
  const c = structuredClone(brief.content);
  const long = "x".repeat(130);
  c.team.people = [{ name: "Mira Holt", role: `Founder ${long}`, bio: ["Mira writes."], photo: null }, { name: long, role: null, bio: [], photo: null }];
  c.contact.hours = ["Mon to Fri 9 to 5", long];
  c.offerings.heading = "y".repeat(170);
  const dropped = new Set<string>();
  fitLengths(c, dropped);
  assert.deepEqual(c.team.people.map((p) => p.name), ["Mira Holt"]);
  assert.equal(c.team.people[0].role, null);
  assert.equal(c.team.people[0].bio[0], `Founder ${long}`);
  assert.deepEqual(c.contact.hours, ["Mon to Fri 9 to 5"]);
  assert.equal(c.offerings.heading, null);
  assert.equal(dropped.size, 3);
  assert.ok(validateCompanyBrief({ ...brief, content: c }).ok);
});

await test("a big site fits the brief: every page keeps its share of 60 sections, in order, and the rest are listed as dropped", () => {
  // A long page (a blog or a news list) with 75 headed blocks used to make the whole brief fail at content.sections.
  const long = { url: "https://larkfield.example/what-we-do", text: Array.from({ length: 75 }, (_, i) => `## Story ${i + 1}\nThis is what happened in story number ${i + 1}.`).join("\n") };
  const about = { url: "https://larkfield.example/about", text: "## How we started\nWe started in a spare room in 2015." };
  const many = { ...snap, pages: [...pages, long, about, ...Array.from({ length: 22 }, (_, i) => ({ url: `https://larkfield.example/p${i}`, text: "A small page." }))] };
  const { brief } = importToCompanyBrief(many, owner, { vertical: "education services" });
  assert.ok(validateCompanyBrief(brief).ok, "the brief is valid");
  assert.equal(brief.content.sections.length, 60);
  assert.ok(brief.content.sections.some((s) => s.heading === "How we started"), "a small page is not crowded out by a long one");
  assert.equal(brief.content.sections[0].heading, pages.some((p) => /Why we do it/.test(p.text)) ? "Why we do it!" : "Story 1", "the site's own order");
  assert.ok(brief.dropped.some((d) => /more sections than a site page holds: "Story/.test(d)), "the left-out sections are named");
  assert.equal(brief.source.pages.length, 20, "the source record holds 20 pages");
  assert.ok(brief.dropped.some((d) => /the page https:\/\/larkfield\.example\/p\d+ \(the brief holds 20 pages\)/.test(d)), "pages past 20 are listed");
  // Every kept section is still word for word in the source the check reads.
  const source = brief.source.pages.map((p) => p.text).join("\n");
  for (const s of brief.content.sections) for (const t of s.text) assert.ok(source.includes(t), t);
});

await test("content first: cards stay with their section, labels stay text, stats stay whole, a contact page is contact", () => {
  const home = { url: "https://studio.example/", text: [
    "## We build first products for founders", "We take on two products a year.",
    "20+ Products Shipped", "20+", "Products Shipped",
    "## Packages designed for doers", "Pick the one that fits.",
    "### Basic", "Includes:", "A clickable prototype in four weeks.",
    "### Premium", "A first release in eight weeks.",
    "## Our Services", "### MVP Development", "From idea to first release.", "### Design and Research", "What to build, and why.",
    "## Built with proven frameworks", "We use what lasts.",
  ].join("\n") };
  const contact = { url: "https://studio.example/contact-us", text: ["## Great projects start with a conversation", "Tell us what you are building.", "## FAQs", "### How long does it take?", "Most projects take twelve weeks."].join("\n") };
  const { content: c } = mapPages([home, contact]);
  assert.deepEqual(c.offerings.items.map((i) => i.name), ["MVP Development", "Design and Research"], "the services are the cards under Our Services, nothing after");
  const pk = c.sections.find((s) => s.heading === "Packages designed for doers")!;
  assert.deepEqual(pk.items?.map((i) => i.name), ["Basic", "Premium"], "the packages stay with their section");
  assert.deepEqual(pk.items?.[0].text, ["Includes:", "A clickable prototype in four weeks."], "a label ending in a colon stays as text in its card");
  assert.ok(c.sections.some((s) => s.heading === "Built with proven frameworks"), "a section after the services is its own section");
  assert.ok(c.proof.results.includes("20+ Products Shipped") && !c.intro.text.includes("20+") && !c.proof.results.includes("20+"), "a stat stays whole, as a result");
  assert.equal(c.contact.sections[0]?.heading, "Great projects start with a conversation", "a contact page's heading is contact");
  assert.ok(c.sections.some((s) => s.heading === "FAQs" && s.items?.[0]?.name === "How long does it take?"), "a FAQ on the contact page is a section with its questions");
  // Services whose names are tabs the reader cannot keep: their text is kept, in order, under the services heading.
  const tabs = mapPages([{ url: "https://tabs.example/", text: "## Tabs Co\nWe build things.\n## Our Services\nFour ways we help.\nOur flagship program for founders.\n### Includes:\nWeekly demos\n## Built to last\nWe use what lasts." }]).content;
  const svc = tabs.sections.find((s) => s.heading === "Our Services");
  assert.deepEqual(svc?.text, ["Four ways we help.", "Our flagship program for founders.", "Includes:", "Weekly demos"], "no service line is set aside");
  assert.ok(tabs.sections.some((s) => s.heading === "Built to last"));
  // A page that uses one heading level for everything reads as before.
  const flat = mapPages([{ url: "https://flat.example/", text: "## Flat Co\nWe make things.\n## Our Services\n## Repairs\nWe fix things.\n## Painting\nWe paint things." }]).content;
  assert.deepEqual(flat.offerings.items.map((i) => i.name), ["Repairs", "Painting"]);
});

await test("the brief: owner confirmed, every word from the source, proof off, the brand color as an owner choice", () => {
  const { brief, notFound } = importToCompanyBrief(snap, owner, { vertical: "education services", brand_color: "#483d8b", team_label: "Founders" });
  assert.ok(validateCompanyBrief(brief).ok);
  const source = pages.map((p) => p.text.replace(/^## /gm, "")).join("\n") + brief.fixes.map((f) => f.to).join("\n");
  const content = { ...brief.content, team: { ...brief.content.team, label: null }, images: [], contact: { ...brief.content.contact, socials: [] }, sections: brief.content.sections.map(({ from: _from, ...rest }) => rest) };
  for (const s of strings(content)) assert.ok(source.includes(s), `not in the source: ${s}`);
  assert.deepEqual(brief.blocks.off, ["proof"]);
  assert.equal(brief.look.direction, "Editorial");
  assert.deepEqual(brief.look.owner_choices, [{ part: "accent", value: "#483d8b", owner_words: "Our brand color, set at onboarding." }]);
  assert.equal(brief.onboarding.visitor_goal, "email", "the site gives an email, so visitors are asked to email");
  assert.equal(brief.onboarding.tone_assumed, true);
  for (const n of ["results with numbers", "client names", "testimonials", "street address", "phone number", "team photos", "partner logos"]) assert.ok(notFound.includes(n), n);
  assert.ok(brief.noticed.some((n) => /invites a visit/.test(n)), "a visit invitation with no address is noticed");
  assert.equal(brief.content.images[0].use, false, "pictures are never used until the owner says so");
});

await test("the brief refuses without consent, without a vertical, and an email goal with no email", () => {
  assert.throws(() => importToCompanyBrief(snap, {} as never, { vertical: "tutoring" }), /confirmed/);
  assert.throws(() => importToCompanyBrief(snap, owner, {}), /vertical/);
  assert.throws(() => importToCompanyBrief({ ...snap, emails: [], pages: pages.map((p) => ({ ...p, text: p.text.replace(/hello@larkfield\.example/g, "") })) }, owner, { vertical: "tutoring", visitor_goal: "email" }), /no email/);
  assert.throws(() => importToCompanyBrief(snap, owner, { vertical: "tutoring", brand_color: "purple" }), /brand_color is not right/);
  const t = importToCompanyBrief(snap, { privateTest: true, by: "admin" }, { vertical: "tutoring" }).brief;
  assert.equal(t.private_test, true);
});

await test("a wrong article (an unique) is a mechanical fix, listed with its reason, also in partner text", () => {
  const page = { url: "https://larkfield.example/", title: "Larkfield", text: ["## Welcome to", "## Larkfield Learning", "We give each child an unique path.", "## Our Partners", "## Brightpage", "Brightpage offers an useful app for a university course."].join("\n") };
  const { content, fixes } = mapPages([page]);
  assert.deepEqual(content.intro.text, ["We give each child a unique path."]);
  assert.deepEqual(content.partners.items[0].text, ["Brightpage offers a useful app for a university course."], "a university stays as it is");
  assert.equal(fixes.length, 2);
  assert.match(fixes[0].why, /you sound/);
});

await test("a home page summary must be words from the person's own bio", () => {
  const { brief } = importToCompanyBrief(snap, owner, { vertical: "education services" });
  const people = (summary: string) => ({ ...brief, content: { ...brief.content, team: { ...brief.content.team, people: brief.content.team.people.map((p, i) => (i === 0 ? { ...p, summary } : p)) } } });
  assert.ok(validateCompanyBrief(people("Mira taught reading for twelve years before starting Larkfield.")).ok);
  assert.equal(validateCompanyBrief(people("Mira is the best reading teacher in the country.")).ok, false, "a summary that is not in the bio is refused");
});

await test("the reader reads What we do, team, partners and careers pages", () => {
  const { chosen } = planSubpages([{ href: "https://larkfield.example/what-we-do", text: "What we do" }, { href: "https://larkfield.example/careers", text: "Careers" }, { href: "https://larkfield.example/blog", text: "Blog" }], "https://larkfield.example/");
  assert.deepEqual(chosen, ["https://larkfield.example/what-we-do", "https://larkfield.example/careers"]);
});

await test("the reader takes a lazy-loaded picture's real address, not the blank placeholder", () => {
  const html = `<html><body><img src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" data-srclazy="//img.example.com/ip/site/team-photo.jpeg"><img src="https://img.example.com/ip/site/plain.jpg"></body></html>`;
  assert.deepEqual(extractPage(html, "https://larkfield.example/").images.map((i) => i.src), ["https://img.example.com/ip/site/team-photo.jpeg", "https://img.example.com/ip/site/plain.jpg"]);
});

await test("a brief with owner photos and a wider team in groups is valid; a photo must be a path in the site", () => {
  const { brief } = importToCompanyBrief(snap, owner, { vertical: "education services" });
  const withTeam = {
    ...brief,
    content: {
      ...brief.content,
      images: [{ src: "https://img.example.com/ip/site/mira.jpg", file: "/team/mira-holt.jpg", role: "portrait", use: true, alt: "Mira Holt" }],
      team: { ...brief.content.team, people: brief.content.team.people.map((p, i) => (i === 0 ? { ...p, photo: "/team/mira-holt.jpg" } : p)), groups_heading: "Meet the team", groups: [{ heading: "Leeds Team", people: [{ name: "Sam Ola", role: "Editor", bio: ["Sam edits our books."], photo: null }] }] },
    },
    source: { pages: [...brief.source.pages, { url: "https://img.example.com/ip/site/team.png", text: "Sam Ola Editor Sam edits our books.", note: "Copied from the owner's team image." }] },
  };
  assert.ok(validateCompanyBrief(withTeam).ok);
  const bad = { ...withTeam, content: { ...withTeam.content, team: { ...withTeam.content.team, people: [{ name: "X", role: null, bio: [], photo: "https://elsewhere.example/x.jpg" }] } } };
  assert.equal(validateCompanyBrief(bad).ok, false, "a photo from another site is refused");
  const stock = { src: "https://images.unsplash.com/photo-1", file: "/what-we-do/classroom.jpg", role: "stock", use: true, alt: "A classroom" };
  const withStock = (img: Record<string, unknown>) => ({ ...withTeam, content: { ...withTeam.content, images: [...withTeam.content.images, img] } });
  assert.equal(validateCompanyBrief(withStock(stock)).ok, false, "stock in use without a licence and a credit is refused");
  assert.ok(validateCompanyBrief(withStock({ ...stock, license: "Unsplash License", credit: "Photo: Quilia on Unsplash", place: "what-we-do/top" })).ok, "stock the owner chose, with its licence and credit, is valid");
  assert.ok(validateCompanyBrief(withStock({ src: "owner file: larkfield-logo.svg", file: "/brand/larkfield-logo.svg", role: "logo", use: true, alt: "Larkfield Learning", place: "header, footer" })).ok, "a logo file the owner gave us is valid");
  assert.equal(validateCompanyBrief(withStock({ src: "/Users/someone/logo.svg", file: "/brand/logo.svg", role: "logo", use: true })).ok, false, "a local path is not a source");
});

// ---- the Builder flow: link, what was found, five short questions, brief ----
const read = async (): Promise<CompanyRead> => ({ snap, facts: { name: "Larkfield", kind: "reading programmes" }, costUsd: 0.003, inputTokens: 100, outputTokens: 50 });
const start = (): WorkspaceState => ({ ...initialState(), msgs: [], nextId: 1, phase: "intake", sitePack: "company" });
const last = (s: WorkspaceState) => (s.msgs[s.msgs.length - 1] as { text: string }).text;
type B = { onboarding: { vertical: string; serves: string[]; visitor_goal: string; tone: string; tone_assumed: boolean; brand_color: string | null }; look: { accent: string | null; owner_choices: { part: string; owner_words: string }[] }; consent: { owner_confirmed?: true; quote?: string }; private_test?: boolean };
async function answerAll(ai: ReturnType<typeof makeCompanyInterviewer>, s: WorkspaceState, answers: string[], ctx?: { isAdmin?: boolean; userEmail?: string }) {
  for (const a of answers) s = (await ai.turn(s, a, ctx)).state;
  return s;
}

await test("a gallery page keeps all its pictures, and the brief keeps a full gallery (General Creative Services had 28 on one page)", () => {
  const imgs = Array.from({ length: 45 }, (_, i) => `<h2>Project ${i + 1}</h2><img src="https://images.example/p${i + 1}.jpg" alt="Drawing ${i + 1}">`).join("");
  assert.equal(extractPage(`<html><body>${imgs}</body></html>`, "https://gcs.example/gallery").images.length, 45);
  assert.ok(MAX_SITE_IMAGES >= 60, "the brief keeps enough pictures for a gallery");
});

await test("company flow: a link is read, the owner sees what was found, and the first question follows; nobody is asked if it is their site", async () => {
  const ai = makeCompanyInterviewer(read);
  const r = await ai.turn(start(), "our site is larkfield.example");
  assert.match(last(r.state), /Reading programmes and Teacher workshops/);
  assert.match(last(r.state), /Mira Holt and Tom Reyes/);
  assert.match(last(r.state), /Not on your site.*street address/s);
  assert.match(last(r.state), /what does Larkfield Learning do, in a sentence\? From your site it looks like: reading programmes/);
  assert.doesNotMatch(last(r.state), /Is this your company's website/);
  assert.ok(!r.state.site?.brief, "nothing is saved before the questions");
  assert.equal(r.usage?.costUsd, 0.003);
});

await test("company flow: five answers make the brief, with the owner's words kept and the link as their word", async () => {
  const ai = makeCompanyInterviewer(read);
  const a = await ai.turn(start(), "https://larkfield.example");
  const s = await answerAll(ai, a.state, [
    "We write reading programmes and train teachers to use them.",
    "primary schools, reading teachers and parents",
    "email",
    "calm and warm, our brand color is #483D8B",
    "classic serif, simple line icons, we like stripe.com",
    "add a light mode",
    "yes",
  ]);
  const brief = s.site?.brief as unknown as B;
  assert.equal(s.phase, "summary");
  assert.equal(brief.onboarding.vertical, "We write reading programmes and train teachers to use them");
  assert.deepEqual(brief.onboarding.serves, ["primary schools", "reading teachers", "parents"]);
  assert.equal(brief.onboarding.visitor_goal, "email");
  assert.equal(brief.onboarding.tone, "calm and warm");
  assert.equal(brief.onboarding.tone_assumed, false);
  assert.equal(brief.look.accent, "#483d8b");
  assert.ok(brief.look.owner_choices.some((c) => c.owner_words === "add a light mode"), "what to do differently is an owner choice, in their words");
  assert.equal(brief.consent.owner_confirmed, true);
  assert.equal(brief.consent.quote, "https://larkfield.example", "the link message is the owner's word");
  assert.equal((brief as unknown as { look: { direction: string } }).look.direction, "Editorial", "classic serif points to Editorial");
  assert.deepEqual((brief as unknown as { onboarding: { inspiration: string[]; icons: string } }).onboarding.inspiration, ["https://stripe.com"]);
  assert.equal((brief as unknown as { onboarding: { icons: string } }).onboarding.icons, "line");
  assert.match(last(s), /Saved\. The brief for Larkfield Learning is ready.*Editorial: classic serif headlines in Fraunces.*#483d8b/s);
  const c = await ai.turn(s, "what now?");
  assert.match(last(c.state), /Press Build my site/);
});

await test("company flow: yes takes the suggestion, skip keeps the defaults, and an unclear answer gets one plain line", async () => {
  const ai = makeCompanyInterviewer(read);
  const a = await ai.turn(start(), "larkfield.example");
  const beforeSave = await answerAll(ai, a.state, ["yes", "skip", "yes", "skip", "not really", "sounds good", "no"]);
  assert.match(last(beforeSave), /Tone and style: professional and approachable \(my default\).*Does this look right\?/s, "the summary comes before saving, and says what is a default");
  assert.ok(!beforeSave.site?.brief, "nothing saved before the owner says yes to the summary");
  const s = await answerAll(ai, beforeSave, ["yes"]);
  const brief = s.site?.brief as unknown as B;
  assert.equal(brief.onboarding.vertical, "reading programmes", "yes takes what the site suggested");
  assert.deepEqual(brief.onboarding.serves, []);
  assert.equal(brief.onboarding.visitor_goal, "email", "yes takes the suggested first step");
  assert.equal(brief.onboarding.tone_assumed, true, "no feel given: the default, marked as assumed");
  assert.match(last(s), /^Saved\./);
  // An answer code cannot read is asked again in one plain line, and nothing moves on.
  const b = await ai.turn(a.state, "yes");
  const unclear = await ai.turn(b.state, "hmm");
  assert.equal((await ai.turn(unclear.state, "maybe later")).state.company?.step, "serves");
  const g = await answerAll(ai, b.state, ["skip"]);
  // An answer with no way to get in touch in it is not refused: the suggestion is used, said back, and the interview moves on.
  const goal = await ai.turn(g, "whatever works");
  assert.equal(goal.state.company?.step, "tone");
  assert.match(last(goal.state), /Visitors will be invited to email you\. I couldn't turn "whatever works" into a button I can make yet.*passed them to the Appnomics team as a request\./);
  assert.deepEqual(goal.requests, [{ missing: "a way for visitors to get in touch", words: "whatever works" }], "the route files it for the team");
  const yes = await ai.turn(g, "yes");
  assert.equal(yes.requests, undefined, "a yes to the suggestion files nothing");
});

await test("company flow: booking a call and a form are understood, the link is asked once, and nothing is dropped", async () => {
  const ai = makeCompanyInterviewer(read);
  const a = await ai.turn(start(), "larkfield.example");
  const g = await answerAll(ai, a.state, ["yes", "skip"]);
  // RP's own answer on the Creative Gray build.
  const goal = await ai.turn(g, "book a consultation or a fill form");
  assert.equal(goal.state.company?.step, "goalLink");
  assert.match(last(goal.state), /Visitors will be invited to book a call with you \(your booking link to come.*\)\. They can also send you a message with a form on your contact page\..*Messages from the form come to your email\.\n\nWhat's your booking link\?/s);
  const unclear = await ai.turn(goal.state, "it's on calendly");
  assert.equal(unclear.state.company?.step, "goalLink", "no link in it: asked once more, with why");
  assert.match(last(unclear.state), /starts with https:\/\//);
  const linked = await ai.turn(unclear.state, "https://calendly.com/larkfield/intro");
  assert.equal(linked.state.company?.step, "tone");
  assert.match(last(linked.state), /^Your booking link: calendly\.com\/larkfield\/intro\. The main button opens it\./);
  const s = await answerAll(ai, linked.state, ["skip", "not really", "sounds good", "no", "yes"]);
  const brief = s.site?.brief as unknown as { onboarding: { visitor_goal: string; booking_url: string; contact_form: boolean }; look: { owner_choices: { part: string; owner_words: string }[] }; not_found: string[] };
  assert.equal(brief.onboarding.visitor_goal, "book");
  assert.equal(brief.onboarding.booking_url, "https://calendly.com/larkfield/intro");
  assert.equal(brief.onboarding.contact_form, true);
  assert.ok(brief.look.owner_choices.some((c) => c.part === "first step for visitors" && c.owner_words === "book a consultation or a fill form"));
  assert.ok(!brief.not_found.includes("booking link"));
  // Later: no link yet, the button goes to the contact page, and the brief lists it as not found.
  const later = await answerAll(ai, goal.state, ["later", "skip", "not really", "sounds good", "no", "yes"]);
  const b2 = later.site?.brief as unknown as { onboarding: { booking_url: string | null }; not_found: string[] };
  assert.equal(b2.onboarding.booking_url, null);
  assert.ok(b2.not_found.includes("booking link"));
});

await test("company flow: a missing link, no site, and a private test for admins only", async () => {
  const ai = makeCompanyInterviewer(read);
  // The first reply welcomes before it asks; a later reminder is the short line.
  const hello = await ai.turn(start(), "hello");
  assert.match(last(hello.state), /^Welcome! I'm Scout, and I'll help you make your new website\.\n\nDo you have an existing site we can use for content\?/);
  assert.equal(last((await ai.turn(hello.state, "hmm")).state), COMPANY_ASK_LINK);
  // The Home card sends the company's name first; Scout then asks for an existing site to use for content.
  const named = await ai.turn(start(), "A new website for my company, Larkfield Learning");
  assert.match(last(named.state), /^Welcome, Larkfield Learning! I'm Scout/, "greeted by name");
  assert.match(COMPANY_ASK_LINK, /existing site that can be used for content/);
  // No site yet: a plain answer, not the same question again.
  assert.equal(last((await ai.turn(named.state, "No, we don't have one")).state), COMPANY_NO_SITE);
  // During the questions, a sentence that mentions another site is an answer, not a new read.
  const a = await ai.turn(start(), "larkfield.example");
  const about = await ai.turn(a.state, "We write reading programmes, a bit like readingeggs.com but for schools");
  assert.equal(about.state.company?.url, "https://larkfield.example");
  assert.equal(about.state.company?.step, "serves");
  const five = ["yes", "skip", "yes", "skip", "not really", "sounds good", "no", "yes"];
  const notAdmin = await answerAll(ai, (await ai.turn(start(), "larkfield.example, this is a private test")).state, five);
  assert.ok(!(notAdmin.site?.brief as unknown as B).private_test, "only admins may save a private test");
  const adminCtx = { isAdmin: true, userEmail: "rp@example.com" };
  const admin = await answerAll(ai, (await ai.turn(start(), "larkfield.example, this is a private test", adminCtx)).state, five, adminCtx);
  assert.equal((admin.site?.brief as unknown as B).private_test, true);
});

await test("links and colors are found in plain messages", () => {
  assert.equal(linkIn("see whitecubelearning.com please"), "https://whitecubelearning.com");
  assert.equal(linkIn("http://a.example/x."), "https://a.example/x");
  assert.equal(linkIn("mail me at a@b.com"), null);
  assert.equal(colorIn("brand #483D8B"), "#483d8b");
  assert.equal(colorIn("no color"), null);
});

await test("pack helpers, the side pane card and the worker know the company pack", () => {
  assert.equal(normalizePack("company"), "company");
  assert.ok(isCompany("company"));
  const { brief } = importToCompanyBrief(snap, owner, { vertical: "education services" });
  const b = brief as unknown as Record<string, unknown>;
  assert.equal(briefCard(b).name, "Larkfield Learning", "the general card does not break on a company brief");
  const cc = companyCard(b);
  assert.deepEqual([cc.name, cc.offerings.length, cc.people.length, cc.partners.length], ["Larkfield Learning", 2, 2, 3]);
  assert.deepEqual(packFor(b), { id: "company", specs: "vertical-packs/company/specs", label: "company", static: true });
  const items = checklist(b);
  assert.ok(items.some((i) => /Not on your old site.*street address/.test(i)));
  assert.ok(items.some((i) => /current year/.test(i)));
  assert.ok(items.some((i) => /today's/.test(i)));
  assert.match(companyReadyText(b), /couldn't find these.*testimonials/s);
  assert.doesNotMatch(companyReadyText(b), /\?$/, "no questions to answer first");
});

await test("stats in the hero are results with numbers, word for word; services written as text count as what you offer; the summary goes page by page", async () => {
  const { isStat } = await import("../src/lib/builder/import-to-company-brief");
  const { foundText } = await import("../src/lib/agents/company-interviewer");
  for (const s of ["20+ Products Shipped", "$8M+ Raised by Founders", "80% Still Operating", "500,000+ Lines of Code Written"]) assert.ok(isStat(s), s);
  for (const s of ["Build a telehealth platform that handles 100K+ consultations", "2014 was the year we started building products for founders", "Contact Us"]) assert.ok(!isStat(s), s);
  const home = { url: "https://studio.example/", text: ["## Welcome to", "## Studio Example", "We build first products.", "20+ Products Shipped", "## Our Services", "Our flagship program for founders.", "Week 0-3: Validation"].join("\n") };
  const pk = { url: "https://studio.example/mvp-packages", text: ["## Packages designed for doers", "### Basic", "A prototype.", "### Pro", "A full release."].join("\n") };
  const { brief } = importToCompanyBrief({ rootUrl: "https://studio.example/", pages: [home, pk], emails: ["hi@studio.example"], phones: [], socials: [], images: [] }, owner, { vertical: "software studio" });
  assert.deepEqual(brief.content.proof.results, ["20+ Products Shipped"]);
  assert.ok(!brief.content.intro.text.includes("20+ Products Shipped"), "moved, not copied");
  assert.ok(!brief.not_found.includes("what you offer") && !brief.not_found.includes("results with numbers"));
  assert.ok(!brief.blocks.off.includes("proof"), "the proof block is on");
  const t = foundText(brief, 2);
  assert.match(t, /Your results: 20\+ Products Shipped/);
  assert.match(t, /Your services, as written under "Our Services"/);
  assert.match(t, /MVP Packages: Packages designed for doers \(2 cards\)/);
});

await test("no preference about the look: Scout proposes one with a reason, and the owner can name a part to change at the review", async () => {
  const ai = makeCompanyInterviewer(read);
  const a = await ai.turn(start(), "larkfield.example");
  const p = await answerAll(ai, a.state, ["We build software for schools", "skip", "yes", "bold and modern", "not really"]);
  assert.match(last(p), /Here's what I'd suggest, to match the feel you want \(bold and modern\): Precise: clean, modern headlines in Inter with labels in Space Grotesk/);
  assert.match(last(p), /Sounds good, or would you change anything\?/);
  // The owner's own take instead of a yes is read as their visual answer.
  const own = await ai.turn(p, "actually a classic serif");
  assert.equal(own.state.company?.answers?.direction, "Editorial");
  const review = await answerAll(ai, own.state, ["no"]);
  assert.match(last(review), /Visual design: Editorial/);
  // Naming a part asks it again, then the review comes back.
  const again = await ai.turn(review, "change the visual design");
  assert.equal(again.state.company?.step, "visual");
  const back = await ai.turn(again.state, "clean and modern, our color #2d6a4f");
  assert.equal(back.state.company?.step, "review");
  assert.match(last(back.state), /Visual design: Precise.*#2d6a4f/s);
  const saved = await ai.turn(back.state, "yes");
  assert.equal((saved.state.site?.brief as unknown as { look: { direction: string; accent: string } }).look.direction, "Precise");
});

await test("the direction comes from the owner's visual words, then tone, then what the company does", async () => {
  const { chooseDirection, iconStyleIn, linksIn } = await import("../src/lib/builder/company-direction");
  assert.equal(chooseDirection({ visual: "classic serif", tone: "bold", vertical: "software studio" }).direction, "Editorial", "visual words win");
  assert.equal(chooseDirection({ tone: "confident and direct", vertical: "a learning company" }).direction, "Precise", "then tone");
  assert.equal(chooseDirection({ vertical: "We do bookkeeping and tax returns for small firms" }).direction, "Ledger", "then what they do");
  assert.equal(chooseDirection({ vertical: "We build MVPs for founders" }).direction, "Precise");
  assert.equal(chooseDirection({}).direction, "Editorial", "the default");
  assert.equal(iconStyleIn("simple line icons please"), "line");
  assert.equal(iconStyleIn("photos of our team at work"), "photos");
  assert.equal(iconStyleIn("no icons, just type"), "type");
  assert.deepEqual(linksIn("we like stripe.com, https://linear.app and mail me at a@b.com"), ["https://stripe.com", "https://linear.app"]);
});

await test("a yes said in a sentence takes the suggestion; a yes that goes on to change it is an answer", async () => {
  const { parseAnswer } = await import("../src/lib/agents/company-interviewer");
  const f = { name: "CreativeGray", kind: "AI-accelerated MVP studio", email: "hi@x.example" };
  for (const t of ["yes you got it right", "Yes, that's right", "that's it, spot on", "yep", "correct"]) {
    const r = parseAnswer("about", t, f);
    assert.ok(r.ok && r.set.vertical === "AI-accelerated MVP studio", t);
  }
  const but = parseAnswer("about", "yes, but we also rescue stalled MVPs", f);
  assert.ok(but.ok && but.set.vertical === "yes, but we also rescue stalled MVPs", "a yes with a but is their own sentence");
  // After a proposal, and at the summary, a yes with a but changes the look or names the part, never just saves.
  const tweak = parseAnswer("visualConfirm", "yes, but more classic serif", f, { direction: "Precise" });
  assert.ok(tweak.ok && tweak.set.direction === "Editorial", "the but is read as their own take");
  assert.equal(parseAnswer("review", "yes but change the tone", f).ok, false, "not saved");
  const own = parseAnswer("about", "We build the first version of software for founders", f);
  assert.ok(own.ok && own.set.vertical === "We build the first version of software for founders");
});

await test("what code took from an answer shows as What I understood, and never just repeats the owner's words", async () => {
  const ai = makeCompanyInterviewer(read);
  const a = await ai.turn(start(), "larkfield.example");
  type M = { understood?: string; question?: string; text: string };
  const lastMsg = (s: WorkspaceState) => s.msgs[s.msgs.length - 1] as unknown as M;
  const yes = await ai.turn(a.state, "yes you got it right");
  assert.equal(lastMsg(yes.state).understood, "Larkfield Learning: reading programmes. I'll use that to steer the design.");
  assert.match(lastMsg(yes.state).question ?? "", /Who are your customers/);
  const own = await ai.turn(a.state, "We write reading programmes for schools");
  assert.equal(lastMsg(own.state).understood, undefined, "their own sentence is not repeated back");
  const serves = await ai.turn(yes.state, "schools, teachers and parents");
  assert.equal(lastMsg(serves.state).understood, "Your customers: schools, teachers and parents.");
  const goal = await ai.turn(serves.state, "yes");
  assert.equal(lastMsg(goal.state).understood, "Visitors will be invited to email you.");
  const tone = await ai.turn(goal.state, "calm and warm, brand color #483d8b");
  assert.equal(lastMsg(tone.state).understood, "Tone: calm and warm. Brand color: #483d8b, the one accent.");
  const look = await ai.turn(tone.state, "classic serif, illustrations, we like ideo.com");
  assert.match(lastMsg(look.state).understood ?? "", /^Look: Editorial: classic serif headlines in Fraunces.*illustrations\. Sites you admire, for cues only: ideo\.com\.$/);
  // A site admired, pasted on its own as the answer, is an answer: the interview goes on, and the company site is not replaced.
  const bare = await ai.turn(tone.state, "ideo.com");
  assert.equal(bare.state.company?.url, "https://larkfield.example");
  assert.deepEqual(bare.state.company?.answers?.inspiration, ["https://ideo.com"]);
  assert.equal(bare.state.company?.step, "changes");
});

await test("a site that states its brand: the visual question offers to keep it, and keep puts its fonts and accent on top of the direction", async () => {
  const brand = { heading: { found: "Satoshi", font: "Satoshi" as const }, body: { found: "Inter", font: "Inter" as const }, labels: { found: "Space Grotesk", font: "Space Grotesk" as const }, accent: "#126FFF", accentFrom: "named" as const, background: "#222222", dark: true };
  const readBranded = async (): Promise<CompanyRead> => ({ ...(await read()), snap: { ...snap, brand } });
  const ai = makeCompanyInterviewer(readBranded);
  const a = await ai.turn(start(), "larkfield.example");
  const v = await answerAll(ai, a.state, ["yes", "skip", "yes", "expert but approachable"]);
  assert.match(last(v), /Your current site uses Satoshi headlines with Inter text and Space Grotesk labels, blue accent \(#126FFF\), on a dark background\. Keep that look/);
  const kept = await answerAll(ai, v, ["keep it, and we like ideo.com"]);
  assert.match(last(kept), /Look: Precise: Satoshi headlines with Inter text and Space Grotesk labels, your color #126fff as the one accent.*on a light background for now/);
  const saved = await answerAll(ai, kept, ["no", "yes"]);
  const b = saved.site?.brief as unknown as { look: { direction: string; accent: string; fonts: Record<string, string>; site_brand: { heading: string; dark: boolean }; owner_choices: { part: string; owner_words: string }[] }; onboarding: { inspiration: string[] } };
  assert.equal(b.look.direction, "Precise");
  assert.deepEqual(b.look.fonts, { display: "Satoshi", headings: "Satoshi", body: "Inter", labels: "Space Grotesk" });
  assert.equal(b.look.accent, "#126fff");
  assert.equal(b.look.site_brand.heading, "Satoshi");
  assert.ok(b.look.owner_choices.some((c) => c.part === "kept from the current site" && c.owner_words === "keep it, and we like ideo.com"));
  assert.deepEqual(b.onboarding.inspiration, ["https://ideo.com"]);
  // No preference: Scout proposes keeping their own look.
  const p = await answerAll(ai, v, ["not really"]);
  assert.match(last(p), /Here's what I'd suggest, from your current site: Precise: Satoshi headlines/);
});

await test("the welcome uses the company's name from the first message, and never a phrase that is not a name", async () => {
  const { companyNameIn } = await import("../src/lib/agents/company-interviewer");
  assert.equal(companyNameIn("A new website for my company, CreativeGray"), "CreativeGray");
  assert.equal(companyNameIn("a new website for our business called Whitecube Learning"), "Whitecube Learning");
  assert.equal(companyNameIn("hello"), null);
  assert.equal(companyNameIn("A new website for my company, a small studio"), null, "a description is not a name");
  assert.equal(companyNameIn("my company, creativegray.co"), null, "a link is not a name");
});

await test("fonts the owner names win: in the visual answer, after a proposal, and after the summary until the build", async () => {
  const { fontsIn } = await import("../src/lib/builder/company-direction");
  // RP's words: "i prefer Manrope and Inter", then after saving "I actually wanted Manrope as the heading font and not Fraunces".
  assert.deepEqual(fontsIn("i prefer Manrope and Inter").fonts, { display: "Manrope", headings: "Manrope", body: "Inter" });
  assert.deepEqual(fontsIn("Inter for body and Manrope for headlines").fonts, { body: "Inter", display: "Manrope", headings: "Manrope" });
  assert.deepEqual(fontsIn("I actually wanted Manrope as the heading font and not Fraunces").fonts, { display: "Manrope", headings: "Manrope" }, "a font turned down is not used");
  assert.deepEqual(fontsIn("Inter Tight and Inter").fonts, { display: "Inter Tight", headings: "Inter Tight", body: "Inter" }, "Inter Tight is not read as Inter");
  assert.deepEqual(fontsIn("something like Poppins").notes, ["Poppins isn't in our font library; I'll use Manrope, the closest"]);
  assert.deepEqual(fontsIn("classic serif").fonts, {});

  const ai = makeCompanyInterviewer(read);
  const a = await ai.turn(start(), "larkfield.example");
  // Expert but approachable alone would point to Editorial (serif); the fonts named win.
  const v = await answerAll(ai, a.state, ["yes", "skip", "yes", "Expert but approachable", "i prefer Manrope and Inter"]);
  assert.match(last(v), /Look: Precise: Manrope headlines with Inter text/);
  const saved = await answerAll(ai, v, ["no", "yes"]);
  assert.deepEqual((saved.site?.brief as unknown as { look: { fonts: object } }).look.fonts, { display: "Manrope", headings: "Manrope", body: "Inter" });
  // After the summary and before the build, a look change goes into the brief instead of "Your brief is saved".
  const after = await ai.turn(saved, "actually use Fraunces for headlines and #2d6a4f");
  const b = after.state.site?.brief as unknown as { look: { direction: string; accent: string; fonts: { display: string; body: string }; owner_choices: { part: string; owner_words: string }[] } };
  assert.equal(b.look.direction, "Editorial");
  assert.equal(b.look.fonts.display, "Fraunces");
  assert.equal(b.look.fonts.body, "Inter", "the body font stays");
  assert.equal(b.look.accent, "#2d6a4f");
  assert.ok(b.look.owner_choices.some((c) => c.part === "look changed after the summary" && c.owner_words === "actually use Fraunces for headlines and #2d6a4f"));
  assert.match(last(after.state), /^Look: Editorial: Fraunces headlines with Inter text, your color #2d6a4f.*Your brief is updated/s);
  // Anything that is not a look change gets a pointer, not a dead end.
  assert.match(last((await ai.turn(saved, "what happens now?")).state), /Until you build, I can still change the look/);
});

// ---- pictures from the site: read with their place, asked about, downloaded for the build ----
await test("the reader takes a resizer's original file, and keeps the page and heading each picture sat under", () => {
  assert.equal(originalImage("https://studio.example/_next/image?url=%2F_next%2Fstatic%2Fmedia%2Fezlinks.1420.webp&w=1920&q=75"), "https://studio.example/_next/static/media/ezlinks.1420.webp");
  assert.equal(originalImage("https://studio.example/_vercel/image?url=https%3A%2F%2Fcdn.example%2Fa.jpg&w=640"), "https://cdn.example/a.jpg");
  assert.equal(originalImage("https://img.example.com/a.jpg"), "https://img.example.com/a.jpg");
  const html = `<html><body><h2>Our Work</h2><img alt="EZLinks Deep Linking Platform" width="800" src="/_next/image?url=%2F_next%2Fstatic%2Fmedia%2Fezlinks.webp&amp;w=1920&amp;q=75"><h3>FinFare</h3><img alt="FinFare" src="https://studio.example/finfare.jpg"></body></html>`;
  const imgs = extractPage(html, "https://studio.example/work").images;
  assert.deepEqual(imgs, [
    { src: "https://studio.example/_next/static/media/ezlinks.webp", alt: "EZLinks Deep Linking Platform", page: "/work", near: "Our Work" },
    { src: "https://studio.example/finfare.jpg", alt: "FinFare", page: "/work", near: "FinFare" },
  ]);
});

const picSnap = { ...snap, images: [
  { src: "https://studio.example/ezlinks.webp", alt: "EZLinks Deep Linking Platform", page: "/", near: "Our Work" },
  { src: "https://studio.example/finfare.webp", alt: "FinFare", page: "/work" },
  { src: "https://img.example/stock/1/:/rs=w:365,h:365", alt: "" },
  { src: "https://studio.example/logo.svg", alt: "" },
] };
const readPics = async (): Promise<CompanyRead> => ({ snap: picSnap as never, facts: { name: "Larkfield", kind: "reading programmes" }, costUsd: 0, inputTokens: 0, outputTokens: 0 });

await test("the brief keeps each picture's page as its place and its heading in the note; none is used until the owner says yes", () => {
  const { brief } = importToCompanyBrief(picSnap as never, owner, { vertical: "studio" });
  const ez = brief.content.images.find((i) => i.src.endsWith("ezlinks.webp"))!;
  assert.equal(ez.place, "/");
  assert.equal(ez.alt, "EZLinks Deep Linking Platform");
  assert.match(ez.note ?? "", /under the heading "Our Work"/);
  assert.ok(brief.content.images.every((i) => !i.use));
  const used = useSitePictures(brief.content).images;
  assert.deepEqual(used.filter((i) => i.use).map((i) => i.file), ["/site/picture-01.webp", "/site/picture-02.webp"], "own pictures only: not the stock picture, not the logo");
  assert.ok(validateCompanyBrief({ ...brief, content: { ...brief.content, images: used } }).ok);
  assert.deepEqual(picturesFound(picSnap), { count: 2, names: ["EZLinks Deep Linking Platform", "FinFare"] });
});

await test("company flow: the pictures question comes last when the read found pictures, and a yes puts them in the brief", async () => {
  const ai = makeCompanyInterviewer(readPics);
  const a = await ai.turn(start(), "https://larkfield.example");
  let s = await answerAll(ai, a.state, ["yes", "skip", "email", "skip", "not really", "sounds good", "no"]);
  assert.match(last(s), /Last one: I found 2 pictures on your site, such as EZLinks Deep Linking Platform and FinFare\. Shall I use them/);
  assert.doesNotMatch(s.msgs.map((m) => (m as { text?: string }).text ?? "").join("\n"), /Last one: anything/, "the changes question is not called the last one");
  s = (await ai.turn(s, "hmm")).state;
  assert.match(last(s), /Say yes to use the pictures/);
  s = (await ai.turn(s, "yes please")).state;
  assert.match(last(s), /Your 2 pictures go on the new site, where they were/);
  assert.match(last(s), /- Pictures: the 2 from your current site, where they were/);
  assert.match(last(s), /done differently or pictures\./);
  // Named at the review, the question comes back; a no takes them out.
  s = (await ai.turn(s, "change the pictures")).state;
  assert.match(last(s), /Shall I use them/);
  s = (await ai.turn(s, "no")).state;
  assert.match(last(s), /- Pictures: none from your current site for now/);
  s = (await ai.turn(s, "pictures")).state;
  s = (await ai.turn(s, "yes")).state;
  s = (await ai.turn(s, "yes")).state;
  const brief = s.site?.brief as unknown as { content: { images: { use: boolean; file?: string }[] }; look: { owner_choices: { part: string }[] } };
  assert.equal(brief.content.images.filter((i) => i.use).length, 2);
  assert.ok(brief.look.owner_choices.some((c) => c.part === "pictures"));
});

await test("company flow: no pictures found, no pictures question", async () => {
  const ai = makeCompanyInterviewer(read);
  const a = await ai.turn(start(), "https://larkfield.example");
  const s = await answerAll(ai, a.state, ["yes", "skip", "email", "skip", "not really", "sounds good"]);
  assert.match(last(s), /Last one: anything you'd like done differently/);
  const r = await answerAll(ai, s, ["no"]);
  assert.match(last(r), /Here's the brief/);
  assert.doesNotMatch(last(r), /Pictures/);
});

await test("pictures for the build: downloaded to their paths; one that fails, or a path outside site/, is set back to unused", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "company-pics-"));
  const brief = { content: { images: [
    { src: "https://studio.example/a.webp", use: true, file: "/site/picture-01.webp" },
    { src: "https://studio.example/broken.webp", use: true, file: "/site/picture-02.webp", note: "A picture from the site" },
    { src: "https://studio.example/c.webp", use: true, file: "/../../etc/x.webp" },
    { src: "https://studio.example/d.webp", use: false },
  ] } };
  assert.ok(companyPicturesWanted(brief));
  const got = await fetchCompanyPictures(brief, dir, {
    fetchImage: async (u: string) => { if (u.includes("broken")) throw new Error("I could not download that picture."); return { url: u, bytes: Buffer.from(u) }; },
    convert: async (b: Buffer) => ({ bytes: b }),
  });
  assert.equal(await readFile(path.join(dir, "site", "picture-01.webp"), "utf8"), "https://studio.example/a.webp");
  assert.deepEqual(got.report.saved, ["/site/picture-01.webp"]);
  assert.deepEqual(got.brief.content.images.map((i) => i.use), [true, false, false, false]);
  assert.match(got.brief.content.images[1].note ?? "", /not used: it could not be downloaded/);
  assert.equal(got.brief.content.images[1].file, undefined);
  assert.equal(got.report.skipped.length, 2);
  assert.ok(!companyPicturesWanted(withoutPictures(brief)));
});

if (failed) { console.log(`${failed} failed`); process.exit(1); }

// RP, Dec 4: "what is 0.9 text?" was taken as the look answer and the interview moved on. A question is answered, then asked again.
await test("a question back is answered and the same question is asked again; one that also answers moves on", async () => {
  const brand = { heading: { found: "Satoshi", font: "Satoshi" as const }, body: null, labels: null, accent: "#126FFF", accentFrom: "named" as const, background: "#ffffff", dark: false };
  const readBranded = async (): Promise<CompanyRead> => ({ ...(await read()), snap: { ...snap, brand } });
  let system = "";
  const complete = async (req: { system: string; user: string }) => {
    system = req.system;
    const also = /#122773/.test(req.user);
    return { input: { reply: also ? "Yes, your blue #122773 can be the accent." : "Satoshi is the headline font your current site uses.", also_answer: also }, usage: { inputTokens: 10, outputTokens: 5, costUsd: 0.0001 } };
  };
  const ai = makeCompanyInterviewer(readBranded, { complete: complete as never, model: "fast" });
  const a = await ai.turn(start(), "larkfield.example");
  const v = await answerAll(ai, a.state, ["yes", "skip", "yes", "expert but approachable"]);
  const q = await ai.turn(v, "what is Satoshi?");
  assert.equal(q.state.company?.step, "visual", "the question did not move the interview on");
  assert.match(last(q.state), /^Satoshi is the headline font your current site uses\.\n\nNow the look\./);
  assert.equal(q.usage.model, "fast");
  assert.match(system, /Your last question to the owner was:[\s\S]*Now the look/);
  assert.match(system, /Why you ask it: This sets the look/);
  assert.match(system, /The current site's look, as read from its styles: Satoshi headlines/);
  const both = await ai.turn(q.state, "can you use our blue, #122773?");
  assert.notEqual(both.state.company?.step, "visual", "a question that also answers is read as the answer");
  assert.equal(both.state.company?.answers?.brand_color, "#122773");
  // Without the model, a plain what or why question still waits, with why the question is asked.
  const plain = makeCompanyInterviewer(readBranded);
  const w = await plain.turn(v, "why do you need this?");
  assert.equal(w.state.company?.step, "visual");
  assert.match(last(w.state), /^Good question\. This sets the look: colors, fonts and icon style\./);
});

await test("a size or a weight in the site's styles is never read as a font", async () => {
  const { readBrand } = await import("../src/lib/builder/site-brand");
  const b = readBrand(":root{--font-size-body:0.9rem;--body-font:0.9;--font-weight-heading:600;--font-heading:'Satoshi',sans-serif} body{font-family:0.9,Inter,sans-serif}");
  assert.equal(b.heading?.found, "Satoshi");
  assert.equal(b.body?.found, "Inter");
});
