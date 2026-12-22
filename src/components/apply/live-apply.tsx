"use client"

import { useCallback, useEffect, useRef, useState, useTransition, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from "react"
import { useRouter } from "next/navigation"
import { AnimatePresence, MotionConfig, motion } from "motion/react"
import { AlertTriangleIcon, ArrowDownIcon, ArrowUpIcon, CheckIcon, CircleCheckBigIcon, CornerDownLeftIcon, DeleteIcon, FileTextIcon, HandIcon, KeyRoundIcon, MessageCircleQuestionIcon, MousePointerClickIcon, PauseIcon, PlayIcon, RotateCwIcon, SendIcon, ShieldCheckIcon, SquareIcon } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { settleLiveAction } from "@/app/[locale]/(app)/applications/apply-actions"
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from "@/components/reui/frame"
import { Timeline, TimelineContent, TimelineDate, TimelineHeader, TimelineIndicator, TimelineItem, TimelineSeparator } from "@/components/reui/timeline"
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { Checkbox } from "@/components/ui/checkbox"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { isFinal, type LiveProblem, type LiveState, type LiveStep } from "@/lib/browse"
import type { Cursor, LiveSnapshot } from "@/server/apply/live"
import type { LiveRecord } from "@/server/apply/live-service"

type T = ReturnType<typeof useTranslations<"apply.live">>
type Control = { do: "pause" | "take_over" | "resume" | "stop" } | { do: "approve" | "decline"; approval: number } | { do: "answer"; text: string; remember: boolean } | { do: "code"; text: string } | { do: "allow_host"; host: string } | { do: "attach"; file: "cv" | "letter" | null }
type Point = { x: number; y: number }
type InputEvent = ({ kind: "move" | "up" } & Point) | ({ kind: "down"; clicks: number } & Point) | ({ kind: "wheel"; dy: number } & Point) | { kind: "key"; key: string } | { kind: "text"; text: string }

/** Critically damped: settles without overshoot, and can be redirected at any moment. */
const SETTLE = { type: "spring", bounce: 0, duration: 0.35 } as const
const EDITING_KEYS = new Set(["Enter", "Tab", "Backspace", "Delete", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"])
const TONE: Record<LiveState, "success" | "warning" | "destructive" | "info" | "secondary"> = { starting: "secondary", working: "info", paused: "secondary", you: "warning", approval: "warning", question: "warning", sent: "success", unclear: "warning", stopped: "secondary", failed: "destructive" }
/** Page words inside our sentences keep their own direction (an English label in Arabic, and the reverse). */
const isolate = (text: string) => `\u2068${text}\u2069`
const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host : url)

/** Watches the guarded browser, hands it over and back, and holds every send for the person's yes. */
export function LiveApply({ applicationId, record, onRestart, onClassic }: { applicationId: string; record: LiveRecord; onRestart: () => void; onClassic: () => void }) {
  const t = useTranslations("apply.live")
  const router = useRouter()
  const [snapshot, setSnapshot] = useState<LiveSnapshot | null>(null)
  const [cursor, setCursor] = useState<Cursor | null>(null)
  const [painted, setPainted] = useState(false)
  const { canvas, paint } = usePainter(setPainted)
  const [gone, setGone] = useState(!record.running)

  useEffect(() => {
    if (!record.running) return
    const source = new EventSource(`/api/apply/live/${record.id}/events`)
    let ended = false
    source.addEventListener("state", (event) => {
      const next = JSON.parse((event as MessageEvent<string>).data) as LiveSnapshot
      setSnapshot(next)
      if (isFinal(next.state) && !ended) { ended = true; setTimeout(() => router.refresh(), 600) }
    })
    // Pictures go straight to the canvas: thirty a second must not redraw the rest of the screen.
    source.addEventListener("frame", (event) => paint((event as MessageEvent<string>).data))
    source.addEventListener("cursor", (event) => setCursor(JSON.parse((event as MessageEvent<string>).data)))
    // The session is gone (finished long ago, or the server restarted): show what was saved.
    source.onerror = () => { if (source.readyState === EventSource.CLOSED) { setGone(true); router.refresh() } }
    return () => source.close()
  }, [record.id, record.running, router, paint])

  // A finished session shows the picture kept with it.
  useEffect(() => { if (!record.running && record.screenshot) paint(record.screenshot) }, [record.running, record.screenshot, paint])

  const post = useCallback((body: object) => fetch(`/api/apply/live/${record.id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null), [record.id])
  const send = useInputQueue(post)
  const control = async (body: Control) => {
    const response = await post(body)
    if (!response?.ok) toast.error(t("problem.unreachable"))
  }

  const live = snapshot && !gone ? snapshot : null
  const state: LiveState = live?.state ?? record.state
  const problem: LiveProblem | null = live ? live.problem : record.problem
  const steps = live?.steps ?? record.steps
  const url = live?.url ?? record.url
  const final = isFinal(state)
  const showPicture = !final || painted || Boolean(record.screenshot)

  return (
    <MotionConfig reducedMotion="user" transition={SETTLE}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <Frame className="lg:sticky lg:top-20">
          <FrameHeader className="flex-row flex-wrap items-center gap-x-3 gap-y-2">
            <div className="min-w-0 flex-1 basis-56">
              <FrameTitle>
                <h2 data-live-status={state} aria-live="polite" className="flex items-center gap-2">
                  <StatusDot state={state} />
                  <span className="relative">
                    <AnimatePresence mode="popLayout" initial={false}>
                      <motion.span key={state} className="block" initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }}>{t(`state.${state}`)}</motion.span>
                    </AnimatePresence>
                  </span>
                </h2>
              </FrameTitle>
              <FrameDescription className="flex flex-wrap items-center gap-2">
                <span dir="ltr" className="font-mono text-xs [overflow-wrap:anywhere]">{hostOf(url)}</span>
                {live?.locked ? <Badge size="sm" variant="success-light" className="animate-in fade-in duration-300"><ShieldCheckIcon /> {t("locked")}</Badge> : null}
                {(live?.approvals ?? record.approvals) ? <Badge size="sm" variant="secondary" className="animate-in fade-in duration-300">{t("approvals", { count: live?.approvals ?? record.approvals })}</Badge> : null}
              </FrameDescription>
            </div>
            {!final && live ? <Controls t={t} state={state} control={control} /> : null}
          </FrameHeader>
          <FramePanel className="overflow-hidden p-0">
            {showPicture ? <Preview t={t} canvas={canvas} painted={painted} cursor={state === "working" || state === "approval" || state === "paused" ? cursor : null} waiting={state === "approval"} driving={state === "you"} typing={state === "you" && !live?.code} loading={!painted && !final} send={send} />
              : <p className="px-4 py-10 text-center text-sm text-muted-foreground">{t("noPicture")}</p>}
          </FramePanel>
        </Frame>

        {/* What needs the person comes first, next to the page they are looking at. */}
        <aside className="relative grid gap-4" aria-label={t("side")}>
          <AnimatePresence mode="popLayout" initial={false}>
            {!final && problem && ["captcha", "login", "model", "long", "stuck", "unsent"].includes(problem) ? (
              <Panel key={problem}><Alert variant="warning" aria-live="polite"><HandIcon /><AlertTitle className="line-clamp-none text-pretty">{t(`problem.${problem}`)}</AlertTitle></Alert></Panel>
            ) : null}
            {live?.state === "approval" && live.approval ? <Panel key={`approval-${live.approval.id}`}><Approval t={t} host={hostOf(url)} approval={live.approval} control={control} /></Panel> : null}
            {live?.state === "you" && live.code ? <Panel key="code"><Code t={t} host={hostOf(url)} code={live.code} control={control} /></Panel> : null}
            {live?.state === "question" && live.question !== null ? <Panel key={`question-${live.question}`}><Question t={t} question={live.question} choices={live.choices} control={control} /></Panel> : null}
            {live?.choosingFile ? <Panel key="file"><FileChoice t={t} control={control} /></Panel> : null}
            {live?.refused.length ? <Panel key="refused"><Refused t={t} hosts={live.refused} control={control} /></Panel> : null}
            {final ? <Panel key="ending"><Ending t={t} applicationId={applicationId} record={record} state={state} problem={problem} onRestart={onRestart} onClassic={onClassic} /></Panel> : null}
            <motion.div key="log" layout="position"><Log t={t} steps={steps} /></motion.div>
          </AnimatePresence>
        </aside>
      </div>
    </MotionConfig>
  )
}

/** Something that needs the person: arrives and leaves the same way, and the log moves aside instead of jumping. */
function Panel({ children, ref }: { children: ReactNode; ref?: Ref<HTMLDivElement> }) {
  return <motion.div ref={ref} layout="position" initial={{ opacity: 0, y: -8, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -8, scale: 0.98 }}>{children}</motion.div>
}

/** Draws pictures as they come, always the newest: one that arrives while another is decoding replaces the one waiting. */
function usePainter(onPainted: (painted: boolean) => void) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const next = useRef<string | null>(null)
  const busy = useRef(false)
  const paint = useCallback(async (data: string) => {
    next.current = data
    if (busy.current) return
    busy.current = true
    try {
      while (next.current) {
        const bytes = Uint8Array.from(atob(next.current), (letter) => letter.charCodeAt(0))
        next.current = null
        const picture = await createImageBitmap(new Blob([bytes], { type: "image/jpeg" })).catch(() => null)
        const target = canvas.current
        if (picture && target) {
          if (target.width !== picture.width || target.height !== picture.height) { target.width = picture.width; target.height = picture.height }
          target.getContext("2d")?.drawImage(picture, 0, 0)
          onPainted(true)
        }
        picture?.close()
      }
    } finally { busy.current = false }
  }, [onPainted])
  return { canvas, paint }
}

/**
 * The person's pointer and keys, one request at a time and in order. What happens while a request
 * is on its way goes together in the next one, with moves, scrolling and letters joined up.
 */
function useInputQueue(post: (body: object) => Promise<Response | null>) {
  const queue = useRef<InputEvent[]>([])
  const sending = useRef(false)
  return useCallback(async (event: InputEvent) => {
    const last = queue.current.at(-1)
    if (event.kind === "move" && last?.kind === "move") queue.current[queue.current.length - 1] = event
    else if (event.kind === "wheel" && last?.kind === "wheel") queue.current[queue.current.length - 1] = { ...event, dy: clamp(last.dy + event.dy, -2000, 2000) }
    else if (event.kind === "text" && last?.kind === "text" && last.text.length + event.text.length <= 5000) queue.current[queue.current.length - 1] = { kind: "text", text: last.text + event.text }
    else queue.current.push(event)
    if (sending.current) return
    sending.current = true
    try { while (queue.current.length) await post({ do: "input", events: queue.current.splice(0, 100) }) }
    finally { sending.current = false }
  }, [post])
}
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

function StatusDot({ state }: { state: LiveState }) {
  const tone = TONE[state]
  const color = { success: "bg-success", warning: "bg-warning", destructive: "bg-destructive", info: "bg-primary", secondary: "bg-muted-foreground/50" }[tone]
  return (
    <span className="relative flex size-2.5 shrink-0" aria-hidden>
      {state === "working" ? <span className={`absolute inline-flex size-full animate-ping rounded-full opacity-60 motion-reduce:animate-none ${color}`} /> : null}
      <span className={`relative inline-flex size-2.5 rounded-full transition-colors duration-300 ${color}`} />
    </span>
  )
}

function Controls({ t, state, control }: { t: T; state: LiveState; control: (body: Control) => Promise<void> }) {
  const [asking, setAsking] = useState(false)
  const press = "transition-transform active:scale-[0.97] motion-reduce:active:scale-100"
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {state === "working" ? <Button size="sm" variant="outline" className={press} onClick={() => control({ do: "pause" })}><PauseIcon /> {t("pause")}</Button> : null}
      {state === "paused" ? <Button size="sm" variant="outline" className={press} onClick={() => control({ do: "resume" })}><PlayIcon className="rtl:-scale-x-100" /> {t("resume")}</Button> : null}
      {state === "you" ? <Button size="sm" className={press} onClick={() => control({ do: "resume" })}><PlayIcon className="rtl:-scale-x-100" /> {t("handBack")}</Button>
        : ["working", "paused", "question", "approval"].includes(state) ? <Button size="sm" variant="outline" className={press} onClick={() => control({ do: "take_over" })}><MousePointerClickIcon /> {t("takeOver")}</Button> : null}
      <Button size="sm" variant="ghost" className={press} onClick={() => setAsking(true)}><SquareIcon className="fill-current" /> {t("stop")}</Button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>{t("stopConfirm")}</AlertDialogTitle><AlertDialogDescription>{t("stopBody")}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("stopKeep")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => { setAsking(false); void control({ do: "stop" }) }}>{t("stop")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

/** The page as pictures. While the person drives, their pointer, wheel and keys are forwarded; nothing is forwarded otherwise. */
function Preview({ t, canvas, painted, cursor, waiting, driving, typing, loading, send }: { t: T; canvas: Ref<HTMLCanvasElement>; painted: boolean; cursor: Cursor | null; waiting: boolean; driving: boolean; typing: boolean; loading: boolean; send: (event: InputEvent) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const escapes = useRef(0)
  const press = useRef({ at: 0, x: 0, y: 0, clicks: 0 })
  const [tap, setTap] = useState<(Point & { at: number }) | null>(null)

  // Not while a code is asked for: that box, next to the page, has the keyboard.
  useEffect(() => { if (typing) box.current?.focus({ preventScroll: true }) }, [typing])
  // Not a React handler: those are passive for wheel, and Naruvi's own page would scroll along.
  useEffect(() => {
    const element = box.current
    if (!element || !driving) return
    const onWheel = (event: globalThis.WheelEvent) => {
      if (event.ctrlKey) return
      event.preventDefault()
      send({ kind: "wheel", dy: clamp(event.deltaY * (event.deltaMode === 1 ? 16 : 1), -2000, 2000), ...place(element, event) })
    }
    element.addEventListener("wheel", onWheel, { passive: false })
    return () => element.removeEventListener("wheel", onWheel)
  }, [driving, send])

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!driving || event.button !== 0 || !event.isPrimary) return
    // Keeps a drag going past the edge, as a slider needs.
    event.currentTarget.setPointerCapture(event.pointerId)
    const at = place(event.currentTarget, event)
    const before = press.current
    const again = event.timeStamp - before.at < 400 && Math.hypot(event.clientX - before.x, event.clientY - before.y) < 6
    press.current = { at: event.timeStamp, x: event.clientX, y: event.clientY, clicks: again ? Math.min(3, before.clicks + 1) : 1 }
    setTap({ ...at, at: event.timeStamp })
    send({ kind: "down", clicks: press.current.clicks, ...at })
  }
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => { if (driving && event.isPrimary && event.button <= 0) send({ kind: "up", ...place(event.currentTarget, event) }) }
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!driving || event.nativeEvent.isComposing) return
    if (event.key === "Escape") {
      // Twice in a row gives the keyboard back to Naruvi's own page.
      if ((escapes.current += 1) >= 2) { escapes.current = 0; event.currentTarget.blur(); return }
    } else escapes.current = 0
    const altGraph = event.getModifierState("AltGraph")
    if ((event.metaKey || event.ctrlKey) && !altGraph) {
      // Pasting arrives as a paste event below; other shortcuts stay with the person's own browser.
      if (event.key.toLowerCase() === "a") { event.preventDefault(); send({ kind: "key", key: "ControlOrMeta+A" }) }
      return
    }
    if (event.key.length === 1) { event.preventDefault(); send({ kind: "text", text: event.key }) }
    else if (EDITING_KEYS.has(event.key)) { event.preventDefault(); send({ kind: "key", key: event.key === "Tab" && event.shiftKey ? "Shift+Tab" : event.key }) }
  }

  return (
    <>
      <div
        ref={box}
        role={driving ? "application" : "img"}
        aria-label={driving ? t("previewYou") : t("preview")}
        aria-describedby={driving ? "live-keyboard" : undefined}
        tabIndex={driving ? 0 : -1}
        dir="ltr"
        onPointerDown={onPointerDown}
        onPointerMove={(event) => { if (driving && event.isPrimary) send({ kind: "move", ...place(event.currentTarget, event) }) }}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onKeyDown={onKeyDown}
        onPaste={(event) => { if (!driving) return; event.preventDefault(); const text = event.clipboardData.getData("text/plain"); if (text) send({ kind: "text", text: text.slice(0, 5000) }) }}
        className={`relative aspect-[1280/860] w-full select-none overflow-hidden bg-muted outline-none after:pointer-events-none after:absolute after:inset-0 after:ring-2 after:ring-warning after:ring-inset after:transition-opacity after:duration-300 ${driving ? "touch-none after:opacity-100 focus-visible:after:ring-3" : "after:opacity-0"}`}
      >
        <canvas ref={canvas} aria-hidden data-painted={painted || undefined} className={`pointer-events-none size-full transition-opacity duration-300 ${painted ? "opacity-100" : "opacity-0"}`} />
        {loading ? <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-muted-foreground"><Spinner /> {t("loading")}</div> : null}
        <AgentCursor cursor={cursor} waiting={waiting} />
        {tap && driving ? <span key={tap.at} aria-hidden className="pointer-events-none absolute size-6 animate-[naruvi-tap_420ms_ease-out_forwards] rounded-full border-2 border-warning motion-reduce:hidden" style={{ left: `${tap.x * 100}%`, top: `${tap.y * 100}%` }} /> : null}
      </div>
      {driving ? (
        <div className="grid gap-2 border-t px-3 py-2">
          <p id="live-keyboard" className="text-xs text-muted-foreground pointer-coarse:hidden">{t("keyboard")}</p>
          {/* Phones have no keyboard for a picture: type here and it goes to the field focused on the page. */}
          <form className="hidden gap-2 pointer-coarse:flex" onSubmit={(event) => { event.preventDefault(); const field = event.currentTarget.elements.namedItem("text") as HTMLInputElement; if (field.value) { send({ kind: "text", text: field.value }); field.value = "" } }}>
            <Input name="text" enterKeyHint="send" autoComplete="off" placeholder={t("typeHere")} aria-label={t("typeHere")} />
            <Button type="submit" variant="outline">{t("typeSend")}</Button>
          </form>
          <div className="hidden justify-between gap-2 pointer-coarse:flex">
            <span className="flex gap-2">
              <Button size="icon" variant="outline" aria-label={t("touch.up")} onClick={() => send({ kind: "wheel", dy: -400, x: 0.5, y: 0.5 })}><ArrowUpIcon /></Button>
              <Button size="icon" variant="outline" aria-label={t("touch.down")} onClick={() => send({ kind: "wheel", dy: 400, x: 0.5, y: 0.5 })}><ArrowDownIcon /></Button>
            </span>
            <span className="flex gap-2">
              <Button size="icon" variant="outline" aria-label={t("touch.erase")} onClick={() => send({ kind: "key", key: "Backspace" })}><DeleteIcon /></Button>
              <Button size="icon" variant="outline" aria-label={t("touch.enter")} onClick={() => send({ kind: "key", key: "Enter" })}><CornerDownLeftIcon /></Button>
            </span>
          </div>
        </div>
      ) : null}
    </>
  )
}

function place(element: HTMLElement, event: { clientX: number; clientY: number }): Point {
  const rect = element.getBoundingClientRect()
  return { x: clamp((event.clientX - rect.left) / rect.width, 0, 1), y: clamp((event.clientY - rect.top) / rect.height, 0, 1) }
}

/** Where Naruvi is acting: a pointer that glides to the element, and a ring around it. */
function AgentCursor({ cursor, waiting }: { cursor: Cursor | null; waiting: boolean }) {
  const percent = (value: number) => `${value * 100}%`
  return (
    <AnimatePresence>
      {cursor ? (
        <motion.div key="cursor" aria-hidden data-agent-cursor className="pointer-events-none absolute inset-0" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <span key={`${cursor.x}-${cursor.y}`} className={`absolute animate-in rounded-md bg-primary/8 ring-2 ring-primary fade-in duration-200 ${waiting ? "ring-offset-2" : ""}`} style={{ left: percent(cursor.x), top: percent(cursor.y), width: percent(cursor.width), height: percent(cursor.height) }} />
          {/* As large as the page, so moving it by a percentage of itself is a move across the page, on the compositor alone. */}
          <motion.div className="absolute inset-0" initial={false} animate={{ x: percent(cursor.x + Math.min(cursor.width / 2, 0.12)), y: percent(cursor.y + cursor.height / 2) }} transition={{ type: "spring", bounce: 0, duration: 0.3 }}>
            <svg viewBox="0 0 24 24" className="size-6 fill-primary stroke-background drop-shadow-md" strokeWidth={1.5} strokeLinejoin="round"><path d="M4 2.5 20 11l-7 2.2L9.6 20z" /></svg>
          </motion.div>
        </motion.div>
      ) : null}
    </AnimatePresence>
  )
}

function useReveal<E extends HTMLElement>() {
  const ref = useRef<E>(null)
  useEffect(() => { ref.current?.scrollIntoView({ block: "nearest", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }) }, [])
  return ref
}

function Approval({ t, host, approval, control }: { t: T; host: string; approval: NonNullable<LiveSnapshot["approval"]>; control: (body: Control) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const ref = useReveal<HTMLDivElement>()
  const act = async (body: Control) => { setBusy(true); await control(body); setBusy(false) }
  return (
    <Frame ref={ref} className="scroll-mt-20" role="alertdialog" aria-labelledby="live-approval">
      <FrameHeader>
        <FrameTitle><h2 id="live-approval">{t("approval.title")}</h2></FrameTitle>
        <FrameDescription>{t("approval.body", { label: isolate(approval.label), host: isolate(host) })}</FrameDescription>
      </FrameHeader>
      <FramePanel className="p-0">
        {approval.rows.length ? (
          <dl className="max-h-72 divide-y overflow-y-auto text-sm">
            {approval.rows.map((row, index) => <div key={index} className="grid gap-0.5 px-4 py-2.5"><dt className="text-xs text-muted-foreground [overflow-wrap:anywhere]"><bdi>{row.label}</bdi></dt><dd dir="auto" className="whitespace-pre-wrap [overflow-wrap:anywhere]">{row.value}</dd></div>)}
          </dl>
        ) : <p className="px-4 py-3 text-sm text-muted-foreground">{t("approval.none")}</p>}
      </FramePanel>
      <FramePanel className="grid gap-3">
        <p className="text-xs text-muted-foreground text-pretty">{t("approval.note")}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={() => act({ do: "decline", approval: approval.id })}>{t("approval.decline")}</Button>
          <Button disabled={busy} className="transition-transform active:scale-[0.98] motion-reduce:active:scale-100" onClick={() => act({ do: "approve", approval: approval.id })}>{busy ? <Spinner /> : <SendIcon className="rtl:-scale-x-100" />} {t("approval.send")}</Button>
        </div>
      </FramePanel>
    </Frame>
  )
}

function Question({ t, question, choices, control }: { t: T; question: string; choices: string[]; control: (body: Control) => Promise<void> }) {
  const [text, setText] = useState("")
  const [remember, setRemember] = useState(true)
  const ref = useReveal<HTMLDivElement>()
  // No question of the model's: the person just said "not yet", and Naruvi asks what to change.
  const change = !question
  const title = question || t("question.change")
  return (
    <Frame ref={ref} className="scroll-mt-20">
      <FrameHeader><FrameTitle><h2 className="flex items-start gap-2"><MessageCircleQuestionIcon className="mt-0.5 size-4 shrink-0" /> <span dir="auto" className="[overflow-wrap:anywhere]">{title}</span></h2></FrameTitle><FrameDescription>{t(change ? "question.changeNote" : "question.note")}</FrameDescription></FrameHeader>
      <FramePanel>
        {choices.length ? <div className="mb-3 flex flex-wrap gap-2">{choices.map((choice) => <Button key={choice} size="sm" variant="outline" className="h-auto min-h-8 max-w-full whitespace-normal py-1.5 text-start transition-transform active:scale-[0.97] motion-reduce:active:scale-100" onClick={() => control({ do: "answer", text: choice, remember })}><bdi>{choice}</bdi></Button>)}</div> : null}
        <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); if (text.trim()) void control({ do: "answer", text: text.trim(), remember }) }}>
          <Textarea autoFocus rows={2} maxLength={2000} value={text} placeholder={t("question.placeholder")} aria-label={title} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); event.currentTarget.form?.requestSubmit() } }} />
          <label className="flex items-center gap-2 py-1 text-sm"><Checkbox checked={remember} onCheckedChange={(checked) => setRemember(checked === true)} /> {t("question.remember")}</label>
          <div className="flex justify-end gap-2">
            {change ? null : <Button type="button" variant="ghost" onClick={() => control({ do: "resume" })}>{t("question.skip")}</Button>}
            <Button type="submit" disabled={!text.trim()}>{t("question.send")}</Button>
          </div>
        </form>
      </FramePanel>
    </Frame>
  )
}

/** A one-time code the site sent: one box here, however many the page has. */
function Code({ t, host, code, control }: { t: T; host: string; code: NonNullable<LiveSnapshot["code"]>; control: (body: Control) => Promise<void> }) {
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const ref = useReveal<HTMLDivElement>()
  const error = code.error ? t(`code.error.${code.error}`, { count: code.length ?? 0 }) : null
  const submit = async () => { if (!text.trim() || busy) return; setBusy(true); await control({ do: "code", text: text.trim() }); setBusy(false) }
  return (
    <Frame ref={ref} className="scroll-mt-20">
      <FrameHeader>
        <FrameTitle><h2 className="flex items-start gap-2"><KeyRoundIcon className="mt-0.5 size-4 shrink-0" /> {t("code.title")}</h2></FrameTitle>
        <FrameDescription>{code.length ? t("code.bodyLength", { host: isolate(host), count: code.length }) : t("code.body", { host: isolate(host) })}</FrameDescription>
      </FrameHeader>
      <FramePanel>
        <form className="grid gap-2" onSubmit={(event) => { event.preventDefault(); void submit() }}>
          <Input autoFocus dir="ltr" name="code" autoComplete="one-time-code" autoCapitalize="off" autoCorrect="off" spellCheck={false} enterKeyHint="send" maxLength={40} value={text} readOnly={busy} aria-label={t("code.label")} aria-invalid={error ? true : undefined} aria-describedby={error ? "live-code-error live-code-note" : "live-code-note"} className="h-11 text-center font-mono text-lg tracking-[0.2em] md:text-lg" onChange={(event) => setText(event.target.value)} />
          {error && !busy ? <p id="live-code-error" role="alert" className="text-sm text-destructive">{error}</p> : null}
          <p id="live-code-note" className="text-xs text-muted-foreground text-pretty">{t("code.note")}</p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => control({ do: "resume" })}>{t("code.none")}</Button>
            <Button type="submit" disabled={busy || !text.trim()}>{busy ? <Spinner /> : null} {t("code.send")}</Button>
          </div>
        </form>
      </FramePanel>
    </Frame>
  )
}

function FileChoice({ t, control }: { t: T; control: (body: Control) => Promise<void> }) {
  return (
    <Alert>
      <FileTextIcon />
      <AlertTitle>{t("file.title")}</AlertTitle>
      <AlertDescription>
        <p>{t("file.body")}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => control({ do: "attach", file: "cv" })}>{t("file.cv")}</Button>
          <Button size="sm" variant="outline" onClick={() => control({ do: "attach", file: "letter" })}>{t("file.letter")}</Button>
          <Button size="sm" variant="ghost" onClick={() => control({ do: "attach", file: null })}>{t("file.cancel")}</Button>
        </div>
      </AlertDescription>
    </Alert>
  )
}

function Refused({ t, hosts, control }: { t: T; hosts: string[]; control: (body: Control) => Promise<void> }) {
  return (
    <Alert variant="warning">
      <ShieldCheckIcon />
      <AlertTitle>{t("refused.title")}</AlertTitle>
      <AlertDescription>
        <p>{t("refused.body")}</p>
        <ul className="mt-2 grid gap-1.5">
          {hosts.map((host) => <li key={host} className="flex flex-wrap items-center gap-2"><span dir="ltr" className="min-w-0 flex-1 font-mono text-xs break-all">{host}</span><Button size="xs" variant="outline" aria-label={t("refused.allowHost", { host })} onClick={() => control({ do: "allow_host", host })}>{t("refused.allow")}</Button></li>)}
        </ul>
        <p className="mt-2 text-xs">{t("refused.note")}</p>
      </AlertDescription>
    </Alert>
  )
}

function Ending({ t, applicationId, record, state, problem, onRestart, onClassic }: { t: T; applicationId: string; record: LiveRecord; state: LiveState; problem: LiveProblem | null; onRestart: () => void; onClassic: () => void }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const settle = (sent: boolean) => startTransition(async () => {
    const result = await settleLiveAction(applicationId, record.id, sent)
    if (!result.ok) toast.error(result.message)
    router.refresh()
  })
  const sent = state === "sent"
  return (
    <div className="grid gap-3">
      <Alert variant={sent ? "success" : state === "failed" ? "destructive" : "warning"}>
        {sent ? <CircleCheckBigIcon /> : <AlertTriangleIcon />}
        <AlertTitle className="line-clamp-none">{t(`state.${state}`)}</AlertTitle>
        {problem ? <AlertDescription><p>{t(`problem.${problem}`)}</p></AlertDescription> : null}
      </Alert>
      {sent ? null : (
        <div className="flex flex-wrap gap-2">
          {state === "unclear" ? <>
            <Button variant="outline" disabled={pending} onClick={() => settle(true)}><CheckIcon /> {t("outcome.didSend")}</Button>
            <Button variant="ghost" disabled={pending} onClick={() => settle(false)}>{t("outcome.didNotSend")}</Button>
          </> : <>
            <Button disabled={pending} onClick={onRestart}><RotateCwIcon /> {t("outcome.again")}</Button>
            <Button variant="ghost" disabled={pending} onClick={onClassic}>{t("outcome.classic")}</Button>
          </>}
        </div>
      )}
    </div>
  )
}

function Log({ t, steps }: { t: T; steps: LiveStep[] }) {
  const locale = useLocale()
  const panel = useRef<HTMLDivElement>(null)
  // Identical steps in a row read as one line with a count.
  const rows = steps.reduce<{ step: LiveStep; count: number }[]>((all, step) => {
    const last = all.at(-1)
    if (last && last.step.by === step.by && last.step.kind === step.kind && last.step.text === step.text) last.count += 1
    else all.push({ step, count: 1 })
    return all
  }, [])
  // Follow the newest step inside the panel only, and not while the person is reading further up.
  const following = useRef(true)
  const first = useRef(true)
  useEffect(() => {
    const box = panel.current
    if (!box || !following.current) return
    box.scrollTo({ top: box.scrollHeight, behavior: first.current || matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
    first.current = false
  }, [steps.length])
  return (
    <Frame>
      <FrameHeader><FrameTitle><h2>{t("log")}</h2></FrameTitle></FrameHeader>
      <FramePanel ref={panel} onWheel={(event) => { const box = event.currentTarget; following.current = event.deltaY > 0 && box.scrollHeight - box.scrollTop - box.clientHeight < 80 }} onTouchMove={(event) => { const box = event.currentTarget; following.current = box.scrollHeight - box.scrollTop - box.clientHeight < 40 }} className="max-h-96 overflow-y-auto overscroll-contain lg:max-h-[calc(100dvh-16rem)]">
        {rows.length ? (
          <Timeline value={rows.length} aria-live="polite">
            {rows.map(({ step, count }, index) => (
              <TimelineItem key={`${step.at}-${index}`} step={index + 1} className="group-data-[orientation=vertical]/timeline:not-last:pb-3 animate-in fade-in duration-300 motion-reduce:animate-none">
                <TimelineSeparator />
                <TimelineHeader className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-xs font-medium">{t(`by.${step.by}`)}</span>
                  <TimelineDate suppressHydrationWarning dateTime={new Date(step.at).toISOString()}>{new Date(step.at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</TimelineDate>
                  {count > 1 ? <Badge size="sm" variant="secondary">{t("times", { count })}</Badge> : null}
                </TimelineHeader>
                <TimelineIndicator />
                <TimelineContent className={`[overflow-wrap:anywhere] ${step.kind === "note" ? "text-foreground" : ""}`}>{stepText(t, step)}</TimelineContent>
              </TimelineItem>
            ))}
          </Timeline>
        ) : <p className="text-sm text-muted-foreground">{t("logEmpty")}</p>}
      </FramePanel>
    </Frame>
  )
}

const KINDS = new Set(["opened", "note", "type", "choose", "check", "click", "upload", "press", "scroll", "wait", "question", "answer", "finished", "approved", "declined", "confirmed", "allowed", "login", "captcha", "code", "code_wanted", "left_secret", "left_personal", "failed", "remembered"])
function stepText(t: T, step: LiveStep) {
  if (!KINDS.has(step.kind)) return step.text
  return t(`kind.${step.kind as "note"}`, { text: isolate(step.text) })
}
