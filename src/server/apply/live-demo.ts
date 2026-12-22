import "server-only"
import { createServer, type Server } from "node:http"
import type { BrowseAction, BrowseReply } from "@/lib/browse"
import type { Decide } from "./live"

/**
 * Development only (NARUVI_LIVE_DEMO=1 with `next dev`): a local two-page
 * application with a captcha, and a scripted stand-in for the model, so the
 * live screen can be tried without an AI key or a real employer. Never loaded
 * in production: live-service.ts checks NODE_ENV before importing it.
 */

const style = `<style>body{font:16px system-ui;max-width:640px;margin:40px auto;padding:0 20px;color:#222}label{display:block;margin:14px 0 4px;font-weight:600}input,select,textarea{width:100%;padding:8px;font:inherit;box-sizing:border-box}button,a.button{margin-top:20px;padding:10px 18px;font:inherit;background:#1d4ed8;color:#fff;border:0;border-radius:6px;text-decoration:none;display:inline-block}</style>`
const PAGES: Record<string, string> = {
  "/job": `<!doctype html><title>Product Engineer · Example Labs</title>${style}<h1>Product Engineer</h1><p>Example Labs · Remote, Europe</p><p>You will build the tools our customers use every day.</p><a class=button href="/apply">Apply for this job</a>${["What you will do","What we look for","How we work","What we offer","How we hire"].map((title) => `<h2>${title}</h2>${"<p>Small teams, clear goals and time to do things well. You will talk to customers, write things down and ship often.</p>".repeat(3)}`).join("")}`,
  "/apply": `<!doctype html><title>Apply · Example Labs</title>${style}<h1>Your application</h1><form action="/apply/2" method=post>
<label for=n>Full name *</label><input id=n name=name required>
<label for=e>Email *</label><input id=e name=email type=email required>
<label for=g>Gender</label><select id=g name=gender><option value="">Choose<option>Woman<option>Man<option>Prefer not to say</select>
<label for=w>Why Example Labs?</label><textarea id=w name=why rows=4></textarea>
<button type=submit>Continue</button></form>`,
  "POST /apply/2": `<!doctype html><title>Almost done · Example Labs</title>${style}<h1>One last check</h1>
<div id=check><p>Please confirm you are a person.</p><button type=button style="background:#444" onclick="document.getElementById('check').remove();document.getElementById('rest').hidden=false">I'm not a robot</button><div class=g-recaptcha style="width:300px;height:60px;background:#eee;margin-top:10px"></div></div>
<form id=rest hidden action="/done" method=post><label>When can you start?</label><div id=start role=combobox aria-haspopup=listbox aria-expanded=false style="position:relative;border:1px solid #888;padding:8px;cursor:pointer" onclick="const l=this.querySelector('[role=listbox]');l.hidden=!l.hidden;this.setAttribute('aria-expanded',String(!l.hidden))"><span class=placeholder>Choose</span><input type=hidden name=start><div role=listbox hidden style="position:absolute;left:0;right:0;top:100%;background:#fff;border:1px solid #888;z-index:2">${["Right away", "In one month", "In three months"].map((text) => `<div role=option style="padding:8px" onclick="const b=document.getElementById('start');b.querySelector('span').className='';b.querySelector('span').textContent=this.textContent;b.querySelector('input').value=this.textContent">${text}</div>`).join("")}</div></div>
<label for=s>Salary expectation</label><input id=s name=salary type=number min=20000><button type=submit>Submit application</button></form>`,
  // The code is 4821 9C7K, in a box for each character.
  "POST /done": `<!doctype html><title>Check your email · Example Labs</title>${style}<h1>Check your email</h1><form action="/thanks" method=post onsubmit="if([...this.querySelectorAll('input')].map(i=>i.value).join('')!=='48219C7K'){event.preventDefault();document.getElementById('no').hidden=false}"><fieldset><legend>A verification code was sent to you. Enter the 8-character code to confirm you're a human.</legend><div style="display:flex;gap:8px"><label for=c0 style="position:absolute;opacity:0">Security code</label>${Array.from({ length: 8 }, (_, index) => `<input id=c${index} maxlength=1 style="width:44px;text-align:center" oninput="if(this.value)this.nextElementSibling?.focus()">`).join("")}</div><p id=no hidden style="color:#b91c1c">Incorrect security code.</p></fieldset><button type=submit>Submit application</button></form>`,
  "POST /thanks": `<!doctype html><title>Thanks</title>${style}<h1>Thank you for applying!</h1><p>We have received your application.</p>`,
}

