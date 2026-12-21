import "server-only"
import { and, asc, eq, sql } from "drizzle-orm"
import { interviewInput, type InterviewInput } from "@/lib/interviews"
import type { Status } from "@/lib/stages"
import { db } from "@/server/db/client"
import { applications, interviews } from "@/server/db/schema"
import { moveApplication } from "./service"

export async function listInterviews(applicationId: string) {
  return db.select().from(interviews).where(eq(interviews.applicationId, applicationId)).orderBy(sql`${interviews.scheduledAt} asc nulls last`, asc(interviews.createdAt))
}

const BEFORE: Status[] = ["draft", "parsed", "analyzed", "generated", "ready", "submitted"]

/** Add or change a round. A first round moves the application to Interviewing; nothing ever moves it back. */
export async function saveInterview(applicationId: string, input: InterviewInput, id?: string) {
  const data = interviewInput.parse(input)
  const values = { ...data, scheduledAt: data.scheduledAt ? new Date(data.scheduledAt) : null }
  const [application] = await db.select({ status: applications.status }).from(applications).where(eq(applications.id, applicationId))
  if (!application) throw new Error("Application not found.")
  const [saved] = id
    ? await db.update(interviews).set(values).where(and(eq(interviews.id, id), eq(interviews.applicationId, applicationId))).returning({ id: interviews.id })
    : await db.insert(interviews).values({ ...values, applicationId }).returning({ id: interviews.id })
  if (!saved) throw new Error("Interview not found.")
  if (!id && data.result !== "cancelled" && BEFORE.includes(application.status)) await moveApplication(applicationId, "interviewing")
  return saved.id
}

export async function deleteInterview(applicationId: string, id: string) {
  await db.delete(interviews).where(and(eq(interviews.id, id), eq(interviews.applicationId, applicationId)))
}
