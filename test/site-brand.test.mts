import assert from "node:assert/strict";
import { readBrand, libraryFont, describeBrand, colorWord, stylesheetsOf } from "../src/lib/builder/site-brand";

/** The brand reader: a site's own fonts and colors from its CSS, never guessed. */
let failed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try { await fn(); console.log("PASS", name); } catch (e) { failed++; console.log("FAIL", name, e); }
}

// CSS shaped like creativegray.co's: font variables (one a self-hosted font), a named accent, a dark body background.
const STUDIO = `:root{--font-inter:'Inter','Inter Fallback';--font-satoshi:'satoshi_local','satoshi_local Fallback';--font-space-grotesk:'Space Grotesk';
--font--main:var(--font-inter);--font--heading:var(--font-satoshi);--font--alt:var(--font-space-grotesk);
--color--accent:#126fff;--background:#222;--color--background:#fcfcfc}
body{font-family:var(--font--main);color:#efefef;background:var(--background)}
h1{color:#fff;font-weight:700}.tag{font-family:var(--font--alt);color:#4ecdc4}`;

await test("a site's fonts, named accent and dark background are read from its CSS", () => {
  const b = readBrand(STUDIO);
  assert.deepEqual(b.heading, { found: "Satoshi", font: "Satoshi" }, "a self-hosted font's internal name is cleaned");
  assert.deepEqual(b.body, { found: "Inter", font: "Inter" });
  assert.deepEqual(b.labels, { found: "Space Grotesk", font: "Space Grotesk" });
  assert.equal(b.accent, "#126FFF");
  assert.equal(b.accentFrom, "named");
  assert.equal(b.background, "#222222");
  assert.equal(b.dark, true);
  assert.equal(describeBrand(b), "Satoshi headlines with Inter text and Space Grotesk labels, blue accent (#126FFF), on a dark background");
});

await test("a builder's noise is not a brand: no fonts and no named accent means only a most-used guess", () => {
  const b = readBrand(`.x{color:#ffff00}.y{color:#ffff00;border:1px solid #ffff00}.z{color:#333}`);
  assert.equal(b.heading, null);
  assert.equal(b.accentFrom, "most used", "marked as a guess, so siteBrand does not offer it");
});

await test("fonts outside the library map to the nearest library font by kind", () => {
  assert.equal(libraryFont("Satoshi"), "Satoshi");
  assert.equal(libraryFont("Playfair Display"), "Fraunces");
  assert.equal(libraryFont("Lora"), "Newsreader");
  assert.equal(libraryFont("Archivo"), "Space Grotesk");
  assert.equal(libraryFont("Poppins"), "Manrope");
  assert.equal(libraryFont("Open Sans"), "Inter");
});

await test("colors get everyday names, and only the site's own stylesheets are read", () => {
  assert.equal(colorWord("#126FFF"), "blue");
  assert.equal(colorWord("#FFFF00"), "yellow");
  assert.equal(colorWord("#483D8B"), "purple");
  assert.equal(colorWord("#2D6A4F"), "green");
  const { links } = stylesheetsOf(`<link rel="stylesheet" href="/a.css"><link rel="stylesheet" href="https://cdn.other.example/b.css"><link rel="stylesheet" href="https://static.studio.example/c.css">`, "https://studio.example/");
  assert.deepEqual(links, ["https://studio.example/a.css", "https://static.studio.example/c.css"]);
});

if (failed) { console.log(`${failed} failed`); process.exit(1); }
