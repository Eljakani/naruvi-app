import "server-only"
import type { Browser, BrowserContext, CDPSession, FileChooser, Page, Request } from "playwright"
import { ACTIONS_PER_TURN, ADDRESS_HOSTS, CAPTCHA_HOSTS, REFUSED, browseReply, codeBoxes, codeRejected, dateFor, describe, fitText, isFinal, isTracker, joinBoxes, judge, pageView, pickOption, sameCompany, shorten, siteOf, waitingToSend, worthKeeping, type BrowseAction, type BrowseReply, type LiveProblem, type LiveState, type LiveStep, type PageView } from "@/lib/browse"
import { resolvePublicAddress } from "@/server/assets/public-url"
import { launchGuarded, openGuard, type Guard } from "@/server/browser/guard"
import { CONFIRMED, type Resolver, type Upload } from "./browser"
import { FILLED, FOCUS_IN_LIST, SNAPSHOT, check, openOptions, pickedOption } from "./live-script"

/**
 * A live application: a guarded browser that Naruvi works and the person watches,
 * can take over, and must approve before anything they filled in is sent.
 *
 * The model is assumed to be steerable by the page. What keeps the person safe
 * is not the model but this file and src/lib/browse.ts: the model only names
 * actions on numbered elements; code checks every one, refuses secrets and
 * personal questions, keeps the browser on the employer's site once anything is
 * filled in, and stops before every click that would send it.
 */

export const VIEWPORT = { width: 1280, height: 860 }
/** About 30 pictures a second at most. */
const FRAME_MS = 33
/** How long the preview's cursor gets to reach an element before Naruvi acts on it. Only when someone is watching. */
const GLIDE_MS = 380
/** A breath after each step, so a watching person can follow and the page can react. */
const BREATH_MS = 350
/** The longest a page gets to finish loading before it is read as it is. */
const SETTLE_MS = 10_000
/** A request older than this is a page keeping a line open, not one still loading. */
const STALE_MS = 6_000
const SESSION_MS = 30 * 60_000
const WAIT_FOR_PERSON_MS = 15 * 60_000
const TURNS = 40
/** A finished session stays readable this long, so the screen can show how it ended. */
const KEEP_MS = 10 * 60_000

export type Decide = (input: { page: string; history: string[]; said: string[] }) => Promise<{ reply: BrowseReply; tokens: number }>
export type LiveOptions = {
  id: string
  url: string
  decide: Decide
  files: Partial<Record<"cv" | "letter", Upload>>
  /** Saves the session as it changes; called often, never awaited in between. */
  save?: (snapshot: LiveSnapshot) => Promise<void>
  /** Called once when the page confirms the application was received. */
  onSent?: (host: string) => Promise<void>
  /** An answer of the person's that a field took, to use again in other applications. */
  onAnswer?: (question: string, answer: string) => Promise<void>
  resolve?: Resolver
  allowHttp?: boolean
  /** The language the browser asks sites for. */
  locale?: string
}
export type Frame = { data: string; width: number; height: number }
/** Where Naruvi is about to act, as fractions of the page's view. */
export type Cursor = { x: number; y: number; width: number; height: number }
export type LiveInput =
  | { kind: "move" | "up"; x: number; y: number }
  | { kind: "down"; x: number; y: number; clicks?: number }
  | { kind: "click"; x: number; y: number }
  | { kind: "wheel"; dy: number; x?: number; y?: number }
  | { kind: "key"; key: string }
  | { kind: "text"; text: string }
export type Approval = { id: number; element: number; label: string; rows: { label: string; value: string }[] }
export type CodeError = "wrong" | "length" | "failed"
export type LiveSnapshot = {
  id: string; state: LiveState; problem: LiveProblem | null; url: string; hosts: string[]; refused: string[]; locked: boolean
  steps: LiveStep[]; approval: Approval | null; question: string | null
  /** Answers to pick from, when the question has a few. */
  choices: string[]; choosingFile: boolean; approvals: number;
  /** A one-time code the page waits for: how many characters its boxes take, when that is known, and what went wrong with the last one. */
  code: { length: number | null; error: CodeError | null } | null; tokens: number; turns: number
}
type Listener = (event: { type: "state"; snapshot: LiveSnapshot } | { type: "frame"; frame: Frame } | { type: "cursor"; cursor: Cursor | null }) => void

const sessions: Map<string, LiveSession> = ((globalThis as { __naruviLive?: Map<string, LiveSession> }).__naruviLive ??= new Map())
export const liveSession = (id: string) => sessions.get(id) ?? null
export const activeSession = () => [...sessions.values()].find((session) => !isFinal(session.state)) ?? null
/** What `check` in live-script.ts reports about an element just before it is used. */
type Checked = { role: string; type: string; autocomplete: string; placeholder: string; value: string; error: string; checked: boolean; expanded: boolean; frame?: string; box: { x: number; y: number; width: number; height: number } }
export class LiveBusyError extends Error {}

