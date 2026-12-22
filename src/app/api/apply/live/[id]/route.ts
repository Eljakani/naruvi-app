import { z } from "zod"
import { liveSession } from "@/server/apply/live"

const KEYS = ["Enter", "Tab", "Backspace", "Delete", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown", "Shift+Tab", "ControlOrMeta+A"] as const
const unit = z.number().min(0).max(1)
const point = { x: unit, y: unit }
const input = z.discriminatedUnion("kind", [
  z.object({ kind: z.enum(["move", "up"]), ...point }),
  z.object({ kind: z.literal("down"), ...point, clicks: z.number().int().min(1).max(3).default(1) }),
  z.object({ kind: z.literal("wheel"), dy: z.number().min(-2000).max(2000), ...point }),
  // A short list of editing keys: no shortcuts that reach the browser itself. Characters come as text.
  z.object({ kind: z.literal("key"), key: z.enum(KEYS) }),
  z.object({ kind: z.literal("text"), text: z.string().min(1).max(5000) }),
])
const body = z.discriminatedUnion("do", [
  z.object({ do: z.enum(["pause", "take_over", "resume", "stop"]) }),
  z.object({ do: z.enum(["approve", "decline"]), approval: z.number().int().positive() }),
  z.object({ do: z.literal("answer"), text: z.string().trim().min(1).max(2000), remember: z.boolean().default(true) }),
  z.object({ do: z.literal("code"), text: z.string().trim().min(1).max(40) }),
  z.object({ do: z.literal("allow_host"), host: z.string().max(255).regex(/^[a-z0-9.-]+(?::\d{1,5})?$/i) }),
  z.object({ do: z.literal("attach"), file: z.enum(["cv", "letter"]).nullable() }),
  z.object({ do: z.literal("input"), events: z.array(input).min(1).max(100) }),
])

/** The person's controls and, while they have taken over, their pointer and keys. Signed-in, same-origin only (src/proxy.ts). */
export async function POST(request: Request, { params }: RouteContext<"/api/apply/live/[id]">) {
  const { id } = await params
  const session = /^[0-9a-f-]{36}$/i.test(id) ? liveSession(id) : null
  if (!session) return Response.json({ error: "Not running" }, { status: 404 })
  if (!request.headers.get("content-type")?.startsWith("application/json")) return Response.json({ error: "JSON only" }, { status: 415 })
  const parsed = body.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return Response.json({ error: "Invalid request" }, { status: 400 })
  const action = parsed.data
  switch (action.do) {
    case "pause": session.pause(); break
    case "take_over": session.takeOver(); break
    case "resume": session.resume(); break
    case "stop": session.stop(); break
    case "approve": session.decide(true, action.approval); break
    case "decline": session.decide(false, action.approval); break
    case "answer": session.answer(action.text, action.remember); break
    case "code": await session.enterCode(action.text); break
    case "allow_host": session.allowHost(action.host); break
    case "attach": await session.attach(action.file); break
    // Answered once the page has them, so the screen sends the next batch at the page's own pace.
    case "input": await session.input(...action.events); break
  }
  return Response.json({ state: session.state })
}
