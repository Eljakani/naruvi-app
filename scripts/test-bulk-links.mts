/** Adding a list of links: real database, invented pages, no network and no AI. Needs an empty disposable database. Run: npm run test:links */
import assert from "node:assert/strict"
import { config } from "dotenv"

config({ path: ".env.local", quiet: true })
const { eq } = await import("drizzle-orm")
const { db } = await import("../src/server/db/client")
const { applications, companies, jobs, profiles, runs } = await import("../src/server/db/schema")
const { addJobLink, checkFits, fitCheckUse } = await import("../src/server/jobs/bulk")
if ((await db.select({ id: profiles.id }).from(profiles)).length) throw new Error("Use an empty database.")

await db.insert(profiles).values({ fullName: "Robin Sample" })
const logoPath = `logos/${"a".repeat(24)}.png`
await db.insert(companies).values({ name: "Example Clinic", slug: "example-clinic", website: "https://clinic.example", websiteSource: "manual", logoPath, logoSource: "manual" })

const posting = (title: string, company: string) => `<html><head><title>${title}</title><script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "JobPosting", title, hiringOrganization: { "@type": "Organization", name: company }, description: `<p>${"You will look after people and work with a kind team. ".repeat(20)}</p>`, datePosted: "2026-05-01" })}</script></head><body><h1>${title}</h1></body></html>`
const pages: Record<string, string> = {
  "https://clinic.example/jobs/nurse": posting("Ward Nurse", "Example Clinic"),
  "https://board.example/jobs/9": posting("Ward Nurse", "Example Clinic"),
  "https://board.example/about": `<html><body><p>${"Welcome to our site. ".repeat(40)}</p></body></html>`,
}
const fetched: string[] = []
const fetchText = async (url: string) => {
  fetched.push(url)
  if (!pages[url]) throw new Error("no such page")
  return { text: pages[url], finalUrl: url, contentType: "text/html", status: 200 }
}

const first = await addJobLink("https://clinic.example/jobs/nurse", fetchText)
assert.equal(first.state, "added")
const [company] = await db.select().from(companies).where(eq(companies.slug, "example-clinic"))
assert.deepEqual([company.website, company.logoPath, company.logoSource], ["https://clinic.example", logoPath, "manual"], "a known company keeps its website and logo")
assert.equal((await db.select().from(applications)).length, 1, "it is tracked")
assert.equal((await db.select().from(runs)).length, 0, "no AI work and no fit check starts by itself")

const before = fetched.length
assert.equal((await addJobLink("https://clinic.example/jobs/nurse", fetchText)).state, "known")
assert.equal(fetched.length, before, "a saved link isn't even read again")
assert.equal((await addJobLink("https://board.example/jobs/9", fetchText)).state, "known", "the same job on another site is not added twice")
assert.deepEqual((await addJobLink("https://board.example/about", fetchText)).state, "failed")
assert.deepEqual(await addJobLink("https://board.example/gone", fetchText), { state: "failed", reason: "unreadable" })
// The real reader refuses this computer and private networks.
for (const url of ["http://127.0.0.1:1/job", "http://169.254.169.254/latest"]) assert.equal((await addJobLink(url)).state, "failed")
assert.equal((await db.select().from(jobs)).length, 1)

assert.equal(await fitCheckUse(), null, "no history, no estimate")

const extra = await db.insert(jobs).values(Array.from({ length: 5 }, (_, index) => ({ companyId: company.id, title: `Job ${index}`, rawText: "text" }))).returning({ id: jobs.id })
let active = 0, most = 0, finished = 0
await checkFits(extra.map(({ id }) => id), async () => {
  most = Math.max(most, ++active)
  await new Promise((resolve) => setTimeout(resolve, 30))
  active--
  finished++
  if (finished === 2) throw new Error("one failing check must not stop the others")
})
for (let wait = 0; finished < 5 && wait < 100; wait++) await new Promise((resolve) => setTimeout(resolve, 20))
assert.deepEqual([finished, most], [5, 2], "every job is checked, two at a time")
console.log("bulk links: all checks passed")
process.exit(0)
