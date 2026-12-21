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
})
export type PageView = z.infer<typeof pageView>

const element = z.number().int().min(1).max(999)
export const browseAction = z.discriminatedUnion("do", [
  z.object({ do: z.literal("type"), element, text: z.string().max(5000) }),
  z.object({ do: z.literal("choose"), element, option: z.string().max(300) }),
  z.object({ do: z.literal("check"), element, checked: z.boolean() }),
  z.object({ do: z.literal("click"), element }),
  z.object({ do: z.literal("upload"), element, file: z.enum(["cv", "letter"]) }),
  z.object({ do: z.literal("press"), key: z.enum(["Tab", "Escape", "ArrowDown", "ArrowUp", "Enter"]) }),
  z.object({ do: z.literal("scroll"), direction: z.enum(["down", "up"]) }),
  z.object({ do: z.literal("wait") }),
  z.object({ do: z.literal("ask"), question: z.string().min(3).max(400) }),
  z.object({ do: z.literal("finished"), summary: z.string().max(400) }),
])
export type BrowseAction = z.infer<typeof browseAction>
export const browseReply = z.object({ note: z.string().max(300).default(""), actions: z.array(browseAction).min(1).max(8) })
export type BrowseReply = z.infer<typeof browseReply>

export type Refusal = "unknown_element" | "disabled" | "wrong_kind" | "secret" | "personal" | "not_an_option" | "no_file" | "enter_outside_list"
export type Verdict =
  | { verdict: "run" }
  /** Sends what is on the page: only after the person has seen it and said yes. */
  | { verdict: "approve" }
  | { verdict: "refuse"; reason: Refusal }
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
  choose: ["select"],
  check: ["checkbox", "radio"],
  upload: ["file"],
}
const CLICKABLE: Role[] = ["button", "link", "option", "checkbox", "radio", "combobox"]

/** Final-sounding buttons, in the languages Naruvi speaks and the common ones it doesn't. */
const SENDS = /^(submit|send|apply|confirm|finish|complete|done|envoyer|soumettre|postuler|candidater|valider|confirmer|terminer|enviar|solicitar|absenden|bewerben|senden|abschicken|invia|candidati|verzenden|solliciteren)\b|إرسال|تقديم|أرسل|قدم/i

/** Whether clicking this sends what the person filled in. */
export function sendsData(item: PageElement, context: Pick<Context, "filled">) {
  return context.filled && (item.submits || (item.role === "button" && SENDS.test(item.label.trim())))
}

/** One requested action against the page as last seen. Anything unclear is refused; refusing is always safe. */
export function judge(action: BrowseAction, view: PageView, context: Context): Verdict {
  if (action.do === "ask") return { verdict: "ask", question: action.question }
  if (action.do === "finished") return { verdict: "finished", summary: action.summary }
  if (action.do === "scroll" || action.do === "wait") return { verdict: "run" }
  if (action.do === "press") return action.key === "Enter" && !context.focusInList ? { verdict: "refuse", reason: "enter_outside_list" } : { verdict: "run" }
  const item = view.elements.find((candidate) => candidate.id === action.element)
  if (!item) return { verdict: "refuse", reason: "unknown_element" }
  if (item.disabled) return { verdict: "refuse", reason: "disabled" }
  if (action.do === "click") {
    if (!CLICKABLE.includes(item.role)) return { verdict: "refuse", reason: "wrong_kind" }
    return sendsData(item, context) ? { verdict: "approve" } : { verdict: "run" }
  }
  if (!FILLABLE[action.do].includes(item.role)) return { verdict: "refuse", reason: "wrong_kind" }
  if (item.secret || isPrivateField(item)) return { verdict: "refuse", reason: "secret" }
  // Health, origin, gender and the like are the person's to answer, or to leave blank.
  if (isPersonalField(item) && action.do !== "upload") return { verdict: "refuse", reason: "personal" }
  if (action.do === "choose" && !(item.options ?? []).includes(action.option)) return { verdict: "refuse", reason: "not_an_option" }
  if (action.do === "upload" && !context.files[action.file]) return { verdict: "refuse", reason: "no_file" }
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
}

/** The page as the model reads it: numbered elements, then the visible text, both marked as untrusted. */
export function describe(view: PageView, limit = 6000) {
  const lines = view.elements.map((item) => {
    const parts = [`[${item.id}] ${item.role}`, JSON.stringify(item.label.slice(0, 160))]
    if (item.value) parts.push(`value=${JSON.stringify(item.value.slice(0, 120))}`)
    if (item.checked !== undefined) parts.push(item.checked ? "checked" : "unchecked")
    if (item.options?.length) parts.push(`options=${JSON.stringify(item.options.slice(0, 40))}`)
    if (item.required) parts.push("required")
    if (item.disabled) parts.push("disabled")
    if (item.submits) parts.push("submits-form")
    if (item.host) parts.push(`to=${item.host}`)
    if (item.secret) parts.push("SECRET-not-for-you")
    return parts.join(" ")
  })
  return `URL: ${view.url}\nTITLE: ${JSON.stringify(view.title)}\n${view.captcha ? "A CAPTCHA is showing.\n" : ""}ELEMENTS:\n${lines.join("\n")}\nVISIBLE TEXT:\n${view.text.slice(0, limit)}`
}

export const LIVE_STATES = ["starting", "working", "paused", "you", "approval", "question", "sent", "unclear", "stopped", "failed"] as const
export type LiveState = (typeof LIVE_STATES)[number]
export const LIVE_PROBLEMS = ["captcha", "login", "host", "model", "long", "timeout", "interrupted", "unreachable", "busy", "declined", "none_sent", "stuck"] as const
export type LiveProblem = (typeof LIVE_PROBLEMS)[number]
export const isFinal = (state: LiveState) => ["sent", "unclear", "stopped", "failed"].includes(state)

/** One line of what happened, for the person. `text` from the model or the page is shown as theirs, never as Naruvi's own words. */
export type LiveStep = { at: number; by: "naruvi" | "you" | "page" | "system"; kind: string; text: string }

/** CAPTCHA widgets talk to their own servers; they can't read the form they sit in. */
export const CAPTCHA_HOSTS = ["www.google.com", "www.gstatic.com", "www.recaptcha.net", "recaptcha.net", "hcaptcha.com", "js.hcaptcha.com", "api.hcaptcha.com", "newassets.hcaptcha.com", "imgs.hcaptcha.com", "challenges.cloudflare.com"]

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
