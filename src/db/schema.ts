import { sql } from "drizzle-orm";
import { boolean, customType, integer, jsonb, numeric, pgTable, text, timestamp, uuid, index, uniqueIndex } from "drizzle-orm/pg-core";

const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });

/** Access codes for the beta. The code itself is never stored, only its hash and the last four characters. */
export const accessCodes = pgTable("access_codes", {
  id: uuid("id").primaryKey().defaultRandom(),
  codeHash: text("code_hash").notNull().unique(),
  hint: text("hint").notNull(),
  label: text("label").notNull(),
  maxUses: integer("max_uses").notNull().default(1),
  uses: integer("uses").notNull().default(0),
  /** Site builds each person who joined with this code may start. Null means the global SITE_BUILD_LIMIT applies. */
  buildLimit: integer("build_limit"),
  expiresAt: timestamp("expires_at", { withTimezone: true }),
  revokedAt: timestamp("revoked_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  name: text("name"),
  /** The code this person joined with. Null for people on ALLOWED_EMAILS. */
  accessCodeId: uuid("access_code_id").references(() => accessCodes.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Teams: a team owns projects, and every member can work on all of them. Everyone who can sign in on their own (ALLOWED_EMAILS
 * or an access code) gets a personal team at sign-in. The owner adds and removes members by email; a member needs no code.
 */
export const teams = pgTable("teams", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const teamMembers = pgTable(
  "team_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teamId: uuid("team_id").notNull().references(() => teams.id, { onDelete: "cascade" }),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** owner | member. Only the owner adds or removes members and archives or restores projects. */
    role: text("role").notNull().default("member"),
    addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("team_members_team_user_uq").on(t.teamId, t.userId), index("team_members_user_idx").on(t.userId)],
);

export const projects = pgTable(
  "projects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Who made the project. Build and site emails go to them. Access comes from the team, not from this. */
    ownerId: uuid("owner_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** The team that owns the project. Every member of it can open and change it. */
    teamId: uuid("team_id").notNull().references(() => teams.id),
    title: text("title").notNull().default("New project"),
    /** "store" for now. The builder is general; each kind has its own templates. */
    kind: text("kind").notNull().default("store"),
    /** Sample apps are ours, used for experiments and demos. They can be reset. */
    isSample: boolean("is_sample").notNull().default(false),
    idea: text("idea").notNull().default(""),
    status: text("status").notNull().default("draft"), // draft | building | ready | published
    /** The whole workspace: messages, brief, versions. See src/lib/workspace/types.ts. */
    state: jsonb("state").notNull(),
    /** Null means active. Set means archived: read-only in Builder, its site keeps running. See src/lib/project-archive.ts. */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    /**
     * The design brief written at review (APP-49), kept apart from state so the whole-state writers (turn, build, the
     * interviewer's re-save) never drop it and the browser never polls it. See src/lib/design-brief-store.ts. Null: none yet.
     */
    designBrief: jsonb("design_brief"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("projects_owner_idx").on(t.ownerId),
    index("projects_team_idx").on(t.teamId),
    // One active project per site address. The expression is ADDRESS_SQL in src/lib/project-archive.ts; keep the two the same.
    uniqueIndex("projects_active_address_uq")
      .on(sql`substring(lower(${t.state} #>> '{site,build,url}') from '^https?://([^/:?#]+)')`)
      .where(sql`${t.archivedAt} IS NULL`),
  ],
);

/** Long-running work. The web app queues it; the worker runs it. Survives closing the tab. */
export const jobs = pgTable(
  "jobs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // build | publish
    status: text("status").notNull().default("queued"), // queued | running | done | failed
    log: jsonb("log").notNull().default(sql`'[]'::jsonb`),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("jobs_status_idx").on(t.status, t.createdAt)],
);

/** Pictures an owner attached in the chat, converted to WebP. Kept until the worker copies them into the site's public/art folder. */
export const siteAssets = pgTable(
  "site_assets",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    mime: text("mime").notNull().default("image/webp"),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    size: integer("size").notNull(),
    bytes: bytea("bytes").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("site_assets_project_idx").on(t.projectId)],
);

/** Tokens and cost per step, so every app has a real cost. */
export const usage = pgTable("usage", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
  step: text("step").notNull(),
  model: text("model").notNull(),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  costUsd: numeric("cost_usd", { precision: 12, scale: 6 }).notNull().default("0"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Learning data (APP-15): one row per full site build, written by the worker after the build, whether it went live or not.
 * No foreign keys on purpose: a record is kept when its project or job is deleted. The few typed columns are for
 * filtering; everything else is in details (see worker/build-record.ts), so adding a field needs no migration.
 */
export const buildRecords = pgTable(
  "build_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull(),
    jobId: uuid("job_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** waitlist | showcase | local */
    pack: text("pack").notNull(),
    /** live | private_test | failed */
    outcome: text("outcome").notNull(),
    details: jsonb("details").notNull().default({}),
  },
  (t) => [index("build_records_project_idx").on(t.projectId), index("build_records_created_idx").on(t.createdAt)],
);

/** Each time a person has to step in. The experiment plan's core measure. */
export const interventions = pgTable("interventions", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
  kind: text("kind").notNull(), // fix | decision | debug
  reason: text("reason").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Publishing is not open yet: people leave an email and role. */
export const publishRequests = pgTable("publish_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
  email: text("email").notNull(),
  role: text("role").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Table requests from a restaurant site's booking form. A request is not a booking: the owner confirms by phone or email.
 * The site posts to /api/reserve/<project id>; the owner is emailed, and the rows stay here for the admin screen later.
 */
export const tableRequests = pgTable(
  "table_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    guestName: text("guest_name").notNull(),
    phone: text("phone"),
    email: text("email"),
    /** The day and time the guest asked for, as they typed them (yyyy-mm-dd and hh:mm, in the restaurant's own time). */
    day: text("day").notNull(),
    time: text("time").notNull(),
    partySize: integer("party_size").notNull(),
    note: text("note"),
    /** new | confirmed | declined. Only "new" is used until the owner screen exists. */
    status: text("status").notNull().default("new"),
    /** Whether the owner's email went out. A failed email never loses the request. */
    emailed: boolean("emailed").notNull().default(false),
    /** A one-way hash of the visitor's address, only to limit how many requests one person can send. */
    ipHash: text("ip_hash"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("table_requests_project_idx").on(t.projectId, t.createdAt)],
);

/**
 * Messages from the contact form on a company (or consulting) site. The site posts to /api/contact/<project id>; the message
 * is saved first and then emailed to the owner, so a failed email never loses one.
 */
export const contactMessages = pgTable(
  "contact_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").notNull().references(() => projects.id, { onDelete: "cascade" }),
    /** The form's fields in order, each with the label the visitor saw and what they typed. */
    fields: jsonb("fields").$type<{ label: string; value: string }[]>().notNull(),
    /** The sender's email, so the owner can reply. */
    email: text("email").notNull(),
    emailed: boolean("emailed").notNull().default(false),
    /** A one-way hash of the visitor's address, only to limit how many messages one person can send. */
    ipHash: text("ip_hash"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("contact_messages_project_idx").on(t.projectId, t.createdAt)],
);

/**
 * Something an owner asked for that the Builder cannot do yet (src/lib/feature-requests.ts). Scout tells the owner it is passed
 * on; the row is kept here and emailed to the admin, with the owner's words.
 */
export const featureRequests = pgTable(
  "feature_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    projectId: uuid("project_id").references(() => projects.id, { onDelete: "set null" }),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    /** The missing feature in a few plain words, as Scout named it. */
    missing: text("missing").notNull(),
    /** The owner's own words. */
    words: text("words").notNull(),
    /** change (after launch) or interview. */
    source: text("source").notNull(),
    /** new, planned or done: for whoever reads the list. */
    status: text("status").notNull().default("new"),
    emailed: boolean("emailed").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("feature_requests_created_idx").on(t.createdAt)],
);
