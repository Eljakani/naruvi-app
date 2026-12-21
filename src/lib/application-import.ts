/**
 * Applications from a spreadsheet: your own tracker, or an export from another
 * tool. Columns are matched by name (EN/FR/DE/ES) and shown for review before
 * anything is saved. Pure.
 */
import { isOutcomeReason, type OutcomeReason } from "./outcomes"
import type { Status } from "./stages"

export const IMPORT_FIELDS = ["company", "title", "status", "appliedAt", "respondedAt", "channel", "roleType", "location", "url", "salary", "notes", "description"] as const
export type ImportField = (typeof IMPORT_FIELDS)[number]
export type ColumnMap = Partial<Record<ImportField, string>>
export type ImportedApplication = {
  company: string; title: string; status: Status; outcomeReason: OutcomeReason | ""; interviewed: boolean
  appliedAt: string | null; respondedAt: string | null
  channel: string; roleType: string; location: string; url: string; salary: string; notes: string; description: string
}
export type ImportProblem = { row: number; reason: "missingCompany" | "missingTitle" | "duplicate" | "unknownStatus" | "unreadableDate"; value: string }
/** What the person sees before saving. */
export type ImportPreview = { total: number; over: number; columns: ColumnMap; statuses: Partial<Record<string, number>>; problems: ImportProblem[]; problemCount: number; sample: Pick<ImportedApplication, "company" | "title" | "status" | "appliedAt">[] }

export const MAX_IMPORT_ROWS = 2000

const normalize = (value: string) => value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9]+/g, " ").trim()

const COLUMNS: Record<ImportField, RegExp> = {
  company: /^(company|company name|employer|organi[sz]ation|entreprise|societe|employeur|unternehmen|firma|empresa|compania)$/,
  title: /^(title|job title|role|position|job|poste|intitule|intitule du poste|stelle|stellenbezeichnung|puesto|cargo)$/,
  status: /^(status|stage|state|statut|etat|etape|outcome|result|resultat|estado|phase)$/,
  appliedAt: /^(applied|applied on|applied at|date applied|application date|date|date de candidature|candidature|postule le|envoye le|beworben am|bewerbungsdatum|fecha|fecha de solicitud)$/,
  respondedAt: /^(response|response date|replied|reply date|answer date|date de reponse|reponse|reponse le|antwort|antwortdatum|fecha de respuesta)$/,
  channel: /^(channel|source|via|platform|job board|board|canal|plateforme|site|quelle|plattform|fuente|plataforma)$/,
  roleType: /^(category|type|role type|track|field|domain|categorie|domaine|type de poste|kategorie|bereich|categoria)$/,
  location: /^(location|city|place|lieu|ville|localisation|ort|standort|ubicacion|ciudad)$/,
  url: /^(url|link|job url|job link|posting|posting url|lien|lien de l offre|annonce|offre|enlace)$/,
  salary: /^(salary|compensation|pay|salaire|remuneration|gehalt|salario)$/,
  notes: /^(notes?|comments?|commentaires?|remarques?|notizen|notas|comentarios)$/,
  description: /^(description|job description|posting text|description du poste|texte de l offre|stellenbeschreibung|descripcion)$/,
}

export function mapImportColumns(headers: string[]): ColumnMap {
  const map: ColumnMap = {}
  for (const header of headers) {
    const key = normalize(header)
    const field = IMPORT_FIELDS.find((name) => !map[name] && COLUMNS[name].test(key))
    if (field) map[field] = header
  }
  return map
}

/** Order matters: the first match wins, so "offer declined" is read before "offer" and "declined". */
const STATUSES: [RegExp, Status, OutcomeReason | ""][] = [
  [/(offer|offre|angebot|oferta).*(declin|refus|abgelehnt|rechaz)|(declin|refus)\w* (the |l )?(offer|offre)/, "withdrawn", "offer_declined"],
  [/no (reply|response|answer|news)|ghost|sans (reponse|nouvelle)|pas de (reponse|nouvelle)|keine antwort|sin respuesta/, "rejected", "no_reply"],
  [/(process|interview|hiring|recrutement).*(cancel|annul|closed|frozen)|^(cancel\w*|annule\w*)$/, "rejected", "process_cancelled"],
  [/(position|job|role|posting|poste|offre).*(closed|filled|pourvu|ferme|expired|expiree)|^closed$|^(clos|ferme)e?$/, "rejected", "position_closed"],
  [/withdr|retire|zuruckgezogen|retirad/, "withdrawn", "withdrew"],
  [/reject|declin|refus|not selected|unsuccessful|^no$|abgelehnt|absage|rechazad|negati/, "rejected", "not_selected"],
  [/offer|offre|angebot|oferta|accepted|accepte|hired|embauch/, "offer", ""],
  [/interview|entretien|screen|assessment|technical|gesprach|entrevista|in process|en cours/, "interviewing", ""],
  [/applied|submitted|sent|pending|waiting|postule|envoye|en attente|candidature|beworben|enviad|acknowledged/, "submitted", ""],
  [/saved|wishlist|to apply|to review|draft|todo|a postuler|interested|backlog|gemerkt|guardad/, "draft", ""],
]
export function readStatus(value: string): { status: Status; reason: OutcomeReason | "" } | null {
  const text = normalize(value)
  if (!text) return null
  if (isOutcomeReason(value.trim())) return { status: STATUSES.find(([, , reason]) => reason === value.trim())![1], reason: value.trim() as OutcomeReason }
  const found = STATUSES.find(([pattern]) => pattern.test(text))
  return found ? { status: found[1], reason: found[2] } : null
}

