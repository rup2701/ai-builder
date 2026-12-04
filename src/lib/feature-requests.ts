import { eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { sendEmail } from "@/lib/notify";

/**
 * Something an owner asked for that the Builder cannot do yet. It is never just refused: Scout says plainly that it needs to be
 * built and that it has been passed on, and the request is saved here and emailed to whoever runs the Builder (ADMIN_NOTIFY_EMAIL),
 * with the owner's own words and how to reach them. Best effort: a failed save or email never stops the chat.
 */
export type FeatureRequest = { projectId: string; userId: string; ownerEmail: string | null; siteName: string; missing: string; words: string; where: "change" | "interview" };

/** The sentence Scout adds after saying what cannot be done yet. */
export const PASSED_ON = "I've passed it to the Appnomics team as a request, so it can be built. They can reach you by email.";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export function requestEmail(r: FeatureRequest, projectUrl: string) {
  const lines = [
    `Missing: ${r.missing}`,
    `Site: ${r.siteName}`,
    `Asked during: ${r.where === "change" ? "a change after launch" : "the interview"}`,
    `Owner: ${r.ownerEmail ?? "(no email)"}`,
    `Their words: ${r.words}`,
    `Project: ${projectUrl}`,
  ];
  return {
    subject: `Feature request: ${r.missing.slice(0, 80)}`,
    ...(r.ownerEmail ? { reply_to: r.ownerEmail } : {}),
    text: `${lines.join("\n")}\n`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1a1a1a"><h1 style="font-size:20px;margin:0 0 16px">${esc(`Feature request: ${r.missing}`)}</h1>${lines.map((l) => `<p style="line-height:1.5;margin:0 0 10px">${esc(l)}</p>`).join("")}</div>`,
  };
}

/** Saves the request and emails it to the admin. Never throws. */
export async function fileFeatureRequest(r: FeatureRequest, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  try {
    const [row] = await db.insert(schema.featureRequests).values({ projectId: r.projectId, userId: r.userId, missing: r.missing.slice(0, 200), words: r.words.slice(0, 2000), source: r.where }).returning({ id: schema.featureRequests.id });
    const admin = env.ADMIN_NOTIFY_EMAIL?.trim();
    if (!admin) return;
    const base = (env.APP_URL || "https://builder.appnomics.dev").replace(/\/$/, "");
    const sent = await sendEmail(env, admin, requestEmail(r, `${base}/projects/${r.projectId}`));
    if (sent.ok) await db.update(schema.featureRequests).set({ emailed: true }).where(eq(schema.featureRequests.id, row.id));
    else console.error("feature request email not sent:", sent.error);
  } catch (e) {
    console.error("feature request not saved:", e instanceof Error ? e.message : e);
  }
}
