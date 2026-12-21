import "server-only"
import { createHash } from "node:crypto"
import { and, desc, eq, inArray, lt } from "drizzle-orm"
import { z } from "zod"
import { blockers, fieldAnswer, fieldShape, readForm, startAnswers, type Answers, type ApplyProblem, type ApplyState, type ProfileValues } from "@/lib/apply"
import { db } from "@/server/db/client"
import { applications, applyForms, documents, entries, facts } from "@/server/db/schema"
import { letterDocument, letterText } from "@/server/documents/letter"
import { completionForRun } from "@/server/llm/client"
import { getProfile } from "@/server/profile/repository"
import { startRun } from "@/server/runs/tracer"
import { getLlmConfiguration } from "@/server/settings/llm"
import { moveApplication } from "@/server/tracking/service"
import { listAnswers } from "./answers"
import { openForm, sendForm, type Dependencies, type Upload } from "./browser"
import { ANSWER_PROMPT_VERSION, draftAnswer } from "./draft"
import { MATCH_PROMPT_VERSION, matchFields } from "./match"

type Pdf = (revisionId: string) => Promise<{ buffer: Uint8Array; name: string } | null>
// The document renderer is large, and only sending needs it.
const renderPdf: Pdf = async (id) => (await import("@/server/documents/service")).revisionPdf(id)

/** A refusal with a known reason; the action turns it into a sentence. */
export class ApplyError extends Error {
  constructor(public code: "no_link" | "changed" | "incomplete" | "not_found" | "no_model" | "unsupported_answer", public detail = "") { super(code) }
}

type Row = typeof applyForms.$inferSelect
const answersSchema = z.record(z.string().regex(/^f\d{1,3}$/), fieldAnswer)
const STALE_MS = 3 * 60_000

/**
 * Everything that would leave, in one hash: the address, the hosts, each
 * question as it was read, each answer, and the exact document revisions.
 * Sending needs the hash of what the person saw, so any later change needs a
 * new look.
 */
export function approvalHash(row: Pick<Row, "id" | "url" | "hosts" | "form" | "answers" | "cvRevisionId" | "letterRevisionId">) {
  const form = readForm.parse(row.form)
  const answers = answersSchema.parse(row.answers)
  const used = (kind: "cv" | "letter") => form.fields.some((field) => field.kind === "file" && answers[field.ref]?.value === kind)
  return createHash("sha256").update(JSON.stringify([
    "naruvi-apply-1", row.id, row.url, [...row.hosts].sort(), form.submit, fieldShape(form.fields),
    form.fields.map((field) => [field.ref, answers[field.ref]?.value ?? null]),
    used("cv") ? row.cvRevisionId : null, used("letter") ? row.letterRevisionId : null,
  ])).digest("hex")
}

export async function currentDocuments(applicationId: string, language: string) {
  const rows = await db.select({ kind: documents.kind, language: documents.language, revisionId: documents.currentRevisionId }).from(documents).where(eq(documents.applicationId, applicationId))
  const pick = (kind: "cv" | "cover_letter") => (rows.find((row) => row.kind === kind && row.language === language && row.revisionId) ?? rows.find((row) => row.kind === kind && row.revisionId))?.revisionId ?? null
  return { cv: pick("cv"), letter: pick("cover_letter") }
}

/** What is known about the person, limited to what application forms ask for. */
export async function profileValues(cv: string | null, letterId: string | null): Promise<ProfileValues> {
  const profile = await getProfile()
  if (!profile) return {}
  const [firstName = "", ...rest] = profile.fullName.trim().split(/\s+/)
  const link = (pattern: RegExp) => profile.links.find((item) => pattern.test(`${item.label} ${item.url}`))?.url ?? ""
  const revision = letterId ? await db.query.revisions.findFirst({ where: (table, { eq: is }) => is(table.id, letterId) }) : null
  const letter = letterDocument.safeParse(revision?.content)
  const unfinished = letter.success && letter.data.paragraphs.some((paragraph) => paragraph.included && paragraph.placeholder)
  return {
    fullName: profile.fullName, firstName, lastName: rest.join(" "), email: profile.email, phone: profile.phone, location: profile.location, availability: profile.availability,
    linkedin: link(/linkedin\./i), github: link(/github\./i), website: profile.links.find((item) => !/linkedin\.|github\./i.test(item.url))?.url ?? "",
    cv: cv ? "cv" : "", letter: letter.success && !unfinished ? letterText(letter.data) : "",
  }
}

