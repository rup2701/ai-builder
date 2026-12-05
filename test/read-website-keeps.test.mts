import assert from "node:assert/strict";
import { companySnap } from "../src/lib/builder/read-website";
import { importToCompanyBrief } from "../src/lib/builder/import-to-company-brief";

// Dec 4: the reader found the FAQ accordion and the contact form, but the interview saved the read without them, so no build got them.
const form = { fields: [{ name: "email", label: "Your Email", type: "email", required: true }, { name: "message", label: "Your message", type: "textarea", required: true }], submit: "Send now", page: "/contact-us" };
const snap = {
  rootUrl: "https://cg.example",
  pages: [
    { url: "https://cg.example/", title: "CG", text: "## Build your MVP\nWe build apps for founders who want to launch.\n## Contact\nhello@cg.example" },
    { url: "https://cg.example/contact-us", title: "Contact", text: "## FAQs.\n### What is an MVP?\nA small first version of the product, made to learn fast.\n### How long does it take?\nUsually four to six weeks from the first call.",
      shapes: [{ heading: "FAQs.", shape: { kind: "accordion" as const, count: 2 } }] },
  ],
  emails: ["hello@cg.example"], phones: [], socials: [], images: [], brand: null, contactForm: form,
};
const kept = companySnap(snap as never);
assert.deepEqual(kept.pages[1].shapes, snap.pages[1].shapes, "the shapes are kept");
assert.equal("shapes" in kept.pages[0], false, "a page with no shapes gets no empty list");
assert.deepEqual(kept.contactForm, form, "the contact form is kept");
assert.equal("contactForm" in companySnap({ ...snap, contactForm: null } as never), false);

const { brief } = importToCompanyBrief(JSON.parse(JSON.stringify(kept)), { privateTest: true, by: "test" }, { vertical: "app studio" });
const faq = brief.content.sections.find((s) => /FAQ/.test(s.heading));
assert.equal(faq?.shape?.kind, "accordion", "the FAQ reaches the brief as an accordion");
assert.equal(brief.content.contact.form?.submit, "Send now", "the form reaches the brief");
console.log("PASS the saved site read keeps the shapes and the contact form all the way to the brief");

// The owner's buttons reach the brief, labels word for word.
{
  const buttons = [{ label: "Browse Gallery", page: "/gallery" }, { label: "Contact Us", goal: "form" as const }];
  const { brief: b } = importToCompanyBrief(JSON.parse(JSON.stringify(kept)), { privateTest: true, by: "test" }, { vertical: "app studio", visitor_goal: "form", contact_form: true, buttons });
  assert.deepEqual(b.onboarding.buttons, buttons);
  assert.deepEqual(importToCompanyBrief(JSON.parse(JSON.stringify(kept)), { privateTest: true, by: "test" }, { vertical: "app studio" }).brief.onboarding.buttons, [], "no buttons named: none");
  console.log("PASS the owner's buttons reach the brief");
}
