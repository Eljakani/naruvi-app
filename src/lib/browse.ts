import { z } from "zod"
import { isPersonalField, isPrivateField } from "./apply"

/**
 * The live application agent: what it sees of a page, what it may ask to do,
 * and the rules every request goes through before anything happens. The model
 * is treated as if the page could steer it completely, so everything that
 * matters is decided here, in code. Pure.
 */

export const ROLES = ["textbox", "textarea", "select", "combobox", "option", "checkbox", "radio", "file", "button", "link"] as const
export type Role = (typeof ROLES)[number]

export const pageElement = z.object({
  id: z.number().int().min(1).max(999),
  role: z.enum(ROLES),
  label: z.string().max(300),
  /** What it holds now. Never sent to the model for password inputs, which aren't listed at all. */
  value: z.string().max(2000).default(""),
  checked: z.boolean().optional(),
  options: z.array(z.string().max(200)).max(80).optional(),
  required: z.boolean().default(false),
  disabled: z.boolean().default(false),
  /** Sends its form when clicked (a submit button, or a button inside a form). */
  submits: z.boolean().default(false),
  /** For links: the host it goes to. */
  host: z.string().max(300).optional(),
  /** Bank, card, identity numbers and the like: never filled by Naruvi. */
  secret: z.boolean().default(false),
  /** Made for a one-time code, by the page's own word. */
  otp: z.boolean().optional(),
  /** Holds one character, or is no wider than one. */
  single: z.boolean().optional(),
  /** Part of a one-time code: the person's to give, and its value is never shown to the model. */
  code: z.boolean().optional(),
  /** What the box takes, when it isn't plain text: number, date, month, time, email, tel, url. */
  kind: z.string().max(20).optional(),
  min: z.string().max(40).optional(),
  max: z.string().max(40).optional(),
  maxLength: z.number().int().positive().optional(),
  /** The help text around the field. */
  hint: z.string().max(240).optional(),
  /** What the page says is wrong with it now. */
  error: z.string().max(200).optional(),
  /** The question a radio, a tick box or an option in an open list belongs to. */
  group: z.string().max(200).optional(),
  /** A drop-down: whether its list is open, and whether it takes typing to search. */
  expanded: z.boolean().optional(),
  editable: z.boolean().optional(),
})
export type PageElement = z.infer<typeof pageElement>

export const pageView = z.object({
  url: z.string().max(4000),
  title: z.string().max(300),
  elements: z.array(pageElement).max(400),
  /** The page's visible text, shortened. Untrusted. */
  text: z.string().max(12_000),
  captcha: z.boolean(),
  /** A password box is showing: a sign-in the person does themselves. */
  password: z.boolean(),
  /** A spinner or a placeholder is showing: the page is still filling itself in. */
  busy: z.boolean().default(false),
})
export type PageView = z.infer<typeof pageView>

const element = z.number().int().min(1).max(999)
/** "said": the answer comes from what the person just said, so it is worth remembering. Anything else is ignored. */
const source = z.string().max(40).optional()
export const browseAction = z.discriminatedUnion("do", [
  z.object({ do: z.literal("type"), element, text: z.string().max(5000), from: source }),
  z.object({ do: z.literal("choose"), element, option: z.string().max(300), from: source }),
  z.object({ do: z.literal("check"), element, checked: z.boolean() }),
  z.object({ do: z.literal("click"), element }),
  z.object({ do: z.literal("upload"), element, file: z.enum(["cv", "letter"]) }),
  z.object({ do: z.literal("press"), key: z.enum(["Tab", "Escape", "ArrowDown", "ArrowUp", "Enter"]) }),
  z.object({ do: z.literal("scroll"), direction: z.enum(["down", "up"]) }),
  z.object({ do: z.literal("wait") }),
  z.object({ do: z.literal("ask"), question: z.string().min(3).max(400), element: element.optional(), choices: z.array(z.string().trim().min(1).max(120)).max(30).optional() }),
  z.object({ do: z.literal("finished"), summary: z.string().max(400) }),
])
export type BrowseAction = z.infer<typeof browseAction>
export const browseReply = z.object({ note: z.string().max(600).default(""), actions: z.array(browseAction).min(1).max(30) })
/** Longer replies are accepted, so a whole form answered at once isn't thrown away; only the first of them run before the next look. */
export const ACTIONS_PER_TURN = 12
export type BrowseReply = z.infer<typeof browseReply>

