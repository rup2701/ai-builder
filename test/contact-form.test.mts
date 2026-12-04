import assert from "node:assert/strict";
import * as cheerio from "cheerio";
import { readContactForm, DEFAULT_FORM_FIELDS } from "../src/lib/builder/site-form";
import { extractPage } from "../src/lib/builder/site-extract";
import { checkMessage, handleContact, messageEmail, PER_VISITOR_PER_HOUR, type ContactDeps } from "../src/lib/contact-messages";
import { briefForRunner } from "../worker/site-build";

let failed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  try { await fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n  ${e instanceof Error ? e.message : e}`); }
}

// creativegray.co/contact-us, as the site serves it (classes and styles left out).
const CG_FORM = `<form method="post"><div><div><input type="text" id="input-38" required="" placeholder="Your Full Name" name="fullName" value=""/></div><div><input type="email" id="input-39" required="" placeholder="Your Email" name="email" value=""/></div></div><div><div><input type="text" id="input-43" required="" placeholder="Company Name" name="company" value=""/></div><div><input type="text" id="input-41" required="" placeholder="Your Title" name="title" value=""/></div></div><div><div><input type="text" id="input-43" required="" placeholder="Subject" name="subject" value=""/></div><div><select name="inquiry_type" required=""><option value="General Inquiry" selected="">General Inquiry</option><option value="Request Quote">Request Quote</option></select></div></div><div><div><textarea name="message" id="input-42" required="" rows="50" placeholder="Your message here."></textarea></div></div><div><button type="submit">Send now</button></div></form>`;

await test("the reader keeps a site's contact form field for field, in its own words", () => {
  const f = readContactForm(cheerio.load(CG_FORM), "/contact-us");
  assert.ok(f);
  assert.deepEqual(f!.fields.map((x) => [x.name, x.label, x.type]), [
    ["fullname", "Your Full Name", "text"], ["email", "Your Email", "email"], ["company", "Company Name", "text"],
    ["title", "Your Title", "text"], ["subject", "Subject", "text"], ["inquiry_type", "Inquiry type", "select"], ["message", "Your message here.", "textarea"],
  ]);
  assert.deepEqual(f!.fields.find((x) => x.type === "select")?.options, ["General Inquiry", "Request Quote"]);
  assert.ok(f!.fields.every((x) => x.required));
  assert.equal(f!.submit, "Send now");
});

await test("labels come first, sign-up boxes, log-in and search forms are not contact forms", () => {
  const labelled = `<form><label for="n">Name *</label><input id="n" name="n"><label>Email <input type="email" name="e"></label><textarea name="m" placeholder="How can we help?"></textarea></form>`;
  assert.deepEqual(readContactForm(cheerio.load(labelled), "/")!.fields.map((x) => x.label), ["Name", "Email", "How can we help?"]);
  assert.equal(readContactForm(cheerio.load(`<form><input type="email" name="email" placeholder="Your email"><button>Subscribe</button></form>`), "/"), null);
  assert.equal(readContactForm(cheerio.load(`<form><input type="email" name="email"><input type="password" name="pw"><textarea name="x"></textarea></form>`), "/"), null);
});

await test("the snapshot keeps the form, found before forms are stripped for reading", () => {
  const p = extractPage(`<body><h1>Contact</h1><p>Write to us any time.</p>${CG_FORM}</body>`, "https://creativegray.co/contact-us");
  assert.equal(p.form?.fields.length, 7);
  assert.ok(!p.page.text.includes("Your Full Name"), "the form's words are not read as page text");
});

const cgFields = readContactForm(cheerio.load(CG_FORM), "/contact-us")!.fields;
const good = { fields: { fullname: "Ana Ruiz", email: "ana@acme.co", company: "Acme", title: "CEO", subject: "An MVP for clinics", inquiry_type: "Request Quote", message: "We want to build an app for clinics.\nCan we talk?" } };

await test("a message is checked against the form", () => {
  const r = checkMessage(good, cgFields);
  assert.ok(r.ok);
  assert.equal(r.ok && r.value.email, "ana@acme.co");
  assert.deepEqual(checkMessage({ fields: { ...good.fields, company: "" } }, cgFields), { ok: false, error: "Please fill in Company Name." });
  assert.deepEqual(checkMessage({ fields: { ...good.fields, inquiry_type: "Free stuff" } }, cgFields), { ok: false, error: "Please choose one of the options for Inquiry type." });
  assert.deepEqual(checkMessage({ fields: { ...good.fields, email: "ana" } }, cgFields), { ok: false, error: "That email does not look right." });
  assert.ok(checkMessage({ fields: { name: "Bo", email: "bo@x.co", message: "Hello there" } }, DEFAULT_FORM_FIELDS).ok, "the default form");
  const extra = checkMessage({ fields: { ...good.fields, sneaky: "x" } }, cgFields);
  assert.ok(extra.ok && !extra.value.fields.some((x) => x.value === "x"), "only the form's own fields are kept");
});

await test("the owner's email has every field, escaped, and a reply goes to the visitor", () => {
  const r = checkMessage({ fields: { ...good.fields, message: "<script>x</script>" } }, cgFields);
  assert.ok(r.ok);
  const m = messageEmail("Creative Gray", r.ok ? r.value : (null as never));
  assert.equal(m.subject, "Creative Gray: New message from your website: An MVP for clinics");
  assert.equal(m.reply_to, "ana@acme.co");
  assert.ok(m.html.includes("&lt;script&gt;") && !m.html.includes("<script>"));
  assert.match(m.text, /Inquiry type: Request Quote/);
});

const ID = "11111111-2222-3333-4444-555555555555";
function fake(over: Partial<ContactDeps> = {}) {
  const sent: { to: string; subject: string }[] = [];
  const saved: unknown[] = [];
  const d: ContactDeps = {
    project: async () => ({ name: "Creative Gray", ownerEmail: "owner@cg.co", allowedOrigin: "https://cg.appnomics.live", form: cgFields }),
    recent: async () => ({ project: 0, visitor: 0 }),
    save: async (row) => { saved.push(row); return "m1"; },
    mail: async (to, msg) => { sent.push({ to, subject: msg.subject }); return true; },
    markEmailed: async () => {},
    now: () => new Date("2026-12-04T12:00:00Z"),
    adminCopy: "admin@appnomics.dev",
    salt: "s",
    ...over,
  };
  return { d, sent, saved };
}
const from = { origin: "https://cg.appnomics.live", ip: "1.2.3.4" };

await test("only the site's own address may post, and a site without a form takes nothing", async () => {
  const { d } = fake();
  assert.equal((await handleContact(ID, good, { ...from, origin: "https://evil.example" }, d)).status, 403);
  assert.equal((await handleContact(ID, good, from, fake({ project: async () => null }).d)).status, 404);
  assert.equal((await handleContact("nope", good, from, d)).status, 404);
});

await test("a message is saved, emailed to the owner with a copy for the admin; a bot and a flood get nothing", async () => {
  const ok = fake();
  const r = await handleContact(ID, good, from, ok.d);
  assert.deepEqual([r.status, r.origin], [200, "https://cg.appnomics.live"]);
  assert.equal(ok.saved.length, 1);
  assert.deepEqual(ok.sent.map((x) => x.to), ["owner@cg.co", "admin@appnomics.dev"]);
  const bot = fake();
  assert.equal((await handleContact(ID, { ...good, website: "spam.example" }, from, bot.d)).status, 200);
  assert.equal(bot.saved.length + bot.sent.length, 0, "a bot gets a thank-you and nothing is kept");
  const flood = fake({ recent: async () => ({ project: 0, visitor: PER_VISITOR_PER_HOUR }) });
  assert.equal((await handleContact(ID, good, from, flood.d)).status, 429);
  assert.equal((await handleContact(ID, { fields: { email: "x" } }, from, fake().d)).status, 422);
});

await test("a company build with a form gets the address it posts to; one without gets nothing", () => {
  const brief = { site: { kind: "company", name: "CG" }, onboarding: { contact_form: true } };
  const out = briefForRunner(brief, ID, { APP_URL: "https://builder.appnomics.dev/" } as NodeJS.ProcessEnv);
  assert.deepEqual(out.contact_form, { endpoint: `https://builder.appnomics.dev/api/contact/${ID}` });
  assert.equal(briefForRunner({ ...brief, onboarding: { contact_form: false } }, ID).contact_form, undefined);
});

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("all passed");
