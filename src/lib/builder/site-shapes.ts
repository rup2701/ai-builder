import type * as cheerio from "cheerio";

/**
 * The shape of a section on the source page, read from its markup: a row of cards (with how many columns, and whether they
 * carry icons, pictures or bullet lists) or an accordion of panels that open and close. The reader does not render the page,
 * so this comes from clues the markup leaves (repeated siblings, class names that site builders write, details/summary) and
 * is a hint for the build, never a layout it must copy. A section without a clear shape has none.
 */
export type Shape = {
  kind: "cards" | "accordion";
  /** How many cards or panels. */
  count: number;
  /** Columns on a wide screen, when a class name or a style says so. */
  columns?: number;
  /** Most cards start with an icon, show a picture, or hold a bullet list (plan features). */
  icons?: boolean;
  pictures?: boolean;
  bullets?: boolean;
};
/** A shape and the section heading above it on the page (the last heading before the group that is not inside a group). */
export type PageShape = { heading: string; shape: Shape };

type El = Parameters<cheerio.CheerioAPI>[0] & { tagName?: string };

const HEADINGS = "h1,h2,h3,h4,h5,h6";
const TITLE_CLASS = /(^|[-_\s])(title|heading|name|question)([-_\s]|$)/i;
const ACCORDION = /accordion|faq|collaps|toggle|expand/i;
/** Page furniture: its lists and columns (menus, footer link columns) are not content shapes. */
const FURNITURE = "nav,header,footer,form,[role=navigation],[role=contentinfo],[role=banner]";
const MAX_SHAPES = 40;

