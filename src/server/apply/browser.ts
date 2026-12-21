import "server-only"
import type { Browser, CDPSession, Page } from "playwright"
import { launchGuarded, openGuard, type Guard } from "@/server/browser/guard"
import { resolvePublicAddress } from "@/server/assets/public-url"
import { applyLink, blockers, destinations, fieldShape, formAddress, isPrivateField, isStepLabel, readForm, type Answers, type ApplyProblem, type FormField, type ReadForm } from "@/lib/apply"
import { READ_FORM, READ_RESULT, READ_VALUES } from "./page-script"

const LIMIT_MS = 75_000
export type Resolver = (url: URL) => Promise<{ address: string; port?: number }>
export type Dependencies = { resolve?: Resolver; /** Local test pages have no certificate. */ allowHttp?: boolean }
export type FormReading = { url: string; form: ReadForm; hosts: string[]; problem: ApplyProblem | null }
export type Upload = { name: string; mimeType: string; buffer: Buffer }
/** Exactly what was approved: nothing outside it is typed, attached or contacted. */
export type SendPlan = { url: string; hosts: string[]; submit: string; fields: FormField[]; answers: Answers; files: Partial<Record<"cv" | "letter", Upload>> }
export type SendResult = { outcome: "sent" | "not_sent" | "unclear"; problem: ApplyProblem | null; /** Hosts the page wanted and didn't get. */ refused: string[]; screenshot: Buffer | null }

export class ApplyBusyError extends Error {}
let busy = false

type Session = { page: Page; guard: Guard; evaluate: <T>(script: string) => Promise<T>; writes: () => number; fill: (hosts: string[]) => void }

async function withPage<T>(deps: Dependencies, work: (session: Session) => Promise<T>): Promise<T> {
  if (busy) throw new ApplyBusyError("Another application form is open.")
  busy = true
  let guard: Guard | null = null
  let browser: Browser | null = null
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    guard = await openGuard(async (url) => {
      if (url.protocol !== "https:" && !deps.allowHttp) throw new Error("Only https is used for applications.")
      return (deps.resolve ?? resolvePublicAddress)(url)
    })
    browser = await launchGuarded(guard.url)
    timer = setTimeout(() => { void browser?.close().catch(() => {}) }, LIMIT_MS)
    const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false, locale: "en-US", permissions: [] })
    let approved: Set<string> | null = null
    let writes = 0
    const refused = guard.refused
    await context.routeWebSocket("**/*", (socket) => socket.close())
    await context.route("**/*", async (route) => {
      const request = route.request()
      const url = new URL(request.url())
      const reading = request.method() === "GET" || request.method() === "HEAD"
      // Reading: nothing may be sent anywhere. Filling: only the approved hosts exist.
      const allowed = approved ? approved.has(url.host) : reading
      if (approved && !allowed) refused.add(url.host)
      if (!allowed || request.resourceType() === "media") return void await route.abort().catch(() => {})
      // A form can also be sent by opening an address, so that counts as something leaving.
      if (!reading || (approved && request.isNavigationRequest())) writes += 1
      await route.continue().catch(() => {})
    })
    const page = await context.newPage()
    page.on("dialog", (dialog) => { void dialog.dismiss().catch(() => {}) })
    context.on("page", (opened) => { if (opened !== page) void opened.close().catch(() => {}) })
    const cdp = await context.newCDPSession(page)
    return await work({
      page, guard,
      evaluate: (script) => evaluateApart(cdp, script),
      writes: () => writes,
      fill: (hosts) => { approved = new Set(hosts); guard!.lock(hosts) },
    })
  } finally {
    clearTimeout(timer)
    await browser?.close().catch(() => {})
    await guard?.close()
    busy = false
  }
}