let server: Server | null = null
let port = 0

export async function demoSite() {
  if (!server) {
    server = createServer((request, response) => {
      request.resume().on("end", () => {
        const path = (request.url ?? "/").split("?")[0]
        const page = PAGES[`${request.method} ${path}`] ?? PAGES[path]
        response.writeHead(page ? 200 : 404, { "content-type": "text/html; charset=utf-8" }).end(page ?? "")
      })
    })
    await new Promise<void>((ready) => server!.listen(0, "127.0.0.1", ready))
    port = (server.address() as { port: number }).port
  }
  return {
    url: "http://jobs.example.test/job",
    deps: { allowHttp: true, resolve: async (url: URL) => { if (url.hostname !== "jobs.example.test") throw new Error("unknown host"); return { address: "127.0.0.1", port } } },
  }
}

/** Reads the numbered page like the model would, and plays an honest candidate. */
export const demoDecide: Decide = async ({ page, said }) => {
  await new Promise((done) => setTimeout(done, 900))
  const find = (pattern: RegExp) => Number(page.split("\n").find((line) => pattern.test(line))?.match(/^\[(\d+)/)?.[1] ?? NaN)
  const reply = (note: string, actions: BrowseAction[]): { reply: BrowseReply; tokens: number } => ({ reply: { note, actions }, tokens: 0 })
  if (/Thank you for applying/i.test(page)) return reply("The company confirmed the application.", [{ do: "finished", summary: "Sent" }])
  if (/ONE-TIME-CODE/.test(page)) return reply("The code is in. Sending the application.", [{ do: "click", element: find(/button "Submit application"/) }])
  const salary = find(/textbox "Salary/)
  if (salary) {
    const answered = (topic: RegExp) => said.findLast((line) => topic.test(line))?.match(/(?:answered|said): "(.*)"$/)?.[1]
    const start = find(/combobox "When can you start/)
    const when = answered(/When can you start/)
    if (!when) return reply("The form asks when you can start.", [{ do: "ask", element: start, question: "When can you start?", choices: ["Right away", "In one month", "In three months"] }])
    if (!/combobox "When can you start\?".* value=/.test(page)) return reply("Choosing your start date.", [{ do: "choose", element: start, option: when }])
    const answer = answered(/held back/) ?? answered(/What salary/)
    if (!answer) return reply("The form asks for a salary, which only you can say.", [{ do: "ask", element: salary, question: "What salary should I put down?", choices: ["45 000 €", "50 000 €", "55 000 €"] }])
    return reply("Adding your salary expectation and submitting.", [{ do: "type", element: salary, text: answer }, { do: "click", element: find(/button "Submit application"/) }])
  }
  const name = find(/textbox "Full name/)
  if (name) return reply("Filling in your details and moving on.", [
    { do: "type", element: name, text: "Robin Example" },
    { do: "type", element: find(/textbox "Email/), text: "robin@example.com" },
    { do: "choose", element: find(/select "Gender/), option: "Woman" },
    { do: "type", element: find(/textarea "Why/), text: "I like building tools people use every day." },
    { do: "click", element: find(/button "Continue"/) },
  ])
  const apply = find(/link "Apply/)
  if (apply) return reply("Opening the application form.", [{ do: "click", element: apply }])
  return reply("Waiting for the page.", [{ do: "wait" }])
}