/** Columns stated by a class name or an inline style, on the group or its cards. The widest screen's value wins. */
export function columnsFrom(groupClass: string, cardClasses: string[], style = "", count = 0): number | undefined {
  const all = [groupClass, ...cardClasses].join(" ");
  const nums: number[] = [];
  const take = (re: RegExp, to: (n: number) => number, src = all) => {
    for (const m of src.matchAll(re)) { const v = to(Number(m[1])); if (Number.isFinite(v) && v >= 1) nums.push(Math.round(v)); }
  };
  take(/(?:^|[\s:])grid-cols-(\d+)\b/g, (n) => n, groupClass);
  take(/\brow-cols-(?:(?:sm|md|lg|xl|xxl)-)?(\d+)\b/g, (n) => n, groupClass);
  take(/repeat\(\s*(\d+)\s*,/g, (n) => n, style);
  take(/\b(?:grid|cols?|columns)-(\d)\b/g, (n) => n, groupClass);
  // A card's width as a share of the row: Bootstrap col-lg-4 (of 12), Webflow w-col-4, Elementor elementor-col-33 (percent).
  take(/\b(?:col-(?:sm|md|lg|xl|xxl)|w-col)-(\d+)\b/g, (n) => 12 / n, cardClasses.join(" "));
  take(/\belementor-col-(\d+)\b/g, (n) => 100 / n, cardClasses.join(" "));
  if (!nums.length && /\bwp-block-columns\b/.test(groupClass) && count) nums.push(count);
  if (!nums.length) return undefined;
  const n = Math.max(...nums.filter((x) => x <= 6));
  return Number.isFinite(n) && n >= 1 ? Math.min(n, count || n) : undefined;
}

/**
 * Finds the card rows and accordions on a page, each with the section heading above it. Runs on the page as fetched, before
 * the reader strips icons, buttons and menus. `textOf` is the reader's own text function, so headings match its lines.
 */
export function readShapes($: cheerio.CheerioAPI, textOf: (el: El) => string): PageShape[] {
  const clean = (el: El) => textOf(el).replace(/\s+/g, " ").trim();
  const classes = (el: El) => ($(el).attr("class") ?? "").trim();
  const groups: { el: El; shape: Shape }[] = [];

  $("body *").each((_, el) => {
    if ($(el).closest(FURNITURE).length) return;
    const kids = $(el).children().toArray().filter((k) => !/^(script|style|noscript|template|br|hr|link|meta)$/i.test((k as El).tagName ?? "")) as El[];
    if (kids.length < 2 || kids.length > 24) return;
    // The cards: the most common kind of child (same tag, and the same first class or none). A heading or a button beside them is not one.
    const sig = (k: El) => `${k.tagName}.${classes(k).split(/\s+/)[0] ?? ""}`;
    const bySig = new Map<string, El[]>();
    for (const k of kids) bySig.set(sig(k), [...(bySig.get(sig(k)) ?? []), k]);
    const cards = [...bySig.values()].sort((a, b) => b.length - a.length)[0];
    if (cards.length < 2 || cards.length < kids.length * 0.6) return;
    // The page's own sections side by side are not cards.
    if (/^(section|main|header|footer|body)$/i.test(cards[0].tagName ?? "")) return;
    if (cards.some((k) => clean(k).length < 3)) return;

    const shape = accordionOf(el, cards) ?? cardsOf(el, cards);
    if (shape) groups.push({ el, shape });
  });

  // One group inside another: when the outer one's "cards" are long (whole blocks of the page, each holding a row of cards), the
  // inner one is the shape; when they are short (plans, each with a small list inside), the inner one is part of a card.
  const avg = (g: { el: El }) => { const k = $(g.el).children().toArray(); return k.reduce((n, c) => n + clean(c as El).length, 0) / Math.max(1, k.length); };
  const wrapper = (g: { el: El }) => avg(g) > 400;
  const kept = groups.filter((g) => !groups.some((o) => o !== g && (
    ($.contains(g.el as never, o.el as never) && wrapper(g)) || ($.contains(o.el as never, g.el as never) && !wrapper(o))
  )));
  kept.forEach((g, i) => $(g.el).attr("data-shape-i", String(i)));

  // Each group takes the last heading before it that is not part of a group (a card's own heading is not a section heading).
  const out: PageShape[] = [];
  let heading = "";
  $(`${HEADINGS},[data-shape-i]`).each((_, el) => {
    const i = $(el).attr("data-shape-i");
    if (i === undefined) {
      if (!$(el).closest("[data-shape-i]").length && !$(el).closest(FURNITURE).length) heading = clean(el as El).slice(0, 160);
      return;
    }
    if (!heading) return;
    const shape = kept[Number(i)].shape;
    // Several groups under one heading: the section keeps the one with the most cards (an accordion over cards when equal).
    const same = out.findIndex((x) => x.heading === heading);
    if (same < 0) { if (out.length < MAX_SHAPES) out.push({ heading, shape }); return; }
    const was = out[same].shape;
    if (shape.count > was.count || (shape.count === was.count && shape.kind === "accordion" && was.kind !== "accordion")) out[same] = { heading, shape };
  });
  $("[data-shape-i]").removeAttr("data-shape-i");
  return out;

  function accordionOf(group: El, cards: El[]): Shape | null {
    const isDetails = cards.every((k) => k.tagName === "details" || $(k).children("details").length === 1);
    const marked = ACCORDION.test(classes(group)) || cards.every((k) => ACCORDION.test(classes(k)));
    const toggles = cards.every((k) => $(k).find("summary,[aria-expanded],[aria-controls],[data-toggle],[data-bs-toggle]").length > 0);
    if (!isDetails && !(marked && toggles) && !(toggles && cards.length >= 3 && cards.every((k) => $(k).find(HEADINGS).length <= 1))) return null;
    return { kind: "accordion", count: cards.length };
  }

  function cardsOf(group: El, cards: El[]): Shape | null {
    // Each card has a title of its own (a heading, or an element whose class says title or name), and not a whole section's worth.
    const titles = (k: El) => $(k).find(HEADINGS).length || $(k).find("*").toArray().filter((d) => TITLE_CLASS.test(classes(d as El))).length;
    if (!cards.every((k) => { const n = $(k).find(HEADINGS).length; return n <= 2 && titles(k) >= 1; })) return null;
    if (cards.some((k) => clean(k).length > 1500)) return null;
    // Two side by side are usually a split layout (words beside a picture): they count as cards only when each has a real
    // heading and words of its own, like two plans.
    if (cards.length === 2 && !cards.every((k) => $(k).find(HEADINGS).length >= 1 && clean(k).length - clean($(k).find(HEADINGS).first()[0] as El).length >= 20)) return null;
    // Cards whose titles are questions are a FAQ: on the page they usually open and close, even when the markup does not say so.
    const titleText = (k: El) => clean(($(k).find(HEADINGS).first()[0] ?? $(k).find("*").toArray().find((d) => TITLE_CLASS.test(classes(d as El))) ?? k) as El);
    if (cards.length >= 3 && cards.filter((k) => /\?\s*$/.test(titleText(k))).length >= Math.ceil(cards.length * 0.6)) return { kind: "accordion", count: cards.length };
    const most = (test: (k: El) => boolean) => cards.filter(test).length >= Math.ceil(cards.length / 2);
    const iconLike = (img: El) => {
      const src = $(img).attr("src") ?? "", w = Number($(img).attr("width") ?? 0);
      return /\.svg(\?|$)|icon/i.test(src) || /icon/i.test(classes(img)) || (w > 0 && w <= 96);
    };
    const icons = most((k) => $(k).find("svg,i[class*=fa-],[class*=icon],[class*=Icon]").length > 0 || $(k).find("img").toArray().some((i) => iconLike(i as El)));
    const pictures = most((k) => $(k).find("img").toArray().some((i) => !iconLike(i as El)));
    const bullets = most((k) => $(k).find("ul > li, ol > li").length >= 2);
    const columns = columnsFrom(classes(group), cards.map(classes), $(group).attr("style") ?? "", cards.length);
    return { kind: "cards", count: cards.length, ...(columns ? { columns } : {}), ...(icons ? { icons } : {}), ...(pictures ? { pictures } : {}), ...(bullets ? { bullets } : {}) };
  }
}
