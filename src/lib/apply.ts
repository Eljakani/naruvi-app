import { z } from "zod"

/**
 * Applying through a company's web form. Pure: what a form looks like, which
 * of the person's answers fit which field, and what blocks sending.
 *
 * Everything read from the page is untrusted. It can only ever become a label
 * on screen or a field to fill; it never chooses what is known about the
 * person, where it goes, or whether it is sent.
 */
export const FIELD_KINDS = ["text", "email", "tel", "url", "number", "date", "textarea", "select", "radio", "checkbox", "checkboxes", "file", "unsupported"] as const
export type FieldKind = (typeof FIELD_KINDS)[number]

const text = (max: number) => z.string().transform((value) => value.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max))
export const formField = z.object({
  ref: z.string().regex(/^f\d{1,3}$/),
  kind: z.enum(FIELD_KINDS),
  label: text(300),
  required: z.boolean(),
  options: z.array(text(200)).max(300).default([]),
  maxLength: z.number().int().positive().max(100_000).nullable().default(null),
})
export type FormField = z.infer<typeof formField>

export const readForm = z.object({
  title: text(200),
  fields: z.array(formField).max(120),
  submit: text(80),
  action: z.string().max(2000).default(""),
  method: z.string().max(10).default("post"),
  /** Inputs a person can't see. Never filled: they catch bots or collect more than you were asked for. */
  hidden: z.number().int().min(0).max(1000),
  password: z.boolean(),
  captcha: z.boolean(),
  links: z.array(z.object({ url: z.string().max(2000), text: text(120) })).max(60).default([]),
})
export type ReadForm = z.infer<typeof readForm>

export const APPLY_STATES = ["review", "sending", "sent", "not_sent", "unclear", "needs_you", "cancelled"] as const
export type ApplyState = (typeof APPLY_STATES)[number]
export const APPLY_PROBLEMS = ["captcha", "login", "no_form", "several_steps", "private_field", "unsupported_field", "changed", "host", "invalid", "unreachable", "interrupted"] as const
export type ApplyProblem = (typeof APPLY_PROBLEMS)[number]

/** The only things a field can be filled with, besides what the person types. */
export const PROFILE_KEYS = ["fullName", "firstName", "lastName", "email", "phone", "location", "linkedin", "github", "website", "availability", "cv", "letter"] as const
export type ProfileKey = (typeof PROFILE_KEYS)[number]

export const fieldAnswer = z.object({
  value: z.union([z.string().max(20_000), z.array(z.string().max(200)).max(50), z.boolean()]).nullable(),
  /** Where it came from. "matched" was picked by the model from a list of labels, so it is marked to check. */
  source: z.enum(["profile", "saved", "matched", "drafted", "you"]).nullable().default(null),
})
export type FieldAnswer = z.infer<typeof fieldAnswer>
export type Answers = Record<string, FieldAnswer>

const plain = (value: string) => value.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()

/** Never typed by Naruvi, whatever the page says: these have no place in a first application. */
const PRIVATE = /\b(password|passcode|mot de passe|contrasena|passwort|card number|credit card|debit card|carte bancaire|cvv|cvc|iban|bic|swift|bank account|compte bancaire|rib|social security|securite sociale|ssn|national insurance|tax id|passport|passeport|national id|identity card|carte d identite|cin|driver s licen[cs]e|permis de conduire n|one time code|(?:verification|security|confirmation|authentication) code|code de (?:verification|securite|confirmation|validation)|2fa|otp|api key|secret|seed phrase|private key)\b|كلمة (?:المرور|السر)|رقم (?:البطاقة|الجواز|الهوية)|الحساب البنكي/
/** Personal characteristics: only the person answers, and only if they want to. */
const PERSONAL = /\b(gender|sex|sexe|genre|pronouns?|pronoms?|race|racial|ethnic\w*|origine|disabilit\w*|handicap\w*|rqth|veteran|religio\w*|sexual|orientation|date of birth|birth ?date|birthday|date de naissance|age|marital|nationalit\w*|citizenship|criminal|casier|health|sante|pregnan\w*)\b|الجنس|الجنسية|تاريخ الميلاد|الديانة|إعاقة/
export const isPrivateField = (field: Pick<FormField, "label">) => PRIVATE.test(plain(field.label))
export const isPersonalField = (field: Pick<FormField, "label">) => PERSONAL.test(plain(field.label))

