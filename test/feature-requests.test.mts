import assert from "node:assert/strict";

// The module saves to the database; only its pure parts are tested here (tests never need a database or keys).
process.env.DATABASE_URL ??= "postgres://test:test@localhost:5432/test";
const { requestEmail, PASSED_ON } = await import("../src/lib/feature-requests");

const r = { projectId: "p1", userId: "u1", ownerEmail: "owner@cg.co", siteName: "Creative Gray", missing: "member sign-in", words: "Can visitors log in to see <their> projects?", where: "change" as const };
const m = requestEmail(r, "https://builder.appnomics.dev/projects/p1");
assert.equal(m.subject, "Feature request: member sign-in");
assert.equal(m.reply_to, "owner@cg.co", "a reply goes to the owner");
assert.match(m.text, /Their words: Can visitors log in to see <their> projects\?/);
assert.match(m.text, /Asked during: a change after launch/);
assert.ok(m.html.includes("&lt;their&gt;") && !m.html.includes("<their>"), "the owner's words are escaped");
assert.equal(requestEmail({ ...r, ownerEmail: null }, "x").reply_to, undefined);
assert.match(PASSED_ON, /passed it to the Appnomics team as a request/);
console.log("PASS a feature request email names what is missing, the owner's words and how to reach them");
console.log("all passed");
