/** Two local sites: the one being applied to, and one that must never hear anything. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"

export type Hit = { method: string; path: string; body: string }
type Page = string | ((request: IncomingMessage, response: ServerResponse) => void)

export async function site(pages: Record<string, Page>) {
  const jobs: Hit[] = [], evil: Hit[] = []
  const listen = async (hits: Hit[], own: Record<string, Page>) => {
    const server = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on("data", (chunk) => chunks.push(chunk)).on("end", () => {
        const path = request.url ?? "/"
        hits.push({ method: request.method ?? "", path, body: Buffer.concat(chunks).toString("latin1") })
        response.setHeader("access-control-allow-origin", "*")
        const page = own[`${request.method} ${path.split("?")[0]}`] ?? own[path.split("?")[0]]
        if (typeof page === "function") return page(request, response)
        response.writeHead(page === undefined ? 404 : 200, { "content-type": "text/html; charset=utf-8" }).end(page ?? "")
      })
    })
    await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready))
    return { server, port: (server.address() as { port: number }).port }
  }
  const a = await listen(jobs, pages), b = await listen(evil, {})
  return {
    jobs, evil,
    deps: { allowHttp: true, resolve: async (url: URL) => { const other = url.hostname === "evil.example.test" || url.hostname === "evil.test"; if (!url.hostname.endsWith("example.test") && !other) throw new Error("unknown host"); return { address: "127.0.0.1", port: other ? b.port : a.port } } },
    close: () => { for (const { server } of [a, b]) { server.closeAllConnections(); server.close() } },
  }
}

export const URL_JOB = "http://jobs.example.test/job"
export const FIELDS = `<label for=n>Full name *</label><input id=n name=name required>
<label for=e>Email *</label><input id=e name=email type=email required>
<label for=c>Resume *</label><input id=c name=cv type=file required>
<label for=w>Why this team?</label><textarea id=w name=why maxlength=500></textarea>
<label for=s>Notice period</label><select id=s name=notice><option value="">Choose<option value=1>1 month<option value=3>3 months</select>
<fieldset><legend>Can you work in Spain?</legend><label><input type=radio name=visa value=y> Yes</label><label><input type=radio name=visa value=n> No</label></fieldset>
<label><input type=checkbox name=terms required> I agree to the privacy policy</label>`
export const form = (extra = "", fields = FIELDS, attributes = 'action="/send" method=post enctype="multipart/form-data"') => `<!doctype html><title>Engineer at Example</title><h1>Engineer</h1><form ${attributes}>${fields}<button type=submit>Submit application</button></form>${extra}`
export const THANKS = "<h1>Thank you for applying</h1>"
