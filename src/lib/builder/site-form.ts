import type * as cheerio from "cheerio";

/**
 * A contact form on the source site, kept so the new site can offer the same form: each field's label (the site's own words,
 * from its label, placeholder or name), its type, whether it was required, and a dropdown's options. The new site posts it to
 * the Builder, which emails the message to the owner. Sign-up boxes (one email field), search, log-in and payment forms are not
 * contact forms and are left out.
 */
export const FIELD_TYPES = ["text", "email", "tel", "select", "textarea"] as const;
export type FormField = { name: string; label: string; type: (typeof FIELD_TYPES)[number]; required: boolean; options?: string[] };
export type SiteForm = { fields: FormField[]; submit: string | null; page: string };

export const MAX_FIELDS = 12;
/** The form the new site offers when the owner asks for one and the old site had none. */
export const DEFAULT_FORM_FIELDS: FormField[] = [
  { name: "name", label: "Name", type: "text", required: true },
  { name: "email", label: "Email", type: "email", required: true },
  { name: "message", label: "Message", type: "textarea", required: true },
];

const clean = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const humanize = (s: string) => s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().replace(/^./, (c) => c.toUpperCase());
const keyOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40) || "field";

/** The first contact form on the page, or null. */
export function readContactForm($: cheerio.CheerioAPI, pagePath: string): SiteForm | null {
  for (const form of $("form").toArray()) {
    const f = $(form);
    if (f.find("input[type=password], input[type=search], [name*=card], [autocomplete^=cc-]").length) continue;
    const fields: FormField[] = [];
    const used = new Set<string>();
    f.find("input, select, textarea").each((_, el) => {
      if (fields.length >= MAX_FIELDS) return;
      const $el = $(el);
      const tag = (el as { tagName?: string }).tagName?.toLowerCase();
      const inputType = ($el.attr("type") ?? "text").toLowerCase();
      if (tag === "input" && !["text", "email", "tel", "url", "number", ""].includes(inputType)) return; // hidden, submit, checkbox, file and the like
      if (/website|url|honeypot|hp_|bot/i.test($el.attr("name") ?? "") && $el.attr("tabindex") === "-1") return;
      const id = $el.attr("id");
      const labelled = id ? clean($(`label[for="${id}"]`).first().text()) : "";
      const wrapped = clean($el.closest("label").clone().children("input,select,textarea").remove().end().text());
      const label = (labelled || wrapped || clean($el.attr("placeholder")) || clean($el.attr("aria-label")) || humanize($el.attr("name") ?? "")).replace(/\s*\*$/, "").slice(0, 80);
      if (!label) return;
      const type: FormField["type"] = tag === "select" ? "select" : tag === "textarea" ? "textarea" : inputType === "email" ? "email" : inputType === "tel" ? "tel" : "text";
      let name = keyOf($el.attr("name") || label);
      while (used.has(name)) name = `${name}_2`;
      used.add(name);
      const options = type === "select" ? $el.find("option").toArray().map((o) => clean($(o).text())).filter((o) => o && !/^(select|choose|please choose|--)/i.test(o)).slice(0, 20) : undefined;
      if (type === "select" && !options?.length) return;
      fields.push({ name, label, type, required: $el.attr("required") !== undefined || $el.attr("aria-required") === "true", ...(options ? { options } : {}) });
    });
    // A contact form asks for a way to answer and something to say: an email field and a message box, or at least three fields.
    const hasEmail = fields.some((x) => x.type === "email" || /e-?mail/i.test(x.label));
    const hasMessage = fields.some((x) => x.type === "textarea");
    if (!hasEmail || (!hasMessage && fields.length < 3)) continue;
    const submit = clean(f.find("button[type=submit], button:not([type]), input[type=submit]").first().text() || f.find("input[type=submit]").first().attr("value")).slice(0, 40) || null;
    return { fields, submit, page: pagePath };
  }
  return null;
}
