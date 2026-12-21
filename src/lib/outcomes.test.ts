import assert from "node:assert/strict"
import { test } from "node:test"
import { activity, axisTop, clearestDifference, compareOutcomes, progress, reasonsForStatus, replyTimes, type OutcomeRow, type TimedOutcome } from "./outcomes"

const row = (patch: Partial<OutcomeRow>): OutcomeRow => ({ status: "submitted", reached: ["submitted"], outcomeReason: "", channel: "", roleType: "", language: "en", tailoredCv: false, ...patch })
const many = (n: number, patch: Partial<OutcomeRow>) => Array.from({ length: n }, () => row(patch))

test("an interview that ended in a no still counts as an interview", () => {
  const [group] = compareOutcomes([row({ channel: "LinkedIn", status: "rejected", reached: ["submitted", "interviewing", "rejected"] })], "channel")
  assert.equal(group.interviews, 1)
  assert.equal(group.declined, 1)
})

test("saved applications and cancelled processes are not counted as a no", () => {
  const groups = compareOutcomes([row({ channel: "A", status: "draft", reached: [] }), row({ channel: "a", status: "rejected", outcomeReason: "process_cancelled" }), row({ channel: "A" })], "channel")
  assert.deepEqual(groups.map(({ label, sent, declined, waiting }) => ({ label, sent, declined, waiting })), [{ label: "a", sent: 2, declined: 0, waiting: 1 }])
})

test("small groups rank last and never make a finding", () => {
  const groups = compareOutcomes([...many(2, { channel: "Referral", status: "interviewing" }), ...many(20, { channel: "Board" })], "channel")
  assert.equal(groups[0].label, "Board")
  assert.equal(clearestDifference(groups), null)
})

test("a finding needs a real gap, not a small one", () => {
  const close = compareOutcomes([...many(2, { channel: "A", status: "interviewing" }), ...many(8, { channel: "A" }), ...many(1, { channel: "B", status: "interviewing" }), ...many(9, { channel: "B" })], "channel")
  assert.equal(clearestDifference(close), null)
  const wide = compareOutcomes([...many(12, { channel: "A", status: "interviewing" }), ...many(8, { channel: "A" }), ...many(40, { channel: "B" })], "channel")
  assert.equal(clearestDifference(wide)?.best.label, "A")
})

test("each reason belongs to one closed status", () => {
  assert.deepEqual(reasonsForStatus("withdrawn"), ["offer_declined", "withdrew"])
  assert.deepEqual(reasonsForStatus("submitted"), [])
})

const DAY = 86_400_000
const now = Date.UTC(2026, 5, 17, 12) // a Wednesday
const timed = (sentAt: number, patch: Partial<TimedOutcome> = {}): TimedOutcome => ({ ...row({}), sentAt, submittedAt: sentAt, repliedAt: null, ...patch })

test("weeks start on Monday, keep quiet weeks and end with this one", () => {
  const { unit, periods } = activity([timed(Date.UTC(2026, 5, 15)), timed(Date.UTC(2026, 5, 14, 23), { status: "interviewing" }), timed(Date.UTC(2026, 0, 5))], now)!
  assert.equal(unit, "week")
  assert.equal(periods.length, 24)
  assert.equal(periods.at(-1)!.start, Date.UTC(2026, 5, 15))
  assert.deepEqual(periods.slice(-3).map(({ sent, interviews }) => [sent, interviews]), [[0, 0], [1, 1], [1, 0]])
  assert.equal(activity([timed(now)], now)!.periods.length, 8)
})

test("a long search is shown by month, a year at most", () => {
  const { unit, periods } = activity([timed(Date.UTC(2025, 10, 30)), timed(Date.UTC(2025, 11, 1)), timed(now)], now)!
  assert.equal(unit, "month")
  assert.deepEqual(periods.map(({ sent }) => sent), [1, 1, 0, 0, 0, 0, 0, 1])
  assert.equal(periods[0].start, Date.UTC(2025, 10, 1))
  assert.equal(activity([timed(Date.UTC(2024, 0, 1)), timed(now)], now)!.periods.length, 12)
  assert.equal(activity([timed(Date.UTC(2020, 0, 1))], now), null)
})

test("reply times leave out silence and steps typed in together", () => {
  const after = (days: number, patch: Partial<TimedOutcome> = {}) => timed(now, { repliedAt: now + days * DAY, ...patch })
  assert.equal(replyTimes([after(1), after(2), after(3), after(4), after(0), after(9, { outcomeReason: "no_reply" })]), null)
  assert.deepEqual(replyTimes([after(1), after(6), after(7), after(10), after(90)]), { buckets: [2, 2, 0, 0, 1], median: 7, count: 5 })
})

test("progress counts an offer as an interview, and axis tops halve cleanly", () => {
  assert.deepEqual(progress([row({ status: "offer", reached: ["offer"] }), row({}), row({ status: "draft", reached: [] })]), { sent: 2, interviews: 1, offers: 1, waiting: 1 })
  assert.deepEqual([1, 3, 9, 11, 70].map(axisTop), [2, 4, 10, 20, 80])
})