/** Reads the company's form and fills in what is known. Sends nothing. */
export async function prepareForm(applicationId: string, deps: Dependencies = {}) {
  const application = await db.query.applications.findFirst({ where: eq(applications.id, applicationId), with: { job: true } })
  if (!application) throw new ApplyError("not_found")
  const posting = application.job.sourceUrl ?? application.job.canonicalUrl
  if (!posting || !URL.canParse(posting) || !(deps.allowHttp ? /^https?:$/ : /^https:$/).test(new URL(posting).protocol)) throw new ApplyError("no_link")
  const run = await startRun("application.form", { applicationId, host: new URL(posting).host }, applicationId)
  try {
    const reading = await run.step("read the form", () => openForm(posting, deps), (value) => `${value.form.fields.length} questions · ${value.form.hidden} hidden inputs left alone · ${value.problem ?? "can be filled"}`)
    const [docs, saved] = await Promise.all([currentDocuments(applicationId, application.language), listAnswers()])
    const profile = await profileValues(docs.cv, docs.letter)
    let answers = startAnswers(reading.form.fields, profile, saved)
    if (!reading.problem && (await getLlmConfiguration()).configured) answers = await matchFields(reading.form.fields, answers, profile, saved, completionForRun(run, "match form questions to your answers", MATCH_PROMPT_VERSION))
    const [row] = await db.transaction(async (tx) => {
      await tx.update(applyForms).set({ state: "cancelled" }).where(and(eq(applyForms.applicationId, applicationId), inArray(applyForms.state, ["review", "needs_you", "not_sent"])))
      return tx.insert(applyForms).values({
        applicationId, url: reading.url, hosts: reading.hosts, form: reading.form, answers, cvRevisionId: docs.cv, letterRevisionId: docs.letter,
        state: reading.problem ? "needs_you" : "review", problem: reading.problem ?? "",
      }).returning()
    })
    await run.finish("succeeded", { questions: reading.form.fields.length, problem: reading.problem })
    return row.id
  } catch (error) {
    await run.finish("failed", undefined, error instanceof Error ? error.message : String(error))
    throw error
  }
}

/** The latest form for an application, ready to show. */
export async function currentForm(applicationId: string) {
  // A send cut off by a restart may or may not have gone out: say so instead of offering it again.
  await db.update(applyForms).set({ state: "unclear", problem: "interrupted" }).where(and(eq(applyForms.applicationId, applicationId), eq(applyForms.state, "sending"), lt(applyForms.updatedAt, new Date(Date.now() - STALE_MS))))
  const [row] = await db.select().from(applyForms).where(eq(applyForms.applicationId, applicationId)).orderBy(desc(applyForms.createdAt)).limit(1)
  if (!row || row.state === "cancelled") return null
  const form = readForm.parse(row.form)
  const answers = answersSchema.parse(row.answers)
  return { id: row.id, state: row.state as ApplyState, problem: (row.problem || null) as ApplyProblem | null, url: row.url, hosts: row.hosts, form, answers, blockers: blockers(form.fields, answers), hash: approvalHash(row), cvRevisionId: row.cvRevisionId, letterRevisionId: row.letterRevisionId, refused: row.refused, screenshot: row.screenshot, sentAt: row.sentAt, createdAt: row.createdAt }
}
export type CurrentForm = NonNullable<Awaited<ReturnType<typeof currentForm>>>

/** Store the person's edits and return the hash of what would now be sent. */
export async function saveFormAnswers(formId: string, input: unknown) {
  const edits = answersSchema.parse(input)
  return db.transaction(async (tx) => {
    const [row] = await tx.select().from(applyForms).where(eq(applyForms.id, formId)).for("update")
    if (!row || !["review", "needs_you"].includes(row.state)) throw new ApplyError("changed")
    const form = readForm.parse(row.form)
    const answers = Object.fromEntries(form.fields.map((field) => [field.ref, edits[field.ref] ?? { value: null, source: null }])) as Answers
    await tx.update(applyForms).set({ answers }).where(eq(applyForms.id, formId))
    return { hash: approvalHash({ ...row, answers }), blockers: blockers(form.fields, answers) }
  })
}

