# How Appnomics fits together

Read this first. It is the map; the READMEs hold the commands.

## The three pieces

```
 browser ──> Builder web app ──> database (Neon) <── worker (Fly) ──> runner (inside the worker)
             (Vercel)             "jobs" table        watches jobs     AI agent that builds the site
                                                                          │
                                                          deploys to ─────┴──> Vercel project + <name>.appnomics.live
                                                                               (waitlist sites also get a Neon database)
```

- **Builder web app** (`appnomics-builder/src`): what people click. Sign-in, the Scout chat, the plan card, projects, previews, the ready card. It saves a request as a job and returns at once. Runs on Vercel at builder.appnomics.dev.
- **Worker** (`appnomics-builder/worker`): runs on Fly as `appnomics-worker`. Watches the `jobs` table and does the slow work: build a site, change it, publish a change, undo it, add an owner area. Takes preview pictures, sends emails, writes results back to the project.
- **Runner** (`appnomics-runner`): the AI agent and the deploy script. It is code inside the worker's image (`/app/runner`), not a separate service. It builds each site in its own folder under `runs/` (`/data/runs` on Fly), runs typecheck and build itself, and deploys.

Vercel is the front desk; Fly is the workshop.

## Folders on disk

`~/appnomics/` holds `appnomics-builder/` and `appnomics-runner/` side by side, plus the Fly files (`Dockerfile`, `docker-entrypoint.sh`, `fly.toml`, `.dockerignore`, `FLY.md`). The Fly image is built from the files on disk there.

## A build, step by step

1. The person picks a template on `/new` and chats with Scout. Scout's interviewer (`src/lib/agents/*-interviewer.ts`) asks questions; code picks the next question and checks every answer, the model only words them.
2. The answers become a **brief** (`src/lib/builder/site-brief.ts`, validated). A **plan card** shows the sections. For a restaurant, empty sections show as placeholders (template mode).
   For a showcase site, once the brief is saved (and each time it changes), the browser calls `POST /api/projects/[id]/design-brief`. It answers at once and writes the **design brief** after the response (`after()`, 120 seconds), into `projects.design_brief` with a fingerprint of the owner's messages and the brief (`src/lib/design-brief-store.ts`). Quick edits write only the latest; the same chat and brief are never written twice. The owner sees nothing, whatever happens. `DESIGN_BRIEF_AT_REVIEW=off` (Vercel) skips it.
   When the design brief passes, code draws the **style tile** from it at once (no model call): the tokens (`src/lib/builder/design-tokens.ts`), the page (`style-tile.ts`) and its seven checks (`tile-checks.ts`), saved in the same row under `tile` with a fingerprint, so a changed brief marks it stale. Admins (`ADMIN_EMAILS` on Vercel) see it in the Visual design pill of the project pane, at 1280 and 390 pixels; owners never do. The benefits bento follows the showcase pack's table by card count, read from the pack's `layout.json` (synced into `site-pack.generated.ts`); a block the tile does not draw shows a marked placeholder and is listed. `scripts/tile-try.mts` draws a project's tile read-only and takes screenshots; with `--compare <live address>` it compares the tile with the finished build at 1440 pixels.
3. The build route (`src/app/api/projects/[id]/build`) queues a `site_build` job.
4. The worker claims it and calls the runner: fresh folder, the pack's specs and reference components, the agent builds, then the runner runs typecheck and build by itself. For a showcase site the worker first takes the design brief saved at review when it passed and its fingerprint still matches, waiting up to two minutes for one still being written. Otherwise it writes the **design brief** from the interview itself (`worker/design-brief.ts`, `src/lib/builder/design-brief.ts`) and saves it on the project the same way: one model call (`ANTHROPIC_DESIGN_BRIEF_MODEL`, default Opus), every owner quote checked word for word against the chat, direction names checked against the pack's lists, one retry. Only a brief that passes goes to the runner, as `specs/design-brief.md`; the build record keeps it either way. `WORKER_DESIGN_BRIEF=off` skips it. Then, when the project's **Visual design tile** was drawn from that same design brief and brief (the tile's fingerprint) and its tokens have the right shape, the worker passes the tile's tokens (never the tile itself) with `--theme` (`worker/theme-tokens.ts`); with no matching tile (for example a design brief written at build start) it works out the same tokens with `designTokens` and passes those (`details.theme.source`: tile or computed); the runner writes them into the site as `src/theme.ts` before the agent starts, so the build starts from the look the owner saw. No design brief, an error, or `WORKER_THEME_TOKENS=off` means no tokens and a build exactly as before; the build record says which (`details.theme`).
5. The worker deploys, takes preview pictures, builds the "Check these before you share it" list (`checklist()` in `worker/site-build.ts`) and posts the **ready card** and emails.
6. Restaurant sites only: a `site_admin` job follows. It runs `deploy --add-database` (see below).
7. After launch, changes go through `change-planner.ts` → plan → `site_change` job → preview → approve → `site_publish`, with undo.