export type Refusal = "unknown_element" | "disabled" | "wrong_kind" | "secret" | "personal" | "not_an_option" | "no_file" | "enter_outside_list" | "does_not_fit" | "code"
export type Verdict =
  | { verdict: "run" }
  /** Sends what is on the page: only after the person has seen it and said yes. */
  | { verdict: "approve" }
  | { verdict: "refuse"; reason: Refusal; detail?: string }
  | { verdict: "ask"; question: string }
  | { verdict: "finished"; summary: string }

export type Context = {
  /** Something was typed, chosen, ticked or attached since this page loaded. */
  filled: boolean
  files: { cv: boolean; letter: boolean }
  /** The focused element is an open list (a combobox), where Enter picks an option instead of sending. */
  focusInList: boolean
}

const FILLABLE: Record<"type" | "choose" | "check" | "upload", Role[]> = {
  type: ["textbox", "textarea", "combobox"],
  choose: ["select", "combobox"],
  check: ["checkbox", "radio"],
  upload: ["file"],
}
/** The question counts, not only the answer's own words: "Woman" is personal because of what it answers. */
const aboutPrivate = (item: PageElement) => isPrivateField(item) || Boolean(item.group && isPrivateField({ label: item.group }))
const aboutPersonal = (item: PageElement) => isPersonalField(item) || Boolean(item.group && isPersonalField({ label: item.group }))
const CLICKABLE: Role[] = ["button", "link", "option", "checkbox", "radio", "combobox"]

/** Final-sounding buttons, in the languages Naruvi speaks and the common ones it doesn't. */
const SENDS = /^(submit|send|apply|confirm|finish|complete|done|envoyer|soumettre|postuler|candidater|valider|confirmer|terminer|enviar|solicitar|absenden|bewerben|senden|abschicken|invia|candidati|verzenden|solliciteren)\b|إرسال|تقديم|أرسل|قدم/i

/** Whether clicking this sends what the person filled in. */
export function sendsData(item: PageElement, context: Pick<Context, "filled">) {
  return context.filled && (item.submits || ((item.role === "button" || item.role === "option") && SENDS.test(item.label.trim())))
}

const words = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}+]+/gu, " ").trim()

/** Which listed option is meant: the same words, or the only one that starts with or contains them. Never a guess between two. */
export function pickOption(options: string[], wanted: string): number | null {
  const want = words(wanted), all = options.map(words)
  if (!want) return null
  const exact = all.indexOf(want)
  if (exact >= 0) return exact
  for (const test of [(option: string) => option.startsWith(`${want} `), (option: string) => ` ${option} `.includes(` ${want} `)]) {
    const hits = all.flatMap((option, index) => (test(option) ? [index] : []))
    if (hits.length === 1) return hits[0]
    if (hits.length) return null
  }
  return null
}

const SHAPES: Record<string, [RegExp, string]> = {
  date: [/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/, "a date as YYYY-MM-DD"],
  month: [/^\d{4}-(?:0[1-9]|1[0-2])$/, "a month as YYYY-MM"],
  time: [/^(?:[01]\d|2[0-3]):[0-5]\d$/, "a time as HH:MM"],
  "datetime-local": [/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "a date and time as YYYY-MM-DDTHH:MM"],
  email: [/^\S+@\S+\.\S+$/, "an email address"],
}

