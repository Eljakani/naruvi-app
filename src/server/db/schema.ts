import type { EntryFields } from "@/lib/entry-fields"
import type { EntryEnrichment } from "@/lib/enrichment"

/** lang → field → { text Naruvi wrote, source it translated } */
export type EntryTranslations = Record<string, Record<string, { text: string; source: string }>>
/** Per language: the fact as Naruvi translated it, and the statement it was translated from. */
export type FactTranslations = Record<string, { text: string; source: string }>
import { relations, sql } from "drizzle-orm"
import type { SearchGoal } from "@/lib/search-goals"
import {
  boolean,
  customType,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"

/* ------------------------------------------------------------------ */
/* shared columns                                                      */
/* ------------------------------------------------------------------ */

const id = () => uuid().primaryKey().defaultRandom()
/** Full-text search vector, written by Postgres (generated column). */
const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" })
const createdAt = () => timestamp({ withTimezone: true }).notNull().defaultNow()
const updatedAt = () =>
  timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date())

/* ------------------------------------------------------------------ */
/* enums                                                               */
/* ------------------------------------------------------------------ */

export const entryKind = pgEnum("entry_kind", [
  "experience",
  "education",
  "project",
  "skill",
  "certification",
  "language",
  "achievement",
  "event",
  "other",
])
export const entryStatus = pgEnum("entry_status", ["verified", "needs_review", "archived"])
export const applicationStatus = pgEnum("application_status", [
  "draft",
  "parsed",
  "analyzed",
  "generated",
  "ready",
  "submitted",
  "interviewing",
  "offer",
  "rejected",
  "withdrawn",
])
export const coverLetterDecision = pgEnum("cover_letter_decision", [
  "required",
  "optional",
  "not_requested",
  "not_mentioned",
])
export const documentKind = pgEnum("document_kind", ["cv", "cover_letter"])
export const revisionOrigin = pgEnum("revision_origin", [
  "manual",
  "generate",
  "enhance",
  "fix",
  "repair",
  "translate",
  "restore",
])
export const revisionVerdict = pgEnum("revision_verdict", ["kept", "discarded", "rejected"])
export const runStatus = pgEnum("run_status", ["queued", "running", "succeeded", "failed", "cancelled"])

/* ------------------------------------------------------------------ */
/* profile: the grounded source of truth                               */
/* ------------------------------------------------------------------ */