Job types in `worker/index.ts`: `site_build`, `site_publish`, `site_change`, `site_admin` (and an old stub `build`).

**Archived projects** (`projects.archived_at`, rules in `src/lib/project-archive.ts`): read-only in Builder, while the site keeps running and keeps its address. The API routes that write refuse them, and the worker refuses a job that was waiting when the project was archived (`worker/archived-job.ts`). One active project per site address: the unique index `projects_active_address_uq` on the host of `state.site.build.url`, among projects that are not archived. Before deploying a new name the worker also skips addresses that archived projects still use.

**Build records** (learning data, `build_records`, written by `worker/build-record.ts`): after every full build, live or failed, the worker saves one row quietly: the approved brief and Scout's first draft of it (`state.site.draftBrief`, kept by `keepDraftBrief` in `src/lib/build-records.ts`), the pack and a hash of its specs, `run.json`, the `AGENT_LOG.md` sections, what the look pass changed, transcript counts (the build agent's log), `deploy.json` without secrets, and the interview (`details.interview`: the project chat as it was when the build started, secrets masked and owner passwords dropped; the build agent itself never sees it). Typed columns for filtering (project, job, date, pack, outcome); everything else in `details`. No foreign keys, so a record outlives its project. Archive and restore append an event to the project's records. Saving is not awaited and never fails a build. Publish retries and site changes get no record. The line under the Build button tells testers.

## Packs

A pack is a kind of site. Its truth lives in the runner at `vertical-packs/<pack>/`: `specs/` (the contract the agent builds against), `brief.example.json`, an interview, and for restaurants `reference/` (components copied as written).

| Pack | Builds | Public site | Database and owner area | Switch in the web app |
|---|---|---|---|---|
| `site` | Waitlist site | Neon + Vercel | Owner area for sign-ups, from the first deploy | on |
| `product-showcase` | Website for an existing product | Static, Vercel only | None | `ENABLE_SHOWCASE_PACK=1` |
| `local-business` | Restaurant site (home, /menu, /story) | Static, Vercel only | Added after Live (stage two) | `ENABLE_LOCAL_PACK=1` and `ENABLE_LOCAL_BUILD=1` |
| `company` | Small company site rebuilt from its own website (Home card or `/new?kind=site&pack=company`: name, link, what was found, short questions with a look proposal, summary, build) | Static, Vercel only | None | `ENABLE_COMPANY_PACK=1` |
| `store` | Online store | Runner only; its deploy variable names are not mapped | Owner area | not in the current flow |

