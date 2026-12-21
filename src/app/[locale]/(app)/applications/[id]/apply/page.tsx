import Link from "next/link"
import { notFound } from "next/navigation"
import { Suspense } from "react"
import { connection } from "next/server"
import { ArrowLeftIcon } from "lucide-react"
import { getTranslations } from "next-intl/server"
import { ApplyFlow } from "@/components/apply/apply-flow"
import { EntryLogo } from "@/components/profile/entry-logo"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { getApplication } from "@/server/applications/repository"
import { currentLive } from "@/server/apply/live-service"
import { currentForm } from "@/server/apply/service"
import { getLlmConfiguration } from "@/server/settings/llm"

export async function generateMetadata() {
  return { title: (await getTranslations("apply"))("title") }
}

export default function ApplyPage({ params }: PageProps<"/[locale]/applications/[id]/apply">) {
  return <Suspense fallback={<Skeleton className="mx-auto h-96 w-full max-w-3xl rounded-xl" />}><Apply params={params} /></Suspense>
}

async function Apply({ params }: { params: Promise<{ id: string }> }) {
  await connection()
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const [t, application, form, live, llm] = await Promise.all([getTranslations("apply"), getApplication(id), currentForm(id), currentLive(id), getLlmConfiguration()])
  if (!application) notFound()
  const link = application.job.sourceUrl ?? application.job.canonicalUrl
  return (
    <div className={`mx-auto grid w-full gap-6 ${live && (live.running || !form || live.createdAt > form.createdAt.toISOString()) ? "max-w-7xl" : "max-w-3xl"}`}>
      <Button variant="ghost" size="sm" className="w-fit" nativeButton={false} render={<Link href={`/applications/${id}`} />}><ArrowLeftIcon className="rtl:rotate-180" /> {t("back")}</Button>
      <header className="flex items-center gap-4">
        <EntryLogo path={application.job.company?.logoPath} name={application.job.company?.name ?? "?"} size={48} />
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight text-balance">{t("title")}</h1>
          <p className="truncate text-sm text-muted-foreground">{application.job.title}{application.job.company ? ` · ${application.job.company.name}` : ""}</p>
        </div>
      </header>
      <ApplyFlow
        key={`${form?.id ?? "start"}-${live?.id ?? ""}`}
        applicationId={id}
        host={link && URL.canParse(link) ? new URL(link).host : null}
        link={link}
        alreadySent={["submitted", "interviewing", "offer", "rejected", "withdrawn"].includes(application.status)}
        canDraft={llm.configured}
        canLive={llm.configured || (process.env.NODE_ENV === "development" && process.env.NARUVI_LIVE_DEMO === "1")}
        live={live}
        form={form ? { ...form, sentAt: form.sentAt?.toISOString() ?? null, createdAt: form.createdAt.toISOString() } : null}
      />
    </div>
  )
}