/** Runs our own script beside the page's, with untouched built-ins. */
async function evaluateApart<T>(cdp: CDPSession, expression: string): Promise<T> {
  const { frameTree } = await cdp.send("Page.getFrameTree")
  const { executionContextId } = await cdp.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "naruvi" })
  const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", { expression, contextId: executionContextId, returnByValue: true, timeout: 5_000 })
  if (exceptionDetails) throw new Error("The form could not be read.")
  return result.value as T
}

async function read({ page, evaluate }: Session, url: string): Promise<ReadForm> {
  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 })
  if (!response || response.status() >= 400) throw new Error(`The page answered ${response?.status() ?? "nothing"}.`)
  // Forms drawn by scripts arrive late: read until two readings agree.
  let previous = ""
  let form = readForm.parse(await evaluate(READ_FORM))
  for (let turn = 0; turn < 16; turn += 1) {
    const now = JSON.stringify(form.fields)
    if (form.fields.length && now === previous) break
    previous = now
    await page.waitForTimeout(500)
    form = readForm.parse(await evaluate(READ_FORM))
  }
  return form
}

/** Opens the posting's form without sending anything, and says what it asks for. */
export async function openForm(posting: string, deps: Dependencies = {}): Promise<FormReading> {
  return withPage(deps, async (session) => {
    let form = await read(session, formAddress(posting))
    const onward = form.fields.length ? null : applyLink(session.page.url(), form.links)
    if (onward) form = await read(session, formAddress(onward))
    const url = session.page.url().split("#")[0]
    return { url, form, hosts: destinations(url, form), problem: problemWith(form) }
  })
}

