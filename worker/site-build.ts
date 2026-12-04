/**
 * The real website build. The worker calls this for a `site_build` job:
 *   1. write the saved brief into the runner's briefs/ folder
 *   2. run the runner's `create` (build, look pass, independent checks)
 *   3. run the runner's `deploy` under a free name
 *   4. write the result (live address, owner sign-in, checklist) back to the project
 * Progress goes to projects.state.site.build as stage numbers (see src/lib/builder/site-stages.ts), a heartbeat
 * and a count of files written. The web app only ever reads that record.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { briefCard, siteSlug } from "../src/lib/builder/site-brief";
import { DONE_STAGE, SITE_STAGES, stageFromRunnerLine } from "../src/lib/builder/site-stages";
import { notifyBuildEnd, notifyBuildStart, projectLink } from "../src/lib/notify";
import { addressClaim, addressTakenText, isAddressTaken, siteAddress, type Claim } from "../src/lib/project-archive";
import { saveBuildRecord } from "./build-record";
import { companyPicturesWanted, fetchCompanyPictures, withoutPictures } from "../src/lib/builder/company-pictures";
import { designBriefForBuild, type DesignBriefRecord } from "./design-brief";
import { themeForBuild, type ThemeRecord } from "./theme-tokens";
import type { ToolCall } from "../src/lib/agents/design-brief-writer";
import type { SiteBuild, WorkspaceState } from "../src/lib/workspace/types";

/** The part of pg's Pool this file uses, so tests can pass a stand-in. */
export type Db = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };
export type Job = { id: string; project_id: string };

export async function patchSiteBuild(db: Db, projectId: string, patch: Partial<SiteBuild>) {
  await db.query(
    `UPDATE projects
        SET state = jsonb_set(state, '{site,build}', COALESCE(state #> '{site,build}', '{}'::jsonb) || $2::jsonb),
            updated_at = now()
      WHERE id = $1`,
    [projectId, JSON.stringify(patch)],
  );
}

// ---- small pure helpers (tested) ----

export type RunSummary = {
  runId?: string;
  stopReason?: string;
  turns?: number;
  durationMinutes?: number;
  timingsSeconds?: { agent?: number; typecheck?: number; build?: number; model?: number; tools?: number; tests?: number; agentChecks?: number };
  estimatedCostUsd?: number;
  tokens?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number };
  checks?: { typecheck?: boolean; build?: boolean };
  /** True when the runner wrote the tile's tokens into the site as src/theme.ts (--theme). */
  themeTokens?: boolean;
  model?: string;
};

/** The runner prints a JSON summary after a blank line. Returns the last one in the output. */
export function parseSummary(out: string): RunSummary | null {
  const start = out.lastIndexOf("\n{\n");
  if (start < 0) return null;
  const end = out.indexOf("\n}", start);
  if (end < 0) return null;
  try {
    return JSON.parse(out.slice(start + 1, end + 2)) as RunSummary;
  } catch {
    return null;
  }
}

/** The deploy script prints "Live: https://name.domain". */
export function parseLiveUrl(out: string): string | null {
  return /^Live:\s*(https:\/\/\S+)/m.exec(out)?.[1] ?? null;
}

/** Names to try, in order: the plain slug, then the slug with a short random suffix. */
export function nameCandidates(siteName: string, rand: () => string = () => randomBytes(2).toString("hex")): string[] {
  const base = siteSlug(siteName).slice(0, 30).replace(/-+$/g, "") || "site";
  const padded = base.length >= 3 ? base : `${base}-site`;
  return [padded, `${padded}-${rand()}`, `${padded}-${rand()}`, `${padded}-${rand()}`];
}

/**
 * What a brief's kind means for the build: which pack's specs the runner uses, what the sentence it is given says,
 * and whether the site is static (no owner area, so no sign-in and no password at deploy).
 */
export function packFor(brief: Record<string, unknown>): { id: "waitlist" | "showcase" | "local" | "company"; specs: string; label: string; static: boolean } {
  const kind = (brief.site as { kind?: string } | undefined)?.kind;
  if (kind === "product-showcase" || kind === "saas-showcase") return { id: "showcase", specs: "vertical-packs/product-showcase/specs", label: "product showcase", static: true };
  if (kind === "company") return { id: "company", specs: "vertical-packs/company/specs", label: "company", static: true };
  if (kind === "local-business") {
    const type = (brief.site as { business_type?: string } | undefined)?.business_type;
    return { id: "local", specs: "vertical-packs/local-business/specs", label: type && /^[a-z ]{3,30}$/i.test(type) ? type.toLowerCase() : "local business", static: true };
  }
  return { id: "waitlist", specs: "vertical-packs/site/specs", label: "waitlist", static: false };
}