export const profiles = pgTable("profiles", {
  id: id(),
  fullName: text().notNull(),
  /** Short professional title per language, shown under the name: { en, fr }. */
  headlines: jsonb().$type<Record<string, string>>().notNull().default({}),
  /** Short "about me" paragraph per language; tailored per job by the CV composer. */
  summaries: jsonb().$type<Record<string, string>>().notNull().default({}),
  /** Profile photo in the asset store (photos/<sha>.<ext>). */
  photoPath: text(),
  email: text().notNull().default(""),
  phone: text().notNull().default(""),
  location: text().notNull().default(""),
  links: jsonb().$type<{ label: string; url: string }[]>().notNull().default([]),
  availability: text().notNull().default(""),
  /** What the person is looking for (see src/lib/search-goals.ts): contracts, places, work mode, work rights. */
  goals: jsonb().$type<SearchGoal[]>().notNull().default([]),
  /** Contact fields that must never be changed by generation. */
  locked: text().array().notNull().default(sql`'{}'::text[]`),
  defaultLanguage: text().notNull().default("en"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

/** Per-language text fields of an entry; which keys exist depends on its kind (src/lib/entry-fields.ts). */
export type EntryDisplay = Record<string, string>

/**
 * A profile record: one job, degree, project, skill cluster, certification…
 * It owns the facts (citable truths) and the approved phrasings.
 */
export const entries = pgTable(
  "entries",
  {
    id: id(),
    profileId: uuid()
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    /** Stable human key, e.g. exp-acme-2024. Used by importers to upsert. */
    key: text().notNull(),
    kind: entryKind().notNull(),
    status: entryStatus().notNull().default("needs_review"),
    /** Kind-specific text written per language: { en: { position: "…" }, fr: {…} } */
    display: jsonb().$type<Record<string, EntryDisplay>>().notNull().default({}),
    /** Kind-specific fields stored once: company, dates, issuer, level… (src/lib/entry-fields.ts) */
    fields: jsonb().$type<EntryFields>().notNull().default({}),
    /**
     * What Naruvi translated automatically, per language and field: the text it wrote and the
     * source text it came from. A field whose current value differs from `text` was edited by the user.
     */
    translations: jsonb().$type<EntryTranslations>().notNull().default({}),
    tags: text().array().notNull().default(sql`'{}'::text[]`),
    skills: text().array().notNull().default(sql`'{}'::text[]`),
    evidence: text().array().notNull().default(sql`'{}'::text[]`),
    /** Never claim these (NDA limits, overstatements). Sent to every prompt. */
    doNotClaim: text().array().notNull().default(sql`'{}'::text[]`),
    /** Logo shown next to the entry (path inside the asset store, e.g. logos/<sha>.png). */
    logoPath: text(),
    /** Public facts about the entry's organisation, certification or event, looked up online and accepted by the person (src/lib/enrichment.ts). */
    enrichment: jsonb().$type<EntryEnrichment>(),
    /** NDA-sensitive: generation must stay high-level. */
    confidential: boolean().notNull().default(false),
    sortOrder: integer().notNull().default(0),
    source: text().notNull().default("manual"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex().on(t.profileId, t.key), index().on(t.profileId, t.kind)],
)

/** One atomic, verifiable truth. The unit that generated text must cite. */
export const facts = pgTable(
  "facts",
  {
    id: id(),
    entryId: uuid()
      .notNull()
      .references(() => entries.id, { onDelete: "cascade" }),
    statement: text().notNull(),
    /** The statement in the other CV languages, written by Naruvi: { en: { text, source } }. Re-translated when `source` no longer equals the statement. */
    translations: jsonb().$type<FactTranslations>().notNull().default({}),
    sortOrder: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.entryId)],
)

/**
 * Approved wording for a CV bullet in one language, linked to the facts that
 * support it. A phrasing with a number no supporting fact contains is flagged.
 */
export const phrasings = pgTable(
  "phrasings",
  {
    id: id(),
    entryId: uuid()
      .notNull()
      .references(() => entries.id, { onDelete: "cascade" }),
    group: text().notNull().default("General"),
    /** bullet = a claim (must be grounded); label = a heading/cluster name. */
    role: text().$type<"bullet" | "label">().notNull().default("bullet"),
    language: text().notNull(),
    text: text().notNull(),
    factIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    sortOrder: integer().notNull().default(0),
    /** Set when Naruvi translated this line: the text it wrote. While `text` still equals it, the line is Naruvi's to update; once edited, it is the user's. */
    autoText: text(),
    /** The source line it was translated from, to notice when that source changes. */
    autoSource: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.entryId, t.language)],
)

/* ------------------------------------------------------------------ */
/* companies + jobs                                                    */
/* ------------------------------------------------------------------ */

export const companies = pgTable(
  "companies",
  {
    id: id(),
    name: text().notNull(),
    slug: text().notNull(),
    /** Verified company website — never the job board host. */
    website: text(),
    websiteSource: text(),
    logoPath: text(),
    logoSource: text(),
    /** Sourced brief from the company's own site + postings (see src/server/research). */
    research: jsonb().$type<Record<string, unknown>>(),
    researchedAt: timestamp({ withTimezone: true }),
    /** Public facts (size, founded, headquarters…) from Wikidata and business registries (see src/server/companies/profile.ts). */
    profile: jsonb().$type<Record<string, unknown>>(),
    profiledAt: timestamp({ withTimezone: true }),
    /** Public job board this company posts on, watched for new postings (see src/server/jobs/careers.ts). */
    careers: jsonb().$type<{ provider: string; slug: string }>(),
    careersCheckedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex().on(t.slug)],
)

export const jobs = pgTable(
  "jobs",
  {
    id: id(),
    companyId: uuid().references(() => companies.id, { onDelete: "set null" }),
    sourceUrl: text(),
    canonicalUrl: text(),
    board: text().notNull().default("manual"),
    externalId: text(),
    title: text().notNull(),
    location: text().notNull().default(""),
    remote: text().notNull().default(""),
    employmentType: text().notNull().default(""),
    salary: text().notNull().default(""),
    language: text().notNull().default("en"),
    postedAt: timestamp({ withTimezone: true }),
    /** Original text, stored unchanged. Untrusted input. */
    rawText: text().notNull(),
    parseConfidence: real().notNull().default(0),
    parseWarnings: text().array().notNull().default(sql`'{}'::text[]`),
    /** Structured enrichment computed at import (see src/server/jobs/enrich.ts). */
    insights: jsonb().$type<Record<string, unknown>>(),
    /** The person's own labels ("Paris cloud", "Plan B") to keep parallel searches apart. */
    tags: text().array().notNull().default(sql`'{}'::text[]`),
    /** Against the person's search goals: ok / check / blocked, "none" when there's nothing to check (see src/server/jobs/goals.ts). */
    goalVerdict: text(),
    /** Whether the posting is still online (see src/server/jobs/postings.ts): last look, looks in a row that found it gone, and since when. */
    postingCheckedAt: timestamp({ withTimezone: true }),
    postingMisses: integer().notNull().default(0),
    postingClosedAt: timestamp({ withTimezone: true }),
    /**
     * Search over title, location and the posting. The "simple" configuration
     * has no language rules, so every language is searchable the same way.
     */
    search: tsvector().generatedAlwaysAs(sql`setweight(to_tsvector('simple', coalesce(title, '')), 'A') || setweight(to_tsvector('simple', coalesce(location, '')), 'B') || to_tsvector('simple', coalesce(raw_text, ''))`),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.canonicalUrl), index().on(t.companyId), index().using("gin", t.search), index().on(t.createdAt), index().using("gin", t.tags)],
)

/* ------------------------------------------------------------------ */
/* applications + documents + immutable revisions                      */
/* ------------------------------------------------------------------ */

export const applications = pgTable(
  "applications",
  {
    id: id(),
    profileId: uuid()
      .notNull()
      .references(() => profiles.id, { onDelete: "cascade" }),
    jobId: uuid()
      .notNull()
      .references(() => jobs.id, { onDelete: "restrict" }),
    status: applicationStatus().notNull().default("draft"),
    language: text().notNull().default("en"),
    coverLetter: coverLetterDecision().notNull().default("not_mentioned"),
    /** Structured analysis output (requirements, keywords, fit, selected fact ids). */
    analysis: jsonb().$type<Record<string, unknown>>(),
    selectedFactIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    notes: text().notNull().default(""),
    /** Set when the application is put away; hidden from the board, never deleted. */
    archivedAt: timestamp({ withTimezone: true }),
    /** What to do next ("Follow up with the recruiter") and when. */
    nextStep: text().notNull().default(""),
    nextStepDue: timestamp({ withTimezone: true }),
    /** Where it was sent ("LinkedIn", "Company site", "Referral"), in the person's words. */
    channel: text().notNull().default(""),
    /** The kind of role ("DevOps", "Security"), in the person's words. Compared in Insights. */
    roleType: text().notNull().default(""),
    /** Why it ended, finer than the status (see src/lib/outcomes.ts). Empty while open or unknown. */
    outcomeReason: text().notNull().default(""),
    /** The terms offered, to compare offers side by side (see src/lib/offer.ts). */
    offer: jsonb().$type<Record<string, unknown>>(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.status), index().on(t.profileId), index().on(t.archivedAt), index().on(t.nextStepDue)],
)

export const documents = pgTable(
  "documents",
  {
    id: id(),
    applicationId: uuid()
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    kind: documentKind().notNull(),
    language: text().notNull(),
    /** Pointer to the kept revision. Undo = move this pointer. */
    currentRevisionId: uuid(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex().on(t.applicationId, t.kind, t.language)],
)

export type QualitySummary = {
  score: number
  errors: number
  warnings: number
  pages: number
  checks: { id: string; status: "pass" | "warn" | "fail"; label: string; detail: string }[]
}

export const revisions = pgTable(
  "revisions",
  {
    id: id(),
    documentId: uuid()
      .notNull()
      .references(() => documents.id, { onDelete: "cascade" }),
    parentId: uuid(),
    origin: revisionOrigin().notNull(),
    verdict: revisionVerdict().notNull().default("kept"),
    verdictReason: text().notNull().default(""),
    /** Structured document (see src/server/documents/model.ts). */
    content: jsonb().$type<Record<string, unknown>>(),
    /** Legacy/optional export; documents are structured data first. */
    latex: text(),
    pages: integer(),
    citedFactIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    pdfPath: text(),
    quality: jsonb().$type<QualitySummary>(),
    runId: uuid(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.documentId, t.createdAt)],
)

/* ------------------------------------------------------------------ */
/* observability: every workflow run and step is traced                */
/* ------------------------------------------------------------------ */

export const runs = pgTable(
  "runs",
  {
    id: id(),
    workflow: text().notNull(),
    applicationId: uuid().references(() => applications.id, { onDelete: "cascade" }),
    status: runStatus().notNull().default("queued"),
    /** Same input → same key → no duplicate work. */
    idempotencyKey: text().notNull(),
    input: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    output: jsonb().$type<Record<string, unknown>>(),
    error: text(),
    startedAt: timestamp({ withTimezone: true }),
    finishedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.idempotencyKey), index().on(t.applicationId, t.createdAt)],
)

export const runSteps = pgTable(
  "run_steps",
  {
    id: id(),
    runId: uuid()
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    name: text().notNull(),
    status: runStatus().notNull().default("running"),
    model: text(),
    promptVersion: text(),
    inputTokens: integer(),
    outputTokens: integer(),
    costUsd: real(),
    latencyMs: integer(),
    detail: text().notNull().default(""),
    output: jsonb().$type<Record<string, unknown>>(),
    error: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.runId, t.createdAt)],
)

