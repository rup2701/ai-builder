/** Team rules (src/lib/team-rules.ts): who may add people, which emails are accepted, and which team new projects go into. No database. */
import assert from "node:assert/strict";
import { canManage, checkAdd, MAX_TEAM_MEMBERS, normalizeEmail, personalTeamName, pickTeam, teamNoticeText, type Membership } from "../src/lib/team-rules";

let failed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    console.log(`PASS ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n  ${e instanceof Error ? e.message : e}`);
  }
}

const m = (teamId: string, role: "owner" | "member", day: number): Membership => ({ teamId, name: teamId, role, createdAt: new Date(Date.UTC(2026, 0, day)) });

test("only the owner manages a team", () => {
  assert.equal(canManage("owner"), true);
  assert.equal(canManage("member"), false);
  assert.equal(canManage(null), false);
});

test("emails are trimmed and lower case, and odd input is refused", () => {
  assert.equal(normalizeEmail("  Sam@Example.COM "), "sam@example.com");
  assert.equal(normalizeEmail("sam@example"), null);
  assert.equal(normalizeEmail("two@a.com, three@b.com"), null);
  assert.equal(normalizeEmail("<sam@example.com>"), null);
  assert.equal(normalizeEmail(""), null);
});

test("adding: owner only, valid email, not already in, not over the limit", () => {
  assert.deepEqual(checkAdd("new@x.com", ["owner@x.com"], "member"), { ok: false, reason: "not_owner" });
  assert.deepEqual(checkAdd("nope", ["owner@x.com"], "owner"), { ok: false, reason: "invalid" });
  assert.deepEqual(checkAdd("Owner@X.com", ["owner@x.com"], "owner"), { ok: false, reason: "already" });
  const full = Array.from({ length: MAX_TEAM_MEMBERS }, (_, i) => `p${i}@x.com`);
  assert.deepEqual(checkAdd("new@x.com", full, "owner"), { ok: false, reason: "full" });
  assert.deepEqual(checkAdd(" New@X.com ", ["owner@x.com"], "owner"), { ok: true, email: "new@x.com" });
});

test("new projects go into the chosen team, else the own team, else the oldest", () => {
  const both = [m("theirs", "member", 1), m("mine", "owner", 5)];
  assert.equal(pickTeam(both, "theirs"), "theirs");
  assert.equal(pickTeam(both, null), "mine");
  assert.equal(pickTeam(both, "gone"), "mine", "a team they left is ignored");
  assert.equal(pickTeam([m("b", "member", 3), m("a", "member", 2)]), "a");
  assert.equal(pickTeam([]), null);
});

test("a personal team is named after the person", () => {
  assert.equal(personalTeamName("Sam Okafor", "sam@x.com"), "Sam Okafor");
  assert.equal(personalTeamName("  ", "sam@x.com"), "sam");
  assert.equal(personalTeamName(null, "sam@x.com"), "sam");
});

test("every refusal has plain words, and unknown codes show nothing", () => {
  for (const c of ["added", "removed", "switched", "invalid", "already", "full", "not_owner"]) assert.ok(teamNoticeText(c)?.text);
  assert.equal(teamNoticeText("<script>"), null);
});

if (failed) process.exit(1);