/**
 * The brief as the runner gets it. A restaurant site gets the address its table request form posts to, and a company site with a
 * contact form the address its form posts to: the Builder's own endpoints for this project.
 * It is added here, not saved in the project, so it follows APP_URL and is never typed by the model. The owner can switch the form off with reservations.requests false;
 * the site shows it only when the owner has no booking link of their own.
 */
export function briefForRunner(brief: Record<string, unknown>, projectId: string, env: NodeJS.ProcessEnv = process.env): Record<string, unknown> {
  const base = (env.APP_URL || "https://builder.appnomics.dev").replace(/\/$/, "");
  // A company site with a contact form gets the address the form posts to, the same way (src/app/api/contact).
  if (packFor(brief).id === "company") {
    const wants = (brief.onboarding as { contact_form?: boolean } | undefined)?.contact_form === true;
    return wants ? { ...brief, contact_form: { endpoint: `${base}/api/contact/${projectId}` } } : brief;
  }
  if (packFor(brief).id !== "local") return brief;
  const res = (brief.reservations ?? {}) as { requests?: boolean };
  if (res.requests === false) return brief;
  return { ...brief, reservations: { requests: true, endpoint: `${base}/api/reserve/${projectId}` } };
}

/** A brief marked as a private test is built and deployed only behind protection (the runner's --private), and never published for everyone. */
export const isPrivateTest = (brief: Record<string, unknown>): boolean => packFor(brief).static && brief.private_test === true;

/**
 * Does this site get an owner area and its own database after it is live? A restaurant site that is not a private test does.
 * WORKER_RESTAURANT_ADMIN=off turns it off without a code change (for example when Neon or Resend is not set up yet).
 */
export const wantsAdmin = (brief: Record<string, unknown>, env: NodeJS.ProcessEnv = process.env): boolean =>
  packFor(brief).id === "local" && !isPrivateTest(brief) && env.WORKER_RESTAURANT_ADMIN !== "off";

/**
 * What Scout says when a company site is live: what it could not find on the old site, offered as normal changes. Fixed text with
 * the brief's own lists; no questions to answer first.
 */
export function companyReadyText(brief: Record<string, unknown>): string {
  const nf = ((brief.not_found as string[] | undefined) ?? []).filter((n) => !/^(what you offer|your team)$/.test(n));
  const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
  return nf.length
    ? `Your site is live, in your own words from your old site. I couldn't find these there, so they are not on it yet: ${list(nf)}. If you have any of them, tell me in the chat, for example “add our address: …”, and I'll show you the change before it goes live.`
    : "Your site is live, in your own words from your old site. Tell me in the chat if you want anything changed, and I'll show you the change before it goes live.";
}

/** The "Check these before you share it" list, built from the brief by code, not by the model. */
export function checklist(brief: Record<string, unknown>): string[] {
  const c = briefCard(brief);
  const items = c.unconfirmed.map((u) => `Make sure this is true before you publish it: "${u}"`);
  const kind = (brief.site as { kind?: string } | undefined)?.kind;
  if (isPrivateTest(brief)) {
    return [
      "This is a private test. It was built from a public website without the owner's go-ahead, and it is behind a login so only you can open it.",
      "It is not published. To publish it for the owner, they must agree first, and it needs a new build from a brief they confirmed.",
      "When you are done, delete the Vercel project it created (its name starts with private-).",
    ];
  }
  if (kind === "local-business") {
    // A restaurant site is a template: what was not given is either a labelled placeholder on the page or left out. The wording depends on whether there is a website.
    const nf = (brief.not_found as string[] | undefined) ?? [];
    const fromSite = typeof brief.source_url === "string" && brief.source_url.length > 0;
    const scaffold = (brief.page_plan as { scaffold?: boolean } | undefined)?.scaffold === true;
    const PLACEHOLDER = new Set(["menu", "story page", "pictures", "customer reviews", "opening hours"]);
    const who = fromSite ? "Not found on your website" : "Not given";
    const list = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
    const soon = nf.filter((n) => scaffold && PLACEHOLDER.has(n));
    const left = nf.filter((n) => !soon.includes(n));
    // One line for each kind of gap, not one line per missing item.
    if (soon.length) items.push(`${who}, so the page shows "coming soon" blocks you can fill in later: ${list(soon)}.`);
    if (left.length) items.push(`${who}, so it is left off the page: ${list(left)}.`);
    for (const a of (brief.assumptions as string[] | undefined) ?? []) if (fromSite || !/copied from your website/.test(a)) items.push(a);
    if (fromSite) items.push("The menu, hours, text and pictures were copied from your website. Read the menu and prices once against your own copy before you share it.");
    else items.push("Everything on the page is what you typed in the chat. Read it once before you share it. You can add the menu, photos and the rest later.");
    return items;
  }
  if (kind === "company") {
    // A company site is the company's own words from its old site: the list is what was left out, what was fixed, and what to look at.
    const nf = (brief.not_found as string[] | undefined) ?? [];
    const fixes = (brief.fixes as { where?: string; from?: string; to?: string; why?: string }[] | undefined) ?? [];
    if (nf.length) items.push(`Not on your old site, so left off the new one: ${nf.join(", ")}. Tell me in the chat if you want any of them added.`);
    for (const f of fixes) items.push(f.where === "footer" ? "The copyright line now shows the current year." : f.to === "(left out)" ? `Left out an empty heading: "${f.from}".` : `Fixed: "${f.from}" now reads "${f.to}".`);
    for (const n of (brief.noticed as string[] | undefined) ?? []) items.push(n);
    items.push("Every sentence on the site is copied from your old site. Read each page once before you share it.");
    return items;
  }
  if (kind === "product-showcase" || kind === "saas-showcase") {
    // A showcase has no sign-ups and no owner area: the list is its placeholders and drafted wording.
    const ph = (brief.placeholders as { what?: string; fix?: string }[] | undefined) ?? [];
    for (const p of ph) if (p?.what) items.push(`${p.what}${p.fix ? `. ${p.fix}.` : "."}`);
    items.push("The headline, benefits, steps and FAQ were drafted from your answers. Read them and change anything that isn't right. To change anything, ask me in the chat.");
    return items;
  }
  items.push("The headline, benefits and thank-you wording were drafted for you. Read them and change anything that isn't right.");
  items.push("Images are designed placeholders. Image uploads need a Blob store connected to the site's Vercel project; until then the owner area says uploads are not available.");
  items.push("The site starts with sample sign-ups, labelled as samples. Delete them in the owner area before real use.");
  return items;
}

