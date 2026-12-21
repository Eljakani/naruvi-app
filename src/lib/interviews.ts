import { z } from "zod"

export const INTERVIEW_KINDS = ["screening", "technical", "case", "manager", "panel", "final", "other"] as const
export const INTERVIEW_RESULTS = ["pending", "passed", "failed", "cancelled"] as const

export const interviewInput = z.object({
  kind: z.enum(INTERVIEW_KINDS),
  scheduledAt: z.string().datetime({ offset: true }).nullable(),
  durationMinutes: z.number().int().min(5).max(600).nullable(),
  interviewers: z.string().trim().max(500),
  place: z.string().trim().max(500),
  preparation: z.string().trim().max(10_000),
  questions: z.string().trim().max(10_000),
  debrief: z.string().trim().max(10_000),
  result: z.enum(INTERVIEW_RESULTS),
})
export type InterviewInput = z.infer<typeof interviewInput>
