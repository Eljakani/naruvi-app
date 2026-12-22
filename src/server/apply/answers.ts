import "server-only"
import { asc, desc, eq, sql } from "drizzle-orm"
import { z } from "zod"
import { isPrivateField } from "@/lib/apply"
import { db } from "@/server/db/client"
import { savedAnswers } from "@/server/db/schema"

export const savedAnswerInput = z.object({ question: z.string().trim().min(2).max(300), answer: z.string().trim().min(1).max(10_000) })

export const listAnswers = () => db.select({ id: savedAnswers.id, question: savedAnswers.question, answer: savedAnswers.answer }).from(savedAnswers).orderBy(asc(savedAnswers.question))

/** The latest first: when two forms were answered differently, the newer answer counts. */
export const recentAnswers = () => db.select({ question: savedAnswers.question, answer: savedAnswers.answer, updatedAt: savedAnswers.updatedAt }).from(savedAnswers).orderBy(desc(savedAnswers.updatedAt))

/** One answer per question; saving the same question again replaces it. */
export async function saveAnswer(input: unknown, id?: string) {
  const values = savedAnswerInput.parse(input)
  if (isPrivateField({ label: values.question })) throw new Error("PRIVATE")
  if (id) return void await db.update(savedAnswers).set(values).where(eq(savedAnswers.id, id))
  await db.transaction(async (tx) => {
    await tx.delete(savedAnswers).where(sql`lower(${savedAnswers.question}) = lower(${values.question})`)
    await tx.insert(savedAnswers).values(values)
  })
}

export const deleteAnswer = (id: string) => db.delete(savedAnswers).where(eq(savedAnswers.id, id))
