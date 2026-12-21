import { Suspense } from "react"
import { connection } from "next/server"
import { ProfileWorkspace } from "@/components/profile/profile-workspace"
import { PageHeader } from "@/components/page-header"
import { Skeleton } from "@/components/ui/skeleton"
import { SavedAnswers } from "@/components/apply/saved-answers"
import { ProfileSuggestions } from "@/components/profile/suggestions"
import { listAnswers } from "@/server/apply/answers"
import { getProfile, listEntries } from "@/server/profile/repository"
import { listSuggestions } from "@/server/profile/suggestions"
import { titled } from "@/i18n/metadata"
import { useTranslations } from "next-intl"

export const generateMetadata = titled("profile")

export default function ProfilePage() {
  const t = useTranslations("profile")
  return (
    <div className="grid gap-6">
      <PageHeader title={t("title")} description={t("description")} actions={<Suspense><Answers /></Suspense>} />
      <Suspense fallback={<ProfileSkeleton />}>
        <ProfileData />
      </Suspense>
    </div>
  )
}

async function Answers() {
  await connection()
  return <SavedAnswers answers={await listAnswers()} />
}

async function ProfileData() {
  await connection()
  const [profile, entries, suggestions] = await Promise.all([getProfile(), listEntries(), listSuggestions()])
  return <><ProfileSuggestions items={suggestions} /><ProfileWorkspace profile={profile} entries={entries} /></>
}

function ProfileSkeleton() {
  return (
    <div className="grid gap-4">
      <Skeleton className="h-32 rounded-xl" />
      <Skeleton className="h-9 w-full rounded-lg" />
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-14 rounded-xl" />
      ))}
    </div>
  )
}
