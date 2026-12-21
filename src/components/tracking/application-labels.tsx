"use client"

import { useState, useTransition } from "react"
import { Loader2Icon, TagIcon, XCircleIcon } from "lucide-react"
import { useTranslations } from "next-intl"
import { toast } from "sonner"
import { closeApplicationAction, setLabelsAction } from "@/app/[locale]/(app)/applications/actions"
import { Autocomplete, AutocompleteContent, AutocompleteInput, AutocompleteItem, AutocompleteList } from "@/components/reui/autocomplete"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover"
import { isOutcomeReason, OUTCOME_REASONS } from "@/lib/outcomes"

/** Where it was sent and what kind of role it is: the two things Insights compares. */
export function ApplicationLabels({ id, channel, roleType, known }: { id: string; channel: string; roleType: string; known: { channels: string[]; roleTypes: string[] } }) {
  const t = useTranslations("outcomes")
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ channel, roleType })
  const [pending, startTransition] = useTransition()
  return (
    <Popover open={open} onOpenChange={(value) => { setOpen(value); if (value) setForm({ channel, roleType }) }}>
      <PopoverTrigger render={<Button variant="outline" className="max-w-72" />}>
        <TagIcon /> <span className="truncate">{[channel, roleType].filter(Boolean).join(" · ") || t("labels.add")}</span>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80">
        <PopoverHeader>
          <PopoverTitle>{t("labels.title")}</PopoverTitle>
          <PopoverDescription>{t("labels.description")}</PopoverDescription>
        </PopoverHeader>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault()
            startTransition(async () => {
              const result = await setLabelsAction(id, form)
              if (!result.ok) toast.error(result.message ?? t("failed"))
              else setOpen(false)
            })
          }}
        >
          <FieldGroup className="gap-3">
            {(["channel", "roleType"] as const).map((field) => (
              <Field key={field}>
                <FieldLabel htmlFor={`${field}-${id}`}>{t(`labels.${field}`)}</FieldLabel>
                <Autocomplete items={field === "channel" ? known.channels : known.roleTypes} value={form[field]} onValueChange={(value) => setForm((current) => ({ ...current, [field]: value.slice(0, 80) }))}>
                  <AutocompleteInput id={`${field}-${id}`} maxLength={80} placeholder={t(`labels.${field}Placeholder`)} />
                  {(field === "channel" ? known.channels : known.roleTypes).length ? <AutocompleteContent><AutocompleteList>{(item: string) => <AutocompleteItem key={item} value={item}>{item}</AutocompleteItem>}</AutocompleteList></AutocompleteContent> : null}
                </Autocomplete>
              </Field>
            ))}
          </FieldGroup>
          <Button type="submit" size="sm" className="justify-self-end" disabled={pending}>{pending ? <Loader2Icon className="animate-spin" /> : null} {t("save")}</Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

/** Close with the reason, so a cancelled process or silence isn't filed as a "no". */
export function CloseApplication({ id, reason }: { id: string; reason: string }) {
  const t = useTranslations("outcomes")
  const [pending, startTransition] = useTransition()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" disabled={pending} />}>
        {pending ? <Loader2Icon className="animate-spin" /> : <XCircleIcon />} {isOutcomeReason(reason) ? t(`reason.${reason}`) : t("close")}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t("why")}</DropdownMenuLabel>
          {OUTCOME_REASONS.map((item) => (
            <DropdownMenuItem key={item} disabled={item === reason} onClick={() => startTransition(async () => {
              const result = await closeApplicationAction(id, item)
              if (!result.ok) toast.error(result.message ?? t("failed"))
            })}>
              {t(`reason.${item}`)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
