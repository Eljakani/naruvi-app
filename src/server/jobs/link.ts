import "server-only"
import { and, eq, inArray, ne, or } from "drizzle-orm"
import { z } from "zod"
import { db } from "@/server/db/client"
import { applications, applyForms, jobs } from "@/server/db/schema"
import { parseJobUrl } from "./vendor/job-parser"

export const jobLink = z.string().trim().max(2000).url().regex(/^https?:\/\//i).refine((value) => { const url = URL.canParse(value) ? new URL(value) : null; return Boolean(url && !url.username && !url.password) })

/** Another saved job already has this link. */
export class LinkTaken extends Error {
  constructor(public title: string) { super(`Another saved job already uses this link: ${title}`) }
}

/**
 * Points a saved job at another posting. Only the link changes: the text, the fit and the documents stay.
 * What was learned from the old page doesn't carry over: whether it closed, and any form read there and not sent.
 */
export async function setJobLink(target: { jobId: string } | { applicationId: string }, link: string) {
  const sourceUrl = jobLink.parse(link)
  const canonicalUrl = parseJobUrl(sourceUrl).canonical || null
  return db.transaction(async (tx) => {
    const jobId = "jobId" in target ? target.jobId : (await tx.select({ id: applications.jobId }).from(applications).where(eq(applications.id, target.applicationId)))[0]?.id
    if (!jobId) throw new Error("Job not found.")
    const [other] = await tx.select({ title: jobs.title }).from(jobs).where(and(ne(jobs.id, jobId), canonicalUrl ? or(eq(jobs.canonicalUrl, canonicalUrl), eq(jobs.sourceUrl, sourceUrl)) : eq(jobs.sourceUrl, sourceUrl))).limit(1)
    if (other) throw new LinkTaken(other.title)
    const [job] = await tx.update(jobs).set({ sourceUrl, canonicalUrl, postingCheckedAt: null, postingMisses: 0, postingClosedAt: null }).where(eq(jobs.id, jobId)).returning({ id: jobs.id })
    if (!job) throw new Error("Job not found.")
    const its = tx.select({ id: applications.id }).from(applications).where(eq(applications.jobId, jobId))
    await tx.update(applyForms).set({ state: "cancelled" }).where(and(inArray(applyForms.applicationId, its), inArray(applyForms.state, ["review", "needs_you", "not_sent"])))
    return { jobId, url: sourceUrl }
  })
}
