"use client"

import { useRef, useState, useTransition } from "react"
import Link from "next/link"
import { LinkIcon, ListPlusIcon, ScanSearchIcon } from "lucide-react"
import { useFormatter, useTranslations } from "next-intl"
import { toast } from "sonner"
import { addJobLinkAction, checkFitsAction, finishLinksAction } from "@/app/[locale]/(app)/jobs/actions"
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Frame, FrameHeader, FramePanel, FrameTitle } from "@/components/reui/frame"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Progress } from "@/components/ui/progress"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { linksIn, MAX_LINKS } from "@/lib/job-links"
import type { AddedLink } from "@/server/jobs/bulk"

type Row = { url: string; result: AddedLink | "waiting" | "reading" }
type Use = Awaited<ReturnType<typeof finishLinksAction>>

const VARIANT = { added: "success-light", known: "secondary", failed: "warning-light" } as const
const short = (url: string) => url.replace(/^https?:\/\/(www\.)?/, "")

/** Paste a list of links; each job is saved as its page is read. AI only comes in if the person then asks for it. */
export function AddLinksDialog() {
  const t = useTranslations("bulkLinks")
  const format = useFormatter()
  const [open, setOpen] = useState(false)
  const [text, setText] = useState("")
  const [rows, setRows] = useState<Row[]>([])
  const [running, setRunning] = useState(false)
  const [use, setUse] = useState<Use>(null)
  const [checking, startChecking] = useTransition()
  const stopped = useRef(false)

  const found = linksIn(text)
  const links = found.slice(0, MAX_LINKS)
  const done = rows.filter((row) => typeof row.result === "object").length
  const added = rows.flatMap(({ result }) => (typeof result === "object" && result.state === "added" ? [result.jobId] : []))

  const run = async () => {
    stopped.current = false
    setRunning(true)
    setRows(links.map((url) => ({ url, result: "waiting" })))
    const set = (index: number, result: Row["result"]) => setRows((all) => all.map((row, i) => (i === index ? { ...row, result } : row)))
    try {
      for (const [index, url] of links.entries()) {
        if (stopped.current) break
        set(index, "reading")
        const result = await addJobLinkAction(url)
        if (!result.ok) { toast.error(result.error); set(index, "waiting"); break }
        set(index, result.data)
      }
      setUse(await finishLinksAction())
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error))
    }
    // Links never reached are dropped from the list: they are still in the text box.
    setRows((all) => all.filter((row) => typeof row.result === "object"))
    setRunning(false)
  }

  const check = () => startChecking(async () => {
    const result = await checkFitsAction(added)
    if (!result.ok) return void toast.error(result.error)
    toast.success(t("fitStarted"), { description: t("fitStartedBody") })
    setOpen(false)
  })

  return (
    <Dialog open={open} onOpenChange={(value) => { if (running || checking) return; setOpen(value); if (value) { setRows([]); setText(""); setUse(null) } }}>
      <DialogTrigger render={<Button variant="outline" />}><ListPlusIcon /> {t("open")}</DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("title")}</DialogTitle>
          <DialogDescription>{t("description")}</DialogDescription>
        </DialogHeader>

        {rows.length ? (
          <>
            <Frame>
              <FrameHeader className="gap-2">
                <FrameTitle className="flex items-center gap-2 tabular-nums" aria-live="polite">{running ? <Spinner /> : null}{t("progress", { done, total: rows.length })}</FrameTitle>
                {running ? <Progress value={(done / rows.length) * 100} aria-label={t("title")} /> : null}
              </FrameHeader>
              <FramePanel className="p-0">
                <ul className="max-h-72 divide-y overflow-y-auto">
                  {rows.map(({ url, result }) => (
                    <li key={url} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                      <div className="grid min-w-0 flex-1">
                        {typeof result === "object" && result.state !== "failed" ? (
                          <Link href={`/jobs/${result.jobId}`} className="truncate font-medium underline-offset-4 hover:underline">{result.title} · {result.company}</Link>
                        ) : <span dir="ltr" className="truncate text-start text-muted-foreground">{short(url)}</span>}
                        {typeof result === "object" && result.state === "failed" ? (
                          <span className="text-xs text-muted-foreground">{t(result.reason)} <Link href={`/jobs?url=${encodeURIComponent(url)}`} onClick={() => setOpen(false)} className="font-medium text-foreground underline underline-offset-4">{t("review")}</Link></span>
                        ) : null}
                      </div>
                      {typeof result === "object" ? <Badge variant={VARIANT[result.state]}>{t(result.state)}</Badge> : <span className="text-xs text-muted-foreground">{t(result)}</span>}
                    </li>
                  ))}
                </ul>
              </FramePanel>
            </Frame>
            {!running && added.length ? (
              <Alert>
                <ScanSearchIcon />
                <AlertTitle>{t("fitTitle")}</AlertTitle>
                <AlertDescription>
                  {use ? `${t("fitUse", { count: added.length, tokens: format.number(use.tokens * added.length, { maximumSignificantDigits: 2 }) })}${use.costUsd ? ` ${t("fitCost", { cost: format.number(use.costUsd * added.length, { style: "currency", currency: "USD", maximumSignificantDigits: 2 }) })}` : ""}` : t("fitUnknown", { count: added.length })}
                </AlertDescription>
              </Alert>
            ) : null}
          </>
        ) : (
          <div className="grid gap-2">
            <Label htmlFor="bulk-links">{t("label")}</Label>
            <Textarea id="bulk-links" dir="ltr" value={text} onChange={(event) => setText(event.target.value)} placeholder={t("placeholder")} className="max-h-72 min-h-36 font-mono text-xs [overflow-wrap:anywhere]" autoFocus />
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite"><LinkIcon className="size-3.5" />{t("found", { count: found.length })}{found.length > MAX_LINKS ? ` · ${t("tooMany", { max: MAX_LINKS })}` : ""}</p>
          </div>
        )}

        <DialogFooter>
          {running ? <Button variant="outline" onClick={() => { stopped.current = true }}>{t("stop")}</Button>
            : rows.length ? (
              <>
                <Button variant="outline" disabled={checking} onClick={() => setOpen(false)}>{t("close")}</Button>
                {added.length ? <Button disabled={checking} onClick={check}>{checking ? <Spinner /> : null}{t("fit", { count: added.length })}</Button> : <Button onClick={() => setRows([])}>{t("another")}</Button>}
              </>
            ) : <Button disabled={!links.length} onClick={() => void run()}>{t("start", { count: links.length })}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
