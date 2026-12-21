/** Approval rules end to end: real database, real Chromium, local pages. Needs an empty disposable database. */
import assert from "node:assert/strict"
import { eq } from "drizzle-orm"
import { db } from "../src/server/db/client"
import { applications, applyForms, companies, documents, jobs, profiles, revisions, runs } from "../src/server/db/schema"
import { approvalHash, currentForm, prepareForm, saveFormAnswers, sendApprovedForm } from "../src/server/apply/service"
import { form, site, THANKS, URL_JOB } from "./apply-fixture"

if ((await db.select({ id: profiles.id }).from(profiles)).length) throw new Error("Use an empty database.")
const [profile] = await db.insert(profiles).values({ fullName: "Robin Sample", email: "robin@example.com" }).returning()
const [company] = await db.insert(companies).values({ name: "Example", slug: "example" }).returning()
const [job] = await db.insert(jobs).values({ companyId: company.id, title: "Engineer", rawText: "Engineer", sourceUrl: URL_JOB }).returning()
const [application] = await db.insert(applications).values({ profileId: profile.id, jobId: job.id, status: "ready" }).returning()
const [document] = await db.insert(documents).values({ applicationId: application.id, kind: "cv", language: "en" }).returning()
const content = { version: 1, kind: "cv", language: "en", header: { name: "Robin Sample" }, sections: [] }
const [revision] = await db.insert(revisions).values({ documentId: document.id, origin: "manual", content }).returning()
await db.update(documents).set({ currentRevisionId: revision.id }).where(eq(documents.id, document.id))
const refuses = (run: () => Promise<unknown>, code: string) => assert.rejects(run, (error: { code?: string }) => error.code === code)

const s = await site({ "/job": form(), "POST /send": THANKS })
const deps = { ...s.deps, pdf: async (id: string) => (id === revision.id ? { name: "Robin-Sample-CV.pdf", buffer: Buffer.from("%PDF-1.4 sample") } : null) }
const posts = () => s.jobs.filter((hit) => hit.method === "POST").length
try {
  const id = await prepareForm(application.id, deps)
  let current = (await currentForm(application.id))!
  const ref = (label: string) => current.form.fields.find((field) => field.label.startsWith(label))!.ref
  assert.equal(current.answers[ref("Full name")].value, "Robin Sample")
  assert.equal(current.answers[ref("I agree")].value, null)
  await refuses(() => sendApprovedForm(id, current.hash, deps), "incomplete") // consent is missing

  const agreed = { ...current.answers, [ref("I agree")]: { value: true, source: "you" as const } }
  const { hash, blockers } = await saveFormAnswers(id, agreed)
  assert.deepEqual(blockers, [])
  await refuses(() => sendApprovedForm(id, current.hash, deps), "changed") // approved before the edit
  await saveFormAnswers(id, { ...agreed, [ref("Why")]: { value: "Edited in another tab", source: "you" } })
  await refuses(() => sendApprovedForm(id, hash, deps), "changed")
  await saveFormAnswers(id, agreed)

  const [row] = await db.select().from(applyForms).where(eq(applyForms.id, id))
  assert.equal(approvalHash(row), hash)
  for (const change of [{ url: "http://evil.example.test/job" }, { hosts: ["evil.example.test"] }, { cvRevisionId: null }]) assert.notEqual(approvalHash({ ...row, ...change }), hash)
  assert.equal(posts(), 0)

  const both = await Promise.allSettled([sendApprovedForm(id, hash, deps), sendApprovedForm(id, hash, deps)]) // a double click
  assert.deepEqual(both.map((result) => result.status).sort(), ["fulfilled", "rejected"])
  assert.equal(posts(), 1)
  current = (await currentForm(application.id))!
  assert.equal(current.state, "sent", current.problem ?? "")
  await refuses(() => sendApprovedForm(id, hash, deps), "changed")
  await refuses(() => saveFormAnswers(id, agreed), "changed")
  const [after] = await db.select().from(applications).where(eq(applications.id, application.id))
  assert.deepEqual([after.status, after.channel], ["submitted", "Company site"])
  // The trace says what happened, not what was answered.
  assert.ok(!JSON.stringify(await db.select().from(runs)).includes("robin@example.com"))
  assert.deepEqual(s.evil, [])
  console.log("apply: all checks passed")
} finally { s.close() }
process.exit(0)
