/**
 * Team rules with no database, so they can be tested on their own. The database side is src/lib/teams.ts.
 *
 * A team owns projects. Every member can open and change all of them (interview, build, change, publish). Only the owner adds
 * or removes members and archives or restores projects. Builds count against the team, with the owner's limit.
 */

export type TeamRole = "owner" | "member";

export type Membership = { teamId: string; name: string; role: TeamRole; createdAt: Date };

export const CURRENT_TEAM_COOKIE = "current_team";

/** Most members a team can have, the owner included. Each member can start builds and changes, so this also limits spend. */
export const MAX_TEAM_MEMBERS = 10;

export const canManage = (role: TeamRole | null | undefined) => role === "owner";

/** An email as stored: trimmed and lower case. Null when it does not look like an email. */
export function normalizeEmail(raw: string): string | null {
  const e = raw.trim().toLowerCase();
  return e.length <= 254 && /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(e) ? e : null;
}

/** The name of a personal team: the person's name, or the part of their email before the @. */
export function personalTeamName(name: string | null | undefined, email: string): string {
  return name?.trim() || email.split("@")[0];
}

/**
 * The team new projects go into: the one the person chose (when they are still in it), else the team they own, else the
 * oldest team they joined. Null when they are in no team.
 */
export function pickTeam(memberships: Membership[], chosen?: string | null): string | null {
  if (chosen && memberships.some((m) => m.teamId === chosen)) return chosen;
  const byAge = [...memberships].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return (byAge.find((m) => m.role === "owner") ?? byAge[0])?.teamId ?? null;
}

export type AddRefusal = "invalid" | "already" | "full" | "not_owner";

/** Whether this email can be added to a team. members: the emails already in it, the owner's included. */
export function checkAdd(raw: string, members: string[], role: TeamRole | null): { ok: true; email: string } | { ok: false; reason: AddRefusal } {
  if (!canManage(role)) return { ok: false, reason: "not_owner" };
  const email = normalizeEmail(raw);
  if (!email) return { ok: false, reason: "invalid" };
  if (members.map((m) => m.toLowerCase()).includes(email)) return { ok: false, reason: "already" };
  if (members.length >= MAX_TEAM_MEMBERS) return { ok: false, reason: "full" };
  return { ok: true, email };
}

/** Plain words for the line at the top of Settings after adding or removing a member. */
export function teamNoticeText(code: string): { text: string; warn: boolean } | null {
  switch (code) {
    case "added":
      return { text: "Added. They can now sign in with Google using that email and see this team's projects.", warn: false };
    case "removed":
      return { text: "Removed. They can no longer open this team's projects. The projects stay with the team.", warn: false };
    case "switched":
      return { text: "New projects will go into this team.", warn: false };
    case "invalid":
      return { text: "That does not look like an email address. Check it and try again.", warn: true };
    case "already":
      return { text: "That person is already in this team.", warn: true };
    case "full":
      return { text: `A team can have up to ${MAX_TEAM_MEMBERS} people for now.`, warn: true };
    case "not_owner":
      return { text: "Only the team's owner can add or remove people.", warn: true };
    default:
      return null;
  }
}
