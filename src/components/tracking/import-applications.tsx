"use client"

import { useRef, useState, useTransition } from "react"
import { AlertTriangleIcon, FileSpreadsheetIcon, FileUpIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { importApplicationsAction } from "@/app/[locale]/(app)/applications/actions"
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Frame, FrameHeader, FramePanel, FrameTitle } from "@/components/reui/frame"
import { IconTile } from "@/components/reui/icon-tile"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import { IMPORT_FIELDS, type ImportPreview } from "@/lib/application-import"
import type { Status } from "@/lib/stages"

/** Bring an existing tracker in: choose a file, see how it was read, then save. */
export function ImportApplicationsDialog() {
  const t = useTranslations("importApplications")
  const tl = useTranslations("labels")
  const [open, setOpen] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [over, setOver] = useState(false)
  const [pending, startTransition] = useTransition()
  const input = useRef<HTMLInputElement>(null)

  const send = (chosen: File, save: boolean) =>
    startTransition(async () => {
      const form = new FormData()
      form.set("file", chosen)
      if (save) form.set("save", "yes")
      const result = await importApplicationsAction(form)
      if (!result.ok) return void toast.error(t("failed"), { description: result.message })
      setPreview(result.preview)
      if (!result.saved) return
      toast.success(t("done", { count: result.saved.created }), { description: result.saved.existing ? t("existing", { count: result.saved.existing }) : undefined })
      setOpen(false)
    })

  const choose = (chosen: File) => { setFile(chosen); setPreview(null); send(chosen, false) }

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (pending) return
        setOpen(value)
        if (value) { setFile(null); setPreview(null) }
      }}
    >
      <DialogTrigger render={<Button variant="outline" />}><FileUpIcon /> {t("open")}</DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>
        <button
          type="button"
          disabled={pending}
          onClick={() => input.current?.click()}
          onDragOver={(event) => { event.preventDefault(); setOver(true) }}
          onDragLeave={() => setOver(false)}
          onDrop={(event) => { event.preventDefault(); setOver(false); const dropped = event.dataTransfer.files[0]; if (dropped && !pending) choose(dropped) }}
          className={cn("flex items-center gap-4 rounded-xl border border-dashed p-4 text-start text-sm transition-[background-color,border-color,scale] duration-150 hover:bg-muted/40 focus-visible:outline-2 focus-visible:outline-ring active:scale-[0.99] motion-reduce:active:scale-100", over && "border-primary bg-primary/5")}
        >
          <IconTile variant="frame" size="lg">{pending ? <Spinner /> : file ? <FileSpreadsheetIcon /> : <FileUpIcon />}</IconTile>
          <span className="grid min-w-0"><span className="font-medium [overflow-wrap:anywhere]">{file ? file.name : t("choose")}</span><span className="text-xs text-muted-foreground">{t("formats")}</span></span>
        </button>
        <input
          ref={input}
          type="file"
          accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="hidden"
          onChange={(event) => {
            const chosen = event.target.files?.[0]
            event.target.value = "" // the same file can be chosen again after it was fixed
            if (chosen) choose(chosen)
          }}
        />
        {preview ? <Preview preview={preview} t={t} tl={tl} /> : null}
        <p className="text-xs text-muted-foreground">{t("noAi")}</p>
        <DialogFooter>
          <Button variant="ghost" disabled={pending} onClick={() => setOpen(false)}>{t("cancel")}</Button>
          <Button disabled={!file || !preview?.total || pending} onClick={() => file && send(file, true)}>
            {t("save", { count: preview?.total ?? 0 })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Preview({ preview, t, tl }: { preview: ImportPreview; t: ReturnType<typeof useTranslations<"importApplications">>; tl: ReturnType<typeof useTranslations<"labels">> }) {
  const columns = IMPORT_FIELDS.filter((field) => preview.columns[field])
  if (!preview.columns.company || !preview.columns.title) {
    return <Alert variant="destructive"><AlertTriangleIcon /><AlertTitle>{t("needColumns")}</AlertTitle></Alert>
  }
  return (
    <div className="grid gap-4 text-sm" aria-live="polite">
      <Frame>
        <FrameHeader><FrameTitle><h3>{t("columns")}</h3></FrameTitle></FrameHeader>
        <FramePanel><ul className="flex flex-wrap gap-1.5">{columns.map((field) => <li key={field}><Badge variant="secondary">{preview.columns[field]} → {t(`fields.${field}`)}</Badge></li>)}</ul></FramePanel>
      </Frame>
      <Frame>
        <FrameHeader>
          <FrameTitle><h3>{t("found", { count: preview.total })}</h3></FrameTitle>
          <p className="text-muted-foreground">{Object.entries(preview.statuses).map(([status, count]) => `${count} ${tl(`status.${status as Status}`)}`).join(" · ")}</p>
        </FrameHeader>
        <FramePanel className="p-0">
          <ul className="divide-y">
            {preview.sample.map((item, index) => (
              <li key={index} className="flex items-baseline justify-between gap-3 px-3 py-2">
                <span className="min-w-0 truncate">{item.title} <span className="text-muted-foreground">· {item.company}</span></span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{tl(`status.${item.status}`)}{item.appliedAt ? ` · ${item.appliedAt}` : ""}</span>
              </li>
            ))}
          </ul>
        </FramePanel>
      </Frame>
      {preview.problemCount || preview.over ? (
        <Alert variant="warning">
          <AlertTriangleIcon />
          <AlertTitle>{t("problems", { count: preview.problemCount + preview.over })}</AlertTitle>
          <AlertDescription>
            <ul className="max-h-40 w-full overflow-y-auto text-xs">
              {preview.problems.map((problem, index) => <li key={index} className="[overflow-wrap:anywhere]">{t("line", { row: problem.row })}: {t(`reasons.${problem.reason}`)}{problem.value ? ` (${problem.value.slice(0, 80)})` : ""}</li>)}
              {preview.over ? <li>{t("over", { count: preview.over })}</li> : null}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
    </div>
  )
}
