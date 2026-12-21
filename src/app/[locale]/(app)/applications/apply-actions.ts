"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getLocale, getTranslations } from "next-intl/server"
import type { Blocker } from "@/lib/apply"
import { offerInput, type Offer } from "@/lib/offer"
import { deleteAnswer, saveAnswer } from "@/server/apply/answers"
import { ApplyBusyError } from "@/server/apply/browser"
import { LiveBusyError } from "@/server/apply/live"
import { settleLive, startLive } from "@/server/apply/live-service"
import { ApplyError, draftFormAnswer, prepareForm, saveFormAnswers, sendApprovedForm, settleForm } from "@/server/apply/service"
import { reopenPosting } from "@/server/jobs/postings"
import { decideSuggestion } from "@/server/profile/suggestions"
import { SettingsError } from "@/server/settings/errors"
import { prepareInterview, type Prep } from "@/server/tracking/interview-prep"
import { saveOffer } from "@/server/tracking/offers"

type Result<T = null> = { ok: true; value: T } | { ok: false; message: string }
const uuid = z.string().uuid()

/** Known refusals get their own sentence; anything else stays general, so page text and internals never reach the screen as our words. */
async function failed(error: unknown): Promise<{ ok: false; message: string }> {
  const t = await getTranslations("apply.errors")
  if (error instanceof ApplyBusyError || error instanceof LiveBusyError) return { ok: false, message: t("busy") }
  if (error instanceof ApplyError) return { ok: false, message: error.detail || t(error.code) }
  if (error instanceof SettingsError) return { ok: false, message: error.message }
  if (error instanceof Error && error.message === "PRIVATE") return { ok: false, message: t("private") }
  if (error instanceof z.ZodError) return { ok: false, message: t("invalid") }
  return { ok: false, message: t("unreachable") }
}
const refresh = (applicationId: string) => { revalidatePath(`/applications/${applicationId}`, "layout"); revalidatePath("/applications") }

export async function prepareFormAction(applicationId: string): Promise<Result> {
  try { await prepareForm(uuid.parse(applicationId)) } catch (error) { return failed(error) }
  refresh(applicationId)
  return { ok: true, value: null }
}

/** Opens the employer's page with Naruvi working it live; returns the session to watch. */
export async function startLiveAction(applicationId: string): Promise<Result<string>> {
  try { return { ok: true, value: await startLive(uuid.parse(applicationId), await getLocale()) } } catch (error) { return failed(error) }
}

export async function settleLiveAction(applicationId: string, liveId: string, sent: boolean): Promise<Result> {
  try { await settleLive(uuid.parse(liveId), sent === true) } catch (error) { return failed(error) }
  refresh(applicationId)
  return { ok: true, value: null }
}

export async function saveFormAnswersAction(formId: string, answers: unknown): Promise<Result<{ hash: string; blockers: Blocker[] }>> {
  try { return { ok: true, value: await saveFormAnswers(uuid.parse(formId), answers) } } catch (error) { return failed(error) }
}

/** `hash` is what the person just read and approved. */
export async function sendFormAction(applicationId: string, formId: string, hash: string): Promise<Result<"sent" | "not_sent" | "unclear">> {
  try {
    const value = await sendApprovedForm(uuid.parse(formId), z.string().regex(/^[0-9a-f]{64}$/).parse(hash))
    refresh(uuid.parse(applicationId))
    return { ok: true, value }
  } catch (error) { return failed(error) }
}

export async function settleFormAction(applicationId: string, formId: string, sent: boolean): Promise<Result> {
  try { await settleForm(uuid.parse(formId), sent === true) } catch (error) { return failed(error) }
  refresh(applicationId)
  return { ok: true, value: null }
}

export async function draftFormAnswerAction(formId: string, ref: string): Promise<Result<string>> {
  try { return { ok: true, value: await draftFormAnswer(uuid.parse(formId), z.string().max(8).parse(ref)) } } catch (error) { return failed(error) }
}

export async function saveAnswerAction(input: { question: string; answer: string }, id?: string): Promise<Result> {
  try { await saveAnswer(input, id ? uuid.parse(id) : undefined) } catch (error) { return failed(error) }
  revalidatePath("/profile")
  return { ok: true, value: null }
}

export async function deleteAnswerAction(id: string): Promise<Result> {
  try { await deleteAnswer(uuid.parse(id)) } catch (error) { return failed(error) }
  revalidatePath("/profile")
  return { ok: true, value: null }
}

export async function prepareInterviewAction(applicationId: string, kind: string): Promise<Result<Prep>> {
  try { return { ok: true, value: await prepareInterview(uuid.parse(applicationId), z.enum(["screening", "technical", "case", "manager", "panel", "final", "other"]).parse(kind)) } } catch (error) { return failed(error) }
}

export async function saveOfferAction(applicationId: string, offer: Offer): Promise<Result> {
  try { await saveOffer(uuid.parse(applicationId), offerInput.parse(offer)) } catch (error) { return failed(error) }
  refresh(applicationId)
  return { ok: true, value: null }
}

export async function postingStillOpenAction(applicationId: string, jobId: string): Promise<Result> {
  try { await reopenPosting(uuid.parse(jobId)) } catch (error) { return failed(error) }
  refresh(applicationId)
  return { ok: true, value: null }
}

export async function decideSuggestionAction(id: string, accept: boolean, picked?: string[]): Promise<Result> {
  try { await decideSuggestion(uuid.parse(id), accept === true, picked ? z.array(z.string().max(500)).max(20).parse(picked) : undefined) } catch (error) { return failed(error) }
  revalidatePath("/profile")
  return { ok: true, value: null }
}