const RULES: [ProfileKey, FieldKind[], RegExp][] = [
  ["letter", ["file", "textarea"], /\b(cover letter|covering letter|motivation letter|letter of motivation|lettre de motivation|carta de presentacion|anschreiben)\b|رسالة (?:التحفيز|تغطية)/],
  ["cv", ["file"], /\b(cv|resume|curriculum|lebenslauf)\b|السيرة الذاتية/],
  ["email", ["email", "text"], /^(your |votre |adresse )?(e ?mail|courriel|mail)( address| adresse)?( required| obligatoire)?$|^email\b(?!.*\b(manager|referr|someone|friend|reference)\b)|^adresse (e ?mail|electronique)|البريد (?:الإلكتروني|الالكتروني)/],
  ["phone", ["tel", "text", "number"], /^(your |votre |numero de )?(mobile |cell )?(phone|telephone|tel|portable|mobile)( number| numero)?( required| obligatoire)?$|^phone\b|رقم الهاتف/],
  ["firstName", ["text"], /^(legal |preferred )?(first|given) name\b|^prenom\b|^vorname\b|^nombre$|الاسم (?:الأول|الشخصي)/],
  ["lastName", ["text"], /^(legal )?(last|family) name\b|^surname\b|^nom( de famille)?( required| obligatoire)?$|^nachname\b|^apellidos?\b|الاسم العائلي|اسم العائلة/],
  ["fullName", ["text"], /^(your |legal )?(full )?name( required)?$|^nom (et prenom|complet)|^prenom et nom|^nombre completo|الاسم الكامل/],
  ["linkedin", ["url", "text"], /\blinked ?in\b/],
  ["github", ["url", "text"], /\bgit ?hub\b/],
  ["website", ["url", "text"], /^(personal |your )?(web ?site|portfolio|site web|site personnel)( url| link)?$/],
  ["location", ["text"], /^(current |your )?(location|city|ville|lieu de residence|localisation)( and country| et pays| required| obligatoire)?$|^where (are you|do you live)|المدينة/],
  ["availability", ["text", "textarea"], /\b(notice period|availability|earliest start|start date|preavis|disponibilite|date de debut)\b/],
]

/** A field recognised by plain rules; null when it takes judgement. */
export function ruleFor(field: FormField): ProfileKey | null {
  if (isPrivateField(field) || isPersonalField(field)) return null
  const label = plain(field.label)
  return RULES.find(([, kinds, pattern]) => kinds.includes(field.kind) && pattern.test(label))?.[0] ?? null
}

export type SavedAnswer = { id: string; question: string; answer: string }
export type ProfileValues = Partial<Record<ProfileKey, string>>

/** The page's own option with the same words, never a guess. */
export function optionFor(field: FormField, value: string): string | null {
  return field.options.find((option) => plain(option) === plain(value)) ?? null
}

