/**
 * Reads a form as a person would see it. Runs in its own JavaScript world, so
 * the page's scripts can't replace the functions used here. Its result is
 * still untrusted: the page decides what its labels say.
 */
export const READ_FORM = String.raw`(() => {
  const clean = (value) => (value || "").replace(/\s+/g, " ").trim();
  const visible = (element) => {
    if (!element || !element.isConnected || element.closest('[aria-hidden="true"],[inert]')) return false;
    for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || Number(style.opacity) < 0.05) return false;
      if (style.clipPath && /inset\((?:50|100)%/.test(style.clipPath)) return false;
    }
    const box = element.getBoundingClientRect();
    return box.width >= 4 && box.height >= 4 && box.right + scrollX > 0 && box.bottom + scrollY > 0 && box.left < Math.max(innerWidth, document.documentElement.scrollWidth);
  };
  // A box too small to type in is there for bots.
  const roomy = (input) => { const box = input.getBoundingClientRect(); return visible(input) && box.width >= 24 && box.height >= 10; };
  const byIds = (ids) => clean((ids || "").split(/\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" "));
  const ownLabel = (input) => byIds(input.getAttribute("aria-labelledby")) || clean([...(input.labels || [])].map((label) => label.innerText).join(" ")) || clean(input.getAttribute("aria-label")) || clean(input.placeholder);
  const groupLabel = (input) => {
    const group = input.closest('fieldset,[role="radiogroup"],[role="group"]');
    if (!group) return "";
    return byIds(group.getAttribute("aria-labelledby")) || clean(group.querySelector("legend")?.innerText) || clean(group.getAttribute("aria-label"));
  };
  const shownThroughLabel = (input) => visible(input) || [...(input.labels || [])].some(visible);
  const buttons = (scope) => [...scope.querySelectorAll('button,input[type="submit"],input[type="button"],[role="button"]')].filter(visible);
  const name = (button) => clean(button.innerText || button.value || button.getAttribute("aria-label"));
  const send = /^(submit|apply|send|postuler|envoyer|soumettre|valider|candidater|enviar|absenden|bewerbung|next|continue|suivant|continuer|siguiente|weiter|save and continue)|إرسال|تقديم|التالي|متابعة/i;

  document.querySelectorAll("[data-naruvi-ref],[data-naruvi-submit]").forEach((element) => { element.removeAttribute("data-naruvi-ref"); element.removeAttribute("data-naruvi-submit"); });
  const controls = (scope) => [...scope.querySelectorAll("input,textarea,select,[role=combobox],[contenteditable=true]")];
  const score = (scope) => controls(scope).filter((input) => visible(input) && !/^(submit|button|hidden|search|image|reset)$/.test(input.type)).length + (scope.querySelector('input[type="file"]') ? 5 : 0) + (scope.querySelector('input[type="email"]') ? 2 : 0);
  const forms = [...document.forms].map((form) => ({ form, score: score(form) })).sort((a, b) => b.score - a.score);
  const scope = forms[0] && forms[0].score >= 3 ? forms[0].form : score(document.body) >= 3 ? document.body : null;

  const fields = [];
  let hidden = 0, password = false;
  const groups = new Set();
  for (const input of scope ? controls(scope) : []) {
    const type = (input.getAttribute("type") || "text").toLowerCase();
    if (/^(submit|button|hidden|image|reset)$/.test(type) || input.disabled || input.readOnly && input.getAttribute("role") !== "combobox") continue;
    if (input.tagName === "INPUT" && type === "search" && input.getAttribute("role") !== "combobox") continue;
    if (type === "password") { password = password || visible(input); continue; }
    const choice = type === "radio" || type === "checkbox";
    const uploads = type === "file";
    // Sites style their own upload button and hide the real input, so a nearby visible label counts.
    if (!(choice ? shownThroughLabel(input) : uploads ? shownThroughLabel(input) || visible(input.parentElement) || visible(input.parentElement?.parentElement) : roomy(input))) { hidden += 1; continue; }
    const required = input.required || input.getAttribute("aria-required") === "true";
    const star = (label) => /[*✱]\s*$|\*/.test(label);
    const ref = "f" + (fields.length + 1);
    if (choice && input.name) {
      if (groups.has(type + input.name)) continue;
      const set = [...scope.querySelectorAll('input[type="' + type + '"]')].filter((item) => item.name === input.name && shownThroughLabel(item));
      if (type === "radio" || set.length > 1) {
        groups.add(type + input.name);
        const label = groupLabel(input) || input.name;
        set.forEach((item, index) => item.setAttribute("data-naruvi-ref", ref + "-" + index));
        fields.push({ ref, kind: type === "radio" ? "radio" : "checkboxes", label, required: set.some((item) => item.required) || star(label) || input.closest('[aria-required="true"]') !== null, options: set.map((item) => ownLabel(item) || clean(item.value)), maxLength: null });
        continue;
      }
    }
    let label = ownLabel(input);
    // "Attach" says nothing: add what the group or the field itself is called.
    if (uploads && (!label || /^(attach|upload|choose|browse|select|add|drop|joindre|choisir|parcourir|importer|ajouter|إرفاق|تحميل|اختر)/i.test(label) && label.length < 40)) label = clean([groupLabel(input) || clean(input.name), label].filter(Boolean).join(" · "));
    label = label || groupLabel(input) || clean(input.name) || clean(input.id);
    const kind = input.getAttribute("role") === "combobox" || input.isContentEditable || input.getAttribute("aria-haspopup") === "listbox" ? "unsupported"
      : input.tagName === "TEXTAREA" ? "textarea"
      : input.tagName === "SELECT" ? (input.multiple ? "unsupported" : "select")
      : uploads ? "file" : type === "checkbox" ? "checkbox" : type === "radio" ? "radio"
      : ["email", "tel", "url", "number", "date"].includes(type) ? type : type === "text" ? "text" : "unsupported";
    input.setAttribute("data-naruvi-ref", ref);
    fields.push({ ref, kind, label, required: required || star(label), options: input.tagName === "SELECT" ? [...input.options].filter((option) => option.value && !option.disabled).map((option) => clean(option.label)) : [], maxLength: input.maxLength > 0 ? input.maxLength : null });
  }
  const candidates = scope ? buttons(scope) : [];
  const submit = candidates.find((button) => button.type === "submit" && send.test(name(button))) || candidates.find((button) => send.test(name(button))) || candidates.find((button) => button.type === "submit" && button.tagName !== "DIV" && scope.tagName === "FORM");
  submit?.setAttribute("data-naruvi-submit", "");
  return {
    title: clean(document.title), fields: fields.slice(0, 120), submit: submit ? name(submit).slice(0, 80) || "Submit" : "",
    action: scope && scope.tagName === "FORM" && scope.getAttribute("action") ? new URL(submit?.getAttribute?.("formaction") || scope.getAttribute("action"), document.baseURI).href.slice(0, 2000) : "",
    method: scope && scope.tagName === "FORM" ? (scope.getAttribute("method") || "get").toLowerCase().slice(0, 10) : "",
    hidden, password,
    captcha: Boolean(document.querySelector('[data-sitekey],.g-recaptcha,.h-captcha,.cf-turnstile,iframe[src*="captcha"],iframe[src*="challenges.cloudflare.com"],script[src*="recaptcha"],script[src*="hcaptcha"],script[src*="challenges.cloudflare.com"]')),
    links: [...document.querySelectorAll("a[href]")].filter(visible).filter((link) => link.innerText.trim().length < 60).map((link) => ({ url: link.href, text: clean(link.innerText) })).filter((link) => /apply|postul|candidat|solicit|bewerb|application|تقد/i.test(link.text)).slice(0, 60),
  };
})()`

/** What the fields hold now, read back from the page after filling. */
export const READ_VALUES = String.raw`(() => {
  const values = {};
  for (const element of document.querySelectorAll("[data-naruvi-ref]")) {
    const ref = element.getAttribute("data-naruvi-ref");
    values[ref] = element.type === "radio" || element.type === "checkbox" ? element.checked : element.type === "file" ? [...element.files].map((file) => file.name).join(",") : element.tagName === "SELECT" ? (element.selectedOptions[0]?.label || "").replace(/\s+/g, " ").trim() : element.value;
  }
  return values;
})()`

export const READ_RESULT = String.raw`(() => {
  const shown = (element) => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0; };
  return {
    text: (document.body?.innerText || "").slice(0, 20000),
    form: Boolean(document.querySelector("[data-naruvi-submit]")) && shown(document.querySelector("[data-naruvi-submit]")),
    invalid: [...document.querySelectorAll('[aria-invalid="true"],:user-invalid')].filter(shown).length,
    captcha: [...document.querySelectorAll('iframe[src*="captcha"],iframe[src*="challenges.cloudflare.com"]')].some(shown),
  };
})()`
