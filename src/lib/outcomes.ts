import type { Status } from "./stages"

/** Why an application ended. Finer than the status, so a cancelled process never counts as a "no". Pure. */
export const OUTCOME_REASONS = ["not_selected", "no_reply", "process_cancelled", "position_closed", "offer_declined", "withdrew"] as const
export type OutcomeReason = (typeof OUTCOME_REASONS)[number]

/** The closed status each reason belongs to. */
const STATUS_FOR: Record<OutcomeReason, Status> = {
  not_selected: "rejected",
  no_reply: "rejected",
  process_cancelled: "rejected",
  position_closed: "rejected",
  offer_declined: "withdrawn",
  withdrew: "withdrawn",
}
export const isOutcomeReason = (value: unknown): value is OutcomeReason => typeof value === "string" && (OUTCOME_REASONS as readonly string[]).includes(value)
export const statusForReason = (reason: OutcomeReason): Status => STATUS_FOR[reason]
export const reasonsForStatus = (status: Status): OutcomeReason[] => OUTCOME_REASONS.filter((reason) => STATUS_FOR[reason] === status)

export type OutcomeRow = { status: Status; reached: string[]; outcomeReason: string; channel: string; roleType: string; language: string; tailoredCv: boolean }
export type OutcomeGroup = { label: string; sent: number; interviews: number; offers: number; declined: number; waiting: number; rate: number; enough: boolean }
export type OutcomeDimension = "channel" | "roleType" | "language" | "tailoredCv"

/** Below this many sent applications a rate says more about luck than about the channel. */
export const MIN_SAMPLE = 8

const SENT: string[] = ["submitted", "interviewing", "offer", "rejected"]
const has = (row: OutcomeRow, statuses: string[]) => statuses.includes(row.status) || row.reached.some((status) => statuses.includes(status))
/** Withdrawn before sending, or never sent: not evidence about what works. */
export const wasSent = (row: OutcomeRow) => has(row, SENT)

/** Sent applications by one property, best interview rate first; groups too small to compare come last. */
export function compareOutcomes(rows: OutcomeRow[], by: OutcomeDimension): OutcomeGroup[] {
  const groups = new Map<string, OutcomeGroup>()
  for (const row of rows) {
    if (!wasSent(row)) continue
    const raw = by === "tailoredCv" ? (row.tailoredCv ? "yes" : "no") : row[by].trim()
    if (!raw) continue
    // "linkedin" and "LinkedIn" are one channel; the first spelling is shown.
    const key = raw.toLowerCase()
    const group = groups.get(key) ?? { label: raw, sent: 0, interviews: 0, offers: 0, declined: 0, waiting: 0, rate: 0, enough: false }
    group.sent += 1
    if (has(row, ["interviewing", "offer"])) group.interviews += 1
    if (has(row, ["offer"])) group.offers += 1
    if (row.status === "rejected" && (!row.outcomeReason || row.outcomeReason === "not_selected")) group.declined += 1
    if (row.status === "submitted") group.waiting += 1
    groups.set(key, group)
  }
  return [...groups.values()]
    .map((group) => ({ ...group, rate: group.interviews / group.sent, enough: group.sent >= MIN_SAMPLE }))
    .sort((a, b) => Number(b.enough) - Number(a.enough) || b.rate - a.rate || b.sent - a.sent || a.label.localeCompare(b.label))
}

/**
 * The clearest difference worth telling someone about, or null. Two groups only
 * differ when their 90% Wilson intervals don't overlap: anything less is noise.
 */
export function clearestDifference(groups: OutcomeGroup[]): { best: OutcomeGroup; worst: OutcomeGroup } | null {
  const usable = groups.filter((group) => group.enough)
  if (usable.length < 2) return null
  const best = usable[0]
  const worst = usable.at(-1)!
  return interval(best)[0] > interval(worst)[1] ? { best, worst } : null
}

function interval({ interviews, sent }: OutcomeGroup): [number, number] {
  const z = 1.645
  const p = interviews / sent
  const base = 1 + (z * z) / sent
  const middle = p + (z * z) / (2 * sent)
  const spread = z * Math.sqrt((p * (1 - p)) / sent + (z * z) / (4 * sent * sent))
  return [(middle - spread) / base, (middle + spread) / base]
}

