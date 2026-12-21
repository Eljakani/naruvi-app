import Link from "next/link"
import { notFound } from "next/navigation"
import { scheduleResearch } from "@/server/research/auto"
import { jobResearch } from "@/server/research/service"
import { Suspense } from "react"
import { after, connection } from "next/server"
import { AlertTriangleIcon, ArchiveIcon, ArrowLeftIcon, MousePointerClickIcon, ScanSearchIcon } from "lucide-react"
import { displayFitScore } from "@/server/analysis/match"
import { SectionTabs } from "@/components/applications/section-tabs"
import { JobOverview } from "@/components/jobs/job-overview"
import { AnalysisView } from "@/components/applications/analysis-view"
import { GoalFitNote } from "@/components/applications/goal-fit"
import { goalFit, type GoalJob } from "@/lib/search-goals"
import { getProfile } from "@/server/profile/repository"
import { AnalyzeButton } from "@/components/applications/analyze-button"
import { ApplicationJourney } from "@/components/applications/application-journey"
import { ApplicationProgress } from "@/components/applications/application-progress"
import { ApplicationDocuments } from "@/components/applications/application-documents"
import { db } from "@/server/db/client"
import { documents, entries } from "@/server/db/schema"
import { and, eq } from "drizzle-orm"
import { EntryLogo } from "@/components/profile/entry-logo"
import { ArchiveButton, NextStep } from "@/components/tracking/next-step"
import { ApplicationLabels, CloseApplication } from "@/components/tracking/application-labels"
import { OfferCard } from "@/components/tracking/offer-card"
import { PostingClosed } from "@/components/tracking/posting-closed"
import { readOffer } from "@/lib/offer"
import { openOffers } from "@/server/tracking/offers"
import { getLlmConfiguration } from "@/server/settings/llm"
import { InterviewsCard } from "@/components/tracking/interviews-card"
import { knownLabels } from "@/server/queries/insights"
import { listInterviews } from "@/server/tracking/interviews"
import { INTERVIEW_KINDS, INTERVIEW_RESULTS } from "@/lib/interviews"
import { StatusControl } from "@/components/tracking/status-control"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { listEvents } from "@/server/tracking/service"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { addedWithin, fitCheckState, getApplication } from "@/server/applications/repository"
import { InsightsPending } from "@/components/applications/fit-checking"
import { experienceMonths, levelCheck } from "@/lib/experience"
import { ComposeEmail } from "@/components/mail/compose-email"
import { MailThread } from "@/components/mail/mail-thread"
import { ApplicationPeople } from "@/components/contacts/application-people"
import { contactsForApplication, listContacts } from "@/server/contacts/repository"
import { hasMailbox } from "@/server/mail/account"
import { mailFor, markRead } from "@/server/mail/classify"
import type { CompanyResearch as Research } from "@/server/research/brief"
import { titled } from "@/i18n/metadata"
import { getLocale, getTranslations } from "next-intl/server"

export const generateMetadata = titled("application")

export default function ApplicationPage({ params, searchParams }: PageProps<"/[locale]/applications/[id]">) {
  return (
    <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
      <ApplicationDetail params={params} searchParams={searchParams} />
    </Suspense>
  )
}