/* ------------------------------------------------------------------ */
/* relations (for db.query with joins)                                 */
/* ------------------------------------------------------------------ */

export const jobsRelations = relations(jobs, ({ one }) => ({
  company: one(companies, { fields: [jobs.companyId], references: [companies.id] }),
}))

export const companiesRelations = relations(companies, ({ many }) => ({
  jobs: many(jobs),
}))

export const applicationsRelations = relations(applications, ({ one }) => ({
  job: one(jobs, { fields: [applications.jobId], references: [jobs.id] }),
}))

/* ------------------------------------------------------------------ */
/* settings (single-user app: one row per key)                         */
/* ------------------------------------------------------------------ */

export const settings = pgTable("settings", {
  key: text().primaryKey(),
  value: jsonb().$type<unknown>().notNull(),
  updatedAt: updatedAt(),
})

/* ------------------------------------------------------------------ */
/* application_events: every status change, manual or automatic        */
/* ------------------------------------------------------------------ */

/** One conversation in a hiring process: a round, who was there, what was asked, how it went. */
export const interviews = pgTable(
  "interviews",
  {
    id: id(),
    applicationId: uuid().notNull().references(() => applications.id, { onDelete: "cascade" }),
    /** screening, technical, case, manager, panel, final, other (see src/lib/interviews.ts). */
    kind: text().notNull().default("other"),
    scheduledAt: timestamp({ withTimezone: true }),
    durationMinutes: integer(),
    /** Names and roles, as written. */
    interviewers: text().notNull().default(""),
    /** A link, a phone number or an address. */
    place: text().notNull().default(""),
    /** What to prepare, before; what was asked and how it went, after. */
    preparation: text().notNull().default(""),
    questions: text().notNull().default(""),
    debrief: text().notNull().default(""),
    /** pending, passed, failed, cancelled */
    result: text().notNull().default("pending"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.applicationId, t.scheduledAt), index().on(t.scheduledAt)],
)

