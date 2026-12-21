import "server-only"
import { eq, sql } from "drizzle-orm"
import { activity, clearestDifference, compareOutcomes, progress, replyTimes, wasSent, type OutcomeDimension } from "@/lib/outcomes"
import { db } from "@/server/db/client"
import { applicationEvents, applications, documents } from "@/server/db/schema"

const DIMENSIONS: OutcomeDimension[] = ["channel", "roleType", "tailoredCv", "language"]

/** When an application first reached one of these steps, in milliseconds. */
const firstStep = (...statuses: string[]) =>
  sql<number | null>`(extract(epoch from min(${applicationEvents.createdAt}) filter (where ${applicationEvents.toStatus}::text in (${sql.join(statuses.map((status) => sql`${status}`), sql`, `)}))) * 1000)::float8`

/** What the person's own history says works, archived applications included. */
export async function getInsights() {
  const rows = await db.select({
    status: applications.status, outcomeReason: applications.outcomeReason, channel: applications.channel, roleType: applications.roleType, language: applications.language,
    reached: sql<string[]>`coalesce(array_agg(distinct ${applicationEvents.toStatus}::text) filter (where ${applicationEvents.toStatus} is not null), '{}')`,
    tailoredCv: sql<boolean>`exists (select 1 from ${documents} where ${documents.applicationId} = ${applications.id} and ${documents.kind} = 'cv' and ${documents.currentRevisionId} is not null)`,
    createdAt: applications.createdAt,
    sentAt: firstStep("submitted", "interviewing", "offer", "rejected"),
    submittedAt: firstStep("submitted"),
    repliedAt: firstStep("interviewing", "offer", "rejected"),
  }).from(applications).leftJoin(applicationEvents, eq(applicationEvents.applicationId, applications.id)).groupBy(applications.id)
  const sent = rows.filter(wasSent)
  const timed = sent.map((row) => ({ ...row, sentAt: row.sentAt ?? row.createdAt.getTime() }))
  return {
    sent: sent.length,
    progress: progress(rows),
    activity: activity(timed, Date.now()),
    replies: replyTimes(timed),
    unlabelled: { channel: sent.filter((row) => !row.channel.trim()).length, roleType: sent.filter((row) => !row.roleType.trim()).length },
    dimensions: DIMENSIONS.map((id) => {
      const groups = compareOutcomes(rows, id)
      return { id, groups, finding: clearestDifference(groups) }
    }).filter((dimension) => dimension.groups.length > (dimension.id === "language" || dimension.id === "tailoredCv" ? 1 : 0)),
  }
}

/** Labels already used, offered as suggestions so one channel keeps one name. */
export async function knownLabels() {
  const rows = await db.selectDistinct({ channel: applications.channel, roleType: applications.roleType }).from(applications)
  const unique = (values: string[]) => [...new Set(values.map((value) => value.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)).slice(0, 60)
  return { channels: unique(rows.map((row) => row.channel)), roleTypes: unique(rows.map((row) => row.roleType)) }
}
