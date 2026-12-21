import "server-only"
import { and, eq, isNotNull, isNull } from "drizzle-orm"
import { offerInput, readOffer, type Offer } from "@/lib/offer"
import { db } from "@/server/db/client"
import { applications } from "@/server/db/schema"
import { setNextStep } from "./service"

/** Keep the terms; the answer date becomes the next step when there isn't one. */
export async function saveOffer(applicationId: string, input: Offer) {
  const offer = offerInput.parse(input)
  const [row] = await db.update(applications).set({ offer }).where(eq(applications.id, applicationId)).returning({ due: applications.nextStepDue, step: applications.nextStep })
  if (!row) throw new Error("Application not found.")
  if (offer.answerBy && !row.due && !row.step) await setNextStep(applicationId, "Answer the offer", new Date(`${offer.answerBy}T12:00:00`))
}

/** Offers still open to accept. */
export async function openOffers() {
  const rows = await db.query.applications.findMany({ where: and(eq(applications.status, "offer"), isNull(applications.archivedAt), isNotNull(applications.offer)), with: { job: { with: { company: true } } } })
  return rows.flatMap((row) => { const offer = readOffer(row.offer); return offer ? [{ id: row.id, title: row.job.title, company: row.job.company?.name ?? "", logoPath: row.job.company?.logoPath ?? null, offer }] : [] })
}
