/**
 * Import, outcomes, interviews and insights against a real database.
 * Refuses a database that already has applications. Run: npm run test:tracking
 */
import assert from "node:assert/strict"
import { config } from "dotenv"

config({ path: ".env.local", quiet: true })
const { db } = await import("../src/server/db/client")
const { applicationEvents, applications, companies, jobs, profiles, runs } = await import("../src/server/db/schema")
const { eq } = await import("drizzle-orm")
if ((await db.select({ id: applications.id }).from(applications).limit(1)).length) throw new Error("This database has applications. Use an empty one.")
const { applicationsFromRows } = await import("../src/lib/application-import")
const { importApplications } = await import("../src/server/applications/import")
const { closeApplication, moveApplication } = await import("../src/server/tracking/service")
const { listInterviews, saveInterview } = await import("../src/server/tracking/interviews")
const { getInsights } = await import("../src/server/queries/insights")

await db.insert(profiles).values({ fullName: "Sample Person" })
await db.insert(companies).values({ name: "Acme", slug: "acme", website: "https://acme.example" })
const { applications: items } = applicationsFromRows([
  { Company: "Acme", Role: "Nurse", Status: "Rejected", Applied: "2026-05-01", Response: "2026-05-09", Source: "Referral" },
  { Company: "Bolt", Role: "Cook", Status: "Applied", Applied: "2026-05-02", Response: "", Source: "Board" },
  { Company: "Core", Role: "Clerk", Status: "Offer declined", Applied: "2026-05-03", Response: "2026-05-20", Source: "Referral" },
  { Company: "Dune", Role: "Guide", Status: "", Applied: "", Response: "", Source: "" },
])
assert.deepEqual(await importApplications(items), { created: 4, existing: 0 })
assert.deepEqual(await importApplications(items), { created: 0, existing: 4 }, "a second import adds nothing")
assert.equal((await db.select().from(runs)).length, 0, "importing never starts AI work")
assert.equal((await db.select().from(companies).where(eq(companies.slug, "acme")))[0].website, "https://acme.example", "an existing company is left as it is")

const byTitle = async (title: string) => (await db.select({ id: applications.id, status: applications.status, reason: applications.outcomeReason }).from(applications).innerJoin(jobs, eq(jobs.id, applications.jobId)).where(eq(jobs.title, title)))[0]
const declined = await byTitle("Clerk")
assert.deepEqual([declined.status, declined.reason], ["withdrawn", "offer_declined"])
const steps = await db.select({ to: applicationEvents.toStatus }).from(applicationEvents).where(eq(applicationEvents.applicationId, declined.id))
assert.deepEqual(new Set(steps.map((step) => step.to)), new Set(["submitted", "interviewing", "offer", "withdrawn"]))

const cook = await byTitle("Cook")
const round = { kind: "screening" as const, scheduledAt: "2026-05-10T09:00:00Z", durationMinutes: 30, interviewers: "Sam", place: "", preparation: "", questions: "", debrief: "", result: "pending" as const }
const id = await saveInterview(cook.id, round)
assert.equal((await byTitle("Cook")).status, "interviewing", "a first round moves the application on")
await closeApplication(cook.id, "process_cancelled")
await saveInterview(cook.id, { ...round, result: "cancelled" }, id)
assert.deepEqual([(await byTitle("Cook")).status, (await byTitle("Cook")).reason], ["rejected", "process_cancelled"])
assert.equal((await listInterviews(cook.id)).length, 1)
await assert.rejects(saveInterview((await byTitle("Nurse")).id, round, id), /not found/, "a round belongs to its application")

const insights = await getInsights()
assert.equal(insights.sent, 3)
const referral = insights.dimensions.find((item) => item.id === "channel")!.groups.find((group) => group.label === "Referral")!
assert.deepEqual([referral.sent, referral.interviews, referral.offers], [2, 1, 1])
await moveApplication(cook.id, "submitted")
assert.equal((await byTitle("Cook")).reason, "", "reopening drops the reason")
console.log("tracking: all checks passed")
process.exit(0)