export class LiveSession {
  state: LiveState = "starting"
  problem: LiveProblem | null = null
  private steps: LiveStep[] = []
  private listeners = new Set<Listener>()
  private guard: Guard | null = null
  private browser: Browser | null = null
  private context: BrowserContext | null = null
  private page: Page | null = null
  private cdp: CDPSession | null = null
  private frame: Frame | null = null
  private view: PageView | null = null
  private history: string[] = []
  private said: string[] = []
  private hosts = new Set<string>()
  private site = ""
  private locked = false
  private filled = false
  private writes = 0
  private turns = 0
  private budget = TURNS
  private tokens = 0
  private approvals = 0
  private approval: Approval | null = null
  private asks = 0
  private cursor: Cursor | null = null
  private inputs: Promise<void> = Promise.resolve()
  private held = false
  private navigations = 0
  private inFlight = new Map<unknown, number>()
  private lastTraffic = 0
  /** Since when a new tab is on its way: it is only announced once its site has answered. */
  private opening = 0
  /** Empty after "not yet": the screen asks what should change. */
  private question: string | null = null
  private choices: string[] = []
  private askedAbout = ""
  /** Fields the person was asked about, and whether they want their latest answer kept. */
  private askedFields = new Set<string>()
  private remember = false
  /** Lists seen once in a drop-down that hides them again, by its label. */
  private lists = new Map<string, string[]>()
  /** The same steps on the same page, counted: three times is going in circles. */
  private repeats = new Map<string, number>()
  private nudges = 0
  /** Turns in a row in which nothing could be done. */
  private fruitless = 0
  private did = false
  /** What was left to the person, said once each. */
  private left = new Set<string>()
  private code: LiveSnapshot["code"] = null
  /** The person gave a code, after this many approvals. */
  private codeGiven: number | null = null
  /** They went on without one: not asked again until something was clicked. */
  private codeSkipped = false
  private codeBack = false
  private chooser: FileChooser | null = null
  /** The page the person handed back on: a solved CAPTCHA or a sign-in box still showing there is theirs, not a new problem. */
  private handedBackOn = ""
  private unreadable = 0
  private idle = 0
  /** Hosts the page itself asked for; Chromium's own background requests are not the page's doing. */
  private asked = new Set<string>()
  private decision: ((approved: boolean) => void) | null = null
  private timers: ReturnType<typeof setTimeout>[] = []
  private saving: Promise<void> = Promise.resolve()
  private url: string

  constructor(private options: LiveOptions) {
    this.url = options.url
  }

  /** Opens the browser and starts working in the background. One live session at a time. */
  static async start(options: LiveOptions) {
    if (activeSession()) throw new LiveBusyError("Another live application is running.")
    const session = new LiveSession(options)
    sessions.set(options.id, session)
    try {
      await session.open()
    } catch (error) {
      await session.end("failed", "unreachable")
      throw error
    }
    void session.run()
    return session
  }

  snapshot(): LiveSnapshot {
    return {
      id: this.options.id, state: this.state, problem: this.problem, url: this.url, hosts: [...this.hosts], refused: [...(this.guard?.refused ?? [])].filter((host) => this.asked.has(host) && !this.permitted(host) && !isTracker(host)).slice(0, 12),
      locked: this.locked, steps: this.steps.slice(-80), approval: this.approval, question: this.question, choices: this.choices, choosingFile: Boolean(this.chooser), code: this.code, approvals: this.approvals, tokens: this.tokens, turns: this.turns,
    }
  }

  subscribe(listener: Listener) {
    this.listeners.add(listener)
    listener({ type: "state", snapshot: this.snapshot() })
    if (this.frame) listener({ type: "frame", frame: this.frame })
    listener({ type: "cursor", cursor: this.cursor })
    return () => { this.listeners.delete(listener) }
  }

  // ---------- what the person can do ----------

