const GONE = /(?:no longer (?:accepting|open|available|active)|(?:job|position|posting|role|vacancy) (?:has been |is |was )?(?:closed|filled|expired|removed)|this job (?:posting )?(?:does not|doesn[’']t) exist|(?:the )?job (?:you are|you're) looking for (?:is|has)|offre (?:n[’']est plus|a été|est) (?:disponible|pourvue|expirée|clôturée|archivée)|annonce (?:n[’']est plus|a) (?:disponible|expiré)|poste (?:est|a été) pourvu|oferta (?:cerrada|ya no está)|stelle ist nicht mehr|هذه الوظيفة (?:لم تعد|مغلقة))/i

/** Is a posting still up? "unknown" whenever the answer could be a block or an outage: never a guess. */
export function postingState(page: { status: number; text: string; url: string; finalUrl: string }): "open" | "gone" | "unknown" {
  if (page.status === 404 || page.status === 410) return "gone"
  if (page.status >= 400) return "unknown"
  const text = page.text.replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")
  if (GONE.test(text.slice(0, 6000))) return "gone"
  // Sent from one posting to a list of jobs: its id is no longer in the address.
  const id = new URL(page.url).pathname.split("/").filter(Boolean).at(-1) ?? ""
  if (/\d{4,}|[0-9a-f]{8}-/.test(id) && new URL(page.finalUrl).href !== new URL(page.url).href && !page.finalUrl.includes(id)) return "gone"
  return text.trim().length > 400 ? "open" : "unknown"
}