const valid = (year: number, month: number, day: number) => {
  const date = new Date(Date.UTC(year, month - 1, day))
  return year >= 2000 && year <= 2100 && date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null
}
/** 13/07 can only be day first and 07/13 only month first: one such value settles the whole column. Day first otherwise. */
export function isMonthFirst(values: string[]): boolean {
  let month = false
  for (const value of values) {
    const match = /^\s*(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}/.exec(value)
    if (!match) continue
    if (Number(match[1]) > 12) return false
    if (Number(match[2]) > 12) month = true
  }
  return month
}
export function readDate(value: string, monthFirst = false): string | null {
  const text = value.trim()
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text)
  if (iso) return valid(Number(iso[1]), Number(iso[2]), Number(iso[3]))
  const local = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/.exec(text)
  if (local) {
    const [first, second] = [Number(local[1]), Number(local[2])]
    const year = Number(local[3].length === 2 ? `20${local[3]}` : local[3])
    return monthFirst ? valid(year, first, second) : valid(year, second, first)
  }
  // "14 Dec 2026", and the text Excel dates turn into.
  if (/[a-z]{3}/i.test(text) && /\b20\d{2}\b/.test(text)) {
    const time = Date.parse(text)
    if (!Number.isNaN(time)) {
      const date = new Date(time)
      return valid(date.getFullYear(), date.getMonth() + 1, date.getDate())
    }
  }
  return null
}

const webUrl = (value: string) => {
  try {
    const url = new URL(value.trim())
    return /^https?:$/.test(url.protocol) && !url.username && !url.password ? url.href.slice(0, 2000) : ""
  } catch { return "" }
}
export const importKey = (row: { company: string; title: string; appliedAt: string | null }) => [normalize(row.company), normalize(row.title), row.appliedAt ?? ""].join("|")

export function applicationsFromRows(rows: Record<string, string>[], map: ColumnMap = mapImportColumns(Object.keys(rows[0] ?? {}))): { applications: ImportedApplication[]; problems: ImportProblem[]; map: ColumnMap } {
  const get = (row: Record<string, string>, field: ImportField, max: number) => (map[field] ? String(row[map[field]!] ?? "").trim().slice(0, max) : "")
  const monthFirst = isMonthFirst(rows.flatMap((row) => [get(row, "appliedAt", 60), get(row, "respondedAt", 60)]))
  const applications: ImportedApplication[] = []
  const problems: ImportProblem[] = []
  const seen = new Set<string>()
  rows.slice(0, MAX_IMPORT_ROWS).forEach((row, index) => {
    const line = index + 2 // the header is line 1
    if (!Object.values(row).some((value) => String(value ?? "").trim())) return
    const company = get(row, "company", 160)
    const title = get(row, "title", 200)
    if (!company) return void problems.push({ row: line, reason: "missingCompany", value: title })
    if (title.length < 2) return void problems.push({ row: line, reason: "missingTitle", value: company })
    const statusText = get(row, "status", 200)
    const read = readStatus(statusText)
    if (statusText && !read) problems.push({ row: line, reason: "unknownStatus", value: statusText })
    const date = (field: "appliedAt" | "respondedAt") => {
      const text = get(row, field, 60)
      const value = text ? readDate(text, monthFirst) : null
      if (text && !value) problems.push({ row: line, reason: "unreadableDate", value: text })
      return value
    }
    const appliedAt = date("appliedAt")
    const respondedAt = date("respondedAt")
    // No readable status: a date it was sent on still says it was sent.
    const status = read?.status ?? (appliedAt ? "submitted" : "draft")
    const notes = get(row, "notes", 5000)
    const item: ImportedApplication = {
      company, title, status, outcomeReason: read?.reason ?? "",
      interviewed: status === "interviewing" || status === "offer" || read?.reason === "offer_declined",
      appliedAt, respondedAt: respondedAt && appliedAt && respondedAt < appliedAt ? null : respondedAt,
      channel: get(row, "channel", 80), roleType: get(row, "roleType", 80), location: get(row, "location", 200),
      url: webUrl(get(row, "url", 2000)), salary: get(row, "salary", 120), notes, description: get(row, "description", 120_000),
    }
    const key = importKey(item)
    if (seen.has(key)) return void problems.push({ row: line, reason: "duplicate", value: `${title} · ${company}` })
    seen.add(key)
    applications.push(item)
  })
  return { applications, problems, map }
}