  pause() { if (this.state === "working") this.set("paused") }
  /** The person drives: the agent waits, and their clicks and keys reach the page. */
  takeOver() { if (["working", "paused", "question", "approval"].includes(this.state)) { this.settleApproval(false); this.point(null); this.set("you") } }
  /** Back to Naruvi, which reads the page again first. */
  resume() {
    if (!["paused", "you", "question"].includes(this.state)) return
    if (this.code) { this.code = null; this.codeBack = true }
    if (this.problem === "long") this.budget = this.turns + 20
    if (this.state === "you") this.history.push("The person used the page themselves. Read it again before doing anything.")
    if (this.state === "question") this.history.push(this.question ? `The person skipped your question ${JSON.stringify(this.question)}: leave that part empty and don't ask again.` : "The person didn't say what to change. Don't send unless they ask.")
    if (this.state === "you") this.handedBackOn = this.page?.url() ?? ""
    this.question = null
    this.problem = null
    this.repeats.clear()
    this.nudges = 0
    void this.release()
    this.set("working")
  }
  answer(text: string, remember = true) {
    if (this.state !== "question") return
    this.remember = remember
    if (this.question && this.askedAbout) this.askedFields.add(this.askedAbout)
    const answer = JSON.stringify(text.slice(0, 2000))
    if (this.question) this.said.push(`You asked${this.askedAbout ? ` for the field ${JSON.stringify(this.askedAbout)}` : ""}: ${JSON.stringify(this.question)}. The person answered: ${answer}`)
    else {
      this.said.push(`The person held back the send button and said: ${answer}`)
      this.history.push("Do what the person said about the page, then click the send button again: they will be shown the page once more.")
    }
    this.repeats.clear()
    this.step("you", "answer", text.slice(0, 2000))
    this.question = null
    this.set("working")
  }
  /**
   * The one-time code the site sent to the person. Naruvi puts it in the page's boxes and nowhere else:
   * the model, the log and the saved answers never get it.
   */
  enterCode(text: string) {
    this.inputs = this.inputs.then(() => this.fillCode(text).catch(() => this.codeFailed("failed")))
    return this.inputs
  }
  private codeFailed(error: CodeError) {
    if (this.state !== "you" || !this.code) return
    this.code = { ...this.code, error }
    this.emitState()
  }
  private async fillCode(text: string) {
    const page = this.page
    if (this.state !== "you" || !this.code || !page) return
    const read = async () => { const view = pageView.safeParse(await this.evaluate(SNAPSHOT).catch(() => null)); return view.success ? codeBoxes(view.data) : null }
    const boxes = await read()
    if (!boxes?.length) return this.resume()
    const split = boxes.length > 1
    // Codes are often shown in groups: 123-456 is six characters in six boxes.
    const code = text.replace(split ? /[\s\p{Pd}]/gu : /\s/g, "")
    if (!code || split && [...code].length !== boxes.length || !split && boxes[0].maxLength && code.length > boxes[0].maxLength) return this.codeFailed("length")
    if (!this.locked) this.lock()
    this.filled = true
    const at = (box: PageView["elements"][number]) => page.locator(`[data-naruvi-el="${box.id}"]`)
    const url = page.url(), navigations = this.navigations
    const holds = async () => {
      // Many pages check the code by themselves once the last character is in, and move on.
      await this.breathe(200)
      if (this.navigations > navigations || page.url() !== url) return true
      const now = await read()
      return now !== null && (!now.length || now.map((box) => box.value).join("").toLowerCase() === code.toLowerCase())
    }
    const clear = async () => { for (const box of (await read()) ?? []) if (box.value) await at(box).fill("", { timeout: 2_000 }) }
    await clear()
    let done = false
    if (split) {
      // Box by box, whether or not the page moves to the next one by itself.
      const letters = [...code]
      for (const [index, box] of boxes.entries()) { await at(box).focus({ timeout: 2_000 }); await page.keyboard.type(letters[index]) }
      done = await holds()
      if (!done) { await clear(); const first = (await read())?.[0]; if (first) { await at(first).click({ timeout: 2_000 }); await page.keyboard.type(code, { delay: 60 }); done = await holds() } }
    } else { await at(boxes[0]).focus({ timeout: 2_000 }); await page.keyboard.type(code, { delay: 20 }); done = await holds() }
    if (this.state !== "you") return
    if (!done) return this.codeFailed("failed")
    this.code = null
    this.codeGiven = this.approvals
    this.codeBack = false
    this.problem = null
    this.repeats.clear()
    this.nudges = 0
    this.step("you", "code", "")
    this.history.push("The person entered the one-time code. Go on: if the page still has a button that sends or verifies, click it.")
    this.set("working")
  }
  /** Whether the page waits for a one-time code only the person has. Never the model's business. */
  private codeWanted(view: PageView) {
    const boxes = codeBoxes(view)
    for (const box of boxes) box.code = true
    if (!boxes.length) { this.codeGiven = null; this.codeBack = false; return false }
    const empty = boxes.some((box) => !box.value)
    if (this.codeBack) {
      this.codeBack = false
      if (!empty) this.codeGiven = this.approvals
      else {
        this.codeSkipped = true
        this.history.push("The person has no one-time code yet. If the page has a button that sends one, click it. Otherwise carry on with the rest.")
      }
    }
    const wrong = this.codeGiven !== null && (empty || this.approvals > this.codeGiven && codeRejected(view, boxes))
    if (!wrong && (!empty || this.codeSkipped)) return false
    this.codeGiven = null
    this.code = { length: boxes.length > 1 ? boxes.length : null, error: wrong ? "wrong" : null }
    return true
  }
  /** `id` is the approval the person was looking at: a late second click can't approve the next page. */
  decide(approved: boolean, id: number) { if (this.state === "approval" && this.approval?.id === id) this.settleApproval(approved) }
  allowHost(host: string) {
    if (!/^[a-z0-9.-]+(?::\d+)?$/i.test(host) || host.length > 255) return
    this.hosts.add(host.toLowerCase())
    this.guard?.refused.delete(host)
    if (this.locked) this.lock()
    this.step("you", "allowed", host)
    this.emitState()
  }
  stop() { void this.end(this.approvals ? "unclear" : "stopped", this.approvals ? null : "none_sent") }

  /** The person's pointer and keys, always in the order they were made, even across requests. */
  input(...events: LiveInput[]) {
    this.inputs = this.inputs.then(async () => { for (const event of events) await this.play(event).catch(() => {}) })
    return this.inputs
  }

  private async play(event: LiveInput) {
    const page = this.page
    if (this.state !== "you" || !page) return
    const at = (point: { x: number; y: number }) => [Math.round(point.x * VIEWPORT.width), Math.round(point.y * VIEWPORT.height)] as const
    switch (event.kind) {
      case "move": return page.mouse.move(...at(event))
      case "down": await page.mouse.move(...at(event)); this.held = true; return page.mouse.down({ clickCount: event.clicks ?? 1 })
      case "up": await page.mouse.move(...at(event)); return this.release()
      case "click": return page.mouse.click(...at(event))
      case "wheel":
        if (event.x !== undefined && event.y !== undefined) await page.mouse.move(...at({ x: event.x, y: event.y }))
        return page.mouse.wheel(0, Math.max(-2000, Math.min(2000, event.dy)))
      case "key": if (event.key.length === 1) this.filled = true; return page.keyboard.press(event.key)
      case "text":
        this.filled = true
        // Typing is real key presses, which tick a focused box and open suggestion lists; a paste goes in as one piece.
        return event.text.length <= 64 && !/[\r\n\t]/.test(event.text) ? page.keyboard.type(event.text) : page.keyboard.insertText(event.text.slice(0, 5000))
    }
  }
  /** Lets go of the mouse button, so a drag never outlives the person's turn. */
  private async release() {
    if (!this.held) return
    this.held = false
    await this.page?.mouse.up().catch(() => {})
  }
  /** A file input the person clicked: Naruvi attaches one of the application's documents, never a file from this server. */
  async attach(file: "cv" | "letter" | null) {
    const chooser = this.chooser
    this.chooser = null
    const upload = file ? this.options.files[file] : null
    if (chooser && upload) { await chooser.setFiles(upload).catch(() => {}); this.filled = true }
    this.emitState()
  }

  // ---------- the browser ----------

