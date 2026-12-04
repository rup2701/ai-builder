import assert from "node:assert/strict";
import { bookingLinkIn, goalLine, isBookingLink, readBookingLink, readGoal } from "../src/lib/agents/company-goal";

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

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("all passed");