export const applicationEvents = pgTable(
  "application_events",
  {
    id: id(),
    applicationId: uuid()
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    fromStatus: applicationStatus(),
    toStatus: applicationStatus().notNull(),
    /** "user" for board moves, "system" for analysis/generation. */
    actor: text().notNull().default("user"),
    note: text().notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.applicationId, t.createdAt)],
)

/* ------------------------------------------------------------------ */
/* templates: saved document designs (see src/lib/design.ts)           */
/* ------------------------------------------------------------------ */

export const templates = pgTable("templates", {
  id: id(),
  name: text().notNull(),
  /** Preset it started from, for display. */
  basedOn: text().notNull().default("classic"),
  tokens: jsonb().$type<Record<string, unknown>>().notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const templateVersions = pgTable(
  "template_versions",
  {
    id: id(),
    templateId: uuid()
      .notNull()
      .references(() => templates.id, { onDelete: "cascade" }),
    name: text().notNull(),
    tokens: jsonb().$type<Record<string, unknown>>().notNull(),
    /** What produced it: "save", "ai: <prompt>", "restore". */
    note: text().notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.templateId, t.createdAt)],
)

/* ------------------------------------------------------------------ */
/* mail: a connected mailbox and the messages matched to applications  */
/* ------------------------------------------------------------------ */

export const mailAccounts = pgTable("mail_accounts", {
  id: id(),
  email: text().notNull(),
  displayName: text().notNull().default(""),
  provider: text().notNull().default("other"),
  username: text().notNull(),
  /** "password" (app password) or "oauth" (Google / Microsoft sign-in). */
  authType: text().notNull().default("password"),
  /** AES-256-GCM, same scheme as the model API key; never sent to the browser. For OAuth: the refresh token. */
  encryptedPassword: text().notNull(),
  imapHost: text().notNull(),
  imapPort: integer().notNull().default(993),
  imapSecure: boolean().notNull().default(true),
  smtpHost: text().notNull().default(""),
  smtpPort: integer().notNull().default(465),
  smtpSecure: boolean().notNull().default(true),
  /** Only mail received after this is read. */
  syncFrom: timestamp({ withTimezone: true }).notNull(),
  /** IMAP UID bookkeeping per folder: { INBOX: { validity, last } }. */
  cursor: jsonb().$type<Record<string, { validity: string; last: number }>>().notNull().default({}),
  status: text().notNull().default("ok"),
  lastError: text(),
  lastSyncAt: timestamp({ withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
})

export const mailMessages = pgTable(
  "mail_messages",
  {
    id: id(),
    accountId: uuid()
      .notNull()
      .references(() => mailAccounts.id, { onDelete: "cascade" }),
    applicationId: uuid().references(() => applications.id, { onDelete: "set null" }),
    /** RFC 5322 Message-ID; unique per account so a sync never stores twice. */
    messageId: text().notNull(),
    inReplyTo: text(),
    references: text().array().notNull().default(sql`'{}'::text[]`),
    folder: text().notNull().default("INBOX"),
    uid: integer(),
    direction: text().notNull().default("in"),
    fromAddress: text().notNull().default(""),
    fromName: text().notNull().default(""),
    toAddresses: text().array().notNull().default(sql`'{}'::text[]`),
    subject: text().notNull().default(""),
    sentAt: timestamp({ withTimezone: true }).notNull(),
    /** Plain text body, capped. Untrusted input. */
    text: text().notNull().default(""),
    /** Why it was linked to the application ("sender domain dashlane.com"). */
    matchReason: text().notNull().default(""),
    /** rejection, interview, info_request, offer, acknowledgement, job_alert, other */
    kind: text(),
    kindConfidence: real(),
    /** A proposed change (status, next step) waiting for the person. */
    suggestion: jsonb().$type<{ status?: string; nextStep?: string; nextStepDue?: string; archive?: boolean; summary?: string }>(),
    suggestionState: text().notNull().default("none"),
    readAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.accountId, t.messageId), index().on(t.applicationId, t.sentAt), index().on(t.suggestionState)],
)

/** Job links found in job-alert emails, waiting for the person to import or dismiss them. */
export const jobLeads = pgTable(
  "job_leads",
  {
    id: id(),
    url: text().notNull(),
    title: text().notNull().default(""),
    board: text().notNull().default(""),
    /** Subject and sender of the alert it came from. */
    source: text().notNull().default(""),
    /** Page text captured by the browser extension (pages behind a login). Untrusted input. */
    text: text(),
    /** The employer, not the site hosting the posting (Greenhouse, Lever…). Empty when the source didn't say. */
    company: text().notNull().default(""),
    location: text().notNull().default(""),
    /** The company's logo (a stored asset), when the source gave one or the company is known. */
    logoPath: text(),
    state: text().notNull().default("new"),
    jobId: uuid().references(() => jobs.id, { onDelete: "set null" }),
    foundAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.url), index().on(t.state, t.foundAt)],
)

/** Notifications already sent, so each event is pushed once. */
export const notificationLog = pgTable("notification_log", {
  key: text().primaryKey(),
  sentAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
})

/* ------------------------------------------------------------------ */
/* contacts: recruiters, HR, hiring managers, referrals                 */
/* ------------------------------------------------------------------ */

export const contacts = pgTable(
  "contacts",
  {
    id: id(),
    name: text().notNull(),
    /** Their role ("Talent acquisition", "Engineering manager"). */
    title: text().notNull().default(""),
    companyId: uuid().references(() => companies.id, { onDelete: "set null" }),
    /** As written when no company is linked yet. */
    companyName: text().notNull().default(""),
    email: text().notNull().default(""),
    /** Where the email came from: you, an import, an email they sent, or an email finder (with its confidence). */
    emailSource: text().notNull().default(""),
    linkedinUrl: text().notNull().default(""),
    phone: text().notNull().default(""),
    notes: text().notNull().default(""),
    tags: text().array().notNull().default(sql`'{}'::text[]`),
    /** manual, import, extension, email */
    source: text().notNull().default("manual"),
    lastContactedAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.companyId), index().on(t.email), uniqueIndex().on(t.linkedinUrl).where(sql`${t.linkedinUrl} <> ''`)],
)

