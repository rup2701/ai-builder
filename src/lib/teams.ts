import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { db, schema } from "@/db";
import { CURRENT_TEAM_COOKIE, personalTeamName, pickTeam, type Membership, type TeamRole } from "@/lib/team-rules";

/** The rules (who may do what, which team new projects go into) are in src/lib/team-rules.ts. This file reads and writes them. */

/** Gives a person who signs in on their own (ALLOWED_EMAILS or an access code) a team they own, once. */
export async function ensurePersonalTeam(email: string): Promise<void> {
  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
  if (!user) return;
  await db.transaction(async (tx) => {
    // One personal team per person, even when two sign-ins arrive at once.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"team:" + user.id}))`);
    const [owned] = await tx.select({ id: schema.teams.id }).from(schema.teams).where(eq(schema.teams.ownerId, user.id)).limit(1);
    if (owned) return;
    const [team] = await tx.insert(schema.teams).values({ name: personalTeamName(user.name, user.email), ownerId: user.id }).returning({ id: schema.teams.id });
    await tx.insert(schema.teamMembers).values({ teamId: team.id, userId: user.id, role: "owner" });
  });
}

/**
 * Whether this email may sign in as a member of someone else's team: they were added to a team whose owner can still sign in
 * on their own (on ALLOWED_EMAILS, or joined with an access code that is not revoked). Revoking the owner's code ends the
 * access of the people they added too.
 */
export async function hasTeamAccess(email: string, allowed: string[]): Promise<boolean> {
  const { rows } = await db.execute(sql`
    SELECT 1
      FROM team_members tm
      JOIN users u ON u.id = tm.user_id
      JOIN teams t ON t.id = tm.team_id
      JOIN users o ON o.id = t.owner_id
      LEFT JOIN access_codes c ON c.id = o.access_code_id
     WHERE u.email = ${email} AND tm.role = 'member'
       AND ((o.access_code_id IS NOT NULL AND c.revoked_at IS NULL) OR lower(o.email) = ANY(${allowed}::text[]))
     LIMIT 1`);
  return rows.length > 0;
}

/** The teams this person is in, oldest first. */
export async function teamsFor(userId: string): Promise<Membership[]> {
  const rows = await db
    .select({ teamId: schema.teams.id, name: schema.teams.name, role: schema.teamMembers.role, createdAt: schema.teamMembers.createdAt })
    .from(schema.teamMembers)
    .innerJoin(schema.teams, eq(schema.teams.id, schema.teamMembers.teamId))
    .where(eq(schema.teamMembers.userId, userId))
    .orderBy(asc(schema.teamMembers.createdAt));
  return rows.map((r) => ({ ...r, role: r.role === "owner" ? "owner" : "member" }));
}

/** The team new projects go into, from the person's choice in Settings (a cookie) and their teams. */
export async function currentTeamId(userId: string, memberships?: Membership[]): Promise<string | null> {
  const chosen = (await cookies()).get(CURRENT_TEAM_COOKIE)?.value ?? null;
  return pickTeam(memberships ?? (await teamsFor(userId)), chosen);
}

/** This person's role in a team, or null when they are not in it. */
export async function roleIn(teamId: string, userId: string): Promise<TeamRole | null> {
  const [row] = await db
    .select({ role: schema.teamMembers.role })
    .from(schema.teamMembers)
    .where(and(eq(schema.teamMembers.teamId, teamId), eq(schema.teamMembers.userId, userId)))
    .limit(1);
  return row ? (row.role === "owner" ? "owner" : "member") : null;
}

export type Member = { userId: string; email: string; name: string | null; role: TeamRole };

/** A team's members, the owner first. */
export async function membersOf(teamId: string): Promise<Member[]> {
  const rows = await db
    .select({ userId: schema.users.id, email: schema.users.email, name: schema.users.name, role: schema.teamMembers.role, createdAt: schema.teamMembers.createdAt })
    .from(schema.teamMembers)
    .innerJoin(schema.users, eq(schema.users.id, schema.teamMembers.userId))
    .where(eq(schema.teamMembers.teamId, teamId))
    .orderBy(asc(schema.teamMembers.createdAt));
  return rows
    .map((r) => ({ userId: r.userId, email: r.email, name: r.name, role: (r.role === "owner" ? "owner" : "member") as TeamRole }))
    .sort((a, b) => (a.role === b.role ? 0 : a.role === "owner" ? -1 : 1));
}

/**
 * Adds a person to a team by email. Their user row is made now if they have never signed in, so they can sign in with
 * Google straight away. The caller checks the owner and the email first (checkAdd in team-rules).
 */
export async function addMember(teamId: string, email: string, addedBy: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(schema.users).values({ email }).onConflictDoNothing({ target: schema.users.email });
    const [user] = await tx.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email)).limit(1);
    await tx.insert(schema.teamMembers).values({ teamId, userId: user.id, role: "member", addedBy }).onConflictDoNothing();
  });
}

/** Removes a member. The owner cannot be removed. Their projects stay with the team. */
export async function removeMember(teamId: string, userId: string): Promise<boolean> {
  const done = await db
    .delete(schema.teamMembers)
    .where(and(eq(schema.teamMembers.teamId, teamId), eq(schema.teamMembers.userId, userId), eq(schema.teamMembers.role, "member")))
    .returning({ id: schema.teamMembers.id });
  return done.length > 0;
}
