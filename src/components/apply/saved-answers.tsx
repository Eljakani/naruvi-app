"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { MessageSquareQuoteIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { deleteAnswerAction, saveAnswerAction } from "@/app/[locale]/(app)/applications/apply-actions"
import { Frame, FramePanel } from "@/components/reui/frame"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"

type Item = { id?: string; question: string; answer: string }

/** Answers to the questions forms keep asking, in the person's own words. */
export function SavedAnswers({ answers }: { answers: (Item & { id: string })[] }) {
  const t = useTranslations("answers")
  const router = useRouter()
  const [editing, setEditing] = useState<Item | null>(null)
  const [pending, startTransition] = useTransition()
  const run = (work: () => Promise<{ ok: true } | { ok: false; message: string }>) => startTransition(async () => {
    const result = await work()
    if (!result.ok) return void toast.error(result.message)
    setEditing(null)
    router.refresh()
  })
  return (
    <Dialog onOpenChange={() => setEditing(null)}>
      <DialogTrigger render={<Button variant="outline" />}><MessageSquareQuoteIcon /> {t("open")}</DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>{t("title")}</DialogTitle><DialogDescription>{t("description")}</DialogDescription></DialogHeader>
        {editing ? (
          <form className="grid gap-4" onSubmit={(event) => { event.preventDefault(); run(() => saveAnswerAction({ question: editing.question, answer: editing.answer }, editing.id)) }}>
            <FieldGroup className="gap-3">
              <Field><FieldLabel htmlFor="saved-question">{t("question")}</FieldLabel><Input id="saved-question" required maxLength={300} autoFocus={!editing.question} value={editing.question} onChange={(event) => setEditing({ ...editing, question: event.target.value })} /></Field>
              <Field><FieldLabel htmlFor="saved-answer">{t("answer")}</FieldLabel><Textarea id="saved-answer" required rows={4} maxLength={10_000} autoFocus={Boolean(editing.question)} value={editing.answer} onChange={(event) => setEditing({ ...editing, answer: event.target.value })} /></Field>
            </FieldGroup>
            <div className="flex gap-2">
              {editing.id ? <Button type="button" variant="ghost" className="text-destructive" disabled={pending} onClick={() => run(() => deleteAnswerAction(editing.id!))}><Trash2Icon /> {t("delete")}</Button> : null}
              <Button type="button" variant="ghost" className="ms-auto" disabled={pending} onClick={() => setEditing(null)}>{t("cancel")}</Button>
              <Button type="submit" disabled={pending}>{pending ? <Spinner /> : null} {t("save")}</Button>
            </div>
          </form>
        ) : (
          <div className="grid gap-4">
            {answers.length ? (
              <Frame><FramePanel className="p-0"><ul className="divide-y">{answers.map((item) => (
                <li key={item.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                  <div className="min-w-0 flex-1"><p className="font-medium [overflow-wrap:anywhere]">{item.question}</p><p className="line-clamp-2 text-muted-foreground [overflow-wrap:anywhere]">{item.answer}</p></div>
                  <Button size="icon-sm" variant="ghost" aria-label={t("edit")} onClick={() => setEditing(item)}><PencilIcon /></Button>
                </li>
              ))}</ul></FramePanel></Frame>
            ) : (
              <div className="grid gap-2"><p className="text-sm text-muted-foreground">{t("empty")}</p><div className="flex flex-wrap gap-2">{(["salary", "notice", "permit", "relocation", "remote"] as const).map((key) => <Button key={key} size="sm" variant="secondary" onClick={() => setEditing({ question: t(`suggestions.${key}`), answer: "" })}>{t(`suggestions.${key}`)}</Button>)}</div></div>
            )}
            <Button variant="outline" className="w-fit" onClick={() => setEditing({ question: "", answer: "" })}><PlusIcon /> {t("add")}</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