  private async open() {
    const allowHttp = this.options.allowHttp
    this.guard = await openGuard(async (url) => {
      if (url.protocol !== "https:" && !allowHttp) throw new Error("Only https is used for applications.")
      return (this.options.resolve ?? resolvePublicAddress)(url)
    })
    this.browser = await launchGuarded(this.guard.url)
    this.context = await this.browser.newContext({ viewport: VIEWPORT, serviceWorkers: "block", acceptDownloads: false, permissions: [], locale: this.options.locale ?? "en-US" })
    await this.context.routeWebSocket("**/*", (socket) => socket.close())
    await this.context.route("**/*", async (route) => {
      const request = route.request()
      const host = URL.canParse(request.url()) ? new URL(request.url()).host : ""
      this.asked.add(host)
      if (request.resourceType() === "media") return void await route.abort().catch(() => {})
      // Leaving for another site once something is filled in: stay on the form instead of an error page.
      if (this.locked && request.isNavigationRequest() && !this.permitted(host)) {
        this.guard?.refused.add(host)
        this.emitState()
        return void await route.abort("aborted").catch(() => {})
      }
      if (request.isNavigationRequest() && this.page && !this.page.frames().some((frame) => frame === ownerOf(request))) this.opening = Date.now()
      if (request.method() !== "GET" && request.method() !== "HEAD") this.writes += 1
      await route.continue().catch(() => {})
    })
    const page = this.page = await this.context.newPage()
    page.on("dialog", (dialog) => { void dialog.dismiss().catch(() => {}) })
    page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) { this.filled = false; this.url = page.url(); this.navigations += 1; this.point(null) } })
    // Only what can still change the page: statistics, pictures and pings never hold Naruvi up.
    page.on("request", (request) => {
      if (!/^(document|script|stylesheet|xhr|fetch)$/.test(request.resourceType()) || isTracker(URL.canParse(request.url()) ? new URL(request.url()).host : "")) return
      this.inFlight.set(request, Date.now())
      this.lastTraffic = Date.now()
    })
    const over = (request: unknown) => { if (this.inFlight.delete(request)) this.lastTraffic = Date.now() }
    page.on("requestfinished", over)
    page.on("requestfailed", over)
    page.on("filechooser", (chooser) => { if (this.state === "you") { this.chooser = chooser; this.emitState() } })
    // New tabs become the one tab: the person watches a single page.
    this.context.on("page", (opened) => {
      if (opened === page) return
      // Until it has moved here, the page isn't done reacting.
      this.opening = Date.now()
      void opened.waitForLoadState("domcontentloaded", { timeout: 8_000 }).catch(() => {}).then(async () => {
        const target = opened.url()
        await opened.close().catch(() => {})
        if (/^https?:/.test(target)) await page.goto(target, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => {})
      }).finally(() => { this.opening = 0; this.lastTraffic = Date.now() })
    })
    this.cdp = await this.context.newCDPSession(page)
    let last = 0
    let trailing: ReturnType<typeof setTimeout> | null = null
    const publish = () => { trailing = null; last = Date.now(); if (this.frame) for (const listener of this.listeners) listener({ type: "frame", frame: this.frame }) }
    this.cdp.on("Page.screencastFrame", (event) => {
      // Acknowledged at once: Chromium skips pictures while one is unacknowledged, and the skipped one could be the last.
      void this.cdp?.send("Page.screencastFrameAck", { sessionId: event.sessionId }).catch(() => {})
      this.frame = { data: event.data, width: event.metadata.deviceWidth, height: event.metadata.deviceHeight }
      const wait = FRAME_MS - (Date.now() - last)
      if (trailing) return
      if (wait <= 0) publish()
      else trailing = setTimeout(publish, wait)
    })
    const cast = () => this.cdp?.send("Page.startScreencast", { format: "jpeg", quality: 80, maxWidth: VIEWPORT.width, maxHeight: VIEWPORT.height, everyNthFrame: 1 })
    await cast()
    // Chromium may move a navigated page to a new renderer, which ends the screencast.
    page.on("load", () => { if (!isFinal(this.state)) void this.cdp?.send("Page.stopScreencast").then(cast).catch(() => {}) })
    this.timers.push(setTimeout(() => void this.end(this.approvals ? "unclear" : "stopped", "timeout"), SESSION_MS))
    this.set("working")
    const response = await page.goto(this.url, { waitUntil: "domcontentloaded", timeout: 25_000 })
    if (!response || response.status() >= 400) throw new Error(`The page answered ${response?.status() ?? "nothing"}.`)
    this.step("system", "opened", new URL(page.url()).host)
  }

  /** Once something personal is on the page, it may only reach the site it is on, CAPTCHA services and what the person allowed. */
  private lock() {
    const current = this.page ? new URL(this.page.url()).host : ""
    this.site = siteOf(current)
    this.hosts.add(current)
    // The company's other address (example.io next to example.com), if the page was already using it before anything was filled in.
    if (!this.locked) for (const host of this.asked) if (sameCompany(host, current)) this.hosts.add(host)
    this.locked = true
    this.guard?.lock([...this.hosts, ...CAPTCHA_HOSTS, ...ADDRESS_HOSTS], (host) => siteOf(host) === this.site)
  }

  private permitted(host: string) {
    return !this.locked || this.hosts.has(host) || CAPTCHA_HOSTS.includes(host) || ADDRESS_HOSTS.includes(host) || siteOf(host) === this.site
  }

  private async evaluate<T>(expression: string): Promise<T> {
    const { frameTree } = await this.cdp!.send("Page.getFrameTree")
    const { executionContextId } = await this.cdp!.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "naruvi-live" })
    const { result, exceptionDetails } = await this.cdp!.send("Runtime.evaluate", { expression, contextId: executionContextId, returnByValue: true, timeout: 5_000 })
    if (exceptionDetails) throw new Error("The page could not be read.")
    return result.value as T
  }

  /** Nothing the page asked for is still on its way. */
  private quiet(ms = 400) {
    const now = Date.now()
    if (now - this.opening < 8_000) return false
    return now - this.lastTraffic >= ms && ![...this.inFlight.values()].some((since) => now - since < STALE_MS)
  }

  /** Reads the page once it has stopped changing: nothing loading, no spinner, and the same content for a moment. */
  private async look(): Promise<PageView | null> {
    this.view = null
    const start = Date.now()
    await this.page!.waitForLoadState("domcontentloaded", { timeout: SETTLE_MS }).catch(() => {})
    let previous = ""
    let since = Date.now()
    while (Date.now() - start < SETTLE_MS) {
      const view = pageView.safeParse(await this.evaluate(SNAPSHOT).catch(() => null))
      if (view.success) {
        this.view = view.data
        const now = fingerprint(view.data)
        if (now !== previous) { previous = now; since = Date.now() }
        const still = Date.now() - since
        // A spinner that never leaves, or a page with nothing to use, is read as it is after a while.
        if (this.quiet() && still >= (view.data.elements.length ? view.data.busy ? 3_000 : 500 : 2_500)) break
      }
      await this.page!.waitForTimeout(250)
    }
    if (this.view) for (const item of this.view.elements) {
      if (item.role !== "combobox") continue
      if (item.options?.length) this.lists.set(item.label, item.options)
      else if (!item.editable && this.lists.has(item.label)) item.options = this.lists.get(item.label)
    }
    return this.view
  }

  /** After a step: gives the page time to react, and to fetch what the step asked for. */
  private async breathe(ms = this.listeners.size ? BREATH_MS : 80) {
    await this.page?.waitForTimeout(ms)
    const start = Date.now()
    while (!this.quiet(150) && Date.now() - start < 4_000) await this.page?.waitForTimeout(80)
  }

  // ---------- the agent ----------

  private async run() {
    try {
      while (!isFinal(this.state)) {
        if (this.state !== "working") { await this.waitForPerson(); continue }
        const view = await this.look()
        if (!view) {
          if ((this.unreadable += 1) >= 5) { await this.end(this.approvals ? "unclear" : "failed", "unreachable"); return }
          this.history.push("The page could not be read.")
          await this.page?.waitForTimeout(1500)
          continue
        }
        this.unreadable = 0
        const theirs = this.handedBackOn === view.url
        if (view.password && !theirs) { this.need("login"); continue }
        if (view.captcha && !theirs) { this.need("captcha"); continue }
        if (this.codeWanted(view)) { this.need("code"); continue }
        if (this.turns >= this.budget) { this.problem = "long"; this.set("paused"); continue }
        this.turns += 1
        let reply: BrowseReply
        try {
          const result = await this.options.decide({ page: describe(view), history: this.history.slice(-16), said: this.said.slice(-6) })
          this.tokens += result.tokens
          reply = browseReply.parse(result.reply)
        } catch {
          this.problem = "model"
          this.set("paused")
          continue
        }
        // A model that only waits or scrolls turn after turn is stuck: ask the person instead of spending turns.
        this.idle = reply.actions.every((action) => action.do === "wait" || action.do === "scroll") ? this.idle + 1 : 0
        if (this.idle >= 4) { this.idle = 0; this.problem = "stuck"; this.set("paused"); continue }
        const again = `${fingerprint(view)}${JSON.stringify(reply.actions)}`
        const times = (this.repeats.get(again) ?? 0) + 1
        this.repeats.set(again, times)
        if (times >= 3 && !this.idle) { this.repeats.clear(); this.problem = "stuck"; this.set("paused"); continue }
        if (times === 2) this.history.push("You already did exactly this on exactly this page and nothing changed. Do something different.")
        if (reply.note) this.step("naruvi", "note", reply.note.slice(0, 300))
        this.did = false
        await this.act(reply.actions.slice(0, ACTIONS_PER_TURN), view)
        // Asking for the same refused things in other words is going in circles too.
        this.fruitless = this.did || this.state !== "working" ? 0 : this.fruitless + 1
        if (this.fruitless >= 3) { this.fruitless = 0; this.problem = "stuck"; this.set("paused") }
      }
    } catch (error) {
      // Stopped by the person in the middle of a step: nothing went wrong.
      if (isFinal(this.state)) return
      await this.end(this.approvals ? "unclear" : "failed", "unreachable")
      console.error("[naruvi] live application:", error instanceof Error ? error.message : error)
    }
  }

  /** Runs a turn's actions in order. Anything that may change the page ends the turn, so the next one starts from a fresh look. */
  private async act(actions: BrowseAction[], view: PageView) {
    for (const action of actions) {
      if (this.state !== "working") return
      const focusInList = action.do === "press" ? await this.evaluate<boolean>(FOCUS_IN_LIST).catch(() => false) : false
      const verdict = judge(action, view, { filled: this.filled, files: { cv: Boolean(this.options.files.cv), letter: Boolean(this.options.files.letter) }, focusInList })
      const item = "element" in action ? view.elements.find((candidate) => candidate.id === action.element) : undefined
      const name = item ? JSON.stringify(item.label.slice(0, 80)) : ""
      if (verdict.verdict === "refuse") {
        this.history.push(`${summary(action, name)}: refused. ${REFUSED[verdict.reason]}${verdict.detail ? ` ${verdict.detail}` : ""}`)
        const known = `${verdict.reason} ${item?.label ?? ""}`
        if ((verdict.reason === "secret" || verdict.reason === "personal") && !this.left.has(known) && this.left.add(known)) this.step("system", `left_${verdict.reason}`, item?.label ?? "")
        continue
      }
      if (verdict.verdict === "ask") {
        this.question = verdict.question
        this.askedAbout = item?.label.slice(0, 80) ?? ""
        const listed = item ? await this.optionsOf(item) : []
        // The field's own answers when it has a few, otherwise what the model proposes.
        this.choices = listed.length && listed.length <= 8 ? listed : action.do === "ask" ? (action.choices ?? []).slice(0, 8) : []
        if (this.state !== "working") return
        this.step("naruvi", "question", verdict.question); this.set("question")
        return
      }
      if (verdict.verdict === "finished" && this.approvals && await this.confirmed()) return
      // Ready isn't sent: the last button is still there, and clicking it only brings the page before the person.
      if (verdict.verdict === "finished" && this.filled && waitingToSend(view)) {
        if ((this.nudges += 1) <= 2) { this.history.push("Not finished: nothing has been sent, and the button that sends or continues is still on the page. Click it. Naruvi shows the person the page and waits for their yes before anything leaves."); return }
        this.problem = "unsent"
        this.set("paused")
        return
      }
      if (verdict.verdict === "finished") { this.step("naruvi", "finished", verdict.summary); await this.end(this.approvals ? "unclear" : "stopped", this.approvals ? null : "none_sent"); return }
      if (verdict.verdict === "approve") {
        if (item) await this.aim(item.id)
        if (!(await this.askApproval(action.do === "click" ? action.element : 0, item?.label ?? ""))) { this.history.push(`${summary(action, name)}: the person said not yet.`); return }
        const before = { writes: this.writes, navigations: this.navigations }
        if (!(await this.perform(action, view))) return
        this.approvals += 1
        this.nudges = 0
        this.emitState()
        await this.afterSending(before)
        return
      }
      const changed = await this.perform(action, view)
      if (changed === null) return
      if (changed) return
    }
  }

  /** null: refused at the last moment; true: the page may have changed. */
  private async perform(action: BrowseAction, view: PageView): Promise<boolean | null> {
    const page = this.page!
    const item = "element" in action ? view.elements.find((candidate) => candidate.id === action.element) : undefined
    const name = item ? JSON.stringify(item.label.slice(0, 80)) : ""
    if (item) {
      // The page may have moved the number onto another element since it was read.
      const now = await this.evaluate<Checked | null>(check(item.id)).catch(() => null)
      if (!now || now.role !== item.role || now.type === "password" || /^cc-|^one-time-code$/.test(now.autocomplete)) {
        this.history.push(`${summary(action, name)}: the page changed before it could be done. Look again.`)
        return null
      }
      await this.glide(now)
      if (now.frame && action.do === "click") {
        await page.goto(now.frame, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => {})
        this.step("naruvi", "opened", new URL(now.frame).host)
        this.history.push(`Opened the embedded page ${new URL(now.frame).host}.`)
        return true
      }
    }
    const target = item ? page.locator(`[data-naruvi-el="${item.id}"]`) : null
    const fills = ["type", "choose", "check", "upload"].includes(action.do) || (action.do === "click" && ["option", "checkbox", "radio"].includes(item?.role ?? ""))
    if (fills && !this.locked) this.lock()
    try {
      switch (action.do) {
        case "type":
          if (item!.role === "combobox") return await this.pick(action, item!, action.text)
          if (await target!.evaluate((element) => (element as HTMLElement).isContentEditable)) { await target!.click({ timeout: 5_000 }); await page.keyboard.insertText(action.text) }
          else {
            const fit = fitText(item!, action.text)
            let text = "problem" in fit ? action.text : fit.text
            const isDate = !item!.kind && /^\d{4}-\d{2}-\d{2}$/.test(text.trim())
            if (isDate) {
              // Many date boxes only say how they want a date once they are focused.
              await target!.focus({ timeout: 3_000 })
              await page.waitForTimeout(150)
              const shown = await this.evaluate<Checked | null>(check(item!.id, false)).catch(() => null)
              text = dateFor(`${shown?.placeholder ?? ""} ${item!.hint ?? ""} ${item!.label}`, text) ?? text
            }
            await target!.fill(text, { timeout: 5_000 })
            // Leaves the box, so that its calendar closes and doesn't cover what comes next.
            if (isDate) await target!.blur({ timeout: 1_000 }).catch(() => {})
          }
          break
        case "choose": {
          if (item!.role === "combobox") return await this.pick(action, item!, action.option)
          const at = pickOption(item!.options ?? [], action.option)
          await target!.selectOption({ label: item!.options![at!] }, { timeout: 5_000 })
          break
        }
        case "check": await this.tick(item!.id, action.checked); break
        case "upload": await target!.setInputFiles(this.options.files[action.file]!, { timeout: 5_000 }); break
        case "click":
          if (item!.role === "checkbox" || item!.role === "radio") { await this.tick(item!.id, item!.role === "radio" || !item!.checked); break }
          // Already open: another click would only close it.
          if (item!.role === "combobox" && item!.expanded) { this.history.push(`${summary(action, name)}: its list is already open. Use choose with one of its options.`); return false }
          await target!.click({ timeout: 5_000 })
          break
        case "press": await page.keyboard.press(action.key); break
        case "scroll": await page.mouse.wheel(0, action.direction === "down" ? 700 : -700); break
        case "wait": await page.waitForTimeout(1500); break
      }
    } catch {
      this.history.push(`${summary(action, name)}: didn't work on this page. Try another way, or leave it and tell the person in the note.`)
      this.step("naruvi", "failed", item?.label ?? action.do)
      return action.do === "click" ? true : false
    }
    if (fills) this.filled = true
    this.did = true
    if (action.do === "click") this.codeSkipped = false
    await this.breathe()
    const after = item && fills ? await this.evaluate<Checked | null>(check(item.id, false)).catch(() => null) : null
    this.step("naruvi", action.do, describeAction(action, item?.label ?? "", action.do === "type" ? after?.value : undefined))
    const holds = after && (action.do === "type" || action.do === "choose") ? ` It now holds ${shorten(after.value)}.` : ""
    this.history.push(`${summary(action, name)}: done.${holds}${after?.error ? ` The page says it is wrong: ${JSON.stringify(after.error)}` : ""}`)
    if (item && after && !after.error) await this.keep(action, item, item.role === "select" && action.do === "choose" ? action.option : after.value)
    // The next turn starts with a look that waits for whatever this set off.
    return action.do === "click" || action.do === "press"
  }

  /** What a field offers. A drop-down that hides its list is opened for a look and closed again. */
  private async optionsOf(item: PageView["elements"][number]): Promise<string[]> {
    if (item.options?.length || item.role !== "combobox" || item.editable) return item.options ?? []
    const target = this.page!.locator(`[data-naruvi-el="${item.id}"]`)
    const read = () => this.evaluate<string[]>(openOptions(item.id)).catch(() => [])
    await this.aim(item.id)
    await target.click({ timeout: 2_000 }).catch(() => {})
    let options: string[] = []
    for (let turn = 0; turn < 8 && !options.length; turn += 1) { await this.page!.waitForTimeout(200); options = await read() }
    if (options.length) {
      this.lists.set(item.label, options)
      await target.click({ timeout: 2_000 }).catch(() => {})
    }
    return options
  }

  /** Keeps what a field took when it came from the person: the finished answer, not their shorthand. */
  private async keep(action: BrowseAction, item: PageView["elements"][number], value: string) {
    if (!this.remember || !this.options.onAnswer || (action.do !== "type" && action.do !== "choose")) return
    if (action.from !== "said" && !this.askedFields.has(item.label.slice(0, 80))) return
    if (!worthKeeping(item, value)) return
    const kept = await this.options.onAnswer(item.label, value.trim()).then(() => true, () => false)
    if (kept) this.step("system", "remembered", `${item.label}: ${value.trim()}`)
  }

  /** Ticks or unticks, and makes sure it took: styled boxes hide the real one under a drawn one that swallows the click. */
  private async tick(id: number, wanted: boolean) {
    const read = async () => (await this.evaluate<Checked | null>(check(id, false)).catch(() => null))?.checked
    const target = this.page!.locator(`[data-naruvi-el="${id}"]`)
    if ((await read()) === wanted) return
    await target.click({ timeout: 1_200 }).catch(() => {})
    await this.page!.waitForTimeout(80)
    if ((await read()) === wanted) return
    await target.evaluate((element) => (element as HTMLElement).click(), undefined, { timeout: 2_000 })
    await this.page!.waitForTimeout(80)
    if ((await read()) !== wanted) throw new Error("It didn't stay ticked.")
  }

  /**
   * Answers a drop-down the page builds itself: opens it, searches in it when it takes typing, clicks the
   * matching option and checks that it took. When nothing matches, the model gets the list and picks from it.
   */
  private async pick(action: BrowseAction, item: PageView["elements"][number], wanted: string): Promise<boolean> {
    const page = this.page!
    const name = JSON.stringify(item.label.slice(0, 80))
    const target = page.locator(`[data-naruvi-el="${item.id}"]`)
    const read = () => this.evaluate<string[]>(openOptions(item.id)).catch(() => [])
    /** The list once it has stopped changing. */
    const settled = async (ms: number) => {
      const start = Date.now()
      let last = "", options: string[] = []
      while (Date.now() - start < ms) {
        await page.waitForTimeout(250)
        options = await read()
        const now = JSON.stringify(options)
        if (options.length && now === last && this.quiet(250)) break
        last = now
      }
      return options
    }
    this.filled = true
    this.did = true
    let options = item.expanded ? await read() : []
    if (!options.length) { await target.click({ timeout: 3_000 }); options = await settled(item.editable ? 700 : 3_000) }
    let at = pickOption(options, wanted)
    if (at === null && item.editable) {
      const short = wanted.split(/[,(]/)[0].trim()
      for (const query of new Set([wanted, short].map((text) => text.slice(0, 80)))) {
        await target.fill("", { timeout: 3_000 })
        await target.pressSequentially(query, { delay: 35, timeout: 8_000 })
        await page.waitForTimeout(350)
        options = await settled(4_000)
        at = pickOption(options, wanted)
        if (options.length) break
      }
    }
    if (at === null) {
      await this.breathe()
      if (options.length) {
        this.lists.set(item.label, options)
        this.history.push(`${summary(action, name)}: not in its list, so nothing is chosen yet. It offers ${JSON.stringify(options.slice(0, 30))}. Choose the one that means what the candidate said, or ask them if none does.`)
      } else {
        const now = await this.evaluate<Checked | null>(check(item.id, false)).catch(() => null)
        if (!item.editable) throw new Error("The list didn't open.")
        this.step("naruvi", "type", `${item.label}: ${now?.value ?? wanted}`)
        this.history.push(`${summary(action, name)}: typed, and no suggestions came up. It now holds ${JSON.stringify((now?.value ?? "").slice(0, 120))}.`)
      }
      return true
    }
    // The page may have moved the mark since the list was read.
    if (await this.evaluate<string | null>(pickedOption(at)) !== options[at]) throw new Error("The list changed.")
    const option = page.locator(`[data-naruvi-pick="${at}"]`)
    await option.click({ timeout: 2_000 }).catch(() => option.evaluate((element) => (element as HTMLElement).click(), undefined, { timeout: 2_000 }))
    await this.breathe()
    const now = await this.evaluate<Checked | null>(check(item.id, false)).catch(() => null)
    const took = now ? pickOption([now.value], options[at]) !== null || !now.expanded && now.value !== "" && now.value !== wanted : true
    if (!took && now?.value !== options[at]) {
      this.step("naruvi", "failed", item.label)
      this.history.push(`choose ${name}: clicked ${JSON.stringify(options[at])}, but it holds ${JSON.stringify(now?.value.slice(0, 120) ?? "")}. Check it.`)
      return true
    }
    this.step("naruvi", "choose", `${item.label}: ${options[at]}`)
    this.history.push(`choose ${name}: done. It now holds ${JSON.stringify((now?.value || options[at]).slice(0, 120))}.${now?.error ? ` The page says it is wrong: ${JSON.stringify(now.error)}` : ""}`)
    if (!now?.error) await this.keep(action, item, options[at])
    // Choosing often shows or hides other questions: look again.
    return true
  }

  /** Tells the preview where Naruvi is about to act, and gives its cursor time to get there. */
  private async glide(now: Checked) {
    const cursor = { x: now.box.x / VIEWPORT.width, y: now.box.y / VIEWPORT.height, width: now.box.width / VIEWPORT.width, height: now.box.height / VIEWPORT.height }
    const there = this.cursor && Math.abs(this.cursor.x - cursor.x) < 0.002 && Math.abs(this.cursor.y - cursor.y) < 0.002
    this.point(cursor)
    if (this.listeners.size && !there) await this.page?.waitForTimeout(GLIDE_MS)
  }
  private async aim(id: number) {
    const now = await this.evaluate<Checked | null>(check(id)).catch(() => null)
    if (now) await this.glide(now)
  }
  private point(cursor: Cursor | null) {
    if (!cursor && !this.cursor) return
    this.cursor = cursor
    for (const listener of this.listeners) listener({ type: "cursor", cursor })
  }

  /** Shows the page as it will be sent and waits for the person. */
  private async askApproval(element: number, label: string) {
    const rows = await this.evaluate<{ label: string; value: string }[]>(FILLED).catch(() => [])
    this.approval = { id: (this.asks += 1), element, label, rows: joinBoxes(rows) }
    this.set("approval")
    const approved = await new Promise<boolean>((done) => { this.decision = done })
    this.approval = null
    this.step("you", approved ? "approved" : "declined", label)
    // Declined: Naruvi asks what to change. Taken over: the person has it.
    if (this.state === "approval") {
      if (approved) this.set("working")
      else { this.question = ""; this.choices = []; this.askedAbout = ""; this.set("question") }
    }
    return approved
  }

  private settleApproval(approved: boolean) {
    const decision = this.decision
    this.decision = null
    decision?.(approved)
  }

  /**
   * Only called sent when something left and the page says it arrived. Otherwise Naruvi carries on
   * as soon as the page has settled: at once on a next step, a little later if nothing seems to happen.
   */
  private async afterSending(before: { writes: number; navigations: number }) {
    const start = Date.now()
    while (Date.now() - start < 8_000 && !isFinal(this.state)) {
      if (await this.confirmed()) return
      const quiet = this.quiet(700)
      const next = this.navigations > before.navigations
      if (quiet && (next || this.writes > before.writes || Date.now() - start > 2_500)) return
      // A new page that never goes quiet (analytics, polling) is still a new page.
      if (next && Date.now() - start > 2_500) return
      await this.page?.waitForTimeout(150)
    }
  }

  /** Ends the session as sent when the page says the application arrived. */
  private async confirmed() {
    const text = await this.evaluate<string>("(document.body && document.body.innerText || '').slice(0, 20000)").catch(() => "")
    if (!CONFIRMED.test(text)) return false
    this.step("page", "confirmed", "")
    await this.options.onSent?.(new URL(this.page!.url()).host).catch(() => {})
    await this.end("sent", null)
    return true
  }

  private need(problem: "login" | "captcha" | "code") {
    this.problem = problem
    this.step("system", problem === "code" ? "code_wanted" : problem, "")
    this.set("you")
  }

  /** Waits until the person hands back, approves or stops. Nobody there for long ends the session. */
  private async waitForPerson() {
    const since = Date.now()
    while (!isFinal(this.state) && this.state !== "working") {
      if (Date.now() - since > WAIT_FOR_PERSON_MS) { await this.end(this.approvals ? "unclear" : "stopped", "timeout"); return }
      await new Promise((done) => setTimeout(done, 250))
    }
  }

  // ---------- bookkeeping ----------

  private step(by: LiveStep["by"], kind: string, text: string) {
    this.steps.push({ at: Date.now(), by, kind, text: text.slice(0, 2000) })
    if (this.steps.length > 400) this.steps.splice(0, this.steps.length - 400)
    this.emitState()
  }

  private set(state: LiveState) {
    if (isFinal(this.state)) return
    this.state = state
    this.emitState()
  }

  private emitState() {
    const snapshot = this.snapshot()
    for (const listener of this.listeners) listener({ type: "state", snapshot })
    const save = this.options.save
    if (save) this.saving = this.saving.then(() => save({ ...snapshot }).catch(() => {}))
  }

  async end(state: Extract<LiveState, "sent" | "unclear" | "stopped" | "failed">, problem: LiveProblem | null) {
    if (isFinal(this.state)) return
    this.settleApproval(false)
    this.point(null)
    this.problem = problem
    this.state = state
    for (const timer of this.timers) clearTimeout(timer)
    const last = await this.page?.screenshot({ type: "jpeg", quality: 60, timeout: 5_000 }).catch(() => null)
    if (last) this.frame = { data: last.toString("base64"), width: VIEWPORT.width, height: VIEWPORT.height }
    this.emitState()
    await this.cdp?.send("Page.stopScreencast").catch(() => {})
    await this.browser?.close().catch(() => {})
    await this.guard?.close().catch(() => {})
    this.page = null
    if (last) for (const listener of this.listeners) listener({ type: "frame", frame: this.frame! })
    await this.saving
    setTimeout(() => { if (sessions.get(this.options.id) === this) sessions.delete(this.options.id) }, KEEP_MS).unref?.()
  }

  /** The last view, for saving. */
  lastFrame() { return this.frame }
}

/** The frame a request belongs to; a tab that is still opening has none yet. */
function ownerOf(request: Request) { try { return request.frame() } catch { return null } }

/** What a person would notice changing. */
const fingerprint = (view: PageView) => JSON.stringify([view.url, view.text.length, view.elements.map((item) => [item.role, item.label, item.value, item.checked, item.expanded, item.disabled, item.options?.length])])

function summary(action: BrowseAction, name: string) {
  return `${action.do}${name ? ` ${name}` : ""}`
}

/** The log line for the person. Typed text is shown in full: it is theirs and they should see it. */
function describeAction(action: BrowseAction, label: string, holds?: string) {
  switch (action.do) {
    case "type": return `${label}: ${holds || action.text}`
    case "choose": return `${label}: ${action.option}`
    case "check": return `${label}: ${action.checked ? "✓" : "✗"}`
    case "upload": return `${label}: ${action.file}`
    case "press": return action.key
    case "scroll": return action.direction
    default: return label
  }
}