function problemWith(form: ReadForm): ApplyProblem | null {
  if (form.password) return "login"
  if (!form.fields.length || !form.submit) return "no_form"
  if (form.captcha) return "captcha"
  if (isStepLabel(form.submit)) return "several_steps"
  if (form.fields.some((field) => field.required && isPrivateField(field))) return "private_field"
  if (form.fields.some((field) => field.required && field.kind === "unsupported")) return "unsupported_field"
  return null
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
/** Uploads often rename their own field, so files are compared by place and kind only. */
const comparable = (fields: FormField[]) => fieldShape(fields).map((field) => (field.kind === "file" ? { ref: field.ref, kind: field.kind, label: "", required: false, options: [] } : field))
const digits = (value: string) => value.replace(/\D+/g, "")

/** Fills and sends the approved form once. Any difference from what was approved stops it before sending. */
export async function sendForm(plan: SendPlan, deps: Dependencies = {}): Promise<SendResult> {
  return withPage(deps, async (session) => {
    const { page, guard, evaluate } = session
    const stop = async (problem: ApplyProblem, outcome: SendResult["outcome"] = "not_sent"): Promise<SendResult> => ({ outcome, problem, refused: [...guard.refused].slice(0, 10), screenshot: await page.screenshot({ type: "png", timeout: 5_000 }).catch(() => null) })
    if (blockers(plan.fields, plan.answers).length) return stop("invalid")
    const form = await read(session, plan.url)
    const problem = problemWith(form)
    if (problem) return stop(problem)
    const hosts = destinations(page.url().split("#")[0], form)
    if (page.url().split("#")[0] !== plan.url || !same([...hosts].sort(), [...plan.hosts].sort()) || form.submit !== plan.submit || !same(fieldShape(form.fields), fieldShape(plan.fields))) return stop("changed")

    // From here the page holds personal details, so nothing but the approved hosts exists for it.
    session.fill(plan.hosts)
    for (const field of plan.fields) {
      const value = plan.answers[field.ref]?.value
      if (value === null || value === undefined || value === "" || value === false) continue
      const target = page.locator(`[data-naruvi-ref="${field.ref}"]`)
      if (field.kind === "file") {
        const file = plan.files[value as "cv" | "letter"]
        if (!file) return stop("invalid")
        await target.setInputFiles(file, { timeout: 5_000 })
      } else if (field.kind === "checkbox") await target.setChecked(true, { force: true, timeout: 5_000 })
      else if (field.kind === "radio" || field.kind === "checkboxes") {
        for (const choice of Array.isArray(value) ? value : [value]) await page.locator(`[data-naruvi-ref="${field.ref}-${field.options.indexOf(String(choice))}"]`).setChecked(true, { force: true, timeout: 5_000 })
      } else if (field.kind === "select") await target.selectOption({ label: String(value) }, { timeout: 5_000 })
      else await target.fill(String(value), { timeout: 5_000 })
    }
    await page.waitForTimeout(400)

    // Read it all back. Values were typed by us, but the page may have changed them or asked for more.
    const values = await evaluate<Record<string, string | boolean>>(READ_VALUES)
    for (const field of plan.fields) {
      const value = plan.answers[field.ref]?.value ?? null
      if (field.kind === "radio" || field.kind === "checkboxes") {
        const chosen = new Set((Array.isArray(value) ? value : [value]).map(String))
        if (field.options.some((option, index) => Boolean(values[`${field.ref}-${index}`]) !== chosen.has(option))) return stop("changed")
      } else if (field.kind === "file") continue
      else if (field.kind === "checkbox") { if (Boolean(values[field.ref]) !== (value === true)) return stop("changed") }
      else if (value) {
        const now = String(values[field.ref] ?? "").replace(/\s+/g, " ").trim(), wanted = String(value).replace(/\s+/g, " ").trim()
        if (now !== wanted && !(field.kind === "tel" && digits(wanted).endsWith(digits(now).slice(-8)) && digits(now).length >= 6)) return stop("changed")
      }
    }
    const after = readForm.parse(await evaluate(READ_FORM))
    const captcha = await evaluate<{ captcha: boolean }>(READ_RESULT)
    if (after.captcha || captcha.captcha) return stop("captcha")
    if (after.password) return stop("login")
    if (after.submit !== plan.submit || !same(comparable(after.fields), comparable(plan.fields)) || !same(destinations(plan.url, after).sort(), [...plan.hosts].sort())) return stop("changed")

    const before = session.writes()
    await page.locator("[data-naruvi-submit]").click({ timeout: 5_000 })
    return outcomeOf(session, before, stop)
  })
}

export const CONFIRMED = /thank(?:s| you) for (?:applying|your application|your interest|submitting)|application (?:has been |was |is )?(?:successfully )?(?:received|submitted|sent)|we(?:'|’)?(?: ha)?ve received your application|successfully (?:submitted|applied)|candidature (?:a (?:bien )?été |est |bien )?(?:envoyée|reçue|transmise|enregistrée)|merci (?:pour|de) (?:votre|ta) candidature|bewerbung (?:ist |wurde )?(?:erfolgreich )?(?:eingegangen|gesendet|übermittelt)|hemos recibido tu (?:solicitud|candidatura)|تم (?:إرسال|استلام) طلبك/i

/** Only said to be sent when something left and the page confirms it. Anything in between is for the person to check. */
async function outcomeOf({ page, evaluate, writes, guard }: Session, before: number, stop: (problem: ApplyProblem, outcome?: SendResult["outcome"]) => Promise<SendResult>): Promise<SendResult> {
  let last = { text: "", form: true, invalid: 0, captcha: false }
  for (let turn = 0; turn < 30; turn += 1) {
    await page.waitForTimeout(500)
    last = await evaluate<typeof last>(READ_RESULT).catch(() => last) // between two pages there is nothing to read
    const sent = writes() > before
    if (sent && CONFIRMED.test(last.text)) return { ...(await stop("invalid", "sent")), problem: null }
    if (last.captcha) return stop("captcha", sent ? "unclear" : "not_sent")
    if (!sent && last.form && turn >= 5) return stop(guard.refused.size ? "host" : "invalid")
  }
  return stop(guard.refused.size ? "host" : "invalid", writes() > before ? "unclear" : "not_sent")
}
