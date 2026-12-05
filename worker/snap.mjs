// Takes screenshots of a live site, for the before and after pictures in the chat.
//   node worker/snap.mjs <appDir> <url> <outDir>            one JPEG per page section that has an id, one per section by its
//                                                           number (section-1.jpg, ...), plus top.jpg and manifest.json
//   node worker/snap.mjs <appDir> <url> <outDir> <anchor> [beforeManifest]
//                                                           one JPEG, after.jpg, of that section (by id, or by data-block), and
//                                                           after.json with its number; or the top of the page. With the before
//                                                           manifest, also section-N.jpg of each section that looks different
// Both write a fingerprint of each section's look (prints), then of the header and the footer, so the worker can tell which parts a
// change really touched (a logo or a footer line too).
// Playwright comes from the built site's own folder (the one its end-to-end tests use), so the worker needs no extra install.
import { createRequire } from "node:module";
import path from "node:path";
import fs from "node:fs";

const [appDir, url, outDir, anchorArg, beforeManifest] = process.argv.slice(2);
if (!appDir || !url || !outDir) {
  console.error("Usage: node snap.mjs <appDir> <url> <outDir> [anchor] [beforeManifest]");
  process.exit(2);
}
const require = createRequire(path.join(appDir, "package.json"));
const { chromium } = require("@playwright/test");
fs.mkdirSync(outDir, { recursive: true });

