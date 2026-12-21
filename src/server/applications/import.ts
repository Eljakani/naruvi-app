import "server-only"
import { and, eq, inArray } from "drizzle-orm"
import { canonicalJobUrl } from "@/lib/job-alerts"
import { importKey, type ImportedApplication } from "@/lib/application-import"
import { db } from "@/server/db/client"
import { applicationEvents, applications, companies, jobs } from "@/server/db/schema"
import { slugify } from "@/server/jobs/ingest"
import { getProfile } from "@/server/profile/repository"

const NOTE = "Imported from a spreadsheet"
const day = (value: string, hour: number) => new Date(`${value}T${String(hour).padStart(2, "0")}:00:00Z`)

/** The stages an imported row went through, dated from what the spreadsheet says. */
export function historyOf(item: ImportedApplication, now: Date) {
  const sent = item.appliedAt ? day(item.appliedAt, 9) : now
  const answered = item.respondedAt ? day(item.respondedAt, 12) : sent
  const steps: { toStatus: ImportedApplication["status"]; createdAt: Date }[] = []
  if (item.status === "draft") return steps
  if (item.appliedAt || item.status !== "withdrawn") steps.push({ toStatus: "submitted", createdAt: sent })
  if (item.interviewed && item.status !== "interviewing") steps.push({ toStatus: "interviewing", createdAt: answered })
  if (item.outcomeReason === "offer_declined") steps.push({ toStatus: "offer", createdAt: answered })
  if (item.status !== "submitted") steps.push({ toStatus: item.status, createdAt: answered })
  return steps
}

/**
 * Save reviewed rows, all or none. Deliberately not `trackJob`: no fit check,
 * research or enrichment starts, so importing a year of applications costs
 * nothing. Rows already imported (same company, role and date) are left alone.
 */
export async function importApplications(items: ImportedApplication[], now = new Date()): Promise<{ created: number; existing: number }> {
  const profile = await getProfile()
  if (!profile) throw new Error("Create your profile first.")
  return db.transaction(async (tx) => {
    const keys = items.map((item) => `import:${importKey(item)}`)
    const canonical = items.map((item) => (item.url ? (canonicalJobUrl(item.url)?.url ?? null) : null))
    const urls = canonical.filter((url): url is string => Boolean(url))
    const known = new Set((await tx.select({ key: jobs.externalId }).from(jobs).where(inArray(jobs.externalId, keys.length ? keys : [""]))).map((row) => row.key))
    const taken = new Set(urls.length ? (await tx.select({ url: jobs.canonicalUrl }).from(jobs).where(inArray(jobs.canonicalUrl, urls))).map((row) => row.url) : [])
    let created = 0
    for (const [index, item] of items.entries()) {
      const url = canonical[index]
      if (known.has(keys[index]) || (url && taken.has(url))) continue
      if (url) taken.add(url)
      const slug = slugify(item.company)
      // An existing company keeps its website, logo and research.
      await tx.insert(companies).values({ name: item.company, slug }).onConflictDoNothing({ target: companies.slug })
      const [company] = await tx.select({ id: companies.id }).from(companies).where(and(eq(companies.slug, slug)))
      const savedAt = item.appliedAt ? day(item.appliedAt, 8) : now
      const [job] = await tx.insert(jobs).values({
        companyId: company.id, sourceUrl: item.url || null, canonicalUrl: url, board: "import", externalId: keys[index],
        title: item.title, location: item.location, salary: item.salary, rawText: item.description, createdAt: savedAt,
      }).returning({ id: jobs.id })
      const steps = historyOf(item, now)
      const [application] = await tx.insert(applications).values({
        profileId: profile.id, jobId: job.id, status: item.status, outcomeReason: item.outcomeReason, channel: item.channel, roleType: item.roleType,
        notes: item.notes, createdAt: savedAt, updatedAt: steps.at(-1)?.createdAt ?? savedAt,
      }).returning({ id: applications.id })
      let fromStatus: ImportedApplication["status"] = "draft"
      if (steps.length) await tx.insert(applicationEvents).values(steps.map((step) => {
        const event = { applicationId: application.id, fromStatus, toStatus: step.toStatus, note: NOTE, createdAt: step.createdAt }
        fromStatus = step.toStatus
        return event
      }))
      created += 1
    }
    return { created, existing: items.length - created }
  })
}
