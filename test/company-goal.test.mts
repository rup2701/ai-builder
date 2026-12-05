import assert from "node:assert/strict";
import { bookingLinkIn, goalLine, pageFor, isBookingLink, readBookingLink, readGoal } from "../src/lib/agents/company-goal";

let failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n  ${e instanceof Error ? e.message : e}`); }
}

const site = { email: "hello@creativegray.co", phone: null, booking: null };

test("every way the owner names is kept, the first is the main button", () => {
  const r = readGoal("book a consultation or a fill form", site);
  assert.deepEqual([r.goal, r.also, r.contact_form, r.needsLink], ["book", ["form"], true, true]);
  const e = readGoal("email or book a consultation", site);
  assert.deepEqual([e.goal, e.also, e.needsLink], ["email", ["book"], true], "booking is not dropped when email comes first");
});

test("book a call is booking, not a phone call; a plain call is a phone call", () => {
  assert.equal(readGoal("book a call", site).goal, "book");
  assert.equal(readGoal("schedule a free strategy call", site).goal, "book");
  assert.equal(readGoal("call us", { ...site, phone: "+1 555 0100" }).goal, "call");
});

test("a booking link or an email in the answer is used", () => {
  const r = readGoal("book at https://cal.com/creativegray/intro", site);
  assert.equal(r.booking_url, "https://cal.com/creativegray/intro");
  assert.ok(!r.needsLink);
  const e = readGoal("email me at rp@creativegray.co", { email: null, phone: null });
  assert.deepEqual([e.goal, e.contact_email, e.notes], ["email", "rp@creativegray.co", []]);
});

test("a way the site cannot support is said back, never refused", () => {
  const r = readGoal("phone us", { email: "a@b.co", phone: null });
  assert.equal(r.goal, "email");
  assert.match(r.notes[0], /no phone number/);
  const u = readGoal("whatever works", site);
  assert.deepEqual([u.goal, u.unmatched], ["email", true]);
  assert.equal(readGoal("yes", site).unmatched, undefined, "yes takes the suggestion");
});

test("a booking service on the old site is suggested and used", () => {
  const f = { ...site, booking: bookingLinkIn(["https://creativegray.co/contact-us#book-demo", "https://calendly.com/cg/30min"]) };
  assert.equal(f.booking, "https://calendly.com/cg/30min");
  const r = readGoal("yes", f);
  assert.deepEqual([r.goal, r.booking_url, r.needsLink], ["book", "https://calendly.com/cg/30min", undefined]);
});

test("booking links are told apart from other links", () => {
  assert.ok(isBookingLink("https://calendly.com/x"));
  assert.ok(isBookingLink("https://meetings.hubspot.com/x"));
  assert.ok(isBookingLink("https://outlook.office365.com/owa/calendar/x@y.com/bookings/"));
  assert.ok(!isBookingLink("https://creativegray.co/contact-us#book-demo"));
  assert.ok(!isBookingLink("https://calendar.google.com/calendar/u/0/r"));
});

test("the booking link answer: a link, or later; anything else is asked once more with why", () => {
  assert.deepEqual(readBookingLink("calendly.com/cg/intro"), { ok: true, booking_url: "https://calendly.com/cg/intro" });
  assert.deepEqual(readBookingLink("later"), { ok: true, booking_url: null });
  assert.deepEqual(readBookingLink("I don't have one yet"), { ok: true, booking_url: null });
  const r = readBookingLink("it's on calendly");
  assert.ok(!r.ok && /https:\/\//.test(r.again));
});

test("the first step in one line says the main button and the rest", () => {
  assert.equal(goalLine({ visitor_goal: "book", goal_also: ["form", "email"], booking_url: "https://calendly.com/cg" }), "book a call with you (at calendly.com/cg). They can also send you a message with a form on your contact page, or email you");
  assert.equal(goalLine({ visitor_goal: "email" }), "email you");
});

// Dec 4: "two buttons for CTA - Browse Gallery and Contact Us" was turned into email and filed as a request. Labels are the owner's.
test("owner button labels are kept word for word, each with what it opens", () => {
  const f = { email: "hi@studio.co", form: true, pages: [{ path: "/" }, { path: "/gallery", title: "Gallery" }, { path: "/contact" }] };
  const g = readGoal("two buttons for CTA - Browse Gallery and Contact Us", f);
  assert.deepEqual(g.buttons, [{ label: "Browse Gallery", page: "/gallery" }, { label: "Contact Us", goal: "form" }]);
  assert.equal(g.unmatched, undefined, "nothing is passed on as a request");
  assert.equal(g.goal, "form");
  assert.match(goalLine({ visitor_goal: g.goal, buttons: g.buttons }), /"Browse Gallery" \(opens \/gallery\), then "Contact Us" \(opens the form on your contact page\)\. The first is the main button/);
});
test("a page is found by a word of the same kind, or left to the build", () => {
  assert.equal(pageFor("See our work", [{ path: "/portfolio", title: "Portfolio" }]), "/portfolio");
  assert.equal(pageFor("Browse Gallery", [{ path: "/projects" }]), "/projects");
  const g = readGoal("Buttons: Browse Gallery, Contact us", { email: "a@b.co", pages: [{ path: "/" }] });
  assert.deepEqual(g.buttons, [{ label: "Browse Gallery", page: null }, { label: "Contact us", goal: "email" }]);
  assert.match(goalLine({ visitor_goal: "email", buttons: g.buttons }), /no page by that name/);
});
test("Get Started and Book a consultation keep their words", () => {
  const g = readGoal('"Get Started" and "Book a consultation"', { email: "a@b.co", booking: "https://calendly.com/x/30min", pages: [{ path: "/contact-us" }] });
  assert.deepEqual(g.buttons?.map((b) => b.label), ["Get Started", "Book a consultation"]);
  assert.equal(g.buttons?.[1].goal, "book");
  assert.equal(g.goal, "book");
  assert.equal(g.booking_url, "https://calendly.com/x/30min");
});
test("a plain sentence has no labels, and contact us is understood", () => {
  assert.equal(readGoal("email us, or book a call", { email: "a@b.co" }).buttons, undefined);
  const c = readGoal("contact us", { email: "a@b.co" });
  assert.equal(c.goal, "email"); assert.equal(c.unmatched, undefined);
  assert.equal(readGoal("get in touch", { form: true }).goal, "form");
});

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("all passed");
