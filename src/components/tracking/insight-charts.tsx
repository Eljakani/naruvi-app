import type { CSSProperties, ReactNode } from "react"
import { getFormatter, getTranslations } from "next-intl/server"
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from "@/components/reui/frame"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { axisTop, MIN_REPLIES, MIN_SAMPLE, type progress, type Activity, type replyTimes } from "@/lib/outcomes"

type Props = { progress: ReturnType<typeof progress>; activity: Activity | null; replies: ReturnType<typeof replyTimes> }

/** The person's search at a glance. One hue throughout; every exact value is a label, a tooltip or in the tables below. */
export async function InsightCharts({ progress, activity, replies }: Props) {
  const [t, all, format] = await Promise.all([getTranslations("insights.charts"), getTranslations("insights"), getFormatter()])
  const share = (value: number) => format.number(value, { style: "percent", maximumFractionDigits: 0 })
  const periods = activity?.periods ?? []
  const byWeek = activity?.unit === "week"
  const date = (time: number) => format.dateTime(new Date(time), byWeek ? { day: "numeric", month: "short", timeZone: "UTC" } : { month: "short", timeZone: "UTC" })
  const name = (time: number) => (byWeek ? t("weekOf", { date: date(time) }) : format.dateTime(new Date(time), { month: "long", year: "numeric", timeZone: "UTC" }))
  const steps = [
    { label: all("sent"), value: progress.sent },
    { label: all("interviews"), value: progress.interviews },
    { label: all("offers"), value: progress.offers },
  ]
  const top = axisTop(Math.max(0, ...periods.map((period) => period.sent)))
  const labelEvery = Math.ceil(periods.length / 5)
  const replyTop = Math.max(1, ...(replies?.buckets ?? []))

  return (
    <>
      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label={all("sent")}>{format.number(progress.sent)}</Tile>
        <Tile label={all("rate")} quiet={progress.sent < MIN_SAMPLE}>{progress.sent < MIN_SAMPLE ? t("notEnough") : share(progress.interviews / progress.sent)}</Tile>
        <Tile label={t("waitingNow")}>{format.number(progress.waiting)}</Tile>
        <Tile label={t("typicalReply")} quiet={!replies}>{replies ? t("days", { count: replies.median }) : t("notEnough")}</Tile>
      </dl>

      {periods.length ? (
        <Frame>
          <FrameHeader className="flex-row flex-wrap items-end justify-between gap-x-6 gap-y-2">
            <div><FrameTitle><h2>{t(byWeek ? "weekly" : "monthly")}</h2></FrameTitle><FrameDescription>{t("weeklyHint")}</FrameDescription></div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <li className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-[3px] bg-mark" />{t("ledToInterview")}</li>
              <li className="flex items-center gap-1.5"><span aria-hidden className="size-2.5 rounded-[3px] bg-mark-quiet" />{t("noInterview")}</li>
            </ul>
          </FrameHeader>
          <FramePanel>
            <div className="flex gap-2">
              <div aria-hidden className="flex h-44 flex-col justify-between text-end text-xs leading-none text-muted-foreground tabular-nums">
                {[top, top / 2, 0].map((tick) => <span key={tick} className="-my-1.5 leading-3">{format.number(tick)}</span>)}
              </div>
              <div className="min-w-0 flex-1">
                <div className="relative h-44">
                  <div aria-hidden className="absolute inset-0 flex flex-col justify-between">{[0, 1, 2].map((line) => <span key={line} className="h-px bg-border" />)}</div>
                  <ul className="relative flex h-full">
                    {periods.map((period, index) => {
                      const rest = period.sent - period.interviews
                      const detail = [name(period.start), `${all("sent")}: ${period.sent}`, `${t("ledToInterview")}: ${period.interviews}`]
                      return (
                        <li key={period.start} className="h-full min-w-0 flex-1">
                          <Tooltip>
                            <TooltipTrigger aria-label={detail.join(", ")} className="group flex h-full w-full cursor-default items-end justify-center rounded-sm outline-none hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring">
                              <span className="naruvi-rise flex w-[62%] max-w-6 flex-col gap-0.5" style={{ height: `${(period.sent / top) * 100}%`, "--i": index } as CSSProperties}>
                                {rest ? <span className="min-h-0 rounded-t-[4px] bg-mark-quiet" style={{ flex: rest }} /> : null}
                                {period.interviews ? <span className={`min-h-0 bg-mark ${rest ? "" : "rounded-t-[4px]"}`} style={{ flex: period.interviews }} /> : null}
                              </span>
                            </TooltipTrigger>
                            <TooltipContent className="flex-col items-start gap-0.5 tabular-nums">
                              <span className="opacity-75">{detail[0]}</span>
                              <span><strong>{format.number(period.sent)}</strong> {all("sent")}</span>
                              <span><strong>{format.number(period.interviews)}</strong> {t("ledToInterview")}</span>
                            </TooltipContent>
                          </Tooltip>
                        </li>
                      )
                    })}
                  </ul>
                </div>
                {/* Counted back from this week, so the newest one always carries its date. */}
                <div aria-hidden className="mt-2 flex h-4 text-xs text-muted-foreground">
                  {periods.map((period, index) => (
                    <span key={period.start} className="relative min-w-0 flex-1">
                      {(periods.length - 1 - index) % labelEvery === 0 ? <span className={index === periods.length - 1 ? "absolute end-0 whitespace-nowrap" : "absolute inset-x-1/2 flex justify-center whitespace-nowrap"}>{date(period.start)}</span> : null}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </FramePanel>
        </Frame>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Frame>
          <FrameHeader><FrameTitle><h2>{t("funnel")}</h2></FrameTitle><FrameDescription>{t("funnelHint")}</FrameDescription></FrameHeader>
          <FramePanel className="flex-1">
            <ul className="grid gap-4">
              {steps.map((step, index) => (
                <li key={step.label}>
                  <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                    <span>{step.label}</span>
                    <span className="text-xs text-muted-foreground tabular-nums">{index && progress.sent >= MIN_SAMPLE ? `${t("ofSent", { share: share(step.value / progress.sent) })} · ` : ""}<strong className="text-sm font-semibold text-foreground">{format.number(step.value)}</strong></span>
                  </div>
                  <div aria-hidden className="h-5">
                    {step.value ? <div className="naruvi-extend h-full min-w-1 rounded-e-[4px] bg-mark" style={{ width: `${(step.value / progress.sent) * 100}%`, "--i": index } as CSSProperties} /> : <div className="h-full w-px bg-border" />}
                  </div>
                </li>
              ))}
            </ul>
          </FramePanel>
        </Frame>

        <Frame>
          <FrameHeader><FrameTitle><h2>{t("replies")}</h2></FrameTitle><FrameDescription>{replies ? t("repliesHint", { count: replies.count, days: replies.median }) : t("repliesFew", { min: MIN_REPLIES })}</FrameDescription></FrameHeader>
          <FramePanel className="flex flex-1 flex-col justify-end">
            {replies ? (
              <ul className="flex h-44">
                {replies.buckets.map((count, index) => (
                  <li key={index} className="flex min-w-0 flex-1 flex-col items-center">
                    <span className="flex min-h-0 w-full flex-1 flex-col items-center justify-end border-b">
                      <span className="mb-1 text-xs font-medium tabular-nums"><span aria-hidden>{format.number(count)}</span><span className="sr-only">{t("replyCount", { count })}</span></span>
                      <span aria-hidden className="naruvi-rise w-6 shrink-0 rounded-t-[4px] bg-mark" style={{ height: `${(count / replyTop) * 82}%`, "--i": index * 3 } as CSSProperties} />
                    </span>
                    <span className="mt-2 text-center text-xs text-muted-foreground">{index === replies.buckets.length - 1 ? t("later") : t("weekRange", { week: index + 1 })}</span>
                  </li>
                ))}
              </ul>
            ) : <p className="m-auto py-10 text-sm text-muted-foreground">{t("notEnough")}</p>}
          </FramePanel>
        </Frame>
      </div>
    </>
  )
}

function Tile({ label, quiet, children }: { label: string; quiet?: boolean; children: ReactNode }) {
  return (
    <div className="flex flex-col justify-between gap-1 rounded-xl border bg-card px-4 py-3.5">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className={quiet ? "text-sm leading-8 text-muted-foreground" : "text-2xl font-semibold tracking-tight"}>{children}</dd>
    </div>
  )
}
