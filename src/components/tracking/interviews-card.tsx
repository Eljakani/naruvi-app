"use client"

import { useState, useTransition } from "react"
import { Loader2Icon, PencilIcon, PlusIcon, SparklesIcon, Trash2Icon } from "lucide-react"
import { useLocale, useTranslations } from "next-intl"
import { toast } from "sonner"
import { deleteInterviewAction, saveInterviewAction } from "@/app/[locale]/(app)/applications/actions"
import { Badge } from "@/components/reui/badge"
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from "@/components/reui/frame"
import { NumberField, NumberFieldDecrement, NumberFieldGroup, NumberFieldIncrement, NumberFieldInput } from "@/components/reui/number-field"
import { Timeline, TimelineContent, TimelineDate, TimelineHeader, TimelineIndicator, TimelineItem, TimelineSeparator, TimelineTitle } from "@/components/reui/timeline"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Textarea } from "@/components/ui/textarea"
import { Spinner } from "@/components/ui/spinner"
import { prepareInterviewAction } from "@/app/[locale]/(app)/applications/apply-actions"
import { INTERVIEW_KINDS, INTERVIEW_RESULTS, type InterviewInput } from "@/lib/interviews"

export type InterviewItem = InterviewInput & { id: string }
const EMPTY: InterviewInput = { kind: "screening", scheduledAt: null, durationMinutes: 45, interviewers: "", place: "", preparation: "", questions: "", debrief: "", result: "pending" }

const RESULT_TONE = { pending: "secondary", passed: "success-light", failed: "destructive-light", cancelled: "outline" } as const