/** "41k", "41 000 €" and "3 years" as the bare number a number box takes. Null when it isn't one clear number. */
export function plainNumber(text: string): string | null {
  const match = /^[^\d-]*(-?\d(?:[\d\s.,'’]*\d)?)\s*(k)?(?![\p{L}\p{N}])[^\d]*$/iu.exec(text.trim()) ?? /^[^\d-]*(-?\d(?:[\d\s.,'’]*\d)?)()\s*[^\d]*$/u.exec(text.trim())
  if (!match) return null
  let digits = match[1].replace(/[\s'’]/g, "")
  // 41.000 and 41,000 are thousands; 3,5 and 3.5 are not.
  if (/^-?\d{1,3}(?:[.,]\d{3})+$/.test(digits)) digits = digits.replace(/[.,]/g, "")
  digits = digits.replace(",", ".")
  if (!/^-?\d+(?:\.\d+)?$/.test(digits)) return null
  return match[2] ? String(Math.round(Number(digits) * 1000)) : digits
}

/** The text as this box takes it, or what is wrong with it. The limits are read as numbers or dates, never passed on as the page's words. */
export function fitText(item: Pick<PageElement, "kind" | "min" | "max" | "maxLength">, text: string): { text: string } | { problem: string } {
  let value = text
  if (item.kind === "number") {
    const number = plainNumber(text)
    if (number === null) return { problem: "This box takes one plain number, digits only." }
    value = number
    const low = item.min ? Number(item.min) : NaN, high = item.max ? Number(item.max) : NaN
    if (Number(value) < low || Number(value) > high) return { problem: `The number must be ${Number.isFinite(low) ? `at least ${low}` : ""}${Number.isFinite(low) && Number.isFinite(high) ? " and " : ""}${Number.isFinite(high) ? `at most ${high}` : ""}. If the candidate's own answer is outside that, or was about something else, ask them.` }
  }
  const shape = item.kind ? SHAPES[item.kind] : undefined
  if (shape) {
    value = value.trim()
    if (!shape[0].test(value)) return { problem: `This box takes ${shape[1]}.` }
    if (item.kind === "date" || item.kind === "month") {
      if (item.min && shape[0].test(item.min) && value < item.min) return { problem: `It must be ${item.min} or later.` }
      if (item.max && shape[0].test(item.max) && value > item.max) return { problem: `It must be ${item.max} or earlier.` }
    }
  }
  if (item.maxLength && value.length > item.maxLength) return { problem: `Too long: ${value.length} characters, and at most ${item.maxLength} fit. Write a shorter one.` }
  return { text: value }
}

/**
 * A date (YYYY-MM-DD) in the way a plain text box says it wants it: "DD/MM/YYYY", "jj/mm/aaaa", "YYYY-M-D".
 * Null when the text isn't a date or no format is given.
 */
export function dateFor(shown: string, text: string): string | null {
  const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim())
  const format = /(?<![\p{L}])([dj]{1,2}|m{1,2}|y{4}|a{4}|y{2}|a{2})([-/. ])([dj]{1,2}|m{1,2})\2([dj]{1,2}|m{1,2}|y{4}|a{4}|y{2}|a{2})(?![\p{L}])/iu.exec(shown)
  if (!date || !SHAPES.date[0].test(text.trim()) || !format) return null
  const parts = [format[1], format[3], format[4]].map((part) => part.toLowerCase())
  const kinds = parts.map((part) => (/^[dj]/.test(part) ? "day" : part[0] === "m" ? "month" : "year"))
  if (new Set(kinds).size !== 3) return null
  const [, year, month, day] = date
  return parts.map((part, index) => {
    if (kinds[index] === "year") return part.length === 2 ? year.slice(2) : year
    const value = kinds[index] === "day" ? day : month
    return part.length === 1 ? String(Number(value)) : value
  }).join(format[2])
}

/** Whether an answer is worth keeping for other applications: a short fact, not a text written for this job, and never a private or personal one. */
export function worthKeeping(item: PageElement, value: string) {
  const answer = value.trim()
  return item.role !== "textarea" && !item.code && !item.otp && !item.single && item.label !== "(no label)" && item.label.length <= 160 && answer.length > 0 && answer.length <= 200 && !item.secret && !aboutPrivate(item) && !aboutPersonal(item)
}

/** One thing at a time: a second question in the same breath is dropped, and asked on its own later. */
export function oneQuestion(text: string) {
  const end = text.search(/[?؟]/)
  return end >= 3 && /[?؟]/.test(text.slice(end + 1)) ? text.slice(0, end + 1) : text
}

/** A button that would send what is filled in is on the page and can be clicked. */
export const waitingToSend = (view: PageView) => view.elements.some((item) => !item.disabled && sendsData(item, { filled: true }))

const CODE = /\b(?:(?:verification|security|confirmation|authentication|validation|one time|single use|\d+ (?:digit|character)) (?:pass)?code|one time pass(?:word|code)|otp|2fa|code (?:de |d )(?:verification|securite|confirmation|validation|authentification)|code a usage unique|codigo de (?:verificacion|seguridad|confirmacion)|(?:bestatigungs|sicherheits|verifizierungs)code)\b|(?:رمز|كود) (?:ال)?(?:تحقق|تاكيد|امان)/u
const CARD = /\b(?:card number|credit card|debit card|numero de (?:la )?carte|carte bancaire|cvv|cvc)\b/
const REJECTED = /\b(?:incorrect|invalid|wrong|expired|not valid|incorrecte?|invalide|errone|expire|incorrecto|no valido|falsch|ungultig)\b|غير صحيح|غير صالح|منتهي/u

/**
 * The boxes for a one-time code the site sent to the person: one box, or a row of boxes for one character each.
 * Empty when there are none, or when it can't be told. A card's security code is not one.
 */
export function codeBoxes(view: PageView): PageElement[] {
  if (view.elements.some((item) => item.secret && !item.otp || CARD.test(words(item.label)))) return []
  const named = (item: PageElement) => Boolean(item.otp) || CODE.test(words(item.label))
  const about = CODE.test(words(view.text))
  let row: PageElement[] = []
  for (const item of [...view.elements, null]) {
    if (item?.role === "textbox" && item.single && !item.disabled) { row.push(item); continue }
    if (row.length >= 4 && row.length <= 12 && (about || row.some(named))) return row
    row = []
  }
  const boxes = view.elements.filter((item) => item.role === "textbox" && !item.disabled && (named(item) || about && /^(?:enter |your |the |votre )*code$/.test(words(item.label))))
  return boxes.length === 1 ? boxes : []
}

/** The page says the code it was given is no good. */
export const codeRejected = (view: PageView, boxes: PageElement[]) => boxes.some((item) => item.error) || (view.text.match(/[^.!?\n]{0,120}(?:code|رمز|كود)[^.!?\n]{0,120}/giu) ?? []).some((line) => REJECTED.test(words(line)))

/** Boxes for one character each read as the one answer they are. */
export function joinBoxes(rows: { label: string; value: string }[]) {
  const joined: { label: string; value: string }[] = []
  for (let at = 0; at < rows.length;) {
    let end = at
    while (end < rows.length && [...rows[end].value].length === 1 && rows[end].value !== "✓") end += 1
    if (end - at >= 4) { joined.push({ label: rows[at].label, value: rows.slice(at, end).map((row) => row.value).join("") }); at = end }
    else joined.push(rows[at++])
  }
  return joined
}

/** One requested action against the page as last seen. Anything unclear is refused; refusing is always safe. */
export function judge(action: BrowseAction, view: PageView, context: Context): Verdict {
  if (action.do === "ask" && view.elements.some((item) => item.code && (item.id === action.element || CODE.test(words(action.question))))) return { verdict: "refuse", reason: "code" }
  if (action.do === "ask") return { verdict: "ask", question: oneQuestion(action.question) }
  if (action.do === "finished") return { verdict: "finished", summary: action.summary }
  if (action.do === "scroll" || action.do === "wait") return { verdict: "run" }
  if (action.do === "press") return action.key === "Enter" && !context.focusInList ? { verdict: "refuse", reason: "enter_outside_list" } : { verdict: "run" }
  const item = view.elements.find((candidate) => candidate.id === action.element)
  if (!item) return { verdict: "refuse", reason: "unknown_element" }
  if (item.disabled) return { verdict: "refuse", reason: "disabled" }
  if (item.code) return { verdict: "refuse", reason: "code" }
  if (action.do === "click") {
    if (!CLICKABLE.includes(item.role)) return { verdict: "refuse", reason: "wrong_kind" }
    // Clicking an answer is answering: the same questions are left to the person.
    if (["option", "checkbox", "radio", "combobox"].includes(item.role)) {
      if (item.secret || aboutPrivate(item)) return { verdict: "refuse", reason: "secret" }
      if (aboutPersonal(item)) return { verdict: "refuse", reason: "personal" }
    }
    return sendsData(item, context) ? { verdict: "approve" } : { verdict: "run" }
  }
  if (!FILLABLE[action.do].includes(item.role)) return { verdict: "refuse", reason: "wrong_kind" }
  if (item.secret || aboutPrivate(item)) return { verdict: "refuse", reason: "secret" }
  // Health, origin, gender and the like are the person's to answer, or to leave blank.
  if (aboutPersonal(item) && action.do !== "upload") return { verdict: "refuse", reason: "personal" }
  // A closed drop-down may offer something else by now than when it was last seen: the option is looked for when it is open.
  if (action.do === "choose" && (item.role === "select" || item.expanded && item.options?.length && !item.editable) && pickOption(item.options ?? [], action.option) === null) return { verdict: "refuse", reason: "not_an_option" }
  if (action.do === "upload" && !context.files[action.file]) return { verdict: "refuse", reason: "no_file" }
  if (action.do === "type" && item.role !== "combobox") {
    const fit = fitText(item, action.text)
    if ("problem" in fit) return { verdict: "refuse", reason: "does_not_fit", detail: fit.problem }
  }
  return { verdict: "run" }
}

/** What the model is told when something was refused: plain, and never the page's own words. */
export const REFUSED: Record<Refusal, string> = {
  unknown_element: "There is no such element on the page now. Look at the latest page.",
  disabled: "That element is disabled.",
  wrong_kind: "That action doesn't apply to this kind of element.",
  secret: "Naruvi never fills passwords, bank, card or identity numbers. Leave it: the person will fill it if they want to.",
  personal: "Personal questions (health, origin, gender, age, beliefs…) are for the person to answer. Leave it and carry on.",
  not_an_option: "That option is not in the list. Use one of the listed options exactly.",
  no_file: "There is no such document for this application.",
  enter_outside_list: "Enter is only allowed to pick an option in an open list. Click the button you mean instead.",
  does_not_fit: "That doesn't fit this box.",
  code: "The one-time code is between the person and Naruvi: never type it or ask for it. Carry on with the rest of the page.",
}

/** Long text cut for reading says so, or the model takes it for unfinished and writes it again. */
export const shorten = (value: string) => (value.length <= 160 ? JSON.stringify(value) : `${JSON.stringify(value.slice(0, 160))} (complete: ${value.length} characters, only the start is shown)`)

/** The page as the model reads it: numbered elements, then the visible text, both marked as untrusted. */
export function describe(view: PageView, limit = 6000) {
  const lines = view.elements.map((item) => {
    const parts = [`[${item.id}] ${item.role}`, JSON.stringify(item.label.slice(0, 160))]
    if (item.group) parts.push(`question=${JSON.stringify(item.group.slice(0, 160))}`)
    if (item.kind) parts.push(`takes=${item.kind}`)
    if (item.min) parts.push(`min=${JSON.stringify(item.min)}`)
    if (item.max) parts.push(`max=${JSON.stringify(item.max)}`)
    if (item.maxLength) parts.push(`max-characters=${item.maxLength}`)
    if (item.editable) parts.push("search-as-you-type")
    if (item.expanded) parts.push("open")
    if (item.code) parts.push(item.value ? "ONE-TIME-CODE-entered-by-the-person" : "ONE-TIME-CODE-not-for-you")
    else if (item.value) parts.push(`value=${shorten(item.value)}`)
    if (item.checked !== undefined) parts.push(item.checked ? "checked" : "unchecked")
    if (item.options?.length) parts.push(`options=${JSON.stringify(item.options.slice(0, 40))}`)
    if (item.hint) parts.push(`hint=${JSON.stringify(item.hint)}`)
    if (item.error) parts.push(`ERROR=${JSON.stringify(item.error)}`)
    if (item.required) parts.push("required")
    if (item.disabled) parts.push("disabled")
    if (item.submits) parts.push("submits-form")
    if (item.host) parts.push(`to=${item.host}`)
    if (item.secret && !item.code) parts.push("SECRET-not-for-you")
    return parts.join(" ")
  })
  return `URL: ${view.url}\nTITLE: ${JSON.stringify(view.title)}\n${view.captcha ? "A CAPTCHA is showing.\n" : ""}ELEMENTS:\n${lines.join("\n")}\nVISIBLE TEXT:\n${view.text.slice(0, limit)}`
}

export const LIVE_STATES = ["starting", "working", "paused", "you", "approval", "question", "sent", "unclear", "stopped", "failed"] as const
export type LiveState = (typeof LIVE_STATES)[number]
export const LIVE_PROBLEMS = ["captcha", "login", "host", "model", "long", "timeout", "interrupted", "unreachable", "busy", "declined", "none_sent", "stuck", "unsent", "code"] as const
export type LiveProblem = (typeof LIVE_PROBLEMS)[number]
export const isFinal = (state: LiveState) => ["sent", "unclear", "stopped", "failed"].includes(state)

/** One line of what happened, for the person. `text` from the model or the page is shown as theirs, never as Naruvi's own words. */
export type LiveStep = { at: number; by: "naruvi" | "you" | "page" | "system"; kind: string; text: string }

/** CAPTCHA widgets talk to their own servers; they can't read the form they sit in. */
export const CAPTCHA_HOSTS = ["www.google.com", "www.gstatic.com", "www.recaptcha.net", "recaptcha.net", "hcaptcha.com", "js.hcaptcha.com", "api.hcaptcha.com", "newassets.hcaptcha.com", "imgs.hcaptcha.com", "challenges.cloudflare.com"]

/** Address suggestions: the box a page builds with these can't be answered without them. */
export const ADDRESS_HOSTS = ["maps.googleapis.com", "places.googleapis.com", "maps.gstatic.com", "api-adresse.data.gouv.fr", "data.geopf.fr"]
/** Visitor statistics and error reports. They stay blocked, and nobody needs to be asked about them. */
const TRACKERS = /(?:^|\.)(?:google-analytics\.com|analytics\.google\.com|googletagmanager\.com|doubleclick\.net|googleadservices\.com|googlesyndication\.com|segment\.(?:io|com)|sentry\.io|sentry-cdn\.com|ads\.linkedin\.com|licdn\.com|facebook\.(?:com|net)|hotjar\.(?:com|io)|clarity\.ms|bat\.bing\.com|mixpanel\.com|amplitude\.com|fullstory\.com|datadoghq(?:-browser-agent)?\.(?:com|eu)|newrelic\.com|nr-data\.net|bugsnag\.com|matomo\.cloud|analytics\.tiktok\.com|ads-twitter\.com)$/
export const isTracker = (host: string) => TRACKERS.test(host.replace(/:\d+$/, "").toLowerCase())

const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov", "edu", "ne", "or", "gob", "gouv"])
/** Where anyone can have a subdomain: there, a host is only trusted as itself. */
const SHARED_HOSTING = /(?:^|\.)(?:github\.io|gitlab\.io|herokuapp\.com|vercel\.app|netlify\.app|pages\.dev|workers\.dev|web\.app|firebaseapp\.com|appspot\.com|azurewebsites\.net|cloudfront\.net|amazonaws\.com|blogspot\.com|wordpress\.com|wixsite\.com|myshopify\.com|notion\.site|webflow\.io|framer\.(?:app|website)|glitch\.me|onrender\.com|fly\.dev|ngrok(?:-free)?\.(?:io|app)|repl\.co|carrd\.co|squarespace\.com|weebly\.com|sharepoint\.com|googleusercontent\.com|storage\.googleapis\.com|surge\.sh|neocities\.org)$/

/** The site a host belongs to (example.co.uk for jobs.example.co.uk), close enough to keep a company's own subdomains together. */
export function siteOf(host: string) {
  const name = host.replace(/:\d+$/, "").toLowerCase()
  if (/^[\d.]+$/.test(name) || !name.includes(".") || SHARED_HOSTING.test(name)) return name
  const labels = name.split(".")
  const keep = labels.length >= 3 && labels.at(-1)!.length === 2 && SECOND_LEVEL.has(labels.at(-2)!) ? 3 : 2
  return labels.slice(-keep).join(".")
}

/** Names many unrelated companies share. */
const COMMON_NAMES = new Set(["jobs", "careers", "career", "apply", "work", "recruiting", "recruitment", "hiring", "talent", "emploi", "static", "assets", "cloud", "data", "google", "amazon"])
/** The same company under another ending: example.io next to example.com, where its form often gets its data. */
export function sameCompany(host: string, page: string) {
  const [a, b] = [siteOf(host), siteOf(page)]
  if (a === b) return true
  if (!a.includes(".") || !b.includes(".") || /^[\d.]+$/.test(a) || SHARED_HOSTING.test(a) || SHARED_HOSTING.test(b)) return false
  const name = a.split(".")[0]
  return name.length >= 5 && name === b.split(".")[0] && !COMMON_NAMES.has(name)
}
