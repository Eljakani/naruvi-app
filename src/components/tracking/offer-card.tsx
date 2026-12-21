"use client"

import Link from "next/link"
import { useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { PencilIcon, PlusIcon, ScaleIcon } from "lucide-react"
import { useFormatter, useTranslations } from "next-intl"
import { toast } from "sonner"
import { saveOfferAction } from "@/app/[locale]/(app)/applications/apply-actions"
import { Frame, FrameDescription, FrameHeader, FramePanel, FrameTitle } from "@/components/reui/frame"
import { NumberField, NumberFieldDecrement, NumberFieldGroup, NumberFieldIncrement, NumberFieldInput } from "@/components/reui/number-field"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Field, FieldLabel } from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { EMPTY_OFFER, OFFER_PERIODS, yearlyTotal, type Offer } from "@/lib/offer"

export function OfferCard({ applicationId, offer, others }: { applicationId: string; offer: Offer | null; /** Other open offers to compare with. */ others: number }) {
  const t = useTranslations("offers")
  const format = useFormatter()
  const total = offer ? yearlyTotal(offer) : null
  const facts = offer ? ([
    ["total", total === null ? "" : format.number(total, { style: "currency", currency: offer.currency, maximumFractionDigits: 0 })],
    ["answerBy", offer.answerBy ? format.dateTime(new Date(`${offer.answerBy}T12:00:00`), { dateStyle: "medium" }) : ""],
    ["remoteDays", offer.remoteDays?.toString() ?? ""], ["vacationDays", offer.vacationDays?.toString() ?? ""], ["location", offer.location],
  ] as const).filter(([, value]) => value) : []
  return (
    <Frame>
      <FrameHeader className="flex-row flex-wrap items-center gap-3">
        <div className="grid min-w-56 flex-1"><FrameTitle><h2>{t("title")}</h2></FrameTitle><FrameDescription>{t("description")}</FrameDescription></div>
        {offer && others ? <Button size="sm" variant="ghost" nativeButton={false} render={<Link href="/applications/offers" />}><ScaleIcon /> {t("compare")}</Button> : null}
        <OfferDialog applicationId={applicationId} offer={offer} />
      </FrameHeader>
      {facts.length ? <FramePanel><dl className="grid grid-cols-2 gap-4 sm:grid-cols-3">{facts.map(([key, value]) => <div key={key}><dt className="text-xs text-muted-foreground">{t(key)}</dt><dd className="font-medium tabular-nums [overflow-wrap:anywhere]">{value}</dd></div>)}</dl></FramePanel> : null}
    </Frame>
  )
}

function OfferDialog({ applicationId, offer }: { applicationId: string; offer: Offer | null }) {
  const t = useTranslations("offers")
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState<Offer>(offer ?? EMPTY_OFFER)
  const [pending, startTransition] = useTransition()
  const set = <K extends keyof Offer>(key: K, value: Offer[K]) => setForm((current) => ({ ...current, [key]: value }))
  const save = () => startTransition(async () => {
    const result = await saveOfferAction(applicationId, form)
    if (!result.ok) return void toast.error(result.message)
    setOpen(false)
    router.refresh()
  })
  const number = (key: "salary" | "bonus" | "remoteDays" | "vacationDays", max: number, step = 1) => (
    <Field><FieldLabel htmlFor={`offer-${key}`}>{t(key)}</FieldLabel><NumberField id={`offer-${key}`} min={0} max={max} step={step} value={form[key]} onValueChange={(value) => set(key, value)}><NumberFieldGroup><NumberFieldDecrement /><NumberFieldInput /><NumberFieldIncrement /></NumberFieldGroup></NumberField></Field>
  )
  return (
    <Dialog open={open} onOpenChange={(next) => { if (pending) return; setOpen(next); if (next) setForm(offer ?? EMPTY_OFFER) }}>
      <DialogTrigger render={<Button size="sm" variant="outline" />}>{offer ? <PencilIcon /> : <PlusIcon />} {t(offer ? "edit" : "add")}</DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader><DialogTitle>{t("title")}</DialogTitle><DialogDescription>{t("description")}</DialogDescription></DialogHeader>
        <form id="offer-form" className="grid gap-3 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); save() }}>
          {number("salary", 100_000_000, 500)}
          <div className="grid grid-cols-2 gap-3">
            <Field><FieldLabel htmlFor="offer-currency">{t("currency")}</FieldLabel><Input id="offer-currency" required maxLength={3} pattern="[A-Za-z]{3}" className="uppercase" value={form.currency} onChange={(event) => set("currency", event.target.value)} /></Field>
            <Field><FieldLabel>{t("period")}</FieldLabel><Select value={form.period} onValueChange={(value) => value && set("period", value)} items={OFFER_PERIODS.map((value) => ({ value, label: t(`periods.${value}`) }))}><SelectTrigger aria-label={t("period")}><SelectValue /></SelectTrigger><SelectContent>{OFFER_PERIODS.map((value) => <SelectItem key={value} value={value}>{t(`periods.${value}`)}</SelectItem>)}</SelectContent></Select></Field>
          </div>
          {number("bonus", 100_000_000, 500)}
          <Field><FieldLabel htmlFor="offer-location">{t("location")}</FieldLabel><Input id="offer-location" maxLength={200} value={form.location} onChange={(event) => set("location", event.target.value)} /></Field>
          {number("remoteDays", 7)}
          {number("vacationDays", 365)}
          {(["startDate", "answerBy"] as const).map((key) => <Field key={key}><FieldLabel htmlFor={`offer-${key}`}>{t(key)}</FieldLabel><Input id={`offer-${key}`} type="date" value={form[key] ?? ""} onChange={(event) => set(key, event.target.value || null)} /></Field>)}
          <Field className="sm:col-span-2"><FieldLabel htmlFor="offer-extras">{t("extras")}</FieldLabel><Input id="offer-extras" maxLength={1000} value={form.extras} onChange={(event) => set("extras", event.target.value)} /></Field>
          <Field className="sm:col-span-2"><FieldLabel htmlFor="offer-notes">{t("notes")}</FieldLabel><Textarea id="offer-notes" rows={3} maxLength={3000} value={form.notes} onChange={(event) => set("notes", event.target.value)} /></Field>
        </form>
        <DialogFooter><Button variant="ghost" disabled={pending} onClick={() => setOpen(false)}>{t("cancel")}</Button><Button type="submit" form="offer-form" disabled={pending}>{pending ? <Spinner /> : null} {t("save")}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
