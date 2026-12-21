import "server-only"
import { and, asc, eq, exists, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm"
import { postingState } from "@/lib/posting-state"
import { safeFetchText } from "@/server/assets/safe-fetch"
import { db } from "@/server/db/client"
import { applications, jobs } from "@/server/db/schema"

const EVERY_MS = 2 * 24 * 60 * 60_000
const PER_RUN = 5

/** Background: are the postings you haven't applied to yet still up? A few at a time, two looks before saying one is gone. */
export async function checkPostings(fetchPage = safeFetchText) {
  const waiting = db.select({ one: sql`1` }).from(applications).where(and(eq(applications.jobId, jobs.id), isNull(applications.archivedAt), inArray(applications.status, ["draft", "parsed", "analyzed", "generated", "ready"])))
  const due = await db.select({ id: jobs.id, url: jobs.sourceUrl, misses: jobs.postingMisses }).from(jobs)
    .where(and(isNotNull(jobs.sourceUrl), isNull(jobs.postingClosedAt), or(isNull(jobs.postingCheckedAt), lt(jobs.postingCheckedAt, new Date(Date.now() - EVERY_MS))), exists(waiting)))
    .orderBy(sql`${jobs.postingCheckedAt} asc nulls first`, asc(jobs.createdAt)).limit(PER_RUN)
  for (const job of due) {
    const state = await fetchPage(job.url!).then((page) => postingState({ ...page, url: job.url! }), () => "unknown" as const)
    const misses = state === "gone" ? job.misses + 1 : state === "open" ? 0 : job.misses
    await db.update(jobs).set({ postingCheckedAt: new Date(), postingMisses: misses, ...(misses >= 2 ? { postingClosedAt: new Date() } : {}) }).where(eq(jobs.id, job.id))
  }
  return due.length
}

/** "It's still open": start looking again. */
export const reopenPosting = (id: string) => db.update(jobs).set({ postingClosedAt: null, postingMisses: 0, postingCheckedAt: new Date() }).where(eq(jobs.id, id))
