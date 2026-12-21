import { liveSession } from "@/server/apply/live"

/** The live session as server-sent events: its state on every change, and the page as JPEG frames. Signed-in, same-site only (src/proxy.ts). */
export async function GET(request: Request, { params }: RouteContext<"/api/apply/live/[id]/events">) {
  const { id } = await params
  const session = /^[0-9a-f-]{36}$/i.test(id) ? liveSession(id) : null
  if (!session) return Response.json({ error: "Not running" }, { status: 404 })
  const encoder = new TextEncoder()
  let stop = () => {}
  let flush = () => {}
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false
      let newest: string | null = null
      const send = (event: string, data: string) => { if (!closed) try { controller.enqueue(encoder.encode(`event: ${event}\ndata: ${data}\n\n`)) } catch { stop() } }
      flush = () => { if (newest && (controller.desiredSize ?? 0) > 0) { const data = newest; newest = null; send("frame", data) } }
      const unsubscribe = session.subscribe((event) => {
        if (event.type === "state") return send("state", JSON.stringify(event.snapshot))
        if (event.type === "cursor") return send("cursor", JSON.stringify(event.cursor))
        // A slow connection skips to the newest picture as soon as it can take one; the last one always arrives.
        newest = event.frame.data
        flush()
      })
      const ping = setInterval(() => send("ping", "{}"), 15_000)
      stop = () => {
        if (closed) return
        closed = true
        clearInterval(ping)
        unsubscribe()
        try { controller.close() } catch {}
      }
      request.signal.addEventListener("abort", stop)
    },
    pull() { flush() },
    cancel() { stop() },
  })
  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store, no-transform", "X-Accel-Buffering": "no" } })
}