// ---- running the runner ----

type RunResult = { code: number; out: string };

export function runProcess(cmd: string, args: string[], opts: { cwd: string; env: NodeJS.ProcessEnv; onLine?: (line: string) => void }): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let buf = "";
    const take = (d: Buffer) => {
      const text = d.toString();
      out = (out + text).slice(-400_000);
      buf += text;
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        opts.onLine?.(buf.slice(0, i));
        buf = buf.slice(i + 1);
      }
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("error", reject);
    child.on("close", (code) => {
      if (buf) opts.onLine?.(buf);
      resolve({ code: code ?? 1, out });
    });
  });
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * A picture of the top of the live site, kept in the job's log for the ready panel. Best effort: any problem means no picture,
 * and never a failed build. The site's own code is not given the worker's keys, only what a browser needs.
 */
export async function heroShot(db: Db, job: Job, runDir: string, url: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  try {
    const appDir = path.join(runDir, "app");
    const script = path.join(env.WORKER_DIR ?? path.join(process.cwd(), "worker"), "snap.mjs");
    if (!existsSync(script) || !existsSync(path.join(appDir, "package.json"))) {
      console.warn(`[hero] ${job.id.slice(0, 8)} skipped: snap.mjs or the site folder is missing (${script})`);
      return false;
    }
    const clean: NodeJS.ProcessEnv = { NODE_ENV: "production" };
    // PLAYWRIGHT_BROWSERS_PATH tells Playwright where the browser lives (the volume); without it Chromium is not found.
    for (const k of ["PATH", "HOME", "USER", "LANG", "TMPDIR", "NODE_PATH", "PLAYWRIGHT_BROWSERS_PATH"]) if (env[k]) clean[k] = env[k];
    const out = path.join(runDir, "hero-shot");
    // A site that was just deployed can take a few seconds to answer, so try a few times.
    for (let i = 0; i < 3; i++) {
      const r = await runProcess("node", [script, appDir, url, out, "top"], { cwd: appDir, env: clean });
      const jpg = r.code === 0 ? await readFile(path.join(out, "after.jpg")).catch(() => null) : null;
      if (jpg) {
        const entry = [{ at: new Date().toISOString(), event: "snapshot", which: "hero", mime: "image/jpeg", b64: jpg.toString("base64") }];
        await db.query(`UPDATE jobs SET log = log || $2::jsonb WHERE id = $1`, [job.id, JSON.stringify(entry)]);
        console.log(`[hero] ${job.id.slice(0, 8)} picture saved (${Math.round(jpg.length / 1024)} KB)`);
        return true;
      }
      console.warn(`[hero] ${job.id.slice(0, 8)} try ${i + 1} failed: ${tail(r.out ?? "")}`);
      await pause(5000);
    }
  } catch (e) {
    // no picture; the panel simply has no image
    console.warn(`[hero] ${job.id.slice(0, 8)} error: ${e instanceof Error ? e.message : e}`);
  }
  return false;
}

