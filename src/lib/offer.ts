import { z } from "zod"

export const OFFER_PERIODS = ["year", "month", "day", "hour"] as const
const PER_YEAR = { year: 1, month: 12, day: 218, hour: 1607 } as const
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable()

/** The terms of an offer, as the person was told them. */
export const offerInput = z.object({
  salary: z.number().min(0).max(100_000_000).nullable(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/),
  period: z.enum(OFFER_PERIODS),
  /** Yearly bonus expected, same currency. */
  bonus: z.number().min(0).max(100_000_000).nullable(),
  extras: z.string().trim().max(1000),
  location: z.string().trim().max(200),
  remoteDays: z.number().int().min(0).max(7).nullable(),
  vacationDays: z.number().int().min(0).max(365).nullable(),
  startDate: day,
  answerBy: day,
  notes: z.string().trim().max(3000),
})
export type Offer = z.infer<typeof offerInput>
export const EMPTY_OFFER: Offer = { salary: null, currency: "EUR", period: "year", bonus: null, extras: "", location: "", remoteDays: null, vacationDays: null, startDate: null, answerBy: null, notes: "" }

export const readOffer = (value: unknown): Offer | null => { const parsed = offerInput.safeParse(value); return parsed.success ? parsed.data : null }
/** Salary and expected bonus over a year, in the offer's own currency. */
export const yearlyTotal = (offer: Offer) => (offer.salary === null ? null : Math.round(offer.salary * PER_YEAR[offer.period] + (offer.bonus ?? 0)))

export type OfferRow = "total" | "remoteDays" | "vacationDays"
/** The best offer per line, only where the numbers can be compared and one is ahead. */
export function bestOffers(offers: { id: string; offer: Offer }[]): Record<OfferRow, string | null> {
  const lead = (value: (offer: Offer) => number | null) => {
    const known = offers.flatMap(({ id, offer }) => { const amount = value(offer); return amount === null ? [] : [{ id, amount }] }).sort((a, b) => b.amount - a.amount)
    return known.length > 1 && known[0].amount > known[1].amount ? known[0].id : null
  }
  const priced = offers.filter(({ offer }) => offer.salary !== null)
  return { total: new Set(priced.map(({ offer }) => offer.currency)).size === 1 ? lead(yearlyTotal) : null, remoteDays: lead((offer) => offer.remoteDays), vacationDays: lead((offer) => offer.vacationDays) }
}
export const daysUntil = (date: string, now: number) => { const today = new Date(now); return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())) / 86_400_000) }