const pad = (value: number) => String(value).padStart(2, "0")
/** The browser's own time zone, as datetime-local wants it. */
const toLocal = (iso: string | null) => {
  if (!iso) return ""
  const date = new Date(iso)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Every round of the process: who, when, what was asked and how it went. */
export function InterviewsCard({ applicationId, interviews, canPrepare }: { applicationId: string; interviews: InterviewItem[]; canPrepare: boolean }) {
  const t = useTranslations("interviews")
  const locale = useLocale()
  const [editing, setEditing] = useState<InterviewItem | InterviewInput | null>(null)
  return (
    <Frame>
      <FrameHeader className="flex-row items-center gap-3">
        <div className="grid min-w-0 flex-1"><FrameTitle><h2>{t("title")}</h2></FrameTitle><FrameDescription>{interviews.length ? t("count", { count: interviews.length }) : t("empty")}</FrameDescription></div>
        <Button size="sm" variant="outline" onClick={() => setEditing(EMPTY)}><PlusIcon /> {t("add")}</Button>
      </FrameHeader>
      {interviews.length ? (
        <FramePanel>
          <Timeline value={interviews.findLastIndex((item) => item.result === "passed" || item.result === "failed") + 1}>
            {interviews.map((item, index) => (
              <TimelineItem key={item.id} step={index + 1}>
                <TimelineSeparator />
                <TimelineHeader>
                  {item.scheduledAt ? <TimelineDate suppressHydrationWarning dateTime={item.scheduledAt}>{new Date(item.scheduledAt).toLocaleString(locale, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}{item.durationMinutes ? ` · ${t("minutes", { count: item.durationMinutes })}` : ""}</TimelineDate> : null}
                  <div className="flex min-h-7 flex-wrap items-center gap-2">
                    <TimelineTitle>{t(`kind.${item.kind}`)}</TimelineTitle>
                    <Badge variant={RESULT_TONE[item.result]}>{t(`result.${item.result}`)}</Badge>
                    <Button size="icon-sm" variant="ghost" className="ms-auto" aria-label={t("edit")} onClick={() => setEditing(item)}><PencilIcon /></Button>
                  </div>
                </TimelineHeader>
                <TimelineIndicator />
                <TimelineContent className="grid gap-1.5">
                  {[item.interviewers, item.place].filter(Boolean).map((line, position) => <p key={position} className="[overflow-wrap:anywhere]">{line}</p>)}
                  {(["preparation", "questions", "debrief"] as const).map((field) => item[field] ? (
                    <details key={field} open={item[field].length < 400} className="group/notes">
                      <summary className="w-fit cursor-pointer text-xs font-medium underline-offset-4 hover:underline">{t(field)}</summary>
                      <p className="mt-1 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">{item[field]}</p>
                    </details>
                  ) : null)}
                </TimelineContent>
              </TimelineItem>
            ))}
          </Timeline>
        </FramePanel>
      ) : null}
      {editing ? <Editor canPrepare={canPrepare} key={"id" in editing ? editing.id : "new"} applicationId={applicationId} initial={editing} onClose={() => setEditing(null)} /> : null}
    </Frame>
  )
}

function Editor({ applicationId, canPrepare, initial, onClose }: { applicationId: string; canPrepare: boolean; initial: InterviewItem | InterviewInput; onClose: () => void }) {
  const t = useTranslations("interviews")
  const id = "id" in initial ? initial.id : undefined
  const [form, setForm] = useState<InterviewInput>({ kind: initial.kind, scheduledAt: initial.scheduledAt, durationMinutes: initial.durationMinutes, interviewers: initial.interviewers, place: initial.place, preparation: initial.preparation, questions: initial.questions, debrief: initial.debrief, result: initial.result })
  const [when, setWhen] = useState(toLocal(initial.scheduledAt))
  const [pending, startTransition] = useTransition()
  const set = <K extends keyof InterviewInput>(key: K, value: InterviewInput[K]) => setForm((current) => ({ ...current, [key]: value }))
  const tp = useTranslations("prep")
  const [suggesting, startSuggesting] = useTransition()
  const suggest = () => startSuggesting(async () => {
    const result = await prepareInterviewAction(applicationId, form.kind)
    if (!result.ok) return void toast.error(result.message)
    const { questions, ask } = result.value
    const text = [
      ...questions.map((item) => [`• ${item.question}`, ...(item.facts.length ? item.facts.map((fact) => `   ${tp("answerWith", { fact })}`) : [`   ${tp("noFact")}`])].join("\n")),
      ...(ask.length ? [`${tp("ask")}\n${ask.map((item) => `• ${item}`).join("\n")}`] : []),
    ].join("\n\n")
    setForm((current) => ({ ...current, preparation: [current.preparation.trim(), text].filter(Boolean).join("\n\n").slice(0, 10_000) }))
    toast.success(tp("done"))
  })
  const run = (work: () => Promise<{ ok: boolean; message?: string }>) => startTransition(async () => {
    const result = await work()
    if (!result.ok) toast.error(result.message ?? t("failed"))
    else onClose()
  })
  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{id ? t("edit") : t("add")}</DialogTitle>
          <DialogDescription>{t("dialog")}</DialogDescription>
        </DialogHeader>
        <form id="interview-form" onSubmit={(event) => { event.preventDefault(); run(() => saveInterviewAction(applicationId, { ...form, scheduledAt: when ? new Date(when).toISOString() : null }, id)) }}>
          <FieldGroup className="gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel>{t("kindLabel")}</FieldLabel>
                <Select value={form.kind} onValueChange={(value) => value && set("kind", value)} items={INTERVIEW_KINDS.map((value) => ({ value, label: t(`kind.${value}`) }))}>
                  <SelectTrigger aria-label={t("kindLabel")}><SelectValue /></SelectTrigger>
                  <SelectContent>{INTERVIEW_KINDS.map((value) => <SelectItem key={value} value={value}>{t(`kind.${value}`)}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>{t("resultLabel")}</FieldLabel>
                <Select value={form.result} onValueChange={(value) => value && set("result", value)} items={INTERVIEW_RESULTS.map((value) => ({ value, label: t(`result.${value}`) }))}>
                  <SelectTrigger aria-label={t("resultLabel")}><SelectValue /></SelectTrigger>
                  <SelectContent>{INTERVIEW_RESULTS.map((value) => <SelectItem key={value} value={value}>{t(`result.${value}`)}</SelectItem>)}</SelectContent>
                </Select>
              </Field>
              <Field><FieldLabel htmlFor="interview-when">{t("when")}</FieldLabel><Input id="interview-when" type="datetime-local" value={when} onChange={(event) => setWhen(event.target.value)} /></Field>
              <Field><FieldLabel htmlFor="interview-length">{t("length")}</FieldLabel><NumberField id="interview-length" min={5} max={600} step={5} value={form.durationMinutes} onValueChange={(value) => set("durationMinutes", value)}><NumberFieldGroup><NumberFieldDecrement /><NumberFieldInput /><NumberFieldIncrement /></NumberFieldGroup></NumberField></Field>
              <Field><FieldLabel htmlFor="interview-who">{t("interviewers")}</FieldLabel><Input id="interview-who" maxLength={500} value={form.interviewers} onChange={(event) => set("interviewers", event.target.value)} /></Field>
              <Field><FieldLabel htmlFor="interview-place">{t("place")}</FieldLabel><Input id="interview-place" maxLength={500} value={form.place} onChange={(event) => set("place", event.target.value)} /></Field>
            </div>
            {(["preparation", "questions", "debrief"] as const).map((field) => (
              <Field key={field}><div className="flex items-center justify-between gap-2"><FieldLabel htmlFor={`interview-${field}`}>{t(field)}</FieldLabel>{field === "preparation" && canPrepare ? <Button type="button" size="sm" variant="ghost" disabled={suggesting} title={tp("hint")} onClick={suggest}>{suggesting ? <Spinner /> : <SparklesIcon />} {tp("button")}</Button> : null}</div><Textarea id={`interview-${field}`} rows={3} maxLength={10000} value={form[field]} onChange={(event) => set(field, event.target.value)} /></Field>
            ))}
          </FieldGroup>
        </form>
        <DialogFooter>
          {id ? <Button variant="ghost" className="me-auto text-destructive" disabled={pending} onClick={() => run(() => deleteInterviewAction(applicationId, id))}><Trash2Icon /> {t("delete")}</Button> : null}
          <Button variant="ghost" disabled={pending} onClick={onClose}>{t("cancel")}</Button>
          <Button type="submit" form="interview-form" disabled={pending}>{pending ? <Loader2Icon className="animate-spin" /> : null} {t("save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
