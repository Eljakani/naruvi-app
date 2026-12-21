"use client"

import { useTransition } from "react"
import { useRouter } from "next/navigation"
import { CircleOffIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { closeApplicationAction } from "@/app/[locale]/(app)/applications/actions"
import { postingStillOpenAction } from "@/app/[locale]/(app)/applications/apply-actions"
import { Alert, AlertDescription, AlertTitle } from "@/components/reui/alert"
import { Button } from "@/components/ui/button"

export function PostingClosed({ applicationId, jobId, date }: { applicationId: string; jobId: string; date: string }) {
  const t = useTranslations("posting")
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const run = (work: () => Promise<{ ok: boolean; message?: string }>) => startTransition(async () => {
    const result = await work()
    if (!result.ok) toast.error(result.message)
    router.refresh()
  })
  return (
    <Alert variant="warning">
      <CircleOffIcon />
      <AlertTitle>{t("closed")}</AlertTitle>
      <AlertDescription>
        <p>{t("body", { date })}</p>
        <div className="mt-2 flex flex-wrap gap-2"><Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => closeApplicationAction(applicationId, "position_closed"))}>{t("close")}</Button><Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => postingStillOpenAction(applicationId, jobId))}>{t("stillOpen")}</Button></div>
      </AlertDescription>
    </Alert>
  )
}