export const tail = (s: string, n = 400) => s.trim().split("\n").slice(-6).join("\n").slice(-n);

/** A stage-level failure. runSiteBuild records which stage it stopped at, then throws. */
class BuildStop extends Error {}

export async function runSiteBuild(db: Db, job: Job, env: NodeJS.ProcessEnv = process.env, deps: { designBriefCall?: ToolCall; sleep?: (ms: number) => Promise<void> } = {}) {
  const runner = env.RUNNER_DIR;
  if (!runner) throw new Error("RUNNER_DIR is not set on the worker, so it cannot find the runner.");
  const { rows } = await db.query(
    `SELECT p.state AS state, u.email AS email FROM projects p JOIN users u ON u.id = p.owner_id WHERE p.id = $1`,
    [job.project_id],
  );
  const start = rows[0]?.state as WorkspaceState | undefined;
  const ownerEmail = String(rows[0]?.email ?? "");
  const brief = start?.site?.brief;
  if (!start || !brief || !ownerEmail) throw new Error("The project has no saved brief or no owner.");
  const siteName = briefCard(brief).name || "site";

  const beat = () => patchSiteBuild(db, job.project_id, { heartbeatAt: new Date().toISOString() }).catch(() => {});
  const heartbeat = setInterval(beat, Number(env.WORKER_HEARTBEAT_MS ?? 10000));
  let filesTimer: NodeJS.Timeout | undefined;
  let stage = 0;
  const setStage = (n: number) => {
    if (n > stage) {
      stage = n;
      void patchSiteBuild(db, job.project_id, { stage: n }).catch(() => {});
    }
  };
  // Learning data (APP-15): what this build did, saved quietly at the end whether it went live or not.
  const record: { startedAt: string; runDir?: string; summary?: unknown; url?: string; heroShot?: boolean; failedStage?: number; error?: string; live?: boolean; designBrief?: DesignBriefRecord; theme?: ThemeRecord; pictures?: { saved: number; skipped: string[] } } = { startedAt: new Date().toISOString() };
  const stop = async (at: number, message: string): Promise<never> => {
    record.failedStage ??= at;
    record.error ??= message;
    await patchSiteBuild(db, job.project_id, { failedStage: at, error: message.slice(0, 300) }).catch(() => {});
    throw new BuildStop(message);
  };

  try {
    await patchSiteBuild(db, job.project_id, { stage: 0, files: 0, heartbeatAt: new Date().toISOString() });
    // A note to the person running the builder. Not awaited: it must never slow a build down or break one.
    void notifyBuildStart(env, { kind: "started", siteName, projectUrl: projectLink(env, job.project_id), by: ownerEmail }).catch(() => {});

    // 1. The brief goes where the runner looks for briefs.
    const briefFile = path.join(runner, "briefs", `${siteSlug(siteName)}-${job.id.slice(0, 8)}.json`);
    await mkdir(path.dirname(briefFile), { recursive: true });
    await writeFile(briefFile, JSON.stringify(briefForRunner(brief, job.project_id, env), null, 2));

    // 1b. Showcase sites: the design brief, written from the interview (APP-42). The one written at review is used when it
    // passed and matches the chat and brief (APP-49); otherwise it is written now. Only a brief that passed its checks goes to
    // the runner; any other outcome is kept in the build record and the build goes on as before.
    const pack = packFor(brief);
    const designArgs: string[] = [];
    if (pack.id === "showcase") {
      record.designBrief = await designBriefForBuild({ db, projectId: job.project_id, msgs: start.msgs, brief, file: briefFile.replace(/\.json$/, ".design-brief.md"), env, call: deps.designBriefCall, sleep: deps.sleep });
      if (record.designBrief.passedToRunner) designArgs.push("--design-brief", path.relative(runner, record.designBrief.file!));
      const step = record.designBrief;
      // A brief from review was paid for (and logged) at review; only one written here is a cost of this build.
      if (step.skipped === null && step.source === "build_start" && step.costUsd > 0) {
        const t = step.tokens;
        await db
          .query(`INSERT INTO usage (project_id, job_id, step, model, input_tokens, output_tokens, cost_usd) VALUES ($1, $2, 'design_brief', $3, $4, $5, $6)`, [job.project_id, job.id, step.model, t.input + t.cacheRead + t.cacheWrite, t.output, step.costUsd])
          .catch(() => {});
      }
      // 1c. PR B: the tokens of the Visual design tile, when the tile was drawn from this same design brief and brief, or else
      // the same tokens worked out now. The runner writes them into the site as src/theme.ts. Without them (or with
      // WORKER_THEME_TOKENS=off) the build is as before.
      record.theme = await themeForBuild({ db, projectId: job.project_id, designBrief: record.designBrief, brief, file: briefFile.replace(/\.json$/, ".theme.json"), env });
      if (record.theme.used) designArgs.push("--theme", path.relative(runner, record.theme.file!));
    } else {
      record.theme = { used: false, source: null, why: "only showcase sites have a Visual design", file: null, fingerprint: null, renderedAt: null };
    }

    // 1d. Company sites: the pictures the owner said yes to are downloaded (through the safe fetcher) to the paths the brief
    // names, and the runner copies them into the site's public/. One that fails is set back to unused in the runner's brief, so
    // the build never points at a missing file. A failure here never stops the build: it goes on without pictures.
    if (pack.id === "company" && companyPicturesWanted(brief)) {
      const publicDir = briefFile.replace(/\.json$/, ".public");
      try {
        const got = await fetchCompanyPictures(brief as never as { content: { images: { src: string; use: boolean; file?: string }[] } }, publicDir);
        await writeFile(briefFile, JSON.stringify(got.brief, null, 2));
        record.pictures = { saved: got.report.saved.length, skipped: got.report.skipped.map((s) => `${s.src.slice(0, 120)}: ${s.why}`) };
        if (got.report.saved.length) designArgs.push("--public", path.relative(runner, publicDir));
      } catch (e) {
        await writeFile(briefFile, JSON.stringify(withoutPictures(brief), null, 2));
        record.pictures = { saved: 0, skipped: [`all: ${e instanceof Error ? e.message : "failed"}`] };
      }
    }

    // 2. Build: create runs the main build, the look pass and the independent checks.
    let runDir: string | undefined;
    filesTimer = setInterval(async () => {
      if (!runDir) return;
      try {
        const t = await readFile(path.join(runDir, "transcript.jsonl"), "utf8");
        const files = t.split('"tool":"write_file"').length - 1;
        if (files > 0) await patchSiteBuild(db, job.project_id, { files });
      } catch {
        /* the log is not there yet */
      }
    }, Number(env.WORKER_FILES_MS ?? 6000));

    const created = await runProcess(
      "npm",
      ["run", "create", "--", `A ${pack.label} website for ${siteName}`, "--specs", pack.specs, "--brief", path.relative(runner, briefFile), ...designArgs],
      {
        cwd: runner,
        env: { ...env, RUNNER_MAX_COST_USD: env.WORKER_BUILD_MAX_USD ?? "8" },
        onLine: (line) => {
          const st = stageFromRunnerLine(line);
          if (st !== null) setStage(st);
          const m = /^\s+(\/\S*\/runs\/[^/\s]+)\/app\s*$/.exec(line);
          if (m) runDir = m[1];
        },
      },
    );
    const summary = parseSummary(created.out);
    if (summary?.runId && !runDir) runDir = path.join(runner, "runs", summary.runId);
    record.runDir = runDir;
    record.summary = summary ?? undefined;
    if (record.theme?.used) record.theme.usedByRunner = summary?.themeTokens === true;
    if (created.code !== 0 || !summary) await stop(stage, `The build did not finish. ${tail(created.out)}`);
    if (summary!.stopReason !== "finished") await stop(1, `The build stopped early (${summary!.stopReason}). It may have hit its time or cost limit.`);
    if (!summary!.checks?.typecheck || !summary!.checks?.build) await stop(3, "The site was written, but it did not pass the final checks.");
    if (!runDir) await stop(1, "The build finished but I could not find its folder.");
    // Kept so a failed publish can be retried without building the site again.
    await patchSiteBuild(db, job.project_id, { runDir: runDir! }).catch(() => {});

    const t = summary!.tokens ?? {};
    await db
      .query(`INSERT INTO usage (project_id, job_id, step, model, input_tokens, output_tokens, cost_usd) VALUES ($1, $2, 'site_build', $3, $4, $5, $6)`, [
        job.project_id,
        job.id,
        summary!.model ?? "unknown",
        (t.input ?? 0) + (t.cacheRead ?? 0) + (t.cacheWrite ?? 0),
        t.output ?? 0,
        summary!.estimatedCostUsd ?? 0,
      ])
      .catch(() => {});

    const published = await publishSite(db, job, { runner, runDir: runDir!, siteName, ownerEmail, brief, env, setStage, stop, fallbackBuild: start.site!.build! });
    Object.assign(record, published, { live: true });
  } catch (e) {
    record.failedStage ??= stage;
    record.error ??= e instanceof Error ? e.message : String(e);
    throw e;
  } finally {
    clearInterval(heartbeat);
    if (filesTimer) clearInterval(filesTimer);
    // Not awaited: a record never holds up the build, its failure message or the next job. It never throws.
    trackRecord(saveBuildRecord(db, {
      projectId: job.project_id,
      jobId: job.id,
      pack: packFor(brief),
      brief,
      draftBrief: start.site?.draftBrief,
      draftBriefAt: start.site?.draftBriefAt,
      interview: start.msgs,
      runner,
      runDir: record.runDir,
      summary: record.summary,
      startedAt: record.startedAt,
      finishedAt: new Date().toISOString(),
      outcome: !record.live ? "failed" : isPrivateTest(brief) ? "private_test" : "live",
      failedStage: record.live ? undefined : record.failedStage,
      error: record.live ? undefined : record.error,
      url: record.url ?? null,
      heroShot: record.heroShot,
      designBrief: record.designBrief,
      theme: record.theme,
      siteName,
      privateTest: isPrivateTest(brief),
      env,
    }));
  }
}