/** Who an application is with (the recruiter you wrote to, the manager who referred you). */
export const applicationContacts = pgTable(
  "application_contacts",
  {
    applicationId: uuid().notNull().references(() => applications.id, { onDelete: "cascade" }),
    contactId: uuid().notNull().references(() => contacts.id, { onDelete: "cascade" }),
    role: text().notNull().default(""),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.applicationId, t.contactId), index().on(t.contactId)],
)

/* ------------------------------------------------------------------ */
/* applying: reusable answers, web forms                                */
/* ------------------------------------------------------------------ */

/** Answers to questions forms keep asking (notice period, work permit…), in the person's own words. */
export const savedAnswers = pgTable(
  "saved_answers",
  {
    id: id(),
    question: text().notNull(),
    answer: text().notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("saved_answers_question_unique").on(sql`lower(${t.question})`)],
)

/** One company form: what it asks, the answers under review, and what happened. See src/server/apply. */
export const applyForms = pgTable(
  "apply_forms",
  {
    id: id(),
    applicationId: uuid().notNull().references(() => applications.id, { onDelete: "cascade" }),
    /** See APPLY_STATES and APPLY_PROBLEMS in src/lib/apply.ts. */
    state: text().notNull().default("review"),
    problem: text().notNull().default(""),
    url: text().notNull(),
    /** The only hosts answers may be sent to. */
    hosts: text().array().notNull().default(sql`'{}'::text[]`),
    /** The form as read. Untrusted input. */
    form: jsonb().$type<Record<string, unknown>>().notNull(),
    answers: jsonb().$type<Record<string, unknown>>().notNull(),
    /** The exact document revisions that would be attached. */
    cvRevisionId: uuid().references(() => revisions.id, { onDelete: "set null" }),
    letterRevisionId: uuid().references(() => revisions.id, { onDelete: "set null" }),
    /** What was approved, as a hash of everything that leaves; set once, when sending starts. */
    approvedHash: text().notNull().default(""),
    sentAt: timestamp({ withTimezone: true }),
    refused: text().array().notNull().default(sql`'{}'::text[]`),
    /** Last view of the page (PNG, base64). Holds personal details: never in exports or logs. */
    screenshot: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.applicationId, t.createdAt)],
)

