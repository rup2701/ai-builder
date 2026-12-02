import "server-only";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import type { WorkspaceState } from "@/lib/workspace/types";

export type Project = typeof schema.projects.$inferSelect;

/** A project, only if this user is in the team that owns it. Every project route checks access here. */
export async function loadProject(projectId: string, userId: string): Promise<Project | null> {
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) return null;
  const [row] = await db
    .select({ project: schema.projects })
    .from(schema.projects)
    .innerJoin(schema.teamMembers, and(eq(schema.teamMembers.teamId, schema.projects.teamId), eq(schema.teamMembers.userId, userId)))
    .where(eq(schema.projects.id, projectId))
    .limit(1);
  return row?.project ?? null;
}

export function titleFor(state: WorkspaceState, idea: string): string {
  const siteName = (state.site?.brief as { site?: { name?: string } } | undefined)?.site?.name;
  if (siteName) return siteName;
  const cfg = state.history[state.history.length - 1];
  if (cfg?.name) return cfg.name;
  const t = idea.trim();
  return t ? (t.length > 48 ? `${t.slice(0, 45)}…` : t) : "New project";
}

export function statusFor(state: WorkspaceState): string {
  if (state.site?.brief && state.phase !== "build" && state.phase !== "verify") return "ready";
  if (state.phase === "build" || state.phase === "verify") return "building";
  if (state.history.length > 0) return state.published ? "published" : "ready";
  return "draft";
}
