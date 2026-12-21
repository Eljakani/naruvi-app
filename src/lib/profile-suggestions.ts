import { z } from "zod"
/** What an agent may propose. It adds to the profile; it can't edit or delete what is there. */
export const suggestionInput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("facts"), entryId: z.string().uuid(), facts: z.array(z.string().trim().min(3).max(500)).min(1).max(8) }),
  z.object({ kind: z.literal("skills"), entryId: z.string().uuid(), skills: z.array(z.string().trim().min(1).max(60)).min(1).max(15) }),
  z.object({ kind: z.literal("summary"), language: z.string().regex(/^[a-z]{2}$/), text: z.string().trim().min(20).max(1200) }),
])
export type Suggestion = z.infer<typeof suggestionInput>