const pendingRecords = new Set<Promise<boolean>>();
function trackRecord(p: Promise<boolean>) {
  pendingRecords.add(p);
  void p.finally(() => pendingRecords.delete(p));
}
/** Waits for build records still being saved. For tests, and for a worker that is shutting down. */
export async function recordsSettled(): Promise<void> {
  await Promise.allSettled([...pendingRecords]);
}

type PublishCtx = {
  runner: string;
  runDir: string;
  siteName: string;
  ownerEmail: string;
  brief: Record<string, unknown>;
  env: NodeJS.ProcessEnv;
  setStage: (n: number) => void;
  stop: (at: number, message: string) => Promise<never>;
  fallbackBuild: SiteBuild;
};

/** Steps 3 and 4: put the finished site online, then write the result and the ready card. Shared by a full build and a publish retry. */
async function publishSite(db: Db, job: Job, c: PublishCtx): Promise<{ url: string; heroShot: boolean }> {
  const { runner, runDir, siteName, ownerEmail, brief, env, setStage, stop, fallbackBuild } = c;
  // 3. Publish. A name that is taken makes deploy stop before it changes anything, so the next candidate is safe to try.
  setStage(4);
  const staticSite = packFor(brief).static;
  const privateTest = isPrivateTest(brief);
  // A showcase or a restaurant site has no owner area, so no sign-in email and no password.
  const password = staticSite ? "" : randomBytes(12).toString("base64url");
  let url: string | null = null;
  let lastOut = "";
  let claimed: { address: string; claim: Claim } | null = null;
  for (const name of privateTest ? nameCandidates(siteName).map((n) => `private-${n}`.slice(0, 40).replace(/-+$/g, "")) : nameCandidates(siteName)) {
    // An address another project uses is never deployed over, even if Vercel would allow it (for example after its Vercel
    // project was removed by hand). Archived projects count: their sites keep running. The next candidate is tried instead.
    const address = `${name}.${env.APP_DOMAIN ?? "appnomics.live"}`;
    const claim = await addressClaim(db, address, job.project_id, { includeArchived: true });
    if (claim) {
      claimed = { address, claim };
      continue;
    }
    const deployed = await runProcess("npm", ["run", "deploy", "--", path.relative(runner, runDir), "--name", name, ...(privateTest ? ["--private"] : []), ...(staticSite ? [] : ["--email", ownerEmail])], {
      cwd: runner,
      env: staticSite ? env : { ...env, ADMIN_PASSWORD: password },
      onLine: (line) => {
        const st = stageFromRunnerLine(line);
        if (st !== null) setStage(st);
      },
    });
    lastOut = deployed.out;
    if (deployed.code === 0) {
      url = parseLiveUrl(deployed.out) ?? `https://${name}.${env.APP_DOMAIN ?? "appnomics.live"}`;
      break;
    }
    if (!/already exists/i.test(deployed.out)) break;
  }
  if (!url && !lastOut && claimed) await stop(4, addressTakenText(claimed.address, claimed.claim));
  if (!url) await stop(4, `Publishing did not work. ${tail(password ? lastOut.split(password).join("***") : lastOut)}`);

  // 4. Done: take a picture of the top of the live site for the ready panel, write the result and tell the person in the chat.
  // A private test is behind a login, so a picture of its address would only show the login page.
  const heroOk = privateTest ? false : await heroShot(db, job, runDir, url!, env);
  const { rows: now } = await db.query(`SELECT state FROM projects WHERE id = $1`, [job.project_id]);
  const s = now[0].state as WorkspaceState;
  const build: SiteBuild = { ...(s.site?.build ?? fallbackBuild), stage: DONE_STAGE, finishedAt: new Date().toISOString(), url: url!, ...(heroOk ? { heroJobId: job.id } : {}), ...(staticSite ? {} : { adminUrl: `${url}/admin/sign-in`, ownerEmail }) };
  const done: WorkspaceState = {
    ...s,
    phase: "summary",
    jobId: null,
    msgs: [
      ...s.msgs,
      { id: s.nextId, kind: "site_ready", name: siteName, url: url!, ...(staticSite ? {} : { adminUrl: build.adminUrl!, ownerEmail, password }), checks: checklist(brief) },
      { id: s.nextId + 1, kind: "bot", text: privateTest
        ? "The private test is built and deployed behind a login. It is not published. Open it after signing in, and delete it when you are done."
        : packFor(brief).id === "local"
        ? `Your site is live. Read the list under it, check the menu and prices against your own copy, then share it.${wantsAdmin(brief, env) ? " I am adding your owner area now, where you can edit the menu and see table requests. It takes a few minutes, and your public site stays live the whole time." : ""} Changing the site from this chat is not ready for restaurant sites yet.`
        : packFor(brief).id === "company"
        ? companyReadyText(brief)
        : "Your site is live. Ask me anything about the page, or tell me what to change, for example “make the closing headline shorter”. I'll show you before and after." },
    ],
    nextId: s.nextId + 2,
    site: { ...s.site!, build },
  };
  try {
    await db.query(`UPDATE projects SET state = $2, status = 'ready', updated_at = now() WHERE id = $1`, [job.project_id, JSON.stringify(done)]);
  } catch (e) {
    // The database has the last word on one active project per address (the check above can race another build).
    const address = siteAddress(url);
    if (address && isAddressTaken(e)) await stop(4, addressTakenText(address, await addressClaim(db, address, job.project_id).catch(() => null)));
    throw e;
  }
  // Stage two of a restaurant site: the owner area and its own database are added after the public site is live, as a job of their own.
  // Whether it works or not, the public site is already live. A failure only means the owner area is missing and the chat says so.
  if (wantsAdmin(brief, env)) await db.query(`INSERT INTO jobs (project_id, type) VALUES ($1, 'site_admin')`, [job.project_id]).catch((e) => console.warn(`[admin] could not queue the owner area: ${e instanceof Error ? e.message : e}`));
  // The email is a courtesy, sent after everything is saved. It must never fail the build.
  await notifyBuildEnd(env, build.notifyEmail, { kind: "done", siteName, projectUrl: projectLink(env, job.project_id), siteUrl: url!, showcase: staticSite }).catch(() => {});
  return { url: url!, heroShot: heroOk };
}

