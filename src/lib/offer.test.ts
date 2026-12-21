import assert from "node:assert/strict"
import test from "node:test"
import { bestOffers, daysUntil, EMPTY_OFFER, readOffer, yearlyTotal } from "./offer"
import { postingState } from "./posting-state"

test("offers are compared over a year, only in one currency", () => {
  const a = { ...EMPTY_OFFER, salary: 4000, period: "month" as const, bonus: 2000, remoteDays: 2 }, b = { ...EMPTY_OFFER, salary: 49000, remoteDays: 2, vacationDays: 30 }
  assert.equal(yearlyTotal(a), 50000)
  assert.deepEqual(bestOffers([{ id: "a", offer: a }, { id: "b", offer: b }]), { total: "a", remoteDays: null, vacationDays: null })
  assert.equal(bestOffers([{ id: "a", offer: a }, { id: "b", offer: { ...b, currency: "USD" } }]).total, null)
  assert.equal(readOffer({ salary: "x" }), null)
  assert.equal(daysUntil("2030-01-03", new Date(2030, 0, 1, 23).getTime()), 2)
})

test("a posting is only gone when the site says so", () => {
  const at = (more: object) => postingState({ status: 200, text: `<p>${"Real job text. ".repeat(60)}</p>`, url: "https://jobs.example.com/roles/123456", finalUrl: "https://jobs.example.com/roles/123456", ...more })
  assert.equal(at({}), "open")
  assert.equal(at({ status: 404 }), "gone")
  assert.equal(at({ status: 403 }), "unknown")
  assert.equal(at({ status: 503 }), "unknown")
  assert.equal(at({ text: "This position has been filled." }), "gone")
  assert.equal(at({ text: "Cette offre n’est plus disponible" }), "gone")
  assert.equal(at({ finalUrl: "https://jobs.example.com/roles" }), "gone")
  assert.equal(at({ text: "<div id=root></div>" }), "unknown")
})
