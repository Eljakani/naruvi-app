"use client"

import { useMemo, useRef, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { AlertTriangleIcon, BotIcon, CheckIcon, CircleCheckBigIcon, CopyIcon, ExternalLinkIcon, EyeIcon, FileTextIcon, HandIcon, ListChecksIcon, LockIcon, RotateCwIcon, SendIcon, SparklesIcon } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { draftFormAnswerAction, prepareFormAction, saveAnswerAction, saveFormAnswersAction, sendFormAction, settleFormAction, startLiveAction } from "@/app/[locale]/(app)/applications/apply-actions"
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from "@/components/reui/frame"
import { IconTile } from "@/components/reui/icon-tile"
import { Stepper, StepperIndicator, StepperItem, StepperNav, StepperSeparator, StepperTitle, StepperTrigger } from "@/components/reui/stepper"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { blockers as findBlockers, isPersonalField, isPrivateField, type Answers, type FieldAnswer, type FormField } from "@/lib/apply"
import type { LiveRecord } from "@/server/apply/live-service"
import type { CurrentForm } from "@/server/apply/service"
import { LiveApply } from "./live-apply"

type Form = Omit<CurrentForm, "sentAt" | "createdAt"> & { sentAt: string | null; createdAt: string }
type T = ReturnType<typeof useTranslations<"apply">>
const filled = (answer: FieldAnswer | undefined) => Boolean(answer && answer.value !== null && answer.value !== "" && answer.value !== false && !(Array.isArray(answer.value) && !answer.value.length))

/** Read the form, review every answer, approve once. The page's own words are always shown as quotes from the page. */
export function ApplyFlow({ applicationId, host, link, alreadySent, canDraft, canLive, form, live }: { applicationId: string; host: string | null; link: string | null; alreadySent: boolean; canDraft: boolean; canLive: boolean; form: Form | null; live: LiveRecord | null }) {
  const t = useTranslations("apply")
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const prepare = () => startTransition(async () => {
    const result = await prepareFormAction(applicationId)
    if (!result.ok) toast.error(result.message)
    router.refresh()
  })
  const [starting, startLive] = useTransition()
  // The newest attempt wins: a live session started after the last form reading is what the person sees.
  const [choosing, setChoosing] = useState(false)
  const showLive = !choosing && live && (live.running || !form || live.createdAt > form.createdAt)
  const goLive = () => startLive(async () => {
    const result = await startLiveAction(applicationId)
    if (!result.ok) toast.error(result.message)
    setChoosing(false)
    router.refresh()
  })
  const classic = () => { setChoosing(false); prepare() }
  if (showLive) return <LiveApply key={live.id} applicationId={applicationId} record={live} onRestart={goLive} onClassic={classic} />
  const step = !form ? 1 : form.state === "review" ? 2 : form.state === "needs_you" ? 2 : 3
  return (
    <div className="grid gap-6">
      <Stepper value={step} indicators={{ completed: <CheckIcon className="size-3.5" /> }} aria-label={t("steps.label")}>
        <StepperNav>
          {(["read", "review", "send"] as const).map((name, index) => (
            <StepperItem key={name} step={index + 1} completed={index + 1 < step || form?.state === "sent"} loading={pending && index === 0}>
              <StepperTrigger render={<span />} className="pointer-events-none">
                <StepperIndicator>{index + 1}</StepperIndicator>
                <StepperTitle>{t(`steps.${name}`)}</StepperTitle>
              </StepperTrigger>
              {index < 2 ? <StepperSeparator /> : null}
            </StepperItem>
          ))}
        </StepperNav>
      </Stepper>
      {!form || choosing ? <Start t={t} host={host} pending={pending} starting={starting} canLive={canLive} alreadySent={alreadySent} onStart={classic} onLive={goLive} /> : null}
      {form?.state === "review" && !choosing ? <Review t={t} form={form} applicationId={applicationId} canDraft={canDraft} rereading={pending} onReread={prepare} /> : null}
      {form && form.state !== "review" && !choosing ? <Outcome t={t} form={form} applicationId={applicationId} link={link} pending={pending} onRetry={prepare} /> : null}
    </div>
  )
}

function Start({ t, host, pending, starting, canLive, alreadySent, onStart, onLive }: { t: T; host: string | null; pending: boolean; starting: boolean; canLive: boolean; alreadySent: boolean; onStart: () => void; onLive: () => void }) {
  const press = "w-full transition-transform active:scale-[0.98] motion-reduce:active:scale-100 sm:w-fit"
  return (
    <Frame>
      <FramePanel className="grid gap-6 p-6">
        <ul className="grid gap-5">
          {([["read", EyeIcon], ["review", ListChecksIcon], ["safe", LockIcon]] as const).map(([name, Icon]) => (
            <li key={name} className="flex gap-4">
              <IconTile variant="soft"><Icon /></IconTile>
              <div className="grid gap-0.5"><p className="text-sm font-medium">{t(`start.${name}.title`)}</p><p className="text-sm text-muted-foreground text-pretty">{t(`start.${name}.body`)}</p></div>
            </li>
          ))}
        </ul>
        {alreadySent ? <Alert variant="warning"><AlertTriangleIcon /><AlertTitle>{t("start.again")}</AlertTitle></Alert> : null}
        {host ? (
          <div className="grid gap-3">
            <p className="text-sm text-muted-foreground text-pretty">{canLive ? t("start.live.hint") : t("start.live.needsModel")}</p>
            <div className="flex flex-wrap items-center gap-2">
              {canLive ? <Button size="lg" className={press} disabled={pending || starting} onClick={onLive}>{starting ? <Spinner /> : <BotIcon />} {starting ? t("start.live.starting", { host }) : t("start.live.button", { host })}</Button> : null}
              <Button size="lg" variant={canLive ? "ghost" : "default"} className={press} disabled={pending || starting} onClick={onStart}>
                {pending ? <Spinner /> : <EyeIcon />} {pending ? t("start.reading", { host }) : canLive ? t("start.live.or") : t("start.button", { host })}
              </Button>
            </div>
          </div>
        ) : <Alert><AlertTriangleIcon /><AlertTitle>{t("start.noLink")}</AlertTitle><AlertDescription>{t("start.noLinkBody")}</AlertDescription></Alert>}
      </FramePanel>
    </Frame>
  )
}

function Review({ t, form, applicationId, canDraft, rereading, onReread }: { t: T; form: Form; applicationId: string; canDraft: boolean; rereading: boolean; onReread: () => void }) {
  const router = useRouter()
  const [answers, setAnswers] = useState<Answers>(form.answers)
  const [approved, setApproved] = useState<string | null>(null)
  const [saving, startSaving] = useTransition()
  const [sending, startSending] = useTransition()
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const fields = form.form.fields
  // Grouped once, so a question doesn't jump away while it is being answered.
  const [groups] = useState(() => {
    const check = fields.filter((field) => !filled(form.answers[field.ref]) ? field.required : form.answers[field.ref].source === "matched")
    const ready = fields.filter((field) => !check.includes(field) && filled(form.answers[field.ref]))
    return [["check", check], ["ready", ready], ["optional", fields.filter((field) => !check.includes(field) && !ready.includes(field))]] as const
  })
  const problems = useMemo(() => new Map(findBlockers(fields, answers).map((item) => [item.ref, item.reason])), [fields, answers])
  const set = (ref: string, value: FieldAnswer["value"], source: FieldAnswer["source"] = "you") => {
    const next = { ...answers, [ref]: { value, source } }
    setAnswers(next)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void saveFormAnswersAction(form.id, next), 700)
  }
  const review = () => startSaving(async () => {
    clearTimeout(timer.current)
    const result = await saveFormAnswersAction(form.id, answers)
    if (!result.ok) return void toast.error(result.message)
    const first = result.value.blockers[0]
    if (first) return void document.getElementById(`field-${first.ref}`)?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })
    setApproved(result.value.hash)
  })
  const send = () => startSending(async () => {
    if (!approved) return
    const result = await sendFormAction(applicationId, form.id, approved)
    if (!result.ok) toast.error(result.message)
    setApproved(null)
    router.refresh()
  })
  const elsewhere = form.hosts.filter((item) => item !== new URL(form.url).host)
  return (
    <>
      <p className="text-sm text-muted-foreground text-pretty">{t("review.intro", { count: fields.length, host: new URL(form.url).host })}{form.form.hidden ? ` ${t("review.hidden", { count: form.form.hidden })}` : ""}</p>
      {groups.map(([name, items]) => items.length ? (
        <Frame key={name}>
          <FrameHeader><FrameTitle><h2>{t(`groups.${name}.title`)}</h2></FrameTitle><FrameDescription>{t(`groups.${name}.body`)}</FrameDescription></FrameHeader>
          <FramePanel className="p-0">
            <div className="divide-y">
              {items.map((field) => <Question key={field.ref} t={t} field={field} answer={answers[field.ref]} form={form} problem={problems.get(field.ref) ?? null} canDraft={canDraft} onChange={(value, source) => set(field.ref, value, source)} />)}
            </div>
          </FramePanel>
        </Frame>
      ) : null)}
      <div className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-2xl border bg-background/75 p-3 ps-4 shadow-lg backdrop-blur-xl backdrop-saturate-150 contrast-more:bg-background [@media(prefers-reduced-transparency:reduce)]:bg-background [@media(prefers-reduced-transparency:reduce)]:backdrop-blur-none">
        <p className="min-w-40 flex-1 text-sm font-medium" aria-live="polite">{problems.size ? t("review.left", { count: problems.size }) : t("review.ready")}</p>
        <Button variant="ghost" disabled={saving || rereading} onClick={onReread}>{rereading ? <Spinner /> : <RotateCwIcon />} {t("review.reread")}</Button>
        <Button disabled={saving || rereading} className="transition-transform active:scale-[0.98] motion-reduce:active:scale-100" onClick={review}>{saving ? <Spinner /> : <ListChecksIcon />} {problems.size ? t("review.next") : t("review.check")}</Button>
      </div>

      <Dialog open={approved !== null} onOpenChange={(open) => { if (!open && !sending) setApproved(null) }}>
        <DialogContent className="flex max-h-[88dvh] flex-col gap-0 p-0 sm:max-w-xl">
          <DialogHeader className="p-5 pb-4">
            <DialogTitle>{t("confirm.title")}</DialogTitle>
            <DialogDescription>{t("confirm.body")}</DialogDescription>
          </DialogHeader>
          <div className="grid min-h-0 gap-4 overflow-y-auto px-5 pb-4">
            <Frame>
              <FramePanel className="grid gap-1"><p className="text-xs text-muted-foreground">{t("confirm.to")}</p>{form.hosts.map((item) => <p key={item} dir="ltr" className="font-mono text-sm break-all rtl:text-end">{item}</p>)}</FramePanel>
              <FramePanel className="p-0">
                <dl className="divide-y text-sm">
                  {fields.filter((field) => filled(answers[field.ref])).map((field) => (
                    <div key={field.ref} className="grid gap-0.5 px-4 py-2.5"><dt className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{field.label}</dt><dd className="whitespace-pre-wrap [overflow-wrap:anywhere]"><Shown t={t} field={field} answer={answers[field.ref]} form={form} /></dd></div>
                  ))}
                </dl>
              </FramePanel>
            </Frame>
            {elsewhere.length ? <Alert variant="warning"><AlertTriangleIcon /><AlertTitle>{t("confirm.elsewhere")}</AlertTitle><AlertDescription>{t("confirm.elsewhereBody", { page: new URL(form.url).host, target: elsewhere.join(", ") })}</AlertDescription></Alert> : null}
            <p className="text-xs text-muted-foreground text-pretty">{t("confirm.note")}</p>
          </div>
          <DialogFooter className="mx-0 mb-0 border-t p-4">
            <Button variant="ghost" disabled={sending} onClick={() => setApproved(null)}>{t("confirm.back")}</Button>
            <Button disabled={sending} onClick={send}>{sending ? <Spinner /> : <SendIcon className="rtl:-scale-x-100" />} {sending ? t("confirm.sending") : t("confirm.send")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}

const fileLink = (form: Form, kind: string) => { const id = kind === "cv" ? form.cvRevisionId : form.letterRevisionId; return id ? `/api/revisions/${id}/pdf` : null }

function Shown({ t, field, answer, form }: { t: T; field: FormField; answer: FieldAnswer; form: Form }) {
  if (field.kind === "file") { const href = fileLink(form, String(answer.value)); return href ? <a href={href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium underline-offset-4 hover:underline"><FileTextIcon className="size-3.5" /> {t(answer.value === "cv" ? "files.cv" : "files.letter")}</a> : null }
  if (answer.value === true) return <>{t("yes")}</>
  return <>{Array.isArray(answer.value) ? answer.value.join(", ") : String(answer.value ?? "")}</>
}

function Question({ t, field, answer, form, problem, canDraft, onChange }: { t: T; field: FormField; answer: FieldAnswer | undefined; form: Form; problem: string | null; canDraft: boolean; onChange: (value: FieldAnswer["value"], source?: FieldAnswer["source"]) => void }) {
  const [drafting, startDrafting] = useTransition()
  const [kept, setKept] = useState(false)
  const id = `input-${field.ref}`
  const value = answer?.value ?? null
  const text = typeof value === "string" ? value : ""
  const blocked = isPrivateField(field) || field.kind === "unsupported"
  const typed = ["text", "textarea", "email", "tel", "url", "number", "date"].includes(field.kind)
  const draft = () => startDrafting(async () => {
    const result = await draftFormAnswerAction(form.id, field.ref)
    if (result.ok) onChange(result.value, "drafted")
    else toast(result.message)
  })
  const keep = async () => {
    const result = await saveAnswerAction({ question: field.label, answer: text })
    if (result.ok) setKept(true)
    else toast.error(result.message)
  }
  return (
    <Field id={`field-${field.ref}`} className="gap-2 px-4 py-4" data-invalid={problem && problem !== "missing" ? true : undefined}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
        <FieldLabel htmlFor={typed || field.kind === "checkbox" ? id : undefined} className="min-w-0 flex-1 leading-snug [overflow-wrap:anywhere]">{field.kind === "checkbox" ? <Checkbox id={id} checked={value === true} disabled={blocked} onCheckedChange={(next) => onChange(next === true)} /> : null}{field.label || t("noLabel")}</FieldLabel>
        <span className="flex shrink-0 gap-1.5">
          {answer?.source && filled(answer) ? <Badge variant={answer.source === "matched" || answer.source === "drafted" ? "warning-light" : "secondary"}>{t(`source.${answer.source}`)}</Badge> : null}
          {field.required && !filled(answer) ? <Badge variant="destructive-light">{t("required")}</Badge> : null}
        </span>
      </div>
      {blocked ? <p className="flex items-start gap-2 text-sm text-muted-foreground"><LockIcon className="mt-0.5 size-4 shrink-0" /> {t(isPrivateField(field) ? "blocked.private" : "blocked.unsupported")}</p>
        : field.kind === "textarea" ? <Textarea id={id} value={text} rows={text.length > 300 ? 8 : 4} maxLength={field.maxLength ?? undefined} aria-invalid={Boolean(problem && problem !== "missing")} onChange={(event) => onChange(event.target.value)} />
        : typed ? <Input id={id} type={field.kind === "number" ? "text" : field.kind} inputMode={field.kind === "number" ? "decimal" : undefined} value={text} maxLength={field.maxLength ?? undefined} aria-invalid={Boolean(problem && problem !== "missing")} onChange={(event) => onChange(event.target.value)} />
        : field.kind === "select" || field.kind === "radio" ? (
          <Select value={text || null} onValueChange={(next) => onChange(next)} items={field.options.map((option) => ({ value: option, label: option }))}>
            <SelectTrigger className="w-full" aria-label={field.label}><SelectValue placeholder={t("choose")} /></SelectTrigger>
            <SelectContent>{field.options.map((option) => <SelectItem key={option} value={option}>{option}</SelectItem>)}</SelectContent>
          </Select>
        ) : field.kind === "checkboxes" ? (
          <div className="grid gap-2">{field.options.map((option) => { const chosen = Array.isArray(value) ? value : []; return <label key={option} className="flex items-center gap-2 text-sm"><Checkbox checked={chosen.includes(option)} onCheckedChange={(next) => onChange(next ? [...chosen, option] : chosen.filter((item) => item !== option))} /> {option}</label> })}</div>
        ) : field.kind === "file" ? (
          <div className="flex flex-wrap items-center gap-2">
            {(["cv", "letter"] as const).map((kind) => { const href = fileLink(form, kind); const label = t(kind === "cv" ? "files.cv" : "files.letter"); return href ? <Button key={kind} type="button" size="sm" variant={value === kind ? "default" : "outline"} aria-pressed={value === kind} onClick={() => onChange(value === kind ? null : kind)}>{value === kind ? <CheckIcon /> : <FileTextIcon />} {label}</Button> : null })}
            {typeof value === "string" && fileLink(form, value) ? <a href={fileLink(form, value)!} target="_blank" rel="noreferrer" className="text-sm text-muted-foreground underline-offset-4 hover:underline">{t("files.open")}</a> : null}
            {!form.cvRevisionId && !form.letterRevisionId ? <p className="text-sm text-muted-foreground">{t("files.none")}</p> : null}
          </div>
        ) : null}
      {isPersonalField(field) ? <p className="text-xs text-muted-foreground">{t("personal")}</p> : null}
      {!blocked && typed ? (
        <div className="flex flex-wrap items-center gap-1 empty:hidden">
          {canDraft && ["textarea", "text"].includes(field.kind) && (!text || answer?.source === "drafted") && !isPersonalField(field) ? <Button type="button" size="sm" variant="ghost" disabled={drafting} onClick={draft}>{drafting ? <Spinner /> : <SparklesIcon />} {t("draft")}</Button> : null}
          {answer?.source === "you" && text ? <Button type="button" size="sm" variant="ghost" disabled={kept} onClick={keep}>{kept ? <CheckIcon /> : null} {t(kept ? "kept" : "keep")}</Button> : null}
          {field.maxLength && field.kind === "textarea" ? <span className="ms-auto text-xs text-muted-foreground tabular-nums">{text.length} / {field.maxLength}</span> : null}
        </div>
      ) : null}
    </Field>
  )
}

function Outcome({ t, form, applicationId, link, pending, onRetry }: { t: T; form: Form; applicationId: string; link: string | null; pending: boolean; onRetry: () => void }) {
  const router = useRouter()
  const locale = useLocale()
  const [settling, startTransition] = useTransition()
  const settle = (sent: boolean) => startTransition(async () => {
    const result = await settleFormAction(applicationId, form.id, sent)
    if (!result.ok) toast.error(result.message)
    router.refresh()
  })
  const copy = async (value: string) => { await navigator.clipboard.writeText(value); toast.success(t("copied")) }
  const answered = form.form.fields.filter((field) => filled(form.answers[field.ref]) && field.kind !== "checkbox")
  const state = form.state === "review" || form.state === "cancelled" ? "needs_you" : form.state
  const busy = settling || pending
  if (state === "sending") return <Frame><FramePanel className="flex items-center gap-3 p-6 text-sm"><Spinner /> <span className="flex-1">{t("outcome.sending")}</span><Button size="sm" variant="outline" onClick={() => router.refresh()}>{t("outcome.refresh")}</Button></FramePanel></Frame>
  return (
    <div className="grid gap-6">
      <Alert variant={state === "sent" ? "success" : "warning"}>
        {state === "sent" ? <CircleCheckBigIcon /> : state === "needs_you" ? <HandIcon /> : <AlertTriangleIcon />}
        <AlertTitle>{t(`outcome.${state}.title`)}</AlertTitle>
        <AlertDescription>
          <p>{state === "sent" ? t("outcome.sent.body", { host: form.hosts[0] ?? "", date: form.sentAt ? new Date(form.sentAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) : "" }) : t(`outcome.${state}.body`)}</p>
          {state !== "sent" && form.problem ? <p>{t(`problem.${form.problem}`)}</p> : null}
          {form.refused.length ? <p dir="auto">{t("outcome.refused", { hosts: form.refused.slice(0, 4).join(", ") })}</p> : null}
        </AlertDescription>
      </Alert>
      {state === "sent" ? null : (
        <div className="flex flex-wrap gap-2">
          {link ? <Button nativeButton={false} render={<a href={form.url || link} target="_blank" rel="noreferrer noopener" />}><ExternalLinkIcon /> {t("outcome.open")}</Button> : null}
          <Button variant="outline" disabled={busy} onClick={() => settle(true)}><CheckIcon /> {t("outcome.didSend")}</Button>
          {state === "unclear" ? <Button variant="ghost" disabled={busy} onClick={() => settle(false)}>{t("outcome.didNotSend")}</Button> : <Button variant="ghost" disabled={busy} onClick={onRetry}>{pending ? <Spinner /> : <RotateCwIcon />} {t("review.reread")}</Button>}
        </div>
      )}
      {state !== "sent" && answered.length ? (
        <Frame>
          <FrameHeader><FrameTitle><h2>{t("copyAnswers.title")}</h2></FrameTitle><FrameDescription>{t("copyAnswers.body")}</FrameDescription></FrameHeader>
          <FramePanel className="p-0"><ul className="divide-y">{answered.map((field) => (
            <li key={field.ref} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <div className="min-w-0 flex-1"><p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{field.label}</p><p className="line-clamp-3 whitespace-pre-wrap [overflow-wrap:anywhere]"><Shown t={t} field={field} answer={form.answers[field.ref]} form={form} /></p></div>
              {field.kind === "file" ? null : <Button size="icon-sm" variant="ghost" aria-label={t("copy", { question: field.label })} onClick={() => copy(String(form.answers[field.ref].value))}><CopyIcon /></Button>}
            </li>
          ))}</ul></FramePanel>
        </Frame>
      ) : null}
      {form.screenshot ? (
        <Frame>
          <FrameHeader><FrameTitle><h2>{t("screenshot.title")}</h2></FrameTitle><FrameDescription>{t("screenshot.body")}</FrameDescription></FrameHeader>
          {/* eslint-disable-next-line @next/next/no-img-element -- inline picture kept in the database, not an asset */}
          <FramePanel className="p-0"><img src={`data:image/png;base64,${form.screenshot}`} alt={t("screenshot.alt")} className="w-full" /></FramePanel>
        </Frame>
      ) : null}
    </div>
  )
}