/**
 * Retry a publish that failed: the site is already built (its folder is saved in site.build.runDir), so only
 * the deploy runs again. No model calls, no cost cap needed.
 */
export async function runSitePublish(db: Db, job: Job, env: NodeJS.ProcessEnv = process.env) {
  const runner = env.RUNNER_DIR;
  if (!runner) throw new Error("RUNNER_DIR is not set on the worker, so it cannot find the runner.");
  const { rows } = await db.query(
    `SELECT p.state AS state, u.email AS email FROM projects p JOIN users u ON u.id = p.owner_id WHERE p.id = $1`,
    [job.project_id],
  );
  const start = rows[0]?.state as WorkspaceState | undefined;
  const ownerEmail = String(rows[0]?.email ?? "");
  const brief = start?.site?.brief;
  const runDir = start?.site?.build?.runDir;
  if (!start || !brief || !ownerEmail) throw new Error("The project has no saved brief or no owner.");
  const siteName = briefCard(brief).name || "site";

  const heartbeat = setInterval(() => void patchSiteBuild(db, job.project_id, { heartbeatAt: new Date().toISOString() }).catch(() => {}), Number(env.WORKER_HEARTBEAT_MS ?? 10000));
  const setStage = (n: number) => void patchSiteBuild(db, job.project_id, { stage: n }).catch(() => {});
  const stop = async (at: number, message: string): Promise<never> => {
    await patchSiteBuild(db, job.project_id, { failedStage: at, error: message.slice(0, 300) }).catch(() => {});
    throw new BuildStop(message);
  };
  try {
    await patchSiteBuild(db, job.project_id, { stage: 4, heartbeatAt: new Date().toISOString() });
    if (!runDir || !existsSync(path.join(runDir, "app"))) {
      // The built site is gone (a fresh worker disk, say). Forget it, so the button goes back to a full rebuild.
      await patchSiteBuild(db, job.project_id, { runDir: "" }).catch(() => {});
      await stop(1, "The finished site is no longer on the worker, so it has to be built again.");
    }
    await publishSite(db, job, { runner, runDir: runDir!, siteName, ownerEmail, brief, env, setStage, stop, fallbackBuild: start.site!.build! });
  } finally {
    clearInterval(heartbeat);
  }
}

