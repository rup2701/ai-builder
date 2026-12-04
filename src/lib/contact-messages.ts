import { hashVisitor } from "./reservations";
import { DEFAULT_FORM_FIELDS, type FormField } from "./builder/site-form";

/**
 * Messages from a company site's contact form. Like table requests (reservations.ts): the site is on another address, so the
 * form posts across origins and only the site's own address may post; a message is saved first and emailed second; a box
 * people never see catches bots; and one visitor or one site can send only so many an hour. The fields are the form the brief
 * holds (the current site's own form, or Name, Email and Message), so a post can only fill those.
 */
export const PER_PROJECT_PER_HOUR = 30;
export const PER_VISITOR_PER_HOUR = 5;

const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").trim();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type CheckedMessage = { fields: { label: string; value: string }[]; email: string };

/** The visitor's message checked against the form: required fields filled, an email to reply to, a dropdown's own options. */
export function checkMessage(input: unknown, form: FormField[] = DEFAULT_FORM_FIELDS): { ok: true; value: CheckedMessage } | { ok: false; error: string } {
  const raw = (input && typeof input === "object" ? (input as { fields?: unknown }).fields : null) as Record<string, unknown> | null;
  if (!raw || typeof raw !== "object") return { ok: false, error: "Please fill in the form." };
  const out: { label: string; value: string }[] = [];
  let email = "";
  for (const f of form) {
    const v = typeof raw[f.name] === "string" ? clean(raw[f.name] as string).slice(0, f.type === "textarea" ? 5000 : 300) : "";
    if (!v) {
      if (f.required) return { ok: false, error: `Please fill in ${f.label}.` };
      continue;
    }
    if (f.type === "select" && f.options && !f.options.includes(v)) return { ok: false, error: `Please choose one of the options for ${f.label}.` };
    const isEmail = f.type === "email" || /e-?mail/i.test(f.label);
    if (isEmail) {
      if (!EMAIL.test(v)) return { ok: false, error: "That email does not look right." };
      email ||= v;
    }
    out.push({ label: f.label, value: v });
  }
  if (!email) return { ok: false, error: "Please give your email so we can reply." };
  if (!out.some((x) => x.value.length >= 2)) return { ok: false, error: "Please fill in the form." };
  return { ok: true, value: { fields: out, email } };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The email to the owner: every field as the visitor typed it, escaped, and a reply goes straight to the visitor. */
export function messageEmail(siteName: string, m: CheckedMessage) {
  const subjectField = m.fields.find((x) => /subject|topic|inquiry|enquiry/i.test(x.label))?.value;
  const subject = `New message from your website${subjectField ? `: ${subjectField.slice(0, 80)}` : ""}`;
  const lines = m.fields.map((x) => `${x.label}: ${x.value}`);
  return {
    subject: `${siteName}: ${subject}`,
    reply_to: m.email,
    text: `Someone wrote to you through the form on ${siteName}.\n\n${lines.join("\n")}\n\nReply to this email to answer them.\n`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#1a1a1a"><h1 style="font-size:20px;margin:0 0 16px">${esc(`A new message from ${siteName}`)}</h1>${m.fields.map((x) => `<p style="line-height:1.5;margin:0 0 10px"><strong>${esc(x.label)}</strong><br>${esc(x.value).replace(/\n/g, "<br>")}</p>`).join("")}<p style="color:#666;margin-top:20px">Reply to this email to answer them.</p></div>`,
  };
}

export type ContactProject = { name: string; ownerEmail: string; allowedOrigin: string | null; form: FormField[] | null };
export type ContactDeps = {
  project: (id: string) => Promise<ContactProject | null>;
  recent: (projectId: string, ipHash: string, since: Date) => Promise<{ project: number; visitor: number }>;
  save: (row: { projectId: string; value: CheckedMessage; ipHash: string }) => Promise<string>;
  mail: (to: string, msg: ReturnType<typeof messageEmail>) => Promise<boolean>;
  markEmailed: (id: string) => Promise<void>;
  now: () => Date;
  adminCopy?: string;
  salt: string;
};
export type Reply = { status: number; body: { ok?: true; error?: string }; origin?: string };

/** Handles one message. Returns the status and body; `origin` is the one allowed to read the answer (CORS). */
export async function handleContact(projectId: string, input: unknown, ctx: { origin: string | null; ip: string }, d: ContactDeps): Promise<Reply> {
  if (!/^[0-9a-f-]{36}$/i.test(projectId)) return { status: 404, body: { error: "Not found." } };
  const p = await d.project(projectId);
  if (!p) return { status: 404, body: { error: "Not found." } };
  if (!p.allowedOrigin || ctx.origin !== p.allowedOrigin) return { status: 403, body: { error: "This form can only be used from the site's own address." } };
  const reply = (status: number, body: Reply["body"]): Reply => ({ status, body, origin: p.allowedOrigin! });
  // A filled hidden box is a bot: it gets the same thank-you and nothing is saved or sent.
  if (typeof (input as { website?: unknown } | null)?.website === "string" && (input as { website: string }).website.trim()) return reply(200, { ok: true });
  const checked = checkMessage(input, p.form ?? DEFAULT_FORM_FIELDS);
  if (!checked.ok) return reply(422, { error: checked.error });

  const now = d.now();
  const ipHash = hashVisitor(ctx.ip, d.salt);
  const n = await d.recent(projectId, ipHash, new Date(now.getTime() - 3_600_000));
  if (n.visitor >= PER_VISITOR_PER_HOUR || n.project >= PER_PROJECT_PER_HOUR) return reply(429, { error: "Too many messages just now. Please email instead." });

  const id = await d.save({ projectId, value: checked.value, ipHash });
  const msg = messageEmail(p.name, checked.value);
  const sent = await d.mail(p.ownerEmail, msg).catch(() => false);
  if (d.adminCopy && d.adminCopy.toLowerCase() !== p.ownerEmail.toLowerCase()) await d.mail(d.adminCopy, { ...msg, subject: `[copy] ${msg.subject}` }).catch(() => false);
  if (sent) await d.markEmailed(id).catch(() => {});
  return reply(200, { ok: true });
}
