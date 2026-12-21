import "server-only"
import { and, desc, eq, inArray, sql } from "drizzle-orm"
import { after } from "next/server"
import { extractFromText } from "./text-extract"
import { analyzeJob, fitCheckState, trackJob } from "@/server/applications/repository"
import { findDuplicates } from "@/server/companies/repository"
import { db } from "@/server/db/client"
import { companies, jobs, runs, runSteps } from "@/server/db/schema"
import { getLlmOverview } from "@/server/settings/llm"
import { safeFetchText } from "@/server/assets/safe-fetch"
import { saveJob, slugify } from "./ingest"
import { markLeadImported } from "./leads"
import { parseFromUrl, type UrlSourceDependencies } from "./url-source"
import { parseJobUrl } from "./vendor/job-parser"

export type AddedLink =
  | { state: "added"; jobId: string; title: string; company: string }
  | { state: "known"; jobId: string; title: string; company: string }
  | { state: "failed"; reason: "unreadable" | "incomplete" }

/**
 * Save one posting from its link with the page parsers alone: no AI, no browser, no company research.
 * Nothing is guessed. A page that doesn't name the role and the company is left for "Add a job", where
 * the person can review it.
 */
export async function addJobLink(url: string, fetchText: UrlSourceDependencies["fetchText"] = safeFetchText): Promise<AddedLink> {
  const canonicalUrl = parseJobUrl(url).canonical || ""
  const [saved] = await db.select({ jobId: jobs.id, title: jobs.title, company: companies.name }).from(jobs).innerJoin(companies, eq(companies.id, jobs.companyId))
    .where(canonicalUrl ? sql`${jobs.canonicalUrl} = ${canonicalUrl} or ${jobs.sourceUrl} = ${url}` : eq(jobs.sourceUrl, url)).limit(1)
  if (saved) return { state: "known", ...saved }

  const parsed = await parseFromUrl(url, { fetchText, renderPage: async () => { throw new Error("not opened in a browser") } }).catch(() => null)
  if (!parsed) return { state: "failed", reason: "unreadable" }
  const { job } = parsed
  const text = extractFromText(job.description)
  const title = (job.role || text.role || "").trim().slice(0, 200)
  const company = (job.company || text.company || "").trim().slice(0, 160)
  if (title.length < 2 || !company) return { state: "failed", reason: "incomplete" }

  const [same] = (await findDuplicates({ company, title, canonicalUrl, sourceUrl: url })).filter((row) => row.sameLink || row.similarity === 1)
  if (same) return { state: "known", jobId: same.id, title: same.title, company: same.company ?? company }

  // Saving a job rewrites its company's website and logo: hand back what is already known.
  const known = await db.query.companies.findFirst({ where: eq(companies.slug, slugify(company)) })
  const row = await saveJob({
    sourceUrl: url, canonicalUrl, board: job.board, externalId: job.jobId,
    company: known?.name ?? company, companyWebsite: known?.website ?? "", companyWebsiteSource: known?.websiteSource ?? "",
    logoPath: known?.logoPath ?? null, logoSource: known?.logoSource ?? "",
    title, location: job.location.slice(0, 200), remote: job.remote.slice(0, 60), employmentType: job.employmentType.slice(0, 80), salary: job.salary.slice(0, 120),
    language: /^[a-z]{2}$/.test(job.language) ? job.language : "en", postedAt: job.postedAt, rawText: job.description.slice(0, 120_000),
    parseConfidence: job.confidence, warnings: job.warnings, hints: {},
  })
  await markLeadImported(row.id, [url, canonicalUrl])
  await trackJob(row.id, { check: false })
  return { state: "added", jobId: row.id, title, company }
}

/** What one fit check has used lately, or null when there is nothing to go by. */
export async function fitCheckUse(): Promise<{ tokens: number; costUsd: number | null; basedOn: number } | null> {
  if (!(await getLlmOverview().catch(() => null))?.configured) return null
  const recent = await db.select({ tokens: sql<number>`sum(coalesce(${runSteps.inputTokens}, 0) + coalesce(${runSteps.outputTokens}, 0))::float8`, cost: sql<number | null>`sum(${runSteps.costUsd})::float8` })
    .from(runs).innerJoin(runSteps, eq(runSteps.runId, runs.id))
    .where(and(eq(runs.workflow, "application.analyze"), eq(runs.status, "succeeded")))
    .groupBy(runs.id).having(sql`sum(coalesce(${runSteps.inputTokens}, 0)) > 0`).orderBy(desc(runs.createdAt)).limit(20)
  if (!recent.length) return null
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
  const priced = recent.flatMap(({ cost }) => (cost ? [cost] : []))
  return { tokens: Math.round(mean(recent.map(({ tokens }) => tokens))), costUsd: priced.length ? mean(priced) : null, basedOn: recent.length }
}

/** Check the fit of these jobs after the response, two at a time: a list must not flood the provider. */
export async function checkFits(jobIds: string[], check: (jobId: string) => Promise<unknown> = analyzeJob) {
  const rows = await db.select({ id: jobs.id }).from(jobs).where(inArray(jobs.id, jobIds))
  const queue = rows.map((row) => row.id)
  const work = async () => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      try {
        if ((await fitCheckState(id)).state !== "running") await check(id)
      } catch (error) {
        console.error("[naruvi] fit check:", error instanceof Error ? error.message : error)
      }
    }
  }
  const task = () => Promise.all([work(), work()]).then(() => undefined)
  try { after(task) } catch { void task() }
  return rows.length
}
