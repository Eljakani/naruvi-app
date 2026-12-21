import "server-only"
import type { Browser, BrowserContext, CDPSession, FileChooser, Page } from "playwright"
import { CAPTCHA_HOSTS, REFUSED, browseReply, describe, isFinal, judge, pageView, siteOf, type BrowseAction, type BrowseReply, type LiveProblem, type LiveState, type LiveStep, type PageView } from "@/lib/browse"
import { resolvePublicAddress } from "@/server/assets/public-url"
import { launchGuarded, openGuard, type Guard } from "@/server/browser/guard"
import { CONFIRMED, type Resolver, type Upload } from "./browser"
import { FILLED, FOCUS_IN_LIST, SNAPSHOT, check } from "./live-script"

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
const GLIDE_MS = 260
const SESSION_MS = 30 * 60_000
const WAIT_FOR_PERSON_MS = 15 * 60_000
const TURNS = 40
const ACTIONS_PER_TURN = 8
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
  resolve?: Resolver
  allowHttp?: boolean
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
export type LiveSnapshot = {
  id: string; state: LiveState; problem: LiveProblem | null; url: string; hosts: string[]; refused: string[]; locked: boolean
  steps: LiveStep[]; approval: Approval | null; question: string | null; choosingFile: boolean; approvals: number; tokens: number; turns: number
}
type Listener = (event: { type: "state"; snapshot: LiveSnapshot } | { type: "frame"; frame: Frame } | { type: "cursor"; cursor: Cursor | null }) => void

