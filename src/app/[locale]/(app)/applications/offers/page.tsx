import Link from "next/link"
import { Suspense } from "react"
import { connection } from "next/server"
import { getFormatter, getTranslations } from "next-intl/server"
import { OtterEmpty } from "@/components/naruvi/otter"
import { PageHeader } from "@/components/page-header"
import { EntryLogo } from "@/components/profile/entry-logo"
import { Alert, AlertTitle } from "@/components/reui/alert"
import { Badge } from "@/components/reui/badge"
import { Frame, FramePanel } from "@/components/reui/frame"
import { Skeleton } from "@/components/ui/skeleton"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { bestOffers, daysUntil, yearlyTotal, type Offer } from "@/lib/offer"
import { openOffers } from "@/server/tracking/offers"

export async function generateMetadata() {
  return { title: (await getTranslations("offers"))("pageTitle") }
}

export default async function OffersPage() {
  const t = await getTranslations("offers")
  return <><PageHeader title={t("pageTitle")} description={t("pageDescription")} /><Suspense fallback={<Skeleton className="h-80 rounded-xl" />}><Comparison /></Suspense></>
}

const ROWS = ["total", "salary", "bonus", "answerBy", "startDate", "location", "remoteDays", "vacationDays", "extras", "notes"] as const

async function Comparison() {
  await connection()
  const [t, format, offers] = await Promise.all([getTranslations("offers"), getFormatter(), openOffers()])
  if (!offers.length) return <OtterEmpty pose="celebrating-progress" title={t("empty.title")}>{t("empty.body")}</OtterEmpty>
  const best = bestOffers(offers)
  const now = new Date().getTime()
  const money = (value: number | null, offer: Offer) => (value === null ? null : format.number(value, { style: "currency", currency: offer.currency, maximumFractionDigits: 0 }))
  const date = (value: string | null) => (value ? format.dateTime(new Date(`${value}T12:00:00`), { dateStyle: "medium" }) : null)
  const cell = (row: (typeof ROWS)[number], offer: Offer) => {
    if (row === "total") return money(yearlyTotal(offer), offer)
    if (row === "salary") { const value = money(offer.salary, offer); return value && `${value} / ${t(`periods.${offer.period}`).toLowerCase()}` }
    if (row === "bonus") return money(offer.bonus, offer)
    if (row === "startDate") return date(offer.startDate)
    if (row === "answerBy") {
      if (!offer.answerBy) return null
      const left = daysUntil(offer.answerBy, now)
      return <span className="inline-flex flex-wrap items-center gap-2">{date(offer.answerBy)} <Badge variant={left < 0 ? "outline" : left <= 3 ? "destructive-light" : "secondary"}>{left < 0 ? t("late") : t("daysLeft", { count: left })}</Badge></span>
    }
    return offer[row]?.toString() || null
  }
  return (
    <div className="grid gap-4">
      {new Set(offers.map(({ offer }) => offer.currency)).size > 1 ? <Alert><AlertTitle>{t("mixed")}</AlertTitle></Alert> : null}
      <Frame>
        <FramePanel className="p-0">
          <Table>
            <TableHeader><TableRow><TableHead className="sticky start-0 z-10 min-w-32 bg-card" />{offers.map((item) => (
              <TableHead key={item.id} className="h-auto min-w-52 py-3 align-top"><Link href={`/applications/${item.id}`} className="flex items-center gap-2.5 whitespace-normal hover:underline"><EntryLogo path={item.logoPath} name={item.company || "?"} size={32} /><span className="grid"><span className="font-medium text-foreground">{item.company}</span><span className="text-xs font-normal text-muted-foreground">{item.title}</span></span></Link></TableHead>
            ))}</TableRow></TableHeader>
            <TableBody>{ROWS.filter((row) => offers.some(({ offer }) => cell(row, offer))).map((row) => (
              <TableRow key={row}><TableHead scope="row" className="sticky start-0 z-10 bg-card font-normal text-muted-foreground">{t(row)}</TableHead>{offers.map((item) => (
                <TableCell key={item.id} className={row === "total" ? "text-base font-semibold tabular-nums" : "whitespace-normal tabular-nums [overflow-wrap:anywhere]"}>
                  {cell(row, item.offer) ?? <span className="font-normal text-muted-foreground">{t("unknown")}</span>} {row in best && best[row as keyof typeof best] === item.id ? <Badge variant="success-light" className="ms-1 align-middle">{t("best")}</Badge> : null}
                </TableCell>
              ))}</TableRow>
            ))}</TableBody>
          </Table>
        </FramePanel>
      </Frame>
    </div>
  )
}