/** Sends exactly what `hash` describes, once. A second click, an edit or another tab finds nothing left to approve. */
export async function sendApprovedForm(formId: string, hash: string, deps: Dependencies & { pdf?: Pdf } = {}) {
  const row = await db.transaction(async (tx) => {
    const [found] = await tx.select().from(applyForms).where(eq(applyForms.id, formId)).for("update")
    if (!found) throw new ApplyError("not_found")
    if (found.state !== "review" || approvalHash(found) !== hash) throw new ApplyError("changed")
    if (blockers(readForm.parse(found.form).fields, answersSchema.parse(found.answers)).length) throw new ApplyError("incomplete")
    await tx.update(applyForms).set({ state: "sending", approvedHash: hash }).where(eq(applyForms.id, formId))
    return found
  })
  const run = await startRun("application.send", { applicationId: row.applicationId, hosts: row.hosts, approved: hash.slice(0, 12) }, row.applicationId)
  const finish = (state: ApplyState, problem: ApplyProblem | null, more: Partial<typeof applyForms.$inferInsert> = {}) => db.update(applyForms).set({ state, problem: problem ?? "", ...more }).where(eq(applyForms.id, formId))
  let started = false
  try {
    const form = readForm.parse(row.form)
    const answers = answersSchema.parse(row.answers)
    const files: Partial<Record<"cv" | "letter", Upload>> = {}
    for (const [kind, id] of [["cv", row.cvRevisionId], ["letter", row.letterRevisionId]] as const) {
      if (!form.fields.some((field) => field.kind === "file" && answers[field.ref]?.value === kind)) continue
      const pdf = id ? await (deps.pdf ?? renderPdf)(id) : null
      if (!pdf) throw new ApplyError("incomplete")
      files[kind] = { name: pdf.name, mimeType: "application/pdf", buffer: Buffer.from(pdf.buffer) }
    }
    started = true
    const result = await run.step("fill and send the approved form", () => sendForm({ url: row.url, hosts: row.hosts, submit: form.submit, fields: form.fields, answers, files }, deps), (value) => `${value.outcome}${value.problem ? ` · ${value.problem}` : ""}${value.refused.length ? ` · blocked: ${value.refused.join(", ")}` : ""}`)
    await finish(result.outcome, result.problem, { refused: result.refused, screenshot: result.screenshot?.toString("base64") ?? null, ...(result.outcome === "sent" ? { sentAt: new Date() } : {}) })
    if (result.outcome === "sent") await markSent(row.applicationId, row.hosts[0] ?? "")
    await run.finish(result.outcome === "sent" ? "succeeded" : "failed", { outcome: result.outcome }, result.outcome === "sent" ? undefined : result.problem ?? undefined)
    return result.outcome
  } catch (error) {
    // Once the page was open we can't know what it did, so it is never offered for sending again by itself.
    await finish(started ? "unclear" : "not_sent", started ? "interrupted" : "invalid")
    await run.finish("failed", undefined, error instanceof Error ? error.message : String(error))
    if (error instanceof ApplyError) throw error
    return started ? ("unclear" as const) : ("not_sent" as const)
  }
}

export async function markSent(applicationId: string, host: string) {
  const [application] = await db.select({ status: applications.status, channel: applications.channel }).from(applications).where(eq(applications.id, applicationId))
  if (!application) return
  if (["draft", "parsed", "analyzed", "generated", "ready"].includes(application.status)) await moveApplication(applicationId, "submitted", `Sent through the form on ${host}`)
  if (!application.channel) await db.update(applications).set({ channel: "Company site" }).where(eq(applications.id, applicationId))
}

/** The person says how an unclear or handed-over form ended. */
export async function settleForm(formId: string, sent: boolean) {
  const [row] = await db.update(applyForms).set(sent ? { state: "sent", problem: "", sentAt: new Date() } : { state: "cancelled" }).where(and(eq(applyForms.id, formId), inArray(applyForms.state, ["review", "unclear", "needs_you", "not_sent"]))).returning()
  if (row && sent) await markSent(row.applicationId, row.hosts[0] ?? "")
}

/** Verified facts that may be told to an employer: never from entries marked confidential. */
export async function shareableFacts() {
  const profile = await getProfile()
  if (!profile) return []
  const rows = await db.select({ statement: facts.statement }).from(facts).innerJoin(entries, eq(facts.entryId, entries.id)).where(and(eq(entries.profileId, profile.id), eq(entries.status, "verified"), eq(entries.confidential, false))).orderBy(entries.sortOrder, facts.sortOrder)
  return rows.map((row) => row.statement)
}

export async function draftFormAnswer(formId: string, ref: string, language?: string) {
  const [row] = await db.select().from(applyForms).where(eq(applyForms.id, formId))
  const field = row ? readForm.parse(row.form).fields.find((item) => item.ref === ref) : null
  if (!row || !field || !["text", "textarea"].includes(field.kind)) throw new ApplyError("not_found")
  if (!(await getLlmConfiguration()).configured) throw new ApplyError("no_model")
  const application = await db.query.applications.findFirst({ where: eq(applications.id, row.applicationId), with: { job: { with: { company: true } } } })
  if (!application) throw new ApplyError("not_found")
  const run = await startRun("application.answer", { applicationId: row.applicationId, field: ref }, row.applicationId)
  try {
    const draft = await draftAnswer({ question: field.label, maxLength: field.maxLength, language: language ?? application.language, title: application.job.title, company: application.job.company?.name ?? "", posting: application.job.rawText, facts: await shareableFacts() }, completionForRun(run, "draft an answer", ANSWER_PROMPT_VERSION))
    await run.finish("succeeded", { drafted: Boolean(draft.answer) })
    if (!draft.answer) throw new ApplyError("unsupported_answer", draft.needs)
    return draft.answer
  } catch (error) {
    if (!(error instanceof ApplyError)) await run.finish("failed", undefined, error instanceof Error ? error.message : String(error))
    throw error
  }
}
