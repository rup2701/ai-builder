import assert from "node:assert/strict";
import { extractPage } from "../src/lib/builder/site-extract";
import { columnsFrom } from "../src/lib/builder/site-shapes";
import { importToCompanyBrief, mapPages } from "../src/lib/builder/import-to-company-brief";
import { validateCompanyBrief } from "../src/lib/builder/company-brief";

let failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`PASS ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}\n  ${e instanceof Error ? e.message : e}`); }
}

const icon = `<svg viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>`;
const HOME = `<!doctype html><html><head><title>Larkfield</title></head><body>
<header><nav><ul><li><a href="/">Home</a></li><li><a href="/about">About</a></li></ul></nav></header>
<main>
  <section><h1>We build learning that sticks</h1><p>Larkfield makes courses for schools and colleges across the region.</p></section>
  <section>
    <h2>Our Services</h2>
    <div class="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
      <div class="card">${icon}<h3>Course design</h3><p>We plan whole courses with the teachers who will run them.</p></div>
      <div class="card">${icon}<h3>Teacher training</h3><p>Hands-on sessions that help staff teach the new material well.</p></div>
      <div class="card">${icon}<h3>Assessment</h3><p>Tests and rubrics that show what students have really learned.</p></div>
    </div>
  </section>
  <section>
    <h2>Plans</h2>
    <div class="row">
      <div class="col-md-6 col-lg-4"><div class="plan"><h3>Starter</h3><ul><li>One course</li><li>Email help</li><li>Termly review</li></ul></div></div>
      <div class="col-md-6 col-lg-4"><div class="plan"><h3>School</h3><ul><li>Five courses</li><li>Phone help</li><li>Monthly review</li></ul></div></div>
      <div class="col-md-6 col-lg-4"><div class="plan"><h3>District</h3><ul><li>Every course</li><li>A named lead</li><li>Weekly review</li></ul></div></div>
    </div>
  </section>
  <section>
    <h2>Frequently asked questions</h2>
    <div class="faq">
      <details><summary>How long does a course take to build?</summary><p>Most courses take one school term from first meeting to first lesson.</p></details>
      <details><summary>Do you work with private schools?</summary><p>Yes, we work with state and private schools and with colleges.</p></details>
      <details><summary>Can teachers change the course later?</summary><p>Yes, every course comes with editable files and a short guide.</p></details>
    </div>
  </section>
</main>
<footer>
  <div class="cols"><div class="col"><h4>Company</h4><a href="/about">About</a></div><div class="col"><h4>Help</h4><a href="/contact">Contact</a></div></div>
</footer>
</body></html>`;

test("the reader records card rows and accordions with the section heading above them", () => {
  const shapes = extractPage(HOME, "https://larkfield.example.com/").page.shapes ?? [];
  assert.deepEqual(shapes, [
    { heading: "Our Services", shape: { kind: "cards", count: 3, columns: 3, icons: true } },
    { heading: "Plans", shape: { kind: "cards", count: 3, columns: 3, bullets: true } },
    { heading: "Frequently asked questions", shape: { kind: "accordion", count: 3 } },
  ]);
});

test("footer columns and menus are not shapes", () => {
  const shapes = extractPage(HOME, "https://larkfield.example.com/").page.shapes ?? [];
  assert.ok(!shapes.some((s) => /company|help/i.test(s.heading)));
});

test("a row of cards inside whole blocks of the page is the shape, not the blocks", () => {
  const long = "This block of the page has a long introduction that runs on for a good while, ".repeat(6);
  const html = `<body><div class="blocks">
    <div class="block"><h2>What we do</h2><p>${long}</p><div class="tiles"><div class="tile"><h3>Design</h3><p>We design the whole course with you.</p></div><div class="tile"><h3>Build</h3><p>We build every lesson and the tests.</p></div></div></div>
    <div class="block"><h2>How we work</h2><p>${long}</p></div>
  </div></body>`;
  assert.deepEqual(extractPage(html, "https://x.example.com/").page.shapes, [{ heading: "What we do", shape: { kind: "cards", count: 2 } }]);
});

test("a short list inside each card is part of the card", () => {
  const html = `<body><h2>Packages</h2><div class="packages">
    <div class="pkg"><h3>Basic</h3><ul><li><span class="feature-title">Hosting</span> included</li><li><span class="feature-title">Support</span> by email</li></ul></div>
    <div class="pkg"><h3>Pro</h3><ul><li><span class="feature-title">Hosting</span> included</li><li><span class="feature-title">Support</span> by phone</li></ul></div>
  </div></body>`;
  assert.deepEqual(extractPage(html, "https://x.example.com/").page.shapes, [{ heading: "Packages", shape: { kind: "cards", count: 2, bullets: true } }]);
});

