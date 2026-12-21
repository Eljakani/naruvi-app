import assert from "node:assert/strict"
import { test } from "node:test"
import { applicationsFromRows, isMonthFirst, mapImportColumns, readDate, readStatus } from "./application-import"

test("columns are recognised in English and French, whatever the case and accents", () => {
  assert.deepEqual(mapImportColumns(["Company", "Role", "Applied on", "Source"]), { company: "Company", title: "Role", appliedAt: "Applied on", channel: "Source" })
  assert.deepEqual(mapImportColumns(["Société", "Intitulé du poste", "Statut", "Réponse le"]), { company: "Société", title: "Intitulé du poste", status: "Statut", respondedAt: "Réponse le" })
})

test("statuses: the precise reading wins over the word inside it", () => {
  assert.deepEqual(readStatus("Offer declined"), { status: "withdrawn", reason: "offer_declined" })
  assert.deepEqual(readStatus("Offer"), { status: "offer", reason: "" })
  assert.deepEqual(readStatus("Interview cancelled"), { status: "rejected", reason: "process_cancelled" })
  assert.deepEqual(readStatus("Ghosted"), { status: "rejected", reason: "no_reply" })
  assert.deepEqual(readStatus("Refusé"), { status: "rejected", reason: "not_selected" })
  assert.deepEqual(readStatus("Entretien RH"), { status: "interviewing", reason: "" })
  assert.deepEqual(readStatus("pending"), { status: "submitted", reason: "" })
  assert.equal(readStatus("banana"), null)
})

test("dates: one unambiguous value settles the column, day first otherwise", () => {
  assert.equal(isMonthFirst(["03/04/2026", "07/25/2026"]), true)
  assert.equal(isMonthFirst(["03/04/2026", "25/07/2026"]), false)
  assert.equal(readDate("03/04/2026"), "2026-04-03")
  assert.equal(readDate("03/04/2026", true), "2026-03-04")
  assert.equal(readDate("2026-12-14T09:00:00Z"), "2026-12-14")
  assert.equal(readDate("31/02/2026"), null)
  assert.equal(readDate("soon"), null)
})

test("rows: problems are reported by line, never dropped silently", () => {
  const { applications, problems } = applicationsFromRows([
    { Company: "Acme", Role: "Nurse", Status: "Interview", Applied: "2026-05-01", Link: "javascript:alert(1)" },
    { Company: "acme", Role: "nurse", Status: "Applied", Applied: "2026-05-01", Link: "" },
    { Company: "", Role: "Cook", Status: "", Applied: "", Link: "" },
    { Company: "Bolt", Role: "Cook", Status: "???", Applied: "2026-05-02", Link: "https://jobs.example.com/1" },
    { Company: "", Role: "", Status: "", Applied: "", Link: "" },
  ])
  assert.equal(applications.length, 2)
  assert.equal(applications[0].url, "")
  assert.equal(applications[0].interviewed, true)
  assert.equal(applications[1].status, "submitted")
  assert.deepEqual(problems.map((problem) => [problem.row, problem.reason]), [[3, "duplicate"], [4, "missingCompany"], [5, "unknownStatus"]])
})

test("a French Excel export separates columns with semicolons", async () => {
  const { parseCsv } = await import("./linkedin-export")
  const rows = parseCsv('\ufeffEntreprise;Poste;Statut;Notes\r\nAcme;Infirmier;Envoyé;"Paris, Lyon"\r\n')
  const { applications } = applicationsFromRows(rows)
  assert.deepEqual([applications[0].company, applications[0].status, applications[0].notes], ["Acme", "submitted", "Paris, Lyon"])
})
