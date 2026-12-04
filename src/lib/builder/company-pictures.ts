import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { safeFetchImage } from "./safe-fetch";
import { convertToWebp } from "./site-assets";

/**
 * The pictures a company owner said yes to, put where the build finds them. Each image in content.images with use: true, a
 * web address and a file (/site/picture-01.webp) is downloaded through the safe fetcher, made a webp and written under
 * publicDir at that file's path. The runner copies publicDir into the site's public folder before the agent starts.
 *
 * A picture that cannot be downloaded or read is set back to use: false (its note says why), so the build never points at a
 * file that is not there and the company check never fails on it. Nothing else in the brief changes.
 */

type Img = { src: string; use: boolean; file?: string; note?: string; [k: string]: unknown };
export type PicturesReport = { saved: string[]; skipped: { src: string; why: string }[] };

const MAX_PICTURE_BYTES = 15 * 1024 * 1024;

const imagesOf = (brief: unknown): Img[] => ((brief as { content?: { images?: Img[] } } | null)?.content?.images ?? []);

/** True when the brief has pictures to download: use: true, a web address and a file. */
export function companyPicturesWanted(brief: unknown): boolean {
  return imagesOf(brief).some((i) => i.use && Boolean(i.file) && /^https:\/\//.test(i.src));
}

/** The brief with every picture from the web set back to unused, for a build that goes on without them. */
export function withoutPictures<B>(brief: B): B {
  const b = brief as { content?: { images?: Img[] } };
  if (!b?.content?.images) return brief;
  return { ...b, content: { ...b.content, images: b.content.images.map((i) => (/^https:\/\//.test(i.src) && i.use ? { ...i, use: false, file: undefined } : i)) } } as B;
}

export async function fetchCompanyPictures<B extends { content: { images: Img[] } }>(
  brief: B,
  publicDir: string,
  deps: { fetchImage?: typeof safeFetchImage; convert?: (b: Buffer) => Promise<{ bytes: Buffer }> } = {},
): Promise<{ brief: B; report: PicturesReport }> {
  const fetchImage = deps.fetchImage ?? safeFetchImage;
  const convert = deps.convert ?? ((b: Buffer) => convertToWebp(b, MAX_PICTURE_BYTES));
  const report: PicturesReport = { saved: [], skipped: [] };
  const images: Img[] = [];
  for (const img of brief.content.images) {
    if (!img.use || !img.file || !/^https:\/\//.test(img.src)) { images.push(img); continue; }
    // The file is a path under public/ chosen by code (/site/picture-01.webp); anything else is refused, never written.
    const rel = img.file.replace(/^\//, "");
    const target = path.resolve(publicDir, rel);
    if (!/^site\/[\w-]+\.webp$/.test(rel) || !target.startsWith(path.resolve(publicDir) + path.sep)) {
      report.skipped.push({ src: img.src, why: "not a picture file path" });
      images.push({ ...img, use: false, file: undefined });
      continue;
    }
    try {
      const { bytes } = await fetchImage(img.src);
      const webp = await convert(bytes);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, webp.bytes);
      report.saved.push(img.file);
      images.push(img);
    } catch (e) {
      const why = e instanceof Error && e.message ? e.message : "could not be downloaded";
      report.skipped.push({ src: img.src, why });
      const { file: _file, ...rest } = img;
      images.push({ ...rest, use: false, note: `${img.note ?? "A picture from the site"} (not used: it could not be downloaded)`.slice(0, 200) });
    }
  }
  return { brief: { ...brief, content: { ...brief.content, images } }, report };
}
