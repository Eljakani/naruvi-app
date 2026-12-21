"use client"

import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { CheckIcon, LightbulbIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { decideSuggestionAction } from "@/app/[locale]/(app)/applications/apply-actions"
import { Frame, FrameDescription, FrameFooter, FrameHeader, FramePanel, FrameTitle } from "@/components/reui/frame"
import { IconTile } from "@/components/reui/icon-tile"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Spinner } from "@/components/ui/spinner"
import type { WaitingSuggestion } from "@/server/profile/suggestions"

/** What agents proposed for the profile, each decided by the person. */
export function ProfileSuggestions({ items }: { items: WaitingSuggestion[] }) {
  const t = useTranslations("suggestions")
  if (!items.length) return null
  return (
    <Frame>
      <FrameHeader className="flex-row items-center gap-3"><IconTile variant="soft" size="sm"><LightbulbIcon /></IconTile><div><FrameTitle><h2>{t("title")}</h2></FrameTitle><FrameDescription>{t("description", { count: items.length })}</FrameDescription></div></FrameHeader>
      {items.map((item) => <Suggestion key={item.id} item={item} />)}
      <FrameFooter><p className="text-xs text-muted-foreground">{t("check")}</p></FrameFooter>
    </Frame>
  )
}

function Suggestion({ item }: { item: WaitingSuggestion }) {
  const t = useTranslations("suggestions")
  const router = useRouter()
  const { content } = item
  const parts = content.kind === "facts" ? content.facts : content.kind === "skills" ? content.skills : []
  const [picked, setPicked] = useState(parts)
  const [pending, startTransition] = useTransition()
  const decide = (accept: boolean) => startTransition(async () => {
    const result = await decideSuggestionAction(item.id, accept, content.kind === "summary" ? undefined : picked)
    if (!result.ok) toast.error(result.message)
    router.refresh()
  })
  return (
    <FramePanel className="grid gap-3">
      <div className="grid gap-0.5"><p className="text-sm font-medium">{content.kind === "summary" ? t("summary", { language: content.language.toUpperCase() }) : t(content.kind, { entry: item.entry ?? "" })}</p>{item.reason ? <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">{t("reason", { reason: item.reason })}</p> : null}</div>
      {content.kind === "summary" ? <p className="text-sm text-pretty whitespace-pre-wrap [overflow-wrap:anywhere]">{content.text}</p> : (
        <ul className="grid gap-2">{parts.map((part) => <li key={part}><label className="flex items-start gap-2 text-sm"><Checkbox className="mt-0.5" checked={picked.includes(part)} onCheckedChange={(next) => setPicked(next ? [...picked, part] : picked.filter((value) => value !== part))} /><span className="min-w-0 [overflow-wrap:anywhere]">{part}</span></label></li>)}</ul>
      )}
      <div className="flex gap-2"><Button size="sm" disabled={pending || (content.kind !== "summary" && !picked.length)} onClick={() => decide(true)}>{pending ? <Spinner /> : <CheckIcon />} {t("accept")}</Button><Button size="sm" variant="ghost" disabled={pending} onClick={() => decide(false)}>{t("decline")}</Button></div>
    </FramePanel>
  )
}