/** The deploy script prints "Admin: https://name.domain/admin/login" when the owner area is up. */
export function parseAdminUrl(out: string): string | null {
  return /^Admin:\s*(https:\/\/\S+)/m.exec(out)?.[1] ?? null;
}

/** Change the saved project state in place (read, change, write). Does not touch the project's status. */
async function patchState(db: Db, projectId: string, change: (s: WorkspaceState) => WorkspaceState) {
  const { rows } = await db.query(`SELECT state FROM projects WHERE id = $1`, [projectId]);
  const s = rows[0]?.state as WorkspaceState | undefined;
  if (!s) return;
  await db.query(`UPDATE projects SET state = $2, updated_at = now() WHERE id = $1`, [projectId, JSON.stringify(change(s))]);
}

const botNote = (s: WorkspaceState, text: string): WorkspaceState => ({ ...s, msgs: [...s.msgs, { id: s.nextId, kind: "bot", text }], nextId: s.nextId + 1 });

/** Said in the chat when the owner area could not be added. The public site is live and unchanged. */
export async function adminFailed(db: Db, projectId: string, why: string) {
  await patchState(db, projectId, (s) => botNote(s, `Your site is live and works as before. I could not add the owner area just now (${why.replace(/\s+/g, " ").slice(0, 280)}). Nothing on the public site changed.`)).catch(() => {});
}

