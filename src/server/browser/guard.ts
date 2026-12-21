import "server-only"
import { createServer, request as httpRequest, type IncomingMessage } from "node:http"
import { connect, type Socket } from "node:net"
import { chromium, type Browser } from "playwright"
import { resolvePublicAddress } from "@/server/assets/public-url"

/** A proxy address nothing listens on: Chromium can reach only what a route handler fulfills. */
export const NO_NETWORK = "http://127.0.0.1:9"
const MAX_BYTES = 80 * 1024 * 1024

export type Guard = {
  url: string
  /** From now on only these hosts (`URL.host`), or those `also` accepts, are reachable; open connections to others are cut. */
  lock: (hosts: string[], also?: (host: string) => boolean) => void
  /** Hosts that were asked for and refused after locking. */
  refused: Set<string>
  close: () => Promise<void>
}

/**
 * The only way out for a browser that opens untrusted pages: a proxy on this
 * machine that refuses private addresses, connects to the exact address it
 * checked, and can be narrowed to a few hosts. It works below Playwright's
 * request interception, which does not see redirects.
 */
export async function openGuard(resolve: (url: URL) => Promise<{ address: string; port?: number }> = resolvePublicAddress): Promise<Guard> {
  let allowed: Set<string> | null = null
  let also: ((host: string) => boolean) | null = null
  let bytes = 0
  const refused = new Set<string>()
  const open = new Map<Socket, string>()
  const permitted = (host: string) => {
    if (!allowed || allowed.has(host) || also?.(host)) return true
    refused.add(host)
    return false
  }
  const count = (size: number) => {
    bytes += size
    if (bytes > MAX_BYTES) for (const socket of open.keys()) socket.destroy()
    return bytes <= MAX_BYTES
  }

  const server = createServer(async (incoming, outgoing) => {
    outgoing.on("error", () => {})
    try {
      const url = new URL(incoming.url ?? "")
      if (url.protocol !== "http:" || !permitted(url.host) || !count(0)) throw new Error("refused")
      const target = await resolve(url)
      if (!permitted(url.host)) throw new Error("refused")
      const headers: Record<string, string | string[] | undefined> = { ...incoming.headers, host: url.host }
      delete headers["proxy-connection"]
      delete headers["proxy-authorization"]
      const forwarded = httpRequest({ host: target.address, port: target.port ?? (Number(url.port) || 80), method: incoming.method, path: `${url.pathname}${url.search}`, headers, agent: false }, (response: IncomingMessage) => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers)
        response.on("data", (chunk: Buffer) => { if (!count(chunk.length)) response.destroy() })
        response.on("error", () => outgoing.destroy())
        response.pipe(outgoing)
      })
      forwarded.on("socket", (socket) => { open.set(socket, url.host); socket.once("close", () => open.delete(socket)) })
      forwarded.on("error", () => { if (!outgoing.headersSent) outgoing.writeHead(502); outgoing.end() })
      incoming.pipe(forwarded)
    } catch {
      outgoing.writeHead(403).end()
    }
  })

  server.on("connect", async (request, client: Socket, head: Buffer) => {
    client.on("error", () => client.destroy())
    const refuse = () => client.end("HTTP/1.1 403 Forbidden\r\n\r\n")
    try {
      const url = new URL(`https://${request.url}`)
      if (!permitted(url.host) || !count(0)) return refuse()
      const target = await resolve(url)
      if (!permitted(url.host)) return refuse()
      const upstream = connect({ host: target.address, port: target.port ?? (Number(url.port) || 443) }, () => {
        client.write("HTTP/1.1 200 Connection Established\r\n\r\n")
        upstream.write(head)
        upstream.on("data", (chunk) => { count(chunk.length) })
        upstream.pipe(client)
        client.pipe(upstream)
      })
      open.set(upstream, url.host)
      upstream.on("error", () => client.destroy())
      upstream.once("close", () => { open.delete(upstream); client.destroy() })
      client.once("close", () => upstream.destroy())
    } catch {
      refuse()
    }
  })

  await new Promise<void>((ready, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", ready) })
  const address = server.address()
  if (!address || typeof address === "string") throw new Error("The browser guard did not start.")
  return {
    url: `http://127.0.0.1:${address.port}`,
    refused,
    lock(hosts, rule) {
      allowed = new Set(hosts)
      also = rule ?? null
      for (const [socket, host] of open) if (!allowed.has(host) && !also?.(host)) socket.destroy()
    },
    close: () => new Promise<void>((done) => {
      for (const socket of open.keys()) socket.destroy()
      server.close(() => done())
      server.closeAllConnections()
    }),
  }
}

let sandbox = true

/** Chromium for untrusted pages: no direct network, none of the app's environment (keys, database address). */
export async function launchGuarded(proxy: string): Promise<Browser> {
  const kept = ["PATH", "HOME", "LANG", "TMPDIR", "LD_LIBRARY_PATH", "FONTCONFIG_PATH", "SystemRoot", "TEMP", "TMP"]
  const options = {
    headless: true,
    timeout: 10_000,
    executablePath: process.env.CHROMIUM_PATH || undefined,
    env: Object.fromEntries(kept.flatMap((name) => (process.env[name] ? [[name, process.env[name]!]] : []))),
    args: [
      `--proxy-server=${proxy}`,
      "--proxy-bypass-list=<-loopback>", // loopback goes through the proxy too, which refuses it
      "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
      "--disable-quic",
    ],
  }
  try {
    if (sandbox) return await chromium.launch({ ...options, chromiumSandbox: true })
  } catch (error) {
    if (error instanceof Error && /executable doesn't exist/i.test(error.message)) throw new Error("Chromium is not installed. Run npm run browser:install, then try again.")
    sandbox = false // containers without user namespaces can't run Chromium's own sandbox
  }
  return chromium.launch(options)
}