const sessions: Map<string, LiveSession> = ((globalThis as { __naruviLive?: Map<string, LiveSession> }).__naruviLive ??= new Map())
export const liveSession = (id: string) => sessions.get(id) ?? null
export const activeSession = () => [...sessions.values()].find((session) => !isFinal(session.state)) ?? null
/** What `check` in live-script.ts reports about an element just before it is used. */
type Checked = { role: string; type: string; autocomplete: string; frame?: string; box: { x: number; y: number; width: number; height: number } }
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
  private inFlight = new Set<unknown>()
  private lastTraffic = 0
  private question: string | null = null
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
      id: this.options.id, state: this.state, problem: this.problem, url: this.url, hosts: [...this.hosts], refused: [...(this.guard?.refused ?? [])].filter((host) => this.asked.has(host) && !this.permitted(host)).slice(0, 12),
      locked: this.locked, steps: this.steps.slice(-80), approval: this.approval, question: this.question, choosingFile: Boolean(this.chooser), approvals: this.approvals, tokens: this.tokens, turns: this.turns,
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
    if (this.problem === "long") this.budget = this.turns + 20
    if (this.state === "you") this.history.push("The person used the page themselves. Read it again before doing anything.")
    if (this.state === "question") this.history.push("The person skipped your question: leave that part empty.")
    if (this.state === "you") this.handedBackOn = this.page?.url() ?? ""
    this.question = null
    this.problem = null
    void this.release()
    this.set("working")
  }
  answer(text: string) {
    if (this.state !== "question") return
    this.said.push(`You asked: ${JSON.stringify(this.question)}. The person answered: ${JSON.stringify(text.slice(0, 2000))}`)
    this.step("you", "answer", text.slice(0, 2000))
    this.question = null
    this.set("working")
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
    this.context = await this.browser.newContext({ viewport: VIEWPORT, serviceWorkers: "block", acceptDownloads: false, permissions: [], locale: "en-US" })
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
      if (request.method() !== "GET" && request.method() !== "HEAD") this.writes += 1
      await route.continue().catch(() => {})
    })
    const page = this.page = await this.context.newPage()
    page.on("dialog", (dialog) => { void dialog.dismiss().catch(() => {}) })
    page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) { this.filled = false; this.url = page.url(); this.navigations += 1; this.point(null) } })
    page.on("request", (request) => { this.inFlight.add(request); this.lastTraffic = Date.now() })
    const over = (request: unknown) => { this.inFlight.delete(request); this.lastTraffic = Date.now() }
    page.on("requestfinished", over)
    page.on("requestfailed", over)
    page.on("filechooser", (chooser) => { if (this.state === "you") { this.chooser = chooser; this.emitState() } })
    // New tabs become the one tab: the person watches a single page.
    this.context.on("page", (opened) => {
      if (opened === page) return
      void opened.waitForLoadState("domcontentloaded", { timeout: 8_000 }).catch(() => {}).then(async () => {
        const target = opened.url()
        await opened.close().catch(() => {})
        if (/^https?:/.test(target)) await page.goto(target, { waitUntil: "domcontentloaded", timeout: 20_000 }).catch(() => {})
      })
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
    this.locked = true
    this.guard?.lock([...this.hosts, ...CAPTCHA_HOSTS], (host) => siteOf(host) === this.site)
  }

  private permitted(host: string) {
    return !this.locked || this.hosts.has(host) || CAPTCHA_HOSTS.includes(host) || siteOf(host) === this.site
  }

  private async evaluate<T>(expression: string): Promise<T> {
    const { frameTree } = await this.cdp!.send("Page.getFrameTree")
    const { executionContextId } = await this.cdp!.send("Page.createIsolatedWorld", { frameId: frameTree.frame.id, worldName: "naruvi-live" })
    const { result, exceptionDetails } = await this.cdp!.send("Runtime.evaluate", { expression, contextId: executionContextId, returnByValue: true, timeout: 5_000 })
    if (exceptionDetails) throw new Error("The page could not be read.")
    return result.value as T
  }

  private async look(): Promise<PageView | null> {
    this.view = null
    // A page still loading reads as half a form: wait a little, then read until two readings agree.
    await this.page!.waitForLoadState("domcontentloaded", { timeout: 10_000 }).catch(() => {})
    let previous = ""
    for (let turn = 0; turn < 6; turn += 1) {
      const view = pageView.safeParse(await this.evaluate(SNAPSHOT).catch(() => null))
      if (view.success) {
        this.view = view.data
        const now = JSON.stringify(view.data.elements.map((item) => [item.role, item.label]))
        if (now === previous && view.data.elements.length) break
        previous = now
      }
      await this.page!.waitForTimeout(400)
    }
    return this.view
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
        if (reply.note) this.step("naruvi", "note", reply.note)
        await this.act(reply.actions.slice(0, ACTIONS_PER_TURN), view)
      }
    } catch (error) {
      if (!isFinal(this.state)) await this.end(this.approvals ? "unclear" : "failed", "unreachable")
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
        this.history.push(`${summary(action, name)}: refused. ${REFUSED[verdict.reason]}`)
        if (verdict.reason === "secret" || verdict.reason === "personal") this.step("system", `left_${verdict.reason}`, item?.label ?? "")
        continue
      }
      if (verdict.verdict === "ask") { this.question = verdict.question; this.step("naruvi", "question", verdict.question); this.set("question"); return }
      if (verdict.verdict === "finished" && this.approvals && await this.confirmed()) return
      if (verdict.verdict === "finished") { this.step("naruvi", "finished", verdict.summary); await this.end(this.approvals ? "unclear" : "stopped", this.approvals ? null : "none_sent"); return }
      if (verdict.verdict === "approve") {
        if (item) await this.aim(item.id)
        if (!(await this.askApproval(action.do === "click" ? action.element : 0, item?.label ?? ""))) { this.history.push(`${summary(action, name)}: the person said not yet. Don't try to send again unless they ask.`); return }
        const before = { writes: this.writes, navigations: this.navigations }
        if (!(await this.perform(action, view))) return
        this.approvals += 1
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
    const fills = ["type", "choose", "check", "upload"].includes(action.do)
    if (fills && !this.locked) this.lock()
    try {
      switch (action.do) {
        case "type":
          if (await target!.evaluate((element) => (element as HTMLElement).isContentEditable)) { await target!.click({ timeout: 5_000 }); await page.keyboard.insertText(action.text) }
          else await target!.fill(action.text, { timeout: 5_000 })
          if (item!.role === "combobox") await page.waitForTimeout(700)
          break
        case "choose": await target!.selectOption({ label: action.option }, { timeout: 5_000 }); break
        case "check":
          if (item!.checked !== action.checked) await target!.click({ timeout: 5_000 })
          break
        case "upload": await target!.setInputFiles(this.options.files[action.file]!, { timeout: 5_000 }); break
        case "click": await target!.click({ timeout: 5_000 }); break
        case "press": await page.keyboard.press(action.key); break
        case "scroll": await page.mouse.wheel(0, action.direction === "down" ? 700 : -700); break
        case "wait": await page.waitForTimeout(1500); break
      }
    } catch {
      this.history.push(`${summary(action, name)}: didn't work on this page.`)
      return action.do === "click" ? true : false
    }
    if (fills) this.filled = true
    this.step("naruvi", action.do, describeAction(action, item?.label ?? ""))
    this.history.push(`${summary(action, name)}: done.`)
    if (action.do === "click" || action.do === "press" || item?.role === "combobox") {
      await page.waitForLoadState("domcontentloaded", { timeout: 8_000 }).catch(() => {})
      await page.waitForTimeout(600)
      return true
    }
    return false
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
    this.approval = { id: (this.asks += 1), element, label, rows }
    this.set("approval")
    const approved = await new Promise<boolean>((done) => { this.decision = done })
    this.approval = null
    this.step("you", approved ? "approved" : "declined", label)
    // Declined: Naruvi carries on with the rest, without sending. Taken over: the person has it.
    if (this.state === "approval") this.set("working")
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
      const quiet = this.inFlight.size === 0 && Date.now() - this.lastTraffic > 700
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

  private need(problem: "login" | "captcha") {
    this.problem = problem
    this.step("system", problem, "")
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

function summary(action: BrowseAction, name: string) {
  return `${action.do}${name ? ` ${name}` : ""}`
}

/** The log line for the person. Typed text is shown in full: it is theirs and they should see it. */
function describeAction(action: BrowseAction, label: string) {
  switch (action.do) {
    case "type": return `${label}: ${action.text}`
    case "choose": return `${label}: ${action.option}`
    case "check": return `${label}: ${action.checked ? "✓" : "✗"}`
    case "upload": return `${label}: ${action.file}`
    case "press": return action.key
    case "scroll": return action.direction
    default: return label
  }
}
