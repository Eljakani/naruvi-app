import { Suspense } from "react"
import { connection } from "next/server"
import { getTranslations } from "next-intl/server"
import { LightbulbIcon } from "lucide-react"
import { OtterEmpty } from "@/components/naruvi/otter"
import { InsightCharts } from "@/components/tracking/insight-charts"
import { PageHeader } from "@/components/page-header"
import { Alert, AlertTitle } from "@/components/reui/alert"
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from "@/components/reui/frame"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { MIN_SAMPLE, type OutcomeDimension } from "@/lib/outcomes"
import { cn } from "@/lib/utils"
import { getInsights } from "@/server/queries/insights"

export async function generateMetadata() {
  return { title: (await getTranslations("nav.items"))("insights.title") }
}

export default async function InsightsPage() {
  const t = await getTranslations("insights")
  return (
    <>
      <PageHeader title={t("title")} description={t("description")} />
      <Suspense fallback={<Skeleton className="h-80 rounded-xl" />}><Insights /></Suspense>
    </>
  )
}

const percent = (value: number) => `${Math.round(value * 100)}%`

async function Insights() {
  await connection()
  const [t, data] = await Promise.all([getTranslations("insights"), getInsights()])
  if (!data.sent) return <OtterEmpty pose="planning-next-step" title={t("empty.title")}>{t("empty.body")}</OtterEmpty>
  const name = (id: OutcomeDimension, label: string) => (id === "tailoredCv" ? t(label === "yes" ? "tailored" : "notTailored") : id === "language" ? label.toUpperCase() : label)
  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted-foreground">{t("basis", { count: data.sent, min: MIN_SAMPLE })}</p>
      <InsightCharts progress={data.progress} activity={data.activity} replies={data.replies} />
      {data.dimensions.map(({ id, groups, finding }) => (
        <Frame key={id}>
          <FrameHeader>
            <FrameTitle><h2>{t(`by.${id}`)}</h2></FrameTitle>
            <FrameDescription>
              {finding ? (
                <span className="flex items-start gap-1.5 text-foreground"><LightbulbIcon className="mt-0.5 size-4 shrink-0 text-brand" /> {t("finding", { best: name(id, finding.best.label), bestRate: percent(finding.best.rate), worst: name(id, finding.worst.label), worstRate: percent(finding.worst.rate) })}</span>
              ) : t("noFinding")}
            </FrameDescription>
          </FrameHeader>
          <FramePanel className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t(`by.${id}`)}</TableHead>
                  <TableHead className="text-end">{t("sent")}</TableHead>
                  <TableHead className="text-end">{t("interviews")}</TableHead>
                  <TableHead className="hidden text-end sm:table-cell">{t("offers")}</TableHead>
                  <TableHead className="hidden text-end sm:table-cell">{t("declined")}</TableHead>
                  <TableHead className="hidden text-end sm:table-cell">{t("waiting")}</TableHead>
                  <TableHead className="text-end">{t("rate")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody className="tabular-nums">
                {groups.map((group) => (
                  <TableRow key={group.label} className={cn(!group.enough && "text-muted-foreground")}>
                    <TableCell className="max-w-56 truncate font-medium">{name(id, group.label)}</TableCell>
                    <TableCell className="text-end">{group.sent}</TableCell>
                    <TableCell className="text-end">{group.interviews}</TableCell>
                    <TableCell className="hidden text-end sm:table-cell">{group.offers}</TableCell>
                    <TableCell className="hidden text-end sm:table-cell">{group.declined}</TableCell>
                    <TableCell className="hidden text-end sm:table-cell">{group.waiting}</TableCell>
                    <TableCell className="text-end">{group.enough ? (
                      <span className="inline-flex items-center gap-2"><span aria-hidden className="hidden h-2 w-24 overflow-hidden rounded-full bg-muted sm:block"><span className="naruvi-extend block h-full rounded-full bg-mark" style={{ width: percent(group.rate) }} /></span>{percent(group.rate)}</span>
                    ) : t("tooFew")}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {(id === "channel" || id === "roleType") && data.unlabelled[id] ? <p className="border-t px-4 py-2.5 text-xs text-muted-foreground">{t("unlabelled", { count: data.unlabelled[id] })}</p> : null}
          </FramePanel>
        </Frame>
      ))}
      {data.dimensions.some(({ id }) => id === "channel" || id === "roleType") ? null : <Alert><LightbulbIcon /><AlertTitle>{t("addLabels")}</AlertTitle></Alert>}
    </div>
  )
}