export type TimedOutcome = OutcomeRow & { sentAt: number; submittedAt: number | null; repliedAt: number | null }
export type Period = { start: number; sent: number; interviews: number }
export type Activity = { unit: "week" | "month"; periods: Period[] }

const DAY = 86_400_000
const WEEK = 7 * DAY
/** Monday 00:00 UTC of the week holding `time` (1 January 1970 was a Thursday). */
export const weekStart = (time: number) => Math.floor((time + 3 * DAY) / WEEK) * WEEK - 3 * DAY

/** Months since year 0, in UTC. */
const monthIndex = (time: number) => new Date(time).getUTCFullYear() * 12 + new Date(time).getUTCMonth()
const MAX_WEEKS = 26
const MAX_MONTHS = 12

/**
 * Applications over time up to now, and how many of them led to an interview: by week, or by month
 * once the search is longer than half a year. Quiet periods are kept: a gap is information.
 */
export function activity(rows: TimedOutcome[], now: number): Activity | null {
  const sent = rows.filter((row) => wasSent(row) && row.sentAt <= now)
  if (!sent.length) return null
  const first = Math.min(...sent.map((row) => row.sentAt))
  const weeks = Math.round((weekStart(now) - weekStart(first)) / WEEK) + 1
  const unit = weeks > MAX_WEEKS ? "month" : "week"
  const months = monthIndex(now) - monthIndex(first) + 1
  const count = unit === "week" ? Math.max(8, weeks) : Math.min(MAX_MONTHS, months)
  const age = (time: number) => (unit === "week" ? Math.round((weekStart(now) - weekStart(time)) / WEEK) : monthIndex(now) - monthIndex(time))
  const periods = Array.from({ length: count }, (_, index) => {
    const back = count - 1 - index
    return { start: unit === "week" ? weekStart(now) - back * WEEK : Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() - back), sent: 0, interviews: 0 }
  })
  for (const row of sent) {
    const period = periods[count - 1 - age(row.sentAt)]
    if (!period) continue
    period.sent += 1
    if (has(row, ["interviewing", "offer"])) period.interviews += 1
  }
  return periods.some((period) => period.sent) ? { unit, periods } : null
}

/** How far sent applications got. An offer counts as having been interviewed. */
export function progress(rows: OutcomeRow[]) {
  const sent = rows.filter(wasSent)
  return { sent: sent.length, interviews: sent.filter((row) => has(row, ["interviewing", "offer"])).length, offers: sent.filter((row) => has(row, ["offer"])).length, waiting: sent.filter((row) => row.status === "submitted").length }
}

/** Fewer replies than this don't make a pattern. */
export const MIN_REPLIES = 5
/** Weeks 1 to 4, then everything later. */
const REPLY_BUCKETS = 5

/**
 * Days until the first answer, by week, with the median. Silence is not an answer, and two steps
 * recorded within the hour were typed in together, so they say nothing about the wait.
 */
export function replyTimes(rows: TimedOutcome[]): { buckets: number[]; median: number; count: number } | null {
  const days = rows.flatMap((row) => {
    if (row.submittedAt === null || row.repliedAt === null || row.outcomeReason === "no_reply") return []
    const wait = row.repliedAt - row.submittedAt
    return wait > DAY / 24 ? [wait / DAY] : []
  }).sort((a, b) => a - b)
  if (days.length < MIN_REPLIES) return null
  const buckets = Array.from({ length: REPLY_BUCKETS }, () => 0)
  for (const wait of days) buckets[Math.min(REPLY_BUCKETS - 1, Math.floor(wait / 7))] += 1
  const middle = days.length / 2
  const median = days.length % 2 ? days[Math.floor(middle)] : (days[middle - 1] + days[middle]) / 2
  return { buckets, median: Math.max(1, Math.round(median)), count: days.length }
}

/** An axis top that is a clean, even number, so its half is a whole one. */
export function axisTop(max: number) {
  for (let scale = 1; ; scale *= 10) for (const step of [2, 4, 6, 8, 10]) if (step * scale >= max) return step * scale
}