/**
 * A live application: Naruvi works the employer's site in a browser the person
 * watches and can take over. Steps and the last view hold personal details and
 * page text: never in exports or logs.
 */
export const liveApplies = pgTable(
  "live_applies",
  {
    id: id(),
    applicationId: uuid().notNull().references(() => applications.id, { onDelete: "cascade" }),
    /** See LIVE_STATES in src/lib/browse.ts. */
    state: text().notNull().default("working"),
    problem: text().notNull().default(""),
    url: text().notNull(),
    /** Hosts the page may reach once something is filled in, the person's additions included. */
    hosts: text().array().notNull().default(sql`'{}'::text[]`),
    steps: jsonb().$type<Record<string, unknown>[]>().notNull().default([]),
    /** Pages the person approved for sending. */
    approvals: integer().notNull().default(0),
    tokens: integer().notNull().default(0),
    /** Last view of the page (JPEG, base64). */
    screenshot: text(),
    sentAt: timestamp({ withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.applicationId, t.createdAt)],
)

/** Profile changes proposed by an agent over MCP. Nothing changes until the person accepts one. */
export const profileSuggestions = pgTable(
  "profile_suggestions",
  {
    id: id(),
    entryId: uuid().references(() => entries.id, { onDelete: "cascade" }),
    /** See src/lib/profile-suggestions.ts. */
    kind: text().notNull(),
    content: jsonb().$type<Record<string, unknown>>().notNull(),
    reason: text().notNull().default(""),
    state: text().notNull().default("new"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.state, t.createdAt)],
)