const shot = { type: "jpeg", quality: 62 };
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" });
  await page.goto(url, { waitUntil: "networkidle", timeout: 45_000 });
  await page.waitForTimeout(600);

  // Photographing a section scrolls the page, and the clip below is measured from the top of the window, so go back to the top first.
  const top = async (file) => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(150);
    return topShot(file);
  };
  const topShot = async (file) => page.screenshot({ ...shot, path: path.join(outDir, file), clip: { x: 0, y: 0, width: 1280, height: 900 } });
  const clean = (a) => String(a ?? "").replace(/^#/, "").replace(/[^\w-]/g, "");

  // A picture of one section is cut from the window, so a sticky header or any fixed bar paints over the section's top edge
  // (and half-hides its heading). Hide them for that picture only. They stay in the layout (visibility, not display), so nothing moves.
  const bars = (hide, id) =>
    page.evaluate(
      ([hide, id]) => {
        const key = "data-snap-hidden";
        if (!hide) {
          for (const el of document.querySelectorAll(`[${key}]`)) {
            el.style.visibility = el.getAttribute(key) ?? "";
            el.removeAttribute(key);
          }
          return;
        }
        const target = id ? document.getElementById(id) : null;
        for (const el of document.querySelectorAll("body *")) {
          const p = getComputedStyle(el).position;
          if (p !== "fixed" && p !== "sticky") continue;
          if (target && (target.contains(el) || el.contains(target))) continue; // part of the section itself, or holds it
          el.setAttribute(key, el.style.visibility);
          el.style.visibility = "hidden";
        }
      },
      [hide, id],
    );
  const sectionShot = async (selector, file) => {
    // The bars are hidden by the target's id; a section found another way gets a temporary one.
    const id = await page.locator(selector).first().evaluate((el) => el.id || (el.id = "snap-target"));
    await bars(true, id);
    try {
      await page.waitForTimeout(80);
      await page.locator(selector).first().screenshot({ ...shot, path: path.join(outDir, file) });
    } finally {
      await bars(false, id);
    }
  };

  // The page's sections in order (a section inside another one is part of it), each numbered, so a section with no id (a
  // company site marks them with data-block) can still be photographed, and a before and an after matched by position.
  const count = await page.evaluate(() => {
    const top = [...document.querySelectorAll("section")].filter((s) => !s.parentElement?.closest("section"));
    top.forEach((s, i) => s.setAttribute("data-snap-n", String(i + 1)));
    return top.length;
  });
  // The site's header and footer come after the sections (numbers count + 1 and count + 2), so a change there (a logo, a footer
  // line, the menu) is seen too, while section 1 stays the first section of the page.
  const total = await page.evaluate((count) => {
    const outer = (tag) => [...document.querySelectorAll(tag)].filter((e) => !e.closest("section, article, [data-snap-n]") && !e.parentElement?.closest("header, footer"));
    const parts = [outer("header")[0], outer("footer").at(-1)].filter(Boolean);
    parts.forEach((e, i) => e.setAttribute("data-snap-n", String(count + i + 1)));
    return count + parts.length;
  }, count);
  const numberOf = (selector) => page.locator(selector).first().evaluate((el) => Number((el.closest("[data-snap-n]") ?? el).getAttribute("data-snap-n") ?? 0));

  // A fingerprint of each section's look: every element's size, the styles that change how it looks, and its text. Taken before
  // any picture, since a picture may give a section a temporary id. Addresses lose the site's own origin, so the live site and
  // the preview (run locally) match where nothing changed.
  const prints = await page.evaluate(() => {
    const props = ["display", "position", "color", "background-color", "background-image", "font-family", "font-size", "font-weight", "font-style", "line-height", "letter-spacing", "text-transform", "text-align", "padding", "margin", "gap", "border", "border-radius", "box-shadow", "object-fit", "object-position", "opacity", "grid-template-columns", "flex-direction", "justify-content", "align-items"];
    const hash = (s) => {
      let h = 2166136261;
      for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
      return (h >>> 0).toString(36);
    };
    // In number order, not page order: the header is first on the page but numbered after the sections.
    const numbered = [...document.querySelectorAll("[data-snap-n]")].sort((a, b) => Number(a.getAttribute("data-snap-n")) - Number(b.getAttribute("data-snap-n")));
    return numbered.map((sec) => {
      const parts = [];
      for (const el of [sec, ...sec.querySelectorAll("*")].slice(0, 2000)) {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        parts.push(el.tagName, Math.round(r.width), Math.round(r.height), ...props.map((p) => cs.getPropertyValue(p)));
        if (!el.children.length) parts.push((el.textContent ?? "").trim().slice(0, 200));
      }
      return hash(parts.join("|").split(location.origin).join(""));
    });
  });

  if (anchorArg) {
    const id = clean(anchorArg);
    // By id first; else a section marked data-block with that name (the first one), as company sites mark them.
    const candidates = id && id !== "top" ? [`[id="${id}"]`, `[data-block="${id}"]`] : [];
    let found = null;
    for (const c of candidates) if (await page.locator(c).first().count()) { found = c; break; }
    if (found) {
      await sectionShot(found, "after.jpg");
      // Where it sits among the page's sections, so the worker can find the same section in the before pictures.
      fs.writeFileSync(path.join(outDir, "after.json"), JSON.stringify({ n: await numberOf(found).catch(() => 0), count, prints }));
    } else {
      await top("after.jpg");
      fs.writeFileSync(path.join(outDir, "after.json"), JSON.stringify({ n: 0, count, prints }));
    }
    // Each section that looks different from the live one, so the worker can show one the change really touched (a change
    // across the whole site names no single section). Only when the sections line up one to one.
    let before = null;
    try {
      before = beforeManifest ? JSON.parse(fs.readFileSync(beforeManifest, "utf8")) : null;
    } catch {
      /* no before pictures */
    }
    if (Array.isArray(before?.prints) && before.prints.length === total) {
      for (let n = 1; n <= total; n++) {
        if (before.prints[n - 1] === prints[n - 1]) continue;
        try {
          await sectionShot(`[data-snap-n="${n}"]`, `section-${n}.jpg`);
        } catch {
          /* left out */
        }
      }
    }
  } else {
    const ids = await page.$$eval("section[id]", (els) => els.map((e) => e.id).filter(Boolean));
    const saved = [];
    for (const id of ids) {
      const safe = clean(id);
      if (!safe) continue;
      try {
        await sectionShot(`[id="${safe}"]`, `${safe}.jpg`);
        saved.push(safe);
      } catch {
        /* a section that cannot be photographed is simply left out */
      }
    }
    // Every section also by its number: section-3.jpg is the third section of the page (then the header and the footer).
    for (let n = 1; n <= total; n++) {
      try {
        await sectionShot(`[data-snap-n="${n}"]`, `section-${n}.jpg`);
      } catch {
        /* left out */
      }
    }
    await top("top.jpg");
    fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify({ ids: saved, count, prints }));
  }
} finally {
  await browser.close();
}