/** A value put in the shape a field takes; null when it doesn't fit, so it is asked instead. */
export function fitValue(field: FormField, value: string): FieldAnswer["value"] {
  if (!value.trim() || field.kind === "checkbox" || field.kind === "unsupported") return null
  if (field.kind === "select" || field.kind === "radio") return optionFor(field, value)
  if (field.kind === "checkboxes") { const option = optionFor(field, value); return option ? [option] : null }
  if (field.kind === "file") return value === "cv" || value === "letter" ? value : null
  if (field.kind === "number") return /^\d+(?:[.,]\d+)?$/.test(value.trim()) ? value.trim().replace(",", ".") : null
  if (field.kind === "date") return /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? value.trim() : null
  if (field.kind === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) return null
  if (field.kind === "url" && !/^https?:\/\//i.test(value.trim())) return null
  if (field.maxLength && value.length > field.maxLength) return null
  return field.kind === "textarea" ? value : value.replace(/\s+/g, " ").trim()
}

/** One of the known answers, in the shape a field takes. Files are named, never inlined. */
export function profileValue(field: FormField, key: ProfileKey, profile: ProfileValues): FieldAnswer["value"] {
  if (!profile[key] || (key === "cv" && field.kind !== "file")) return null
  if (field.kind === "file") return key === "cv" || key === "letter" ? key : null
  return fitValue(field, profile[key]!)
}

/** Everything rules and exact matches can answer. The rest stays empty. */
export function startAnswers(fields: FormField[], profile: ProfileValues, saved: SavedAnswer[]): Answers {
  return Object.fromEntries(fields.map((field) => {
    const empty: FieldAnswer = { value: null, source: null }
    if (isPrivateField(field) || isPersonalField(field)) return [field.ref, empty]
    const same = saved.find((item) => plain(item.question) === plain(field.label))
    if (same) { const value = fitValue(field, same.answer); if (value !== null) return [field.ref, { value, source: "saved" }] }
    const key = ruleFor(field)
    const value = key ? profileValue(field, key, profile) : null
    return [field.ref, value === null ? empty : { value, source: "profile" }]
  }))
}

const answered = (answer: FieldAnswer | undefined) => Boolean(answer && answer.value !== null && answer.value !== false && answer.value !== "" && !(Array.isArray(answer.value) && !answer.value.length))

export type Blocker = { ref: string; reason: "missing" | "too_long" | "private" | "unsupported" | "invalid" }
/** What still stops this form from being sent. */
export function blockers(fields: FormField[], answers: Answers): Blocker[] {
  return fields.flatMap((field): Blocker[] => {
    const answer = answers[field.ref]
    const has = answered(answer)
    if (isPrivateField(field)) return field.required || has ? [{ ref: field.ref, reason: "private" }] : []
    if (field.kind === "unsupported") return field.required || has ? [{ ref: field.ref, reason: "unsupported" }] : []
    if (!has) return field.required ? [{ ref: field.ref, reason: "missing" }] : []
    const value = answer.value
    if (typeof value === "string" && field.maxLength && value.length > field.maxLength) return [{ ref: field.ref, reason: "too_long" }]
    if (!validValue(field, value)) return [{ ref: field.ref, reason: "invalid" }]
    return []
  })
}

function validValue(field: FormField, value: FieldAnswer["value"]) {
  if (field.kind === "checkbox") return typeof value === "boolean"
  if (field.kind === "checkboxes") return Array.isArray(value) && value.every((item) => field.options.includes(item))
  if (typeof value !== "string") return false
  if (field.kind === "select" || field.kind === "radio") return field.options.includes(value)
  if (field.kind === "file") return value === "cv" || value === "letter"
  return fitValue({ ...field, maxLength: null }, value) !== null
}

/** The shape that was approved. A page that asks for something else on the day is stopped. */
export const fieldShape = (fields: FormField[]) => fields.map(({ ref, kind, label, required, options }) => ({ ref, kind, label, required, options }))

/** Known hiring sites, where the page and the form's address may differ. */
const HIRING_SITES = ["greenhouse.io", "lever.co", "ashbyhq.com", "recruitee.com", "smartrecruiters.com", "workable.com", "teamtailor.com", "welcomekit.co", "personio.de", "personio.com", "breezy.hr", "bamboohr.com"]
export const hiringSite = (host: string) => HIRING_SITES.find((site) => host === site || host.endsWith(`.${site}`)) ?? null

/** The form page behind a posting, for sites that put it at a known address. */
export function formAddress(raw: string): string {
  const url = new URL(raw)
  const parts = url.pathname.split("/").filter(Boolean)
  const at = (suffix: string) => { if (parts.at(-1) !== suffix) url.pathname = `/${[...parts, suffix].join("/")}`; return url.href }
  if (/^jobs(\.eu)?\.lever\.co$/.test(url.hostname) && parts.length >= 2) return at("apply")
  if (url.hostname === "jobs.ashbyhq.com" && parts.length >= 2) return at("application")
  if (url.hostname === "apply.workable.com" && parts.includes("j")) return at("apply")
  return url.href
}

/** One "Apply" link worth following from a posting without a form: same site or a known hiring site only. */
export function applyLink(page: string, links: ReadForm["links"]): string | null {
  const here = new URL(page)
  const found = links.find(({ url, text: label }) => {
    if (!URL.canParse(url) || !/^(apply\b|postuler|candidater|solicitar|jetzt bewerben|submit (?:your )?application|je postule)|تقديم|تقدم/i.test(label.trim())) return false
    const target = new URL(url)
    return target.protocol === here.protocol && target.href.split("#")[0] !== here.href.split("#")[0] && (target.host === here.host || Boolean(hiringSite(target.hostname)))
  })
  return found?.url ?? null
}

/** Where the answers may go: the page's own host, plus the form's address when it is another one. */
export function destinations(page: string, form: Pick<ReadForm, "action">): string[] {
  const hosts = new Set([new URL(page).host])
  if (form.action && URL.canParse(form.action)) hosts.add(new URL(form.action).host)
  return [...hosts]
}

export const isStepLabel = (label: string) => /^(next|continue|suivant|continuer|siguiente|weiter|save and continue|التالي|متابعة)\b/i.test(label.trim())
