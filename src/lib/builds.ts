import "server-only";
import { and, eq, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import { buildLimitFor } from "@/lib/access-code";

/**
 * How many site builds a team has used and how many it may use. limit 0 means no cap. Failed builds and publish retries do
 * not count. Builds count against the team, with its owner's limit, so adding members does not add builds.
 */
export async function buildAllowance(teamId: string) {
  const [owner] = await db
    .select({ id: schema.users.id, email: schema.users.email })
    .from(schema.teams)
    .innerJoin(schema.users, eq(schema.users.id, schema.teams.ownerId))
    .where(eq(schema.teams.id, teamId))
    .limit(1);
  // The owner's access code can carry its own limit, which replaces the global one (SITE_BUILD_LIMIT; 0 or unset means no cap).
  const limit = (owner ? await buildLimitFor(owner.id) : null) ?? Number(process.env.SITE_BUILD_LIMIT ?? 0);
  const exempt = (process.env.SITE_BUILD_LIMIT_EXEMPT ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean).includes((owner?.email ?? "").toLowerCase());
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.jobs)
    .innerJoin(schema.projects, eq(schema.projects.id, schema.jobs.projectId))
    .where(and(eq(schema.projects.teamId, teamId), eq(schema.jobs.type, "site_build"), ne(schema.jobs.status, "failed")));
  return { limit: exempt ? 0 : limit, used: n, exempt };
}
