import { NextResponse } from "next/server";
import { and, count, eq, gte } from "drizzle-orm";
import { db, schema } from "@/db";
import { sendEmail } from "@/lib/notify";
import { handleContact, type ContactDeps } from "@/lib/contact-messages";
import type { FormField } from "@/lib/builder/site-form";
import type { WorkspaceState } from "@/lib/workspace/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const originOf = (u?: string) => { try { return u ? new URL(u).origin : null; } catch { return null; } };

function cors(origin: string | null | undefined) {
  return {
    "Access-Control-Allow-Origin": origin ?? "null",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

const deps: ContactDeps = {
  salt: process.env.RESERVE_HASH_SALT || process.env.SESSION_SECRET || "contact",
  adminCopy: process.env.ADMIN_NOTIFY_EMAIL?.trim() || undefined,
  now: () => new Date(),
  async project(id) {
    const rows = await db.select({ state: schema.projects.state, email: schema.users.email }).from(schema.projects).innerJoin(schema.users, eq(schema.users.id, schema.projects.ownerId)).where(eq(schema.projects.id, id)).limit(1);
    const row = rows[0];
    if (!row) return null;
    const st = row.state as WorkspaceState;
    const brief = st.site?.brief as { site?: { name?: string }; onboarding?: { contact_form?: boolean }; content?: { contact?: { form?: { fields?: FormField[] } | null } } } | undefined;
    // Only a site whose brief has a contact form takes messages.
    if (!brief?.onboarding?.contact_form) return null;
    return { name: brief.site?.name ?? "your site", ownerEmail: row.email, allowedOrigin: originOf(st.site?.build?.url), form: brief.content?.contact?.form?.fields ?? null };
  },
  async recent(projectId, ipHash, since) {
    const [p] = await db.select({ n: count() }).from(schema.contactMessages).where(and(eq(schema.contactMessages.projectId, projectId), gte(schema.contactMessages.createdAt, since)));
    const [v] = await db.select({ n: count() }).from(schema.contactMessages).where(and(eq(schema.contactMessages.projectId, projectId), eq(schema.contactMessages.ipHash, ipHash), gte(schema.contactMessages.createdAt, since)));
    return { project: p?.n ?? 0, visitor: v?.n ?? 0 };
  },
  async save({ projectId, value, ipHash }) {
    const [row] = await db.insert(schema.contactMessages).values({ projectId, fields: value.fields, email: value.email, ipHash }).returning({ id: schema.contactMessages.id });
    return row.id;
  },
  async mail(to, msg) {
    const r = await sendEmail(process.env, to, msg);
    if (!r.ok) console.error("contact message email not sent:", r.error);
    return r.ok;
  },
  async markEmailed(id) {
    await db.update(schema.contactMessages).set({ emailed: true }).where(eq(schema.contactMessages.id, id));
  },
};

/** A company site's contact form posts here. See src/lib/contact-messages.ts for the rules. */
export async function POST(req: Request, ctx: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await ctx.params;
  const input = await req.json().catch(() => null);
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const r = await handleContact(projectId, input, { origin: req.headers.get("origin"), ip }, deps);
  return NextResponse.json(r.body, { status: r.status, headers: cors(r.origin) });
}

/** The browser asks first (a preflight). It is answered only for the site's own address. */
export async function OPTIONS(req: Request, ctx: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await ctx.params;
  const origin = req.headers.get("origin");
  const p = /^[0-9a-f-]{36}$/i.test(projectId) ? await deps.project(projectId).catch(() => null) : null;
  const ok = !!p?.allowedOrigin && p.allowedOrigin === origin;
  return new NextResponse(null, { status: ok ? 204 : 403, headers: ok ? cors(origin) : undefined });
}