/**
 * Stage two of a restaurant site: the owner area and the site's own database (menu you can edit, table requests).
 * Runs the runner's deploy with --add-database on the finished site. No model calls. The public site stays live; a failure
 * is told in the chat and the deploy script removes the database it made, so the job can simply run again.
 */
export async function runSiteAdmin(db: Db, job: Job, env: NodeJS.ProcessEnv = process.env) {
  const runner = env.RUNNER_DIR;
  if (!runner) throw new Error("RUNNER_DIR is not set on the worker, so it cannot find the runner.");
  const { rows } = await db.query(
    `SELECT p.state AS state, u.email AS email FROM projects p JOIN users u ON u.id = p.owner_id WHERE p.id = $1`,
    [job.project_id],
  );
  const start = rows[0]?.state as WorkspaceState | undefined;
  const ownerEmail = String(rows[0]?.email ?? "");
  const brief = start?.site?.brief;
  const build = start?.site?.build;
  if (!start || !brief || !build || !ownerEmail) throw new Error("The project has no saved brief or no owner.");
  if (!wantsAdmin(brief, { ...env, WORKER_RESTAURANT_ADMIN: "on" })) throw new Error("Only a restaurant site that is not a private test gets an owner area.");
  if (build.adminUrl) return; // it already has one
  if (!build.url || !build.runDir || !existsSync(path.join(build.runDir, "app"))) {
    const why = "the finished site is no longer on the builder, so it would have to be built again";
    await adminFailed(db, job.project_id, why);
    throw new Error(`The owner area was not added: ${why}.`);
  }

  const password = randomBytes(12).toString("base64url");
  let out = "";
  let code = 1;
  // One quick retry: the deploy script removes the database it made when it fails, so running it again starts clean.
  for (let attempt = 0; attempt < 2 && code !== 0; attempt++) {
    const r = await runProcess("npm", ["run", "deploy", "--", path.relative(runner, build.runDir), "--add-database", "--email", ownerEmail], { cwd: runner, env: { ...env, ADMIN_PASSWORD: password } });
    code = r.code;
    out = r.out.split(password).join("***");
    // A database that is kept (the site is deployed but a check failed) or one that already exists must not be created again.
    if (code !== 0 && /database was kept|already has a database/.test(out)) break;
  }
  const adminUrl = code === 0 ? parseAdminUrl(out) : null;
  if (!adminUrl) {
    await adminFailed(db, job.project_id, tail(out, 280));
    throw new Error(`The owner area was not added. ${tail(out)}`);
  }

  // The password goes into the same card that shows the live address, until the person says they have saved it.
  await patchState(db, job.project_id, (s) => {
    let at = -1;
    s.msgs.forEach((m, i) => { if (m.kind === "site_ready") at = i; });
    const msgs = s.msgs.map((m, i) => (i === at && m.kind === "site_ready" ? { ...m, adminUrl, ownerEmail, password } : m));
    const next = botNote({ ...s, msgs, site: s.site ? { ...s.site, build: { ...(s.site.build ?? build), adminUrl, ownerEmail } } : s.site }, "Your owner area is ready. Sign in from the card above to edit your menu (you can upload a spreadsheet) and to see table requests. Save the password now: it is shown once.");
    return next;
  });
}

export const stageLabel = (n: number) => SITE_STAGES[Math.min(Math.max(n, 0), DONE_STAGE)].label;
