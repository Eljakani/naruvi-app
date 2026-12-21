import "server-only"
import { assertPublicUrl, safeFetch } from "@/server/assets/safe-fetch"
import { launchGuarded, NO_NETWORK } from "@/server/browser/guard"
import { needsBrowser, type JobPage } from "./url-source"
import { parseSource } from "./select"

const MAX_HTML_BYTES = 3 * 1024 * 1024
const TIMEOUT_MS = 25_000
let activeBrowsers = 0

/** Isolated, read-only rendering. All HTTP traffic goes through our bounded public-URL fetcher. */
export async function renderJobPage(rawUrl: string, fetchResource = safeFetch): Promise<JobPage> {
  await assertPublicUrl(new URL(rawUrl))
  if (activeBrowsers >= 2) throw new Error("Job readers are busy. Try again shortly or paste the job text.")
  activeBrowsers += 1
  try {
    // Fetched first, so the page opens at the address its redirects end at and its relative links work.
    let landing: Awaited<ReturnType<typeof fetchResource>> | null = await fetchResource(rawUrl, { maxBytes: MAX_HTML_BYTES, accept: "text/html,application/xhtml+xml,*/*;q=0.5", timeoutMs: 10_000 })
    await assertPublicUrl(new URL(landing.finalUrl))
    const browser = await launchGuarded(NO_NETWORK)
    const deadline = Date.now() + TIMEOUT_MS
    const timer = setTimeout(() => { void browser.close().catch(() => {}) }, TIMEOUT_MS)
    try {
      const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false, locale: "en-US" })
      let requests = 0
      let bytes = 0
      const startUrl = new URL(landing.finalUrl).href
      let finalUrl = startUrl
      const page = await context.newPage()
      await context.routeWebSocket("**/*", (socket) => socket.close())
      await context.route("**/*", async (route) => {
        try {
          const request = route.request()
          if (request.method() !== "GET" || ["image", "media", "font"].includes(request.resourceType()) ||
              ++requests > 100 || bytes >= 24 * 1024 * 1024 || Date.now() >= deadline) {
            await route.abort()
            return
          }
          // Check subresources, frames, and redirects too. Never route.continue():
          // Chromium must not bypass the fetcher's redirect and response limits.
          await assertPublicUrl(new URL(request.url()))
          const first = request.url() === startUrl ? landing : null
          landing = null
          const result = first ?? await fetchResource(request.url(), {
            maxBytes: MAX_HTML_BYTES,
            accept: request.headers().accept || "*/*",
            origin: request.headers().origin,
            timeoutMs: Math.max(1, Math.min(10_000, deadline - Date.now())),
          })
          bytes += result.buffer.length
          if (bytes > 24 * 1024 * 1024) { await route.abort(); return }
          // Redirects were followed by the fetcher, which checks every hop. Never pass one on:
          // Chromium would follow it without asking this handler again.
          if (request.isNavigationRequest() && request.frame() === page.mainFrame()) finalUrl = result.finalUrl
          await route.fulfill({ status: result.status, headers: result.headers, contentType: result.contentType || "application/octet-stream", body: result.buffer })
        } catch {
          await route.abort().catch(() => {})
        }
      })
      page.on("dialog", (dialog) => { void dialog.dismiss().catch(() => {}) })
      context.on("page", (opened) => { if (opened !== page) void opened.close().catch(() => {}) })
      const response = await page.goto(startUrl, { waitUntil: "domcontentloaded", timeout: 15_000 })
      if (!response || response.status() >= 400) throw new Error(`The rendered page answered ${response?.status() ?? "no response"}.`)

      // Poll the parsed content rather than networkidle: analytics may never go idle,
      // while client-side job data can arrive after DOMContentLoaded.
      const waitUntil = Math.min(deadline - 1000, Date.now() + 8_000)
      let previous = ""
      let html = ""
      while (Date.now() < waitUntil) {
        html = await page.content()
        if (Buffer.byteLength(html) > MAX_HTML_BYTES) throw new Error("The rendered page is too large.")
        const job = parseSource("page", html, "text/html", rawUrl, finalUrl)
        if (!needsBrowser(job) && job.description === previous) break
        previous = job.description
        await page.waitForTimeout(400)
      }
      await assertPublicUrl(new URL(finalUrl))
      return { html, finalUrl }
    } finally {
      clearTimeout(timer)
      await browser.close()
    }
  } finally {
    activeBrowsers -= 1
  }
}