async function ApplicationDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const [t, locale] = await Promise.all([getTranslations("application"), getLocale()])
  await connection()
  const { id } = await params
  const { tab: tabParam } = await searchParams
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const [application, events, mail, mailConnected, people, contactOptions, profile, rounds, known, offers, llm, ta] = await Promise.all([getApplication(id), listEvents(id), mailFor(id), hasMailbox(), contactsForApplication(id), listContacts(), getProfile(), listInterviews(id), knownLabels(), openOffers(), getLlmConfiguration(), getTranslations("apply")])
  const drafts = await db.select({ kind: documents.kind, language: documents.language, updatedAt: documents.updatedAt, current: documents.currentRevisionId }).from(documents).where(eq(documents.applicationId, id))
  if (!application) notFound()
  // Opening the application counts as reading its emails.
  if (mail.some((message) => !message.readAt)) after(() => markRead(id))
  const { job } = application
  const fit = profile ? goalFit(profile.goals, { ...job, insights: job.insights as GoalJob["insights"] }, profile.location) : null
  const notSent = ["draft", "parsed", "analyzed", "generated", "ready"].includes(application.status)
  const spontaneous = job.board === "spontaneous"
  // The check runs after the job is saved: its state comes from its run, so a failure is shown instead of vanishing.
  const fitState = spontaneous ? ({ state: "idle" } as const) : await fitCheckState(job.id)
  const fitCheck = fitState.state === "running" || fitState.state === "failed" ? fitState : null
  const checking = fitCheck?.state === "running"
  // Insights are written right after the save; a job that never got any (no model) stops being waited for.
  const insightsPending = !spontaneous && !job.insights && addedWithin(job.createdAt, 5 * 60_000)
  // Skills are one thing, years another: compare the level the job asks for with the experience the profile shows.
  const insights = job.insights as { seniority?: string; yearsRequired?: number | null } | null
  const level = application.analysis && profile && insights
    ? levelCheck(insights, experienceMonths((await db.select({ fields: entries.fields }).from(entries).where(and(eq(entries.profileId, profile.id), eq(entries.kind, "experience"), eq(entries.status, "verified")))).filter((entry) => entry.fields.employment !== "internship" && entry.fields.employment !== "volunteer").map((entry) => (entry.fields.dates ?? {}) as { start?: string; end?: string })))
    : null
  // Not analyzed yet: open on the posting. Otherwise on the analysis, unless asked.
  const tab = tabParam === "overview" || (!application.analysis && tabParam !== "analysis") ? "overview" : "analysis"
  // No research yet: start it in the background; the card fills in when it lands.
  const researching = Boolean(job.company) && !job.company?.research
  const research: Research | null = await jobResearch(job)
  if (researching) scheduleResearch(job.id)
  return (
    <div className="grid gap-4">
      <Button variant="ghost" size="sm" className="w-fit" nativeButton={false} render={<Link href="/applications" />}>
        <ArrowLeftIcon /> {t("back")}
      </Button>
      {/* 1. Who and what: identity on the left, page-level actions (re-check, archive) on the right. */}
      <header className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <EntryLogo path={job.company?.logoPath} name={job.company?.name ?? "?"} size={56} morph={`application-${id}`} />
        <div className="grid min-w-0 flex-1 gap-1">
          <h1 className="text-2xl font-semibold tracking-tight text-balance [overflow-wrap:anywhere]">{job.title}</h1>
          <p className="text-sm text-muted-foreground">
            {job.company ? <Link href={`/companies/${job.company.id}`} className="font-medium text-foreground hover:underline">{job.company.name}</Link> : null}
            {job.location ? ` · ${job.location}` : ""} ·{" "}
            <Link href={`/applications/${application.id}?tab=overview`} scroll={false} className="hover:underline">
              {t("posting")}
            </Link>
          </p>
        </div>
        <div className="flex items-center gap-2 max-sm:w-full">
          {spontaneous || !application.analysis || checking ? null : <AnalyzeButton jobId={job.id} label={t("checkAgain")} variant="outline" />}
          <ArchiveButton id={application.id} archived={Boolean(application.archivedAt)} />
        </div>
      </header>
      {/* 2. What you do with it: stage first, then the everyday actions, as one toolbar. */}
      <div className="flex flex-wrap items-center gap-2 border-y py-2.5">
        <StatusControl id={application.id} status={application.status} company={job.company?.name ?? ""} title={job.title} />
        <span aria-hidden className="mx-1 h-5 w-px bg-border max-sm:hidden" />
        <ApplicationLabels id={application.id} channel={application.channel} roleType={application.roleType} known={known} />
        {notSent ? null : <CloseApplication id={application.id} reason={application.outcomeReason} />}
        <NextStep id={application.id} nextStep={application.nextStep} due={application.nextStepDue?.toISOString() ?? null} />
        {notSent && !spontaneous && job.sourceUrl ? <Button variant="outline" nativeButton={false} render={<Link href={`/applications/${application.id}/apply`} />}><MousePointerClickIcon /> {ta("open")}</Button> : null}
        <ComposeEmail applicationId={application.id} connected={mailConnected} hasReplies={mail.some((message) => message.direction === "in")} />
        {people.length ? null : <ApplicationPeople applicationId={application.id} people={people} options={contactOptions.map((contact) => ({ id: contact.id, name: contact.name, title: contact.title, company: contact.company }))} />}
      </div>
      {application.archivedAt ? (
        <Alert>
          <ArchiveIcon />
          <AlertTitle>{t("archivedOn", { date: application.archivedAt.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" }) })}</AlertTitle>
          <AlertDescription>{t("archivedBody")}</AlertDescription>
        </Alert>
      ) : null}
      {notSent && !application.archivedAt && job.postingClosedAt ? <PostingClosed applicationId={application.id} jobId={job.id} date={job.postingClosedAt.toLocaleDateString(locale, { day: "numeric", month: "long" })} /> : null}
      {/* 3. Where you are: progress and next step beside your documents. */}
      <section aria-label={t("progressAndDocuments")} className="grid gap-3 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <ApplicationProgress applicationId={application.id} jobId={job.id} status={application.status} language={application.language} spontaneous={job.board === "spontaneous"} sourceUrl={job.sourceUrl} cvDraft={drafts.some((doc) => doc.kind === "cv" && Boolean(doc.current))} nextStep={application.nextStep} nextStepDue={application.nextStepDue} company={job.company?.name ?? ""} title={job.title} fitCheck={application.analysis ? null : fitCheck} insightsPending={insightsPending} />
        <ApplicationDocuments
          applicationId={application.id}
          language={application.language}
          coverDecision={(application.analysis?.coverLetter.decision as "required" | "optional" | "not_requested" | "not_mentioned" | undefined) ?? null}
          coverEvidence={application.analysis?.coverLetter.evidence ?? null}
          cv={drafts.find((doc) => doc.kind === "cv" && doc.current && doc.language === application.language) ?? null}
          letter={drafts.find((doc) => doc.kind === "cover_letter" && doc.current && doc.language === application.language) ?? null}
        />
      </section>
      {application.status === "offer" || application.offer ? <OfferCard applicationId={application.id} offer={readOffer(application.offer)} others={offers.filter((item) => item.id !== application.id).length} /> : null}
      {rounds.length || application.status === "interviewing" || application.status === "offer" ? (
        <InterviewsCard
          canPrepare={llm.configured}
          applicationId={application.id}
          interviews={rounds.map((round) => ({ id: round.id, kind: INTERVIEW_KINDS.find((kind) => kind === round.kind) ?? "other", scheduledAt: round.scheduledAt?.toISOString() ?? null, durationMinutes: round.durationMinutes, interviewers: round.interviewers, place: round.place, preparation: round.preparation, questions: round.questions, debrief: round.debrief, result: INTERVIEW_RESULTS.find((result) => result === round.result) ?? "pending" }))}
        />
      ) : null}
      {mail.length || people.length ? (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          {mail.length ? (
            <div className="min-w-0">
              <MailThread messages={mail} applicationId={application.id} connected={mailConnected} status={application.status} />
            </div>
          ) : null}
          <aside className={mail.length ? "grid content-start gap-4 lg:sticky lg:top-4" : "grid gap-4 sm:grid-cols-2 lg:col-span-2"}>
            {people.length ? <ApplicationPeople applicationId={application.id} people={people} options={contactOptions.map((contact) => ({ id: contact.id, name: contact.name, title: contact.title, company: contact.company }))} /> : null}
            <ApplicationJourney createdAt={application.createdAt} events={events} mail={mail} drafts={drafts} />
          </aside>
        </div>
      ) : null}
      {job.board === "spontaneous" ? null : (
        <SectionTabs applicationId={application.id} current={tab === "overview" ? "overview" : "analysis"} fit={application.analysis ? displayFitScore(application.analysis) : null} checking={checking} />
      )}
      {/* A re-check that failed: the earlier result below still stands. */}
      {application.analysis && fitCheck?.state === "failed" ? (
        <Alert>
          <AlertTriangleIcon />
          <AlertTitle>{t("fitFailedTitle")}</AlertTitle>
          <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {fitCheck.error || t("fitFailedBody")}
            <Link href={`/runs/${fitCheck.runId}`} className="font-medium text-foreground underline-offset-4 hover:underline">{t("fitFailedTrace")}</Link>
          </AlertDescription>
        </Alert>
      ) : null}
      {insightsPending && !(checking && !application.analysis) ? <InsightsPending applicationId={application.id} /> : null}
      {job.board === "spontaneous" ? null : <GoalFitNote fit={fit} />}
      {tab === "overview" && job.board !== "spontaneous" ? (
        <JobOverview job={job} />
      ) : !application.analysis && job.board !== "spontaneous" ? (
        <Card className="items-center border-dashed py-10 text-center">
          <CardContent className="grid max-w-md justify-items-center gap-3">
            <span className="grid size-11 place-content-center rounded-full bg-primary/10 text-primary"><ScanSearchIcon className="size-5" /></span>
            <p className={checking ? "cb-shimmer font-medium" : "font-medium"}>{checking ? t("checkingTitle") : t("fitFirst")}</p>
            <p className="text-sm text-muted-foreground">{checking ? t("checkingBody") : t("fitFirstBody")}</p>
            {checking ? null : <AnalyzeButton jobId={job.id} label={fitCheck?.state === "failed" ? t("tryAgain") : undefined} />}
          </CardContent>
        </Card>
      ) : (
        job.board === "spontaneous" ? (
        <Card>
          <CardHeader>
            <CardTitle>{t("spontaneous.title")}</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm text-muted-foreground">
            <p>{t("spontaneous.body", { company: job.company?.name ?? t("spontaneous.thisCompany") })}</p>
            <p>{t("spontaneous.how")}</p>
          </CardContent>
        </Card>
      ) : application.analysis ? <AnalysisView offGoal={fit?.verdict === "blocked"} level={level} analysis={application.analysis} facts={application.facts} research={{ applicationId: application.id, jobId: job.id, company: job.company?.name ?? t("theCompany"), language: application.language, initial: research, researching, logoPath: job.company?.logoPath ?? null }} footer={!mail.length && !people.length ? <ApplicationJourney createdAt={application.createdAt} events={events} mail={mail} drafts={drafts} /> : undefined} /> : null
      )}
      {/* With a fit check, Journey sits inside it (left column); otherwise it closes the page. */}
      {!mail.length && !people.length && !(application.analysis && tab === "analysis" && job.board !== "spontaneous") ? <ApplicationJourney createdAt={application.createdAt} events={events} mail={mail} drafts={drafts} className="max-w-md" /> : null}
    </div>
  )
}