test("pictures in cards, and an accordion marked by class and toggles", () => {
  const html = `<body><h2>Our work</h2><div class="work">
    <article class="project"><img src="/a.jpg" width="600"><h3>Riverside School</h3><p>A new science course.</p></article>
    <article class="project"><img src="/b.jpg" width="600"><h3>Hill College</h3><p>Training for forty staff.</p></article>
  </div>
  <h2>Questions</h2><div class="accordion">
    <div class="accordion-item"><button aria-expanded="false">Where are you based?</button><div>In Leeds.</div></div>
    <div class="accordion-item"><button aria-expanded="false">Do you travel?</button><div>Yes, across the north.</div></div>
  </div></body>`;
  assert.deepEqual(extractPage(html, "https://x.example.com/").page.shapes, [
    { heading: "Our work", shape: { kind: "cards", count: 2, pictures: true } },
    { heading: "Questions", shape: { kind: "accordion", count: 2 } },
  ]);
});

test("two side by side are cards only with a heading and words each; question titles make a FAQ", () => {
  const split = `<body><h2>Our story</h2><div class="split"><div class="half"><h3>Since 2009</h3><p>We started in a small office above a bakery in Leeds.</p></div><div class="half"><img src="/team.jpg" width="600"></div></div></body>`;
  assert.equal(extractPage(split, "https://x.example.com/").page.shapes, undefined, "words beside a picture are a split layout, not cards");
  const faq = `<body><h2>FAQs.</h2><div class="list">
    <div class="q"><div class="q-title">How long does an MVP take?</div><div>About twelve weeks.</div></div>
    <div class="q"><div class="q-title">Who owns the code?</div><div>You do, from day one.</div></div>
    <div class="q"><div class="q-title">Do you sign an NDA?</div><div>Yes, before we start.</div></div>
  </div></body>`;
  assert.deepEqual(extractPage(faq, "https://x.example.com/").page.shapes, [{ heading: "FAQs.", shape: { kind: "accordion", count: 3 } }]);
});

test("columns come from the class names site builders write", () => {
  assert.equal(columnsFrom("grid md:grid-cols-2 lg:grid-cols-4", [], "", 8), 4);
  assert.equal(columnsFrom("row", ["col-12 col-md-6 col-xl-3"], "", 4), 4);
  assert.equal(columnsFrom("w-row", ["w-col w-col-4"], "", 3), 3);
  assert.equal(columnsFrom("elementor-row", ["elementor-column elementor-col-50"], "", 2), 2);
  assert.equal(columnsFrom("features", [], "display:grid;grid-template-columns:repeat(3, 1fr)", 6), 3);
  assert.equal(columnsFrom("wp-block-columns", [], "", 2), 2);
  assert.equal(columnsFrom("cards", [], "", 3), undefined, "no clue, no columns");
  assert.equal(columnsFrom("grid-cols-4", [], "", 2), 2, "never more columns than cards");
});

test("the mapper puts each shape on the section with that heading, and the brief keeps it", () => {
  const page = extractPage(HOME, "https://larkfield.example.com/").page;
  const m = mapPages([page]);
  const by = (h: string) => m.content.sections.find((s) => s.heading === h);
  assert.deepEqual(by("Plans")?.shape, { kind: "cards", count: 3, columns: 3, bullets: true });
  assert.deepEqual(by("Frequently asked questions")?.shape, { kind: "accordion", count: 3 });
  const services = m.content.offerings.heading === "Our Services" ? m.content.offerings.shape : by("Our Services")?.shape;
  assert.deepEqual(services, { kind: "cards", count: 3, columns: 3, icons: true });
});

test("a whole brief built from the read keeps the shapes through validation", () => {
  const page = extractPage(HOME, "https://larkfield.example.com/").page;
  const snap = { rootUrl: "https://larkfield.example.com/", pages: [page], emails: ["hello@larkfield.example.com"], phones: [], socials: [], images: [] };
  const { brief } = importToCompanyBrief(snap, { ownerConfirmed: true, confirmedBy: "owner" }, { vertical: "education services" });
  const v = validateCompanyBrief(brief);
  assert.ok(v.ok, v.ok ? "" : v.error);
  const shapes = v.ok ? [v.brief.content.offerings.shape, ...v.brief.content.sections.map((s) => s.shape)].filter(Boolean) : [];
  assert.equal(shapes.length, 3, "services, plans and the FAQ each keep their shape");
});

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log("all passed");