A company brief is made by code, with no model writing any of the site's words: the website reader reads the site, `import-to-company-brief.ts` cuts the pages at their own headings and keeps every word (only the mechanical fixes it lists), and `company-interviewer.ts` shows the owner what was found. The interview after that is held by the model from the pack's guide (`vertical-packs/company/interview.md`, synced as `COMPANY_INTERVIEW_MD`) in `company-chat.ts`, the way the waitlist interview is: it starts from what the read found and asks only the gaps (what the company does, who it serves, the buttons, the booking link when needed, tone, the look, what to do differently, the pictures). It answers the owner's questions and passes requests the build cannot do to the team (`pass_on_request`, filed once per interview). When it has enough it calls `show_review`: code checks every answer with the same readers the code steps use (`checkReview`: button labels word for word and the pages they open, the look kept or read from the owner's words, pictures answered when some were found), and shows its own labelled summary. `save_brief` saves only right after that review. Without a model, or when the model cannot open the interview, the code steps in `company-interviewer.ts` run it instead; look changes after the save and before the build stay code. Code picks the direction (Editorial, Precise or Ledger, from look.json) from the visual words, then tone, then what the company does (`company-direction.ts`), and the style tile draws in it. The reader also reads the company's own brand from its home page's CSS (`site-brand.ts`: heading, body and label fonts mapped to the look library, a named accent, a dark or light background; a builder's noise with no fonts is not offered). When there is one, the visual question opens with it and keep puts its fonts (`look.fonts`) and accent on top of the direction; `look.site_brand` keeps the fact. Giving the link in this flow is the owner's word that the site is theirs; that message is kept as the consent quote, and nobody is asked again. By hand: `scripts/import-company.mts`. A company project's Visual design tab shows a style tile drawn by code from the company brief (`src/lib/builder/company-tile.ts`, no design brief and no model): the company's own words in the company look (`COMPANY_LOOK`, read from the runner's `vertical-packs/company/specs/look.json` by `npm run sync:site-pack`: the same values every company build gets in its specs, kept the same as look.md by a runner test; owner adjustments are changes on top, in the brief), with three checks (every word the company's own, one accent, readable). The runner's company check (`src/company-check.ts`) then reads every built page and refuses to deploy a sentence that is not from the site.

The Builder copies each pack's interview and example brief into `src/lib/builder/site-pack.generated.ts`. After changing either in the runner, run `npm run sync:site-pack` in the Builder and commit the generated file.

## Restaurant: two stages

- **Stage one (public site).** Static. No database, no API routes. The build agent is told so on purpose.
- **Stage two (owner area).** Plain code, no model: `appnomics-runner/src/add-admin.ts` copies `reference/admin/` into the finished app and switches its pages to read the menu from a database. `deploy --add-database` then creates a Neon project of its own for the site, creates tables, hashes the owner password, sets production settings, deploys and checks the sign-in page. The sign-in goes onto the ready card, once.
- A failure before the final deploy removes the new database and leaves the live site untouched. The worker retries once, then says so in the chat. There is no retry button yet.
- Sites built before 13 Nov 2026 have no owner area until rebuilt.

## Where things live

| Thing | Where |
|---|---|
| Web app pages and API routes | `appnomics-builder/src/app` |
| Scout interviewers and the change planner | `src/lib/agents` |
| Brief, plan card, website reader, imports, menu spreadsheet | `src/lib/builder` |
| Database schema and migrations | `src/db/schema.ts`, `drizzle/` |
| Worker | `worker/` (`index.ts`, `site-build.ts`, `site-change.ts`) |
| The agent, tools, checks, deploy | `appnomics-runner/src` |
| Pack specs, reference components, restaurant owner area | `appnomics-runner/vertical-packs` |
| Ideas not being built | `appnomics-runner/PARKING_LOT.md` |
| Status, decisions, timeline (notes) | the Appnomics vault |

## Accounts and where each secret lives

| Service | Used for | Secret lives in |
|---|---|---|
| GitHub | code | |
| Vercel | the web app; every customer site | Vercel env (web app); Fly secret `VERCEL_TOKEN` (worker) |
| Neon | the Builder's database; one database per waitlist or restaurant-with-owner-area site | Vercel env `DATABASE_URL`; Fly secrets `DATABASE_URL`, `NEON_API_KEY` |
| Fly | the worker | Fly secrets; `fly auth` on the machine you deploy from |
| Anthropic | the interviewer, planner and the build agent | Fly and Vercel secrets `ANTHROPIC_API_KEY`; set a spend limit on the workspace |
| Resend | build emails; restaurant table-request emails | `RESEND_API_KEY`, `EMAIL_FROM` on Vercel and Fly |
| Google Cloud | sign-in (OAuth client) | Vercel env `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` |
| Domains | appnomics.dev (site and builder), appnomics.live (customer sites) | DNS provider |

Vercel production settings cannot be read back once set, so the deploy state (including each site's Neon project id) is kept in `runs/<run>/deploy.json`. Keep that file; redeploys need it.

## How a change goes live

| You changed | How |
|---|---|
| The web app (`appnomics-builder/src`) | push; Vercel deploys |
| The worker (`appnomics-builder/worker`) or anything in the runner, including specs and reference components | `fly deploy` from `~/appnomics` |
| The database schema | `npm run db:generate`, commit, then `npm run db:migrate` against production |

A push alone never changes what runs on Fly. Deploy the worker only when no build or publish is in flight, because the restart stops a running job.

## Limits to know

- The worker and the agent's commands share one machine and one user, and the keys are in that process's environment. Fine for a few trusted testers; before strangers build, each build should run on its own machine with only its own keys.
- Failed builds can leave a Neon or Vercel project behind. Clean up in the dashboards.
- Each restaurant owner area costs one Neon project. Watch the Neon project limit.
- Changing a live restaurant site from the chat is not ready; its menu is changed in the owner area.
