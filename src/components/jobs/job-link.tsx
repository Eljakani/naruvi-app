"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { ExternalLinkIcon, LinkIcon, PencilIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { setJobLinkAction } from "@/app/[locale]/(app)/jobs/actions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover"
import { Spinner } from "@/components/ui/spinner"

/** The original posting, and a way to correct or add its link. */
export function JobLink({ jobId, url }: { jobId: string; url: string | null }) {
  const t = useTranslations("jobs.link")
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(url ?? "")
  const [error, setError] = useState("")
  const [pending, startTransition] = useTransition()
  const save = () => startTransition(async () => {
    const result = await setJobLinkAction(jobId, draft)
    if (!result.ok) return setError(result.error)
    setOpen(false)
    toast.success(t("saved"))
    router.refresh()
  })
  return (
    <div className="flex items-center gap-1.5">
      {url ? <Button variant="outline" size="sm" nativeButton={false} render={<a href={url} target="_blank" rel="noreferrer" />}><ExternalLinkIcon /> {t("original")}</Button> : null}
      <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) { setDraft(url ?? ""); setError("") } }}>
        <PopoverTrigger render={url ? <Button variant="ghost" size="icon-sm" aria-label={t("edit")} title={t("edit")} /> : <Button variant="outline" size="sm" />}>
          {url ? <PencilIcon /> : <><LinkIcon /> {t("add")}</>}
        </PopoverTrigger>
        <PopoverContent align="end" className="w-96 max-w-[calc(100vw-2rem)]">
          <PopoverHeader>
            <PopoverTitle>{url ? t("edit") : t("add")}</PopoverTitle>
            <PopoverDescription>{t("description")}</PopoverDescription>
          </PopoverHeader>
          <form className="grid gap-2" noValidate onSubmit={(event) => { event.preventDefault(); if (!pending && draft.trim()) save() }}>
            <Input autoFocus type="url" dir="ltr" inputMode="url" maxLength={2000} value={draft} placeholder="https://" aria-label={t("label")} aria-invalid={Boolean(error)} aria-describedby={error ? "job-link-error" : undefined} onFocus={(event) => event.target.select()} onChange={(event) => { setDraft(event.target.value); setError("") }} />
            {error ? <p id="job-link-error" role="alert" className="text-sm text-destructive [overflow-wrap:anywhere]">{error}</p> : null}
            <Button type="submit" size="sm" className="justify-self-end" disabled={pending || !draft.trim() || draft.trim() === url}>{pending ? <Spinner /> : null} {t("save")}</Button>
          </form>
        </PopoverContent>
      </Popover>
    </div>
  )
}
