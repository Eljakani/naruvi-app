import "server-only"
import { and, desc, eq, sql } from "drizzle-orm"
import { suggestionInput } from "@/lib/profile-suggestions"
import { entryView } from "@/lib/entry-fields"
import { db } from "@/server/db/client"
import { entries, profiles, profileSuggestions } from "@/server/db/schema"
import { getProfile, mergeIntoEntry } from "./repository"

const MAX_WAITING = 50

/** Keep an agent's proposal for the person to decide on. The profile is not touched. */
export async function suggestProfileChange(input: unknown, reason: string) {
  const content = suggestionInput.parse(input)
  const profile = await getProfile()
  if (!profile) throw new Error("There is no profile yet.")
  const entryId = "entryId" in content ? content.entryId : null
  if (entryId && !(await db.query.entries.findFirst({ where: and(eq(entries.id, entryId), eq(entries.profileId, profile.id)) }))) throw new Error("Entry not found.")
  const [{ waiting }] = await db.select({ waiting: sql<number>`count(*)::int` }).from(profileSuggestions).where(eq(profileSuggestions.state, "new"))
  if (waiting >= MAX_WAITING) throw new Error("There are already 50 suggestions waiting for the user. Ask them to review those first.")
  const [row] = await db.insert(profileSuggestions).values({ entryId, kind: content.kind, content, reason: reason.trim().slice(0, 500) }).returning({ id: profileSuggestions.id })
  return { suggestionId: row.id, state: "waiting for the user", note: "Nothing changed yet. The user accepts or declines it on the Profile page." }
}

export async function listSuggestions() {
  const rows = await db.select({ id: profileSuggestions.id, content: profileSuggestions.content, reason: profileSuggestions.reason, kind: entries.kind, display: entries.display, fields: entries.fields }).from(profileSuggestions).leftJoin(entries, eq(profileSuggestions.entryId, entries.id)).where(eq(profileSuggestions.state, "new")).orderBy(desc(profileSuggestions.createdAt)).limit(MAX_WAITING)
  return rows.flatMap((row) => {
    const content = suggestionInput.safeParse(row.content)
    return content.success ? [{ id: row.id, reason: row.reason, content: content.data, entry: row.kind ? entryView({ kind: row.kind, display: row.display ?? {}, fields: row.fields ?? {} }, "en").heading : null }] : []
  })
}
export type WaitingSuggestion = Awaited<ReturnType<typeof listSuggestions>>[number]

/** `picked`: the facts or skills the person kept ticked. */
export async function decideSuggestion(id: string, accept: boolean, picked?: string[]) {
  const [row] = await db.update(profileSuggestions).set({ state: accept ? "accepted" : "declined" }).where(and(eq(profileSuggestions.id, id), eq(profileSuggestions.state, "new"))).returning()
  if (!row || !accept) return
  try {
    const content = suggestionInput.parse(row.content)
    const keep = (items: string[]) => (picked ? items.filter((item) => picked.includes(item)) : items)
    if (content.kind === "summary") {
      const profile = await getProfile()
      if (profile) await db.update(profiles).set({ summaries: { ...profile.summaries, [content.language]: content.text } }).where(eq(profiles.id, profile.id))
    } else await mergeIntoEntry(content.entryId, { facts: content.kind === "facts" ? keep(content.facts) : [], skills: content.kind === "skills" ? keep(content.skills) : [] }, { approvedByUser: true })
  } catch (error) {
    await db.update(profileSuggestions).set({ state: "new" }).where(eq(profileSuggestions.id, id))
    throw error
  }
}
