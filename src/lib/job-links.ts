import { canonicalJobUrl } from "./job-alerts"

/** Read one after the other; more than this is an export, and the spreadsheet import is the right door. */
export const MAX_LINKS = 50

/** The links in a pasted list, chat or note: each posting once, in order. Pure. */
export function linksIn(text: string): string[] {
  const seen = new Set<string>()
  const links: string[] = []
  for (const [match] of text.slice(0, 200_000).matchAll(/https?:\/\/[^\s<>"'`|\\^{}]+/gi)) {
    // Punctuation around a link in a sentence isn't part of it; a bracket only is when it was opened inside.
    let link = match.replace(/[.,;:!?…]+$/, "")
    while (/[)\]]$/.test(link) && !link.includes(link.endsWith(")") ? "(" : "[")) link = link.slice(0, -1).replace(/[.,;:!?…]+$/, "")
    if (link.length > 2000 || !URL.canParse(link)) continue
    const key = canonicalJobUrl(link)?.url ?? link.replace(/#.*$/, "").replace(/\/$/, "")
    if (seen.has(key)) continue
    seen.add(key)
    links.push(link)
  }
  return links
}
