/**
 * Scripts for the live agent. They run in Naruvi's own JavaScript world, so the
 * page can't swap the functions they use, but everything they read is still the
 * page's to decide: the results are untrusted.
 */

const SHARED = String.raw`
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
  const roomy = (element) => { const box = element.getBoundingClientRect(); return box.width >= 24 && box.height >= 10; };
  const byIds = (ids) => clean((ids || "").split(/\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" "));
  const labelOf = (element) => byIds(element.getAttribute("aria-labelledby")) || clean([...(element.labels || [])].map((label) => label.innerText).join(" ")) || clean(element.getAttribute("aria-label"))
    || clean(element.placeholder) || clean(element.closest("fieldset")?.querySelector("legend")?.innerText) || clean(element.getAttribute("title")) || clean(element.name);
  const roleOf = (element) => {
    const role = (element.getAttribute("role") || "").toLowerCase(), tag = element.tagName, type = (element.getAttribute("type") || "text").toLowerCase();
    if (role === "combobox" || element.getAttribute("aria-haspopup") === "listbox" && tag === "INPUT") return "combobox";
    if (role === "option" || role === "menuitem" || role === "menuitemradio") return "option";
    if (role === "checkbox" || role === "switch") return "checkbox";
    if (role === "radio") return "radio";
    if (role === "link") return "link";
    if (role === "button" || role === "tab") return "button";
    if (role === "textbox" || element.isContentEditable) return "textbox";
    if (tag === "TEXTAREA") return "textarea";
    if (tag === "SELECT") return element.multiple ? null : "select";
    if (tag === "BUTTON") return "button";
    if (tag === "A") return element.href ? "link" : null;
    if (tag === "INPUT") {
      if (/^(submit|button|reset|image)$/.test(type)) return "button";
      if (type === "checkbox") return "checkbox";
      if (type === "radio") return "radio";
      if (type === "file") return "file";
      if (/^(hidden|password|range|color)$/.test(type)) return null;
      return "textbox";
    }
    return null;
  };
  const shown = (element, role) => role === "file" || role === "checkbox" || role === "radio"
    ? visible(element) || [...(element.labels || [])].some(visible) || visible(element.parentElement)
    : visible(element) && (!/^(textbox|textarea|combobox|select)$/.test(role) || roomy(element));
  const SELECTOR = 'input,textarea,select,button,a[href],[role],[contenteditable="true"]';
`

/** Numbers what a person could see and use, and reads the visible text. */
export const SNAPSHOT = String.raw`(() => {
  ${SHARED}
  document.querySelectorAll("[data-naruvi-el]").forEach((element) => element.removeAttribute("data-naruvi-el"));
  const elements = [];
  let id = 0;
  for (const element of document.querySelectorAll(SELECTOR)) {
    if (elements.length >= 300) break;
    const role = roleOf(element);
    if (!role || !shown(element, role)) continue;
    if (role === "link" && !clean(element.innerText || element.getAttribute("aria-label"))) continue;
    const type = (element.getAttribute("type") || "").toLowerCase();
    const label = clean(role === "button" || role === "link" || role === "option" ? element.innerText || element.value || element.getAttribute("aria-label") || element.title : labelOf(element) || clean(element.innerText)).slice(0, 300);
    if (!label && role !== "textbox" && role !== "textarea") continue;
    id += 1;
    element.setAttribute("data-naruvi-el", String(id));
    const form = element.form || element.closest("form");
    const item = {
      id, role, label: label || "(no label)",
      value: role === "file" ? [...(element.files || [])].map((file) => file.name).join(", ") : role === "select" ? clean(element.selectedOptions?.[0]?.label) : /^(textbox|textarea|combobox)$/.test(role) ? String(element.value ?? element.innerText ?? "").slice(0, 2000) : "",
      required: Boolean(element.required || element.getAttribute("aria-required") === "true"),
      disabled: Boolean(element.disabled || element.getAttribute("aria-disabled") === "true"),
      submits: Boolean(form && (element.tagName === "BUTTON" && (element.getAttribute("type") || "submit").toLowerCase() === "submit" || element.tagName === "INPUT" && /^(submit|image)$/.test(type))),
      secret: /^cc-|^one-time-code$/.test((element.getAttribute("autocomplete") || "").toLowerCase()),
    };
    if (role === "checkbox" || role === "radio") item.checked = Boolean(element.checked || element.getAttribute("aria-checked") === "true");
    if (role === "select") item.options = [...element.options].filter((option) => !option.disabled && option.value !== "").map((option) => clean(option.label)).slice(0, 80);
    if (role === "link") { try { item.host = new URL(element.href).host; } catch {} }
    elements.push(item);
  }
  // Application forms are often another site's page embedded in this one: offered as something to open.
  for (const frame of document.querySelectorAll("iframe[src]")) {
    const box = frame.getBoundingClientRect();
    if (elements.length >= 300 || !visible(frame) || box.width < 300 || box.height < 200 || !/^https?:/.test(frame.src) || /captcha|challenges\.cloudflare\.com/.test(frame.src)) continue;
    id += 1;
    frame.setAttribute("data-naruvi-el", String(id));
    let host = "";
    try { host = new URL(frame.src).host; } catch {}
    elements.push({ id, role: "link", label: ("Embedded page: " + (clean(frame.title) || host)).slice(0, 300), value: "", required: false, disabled: false, submits: false, secret: false, host });
  }
  // Only text a person could read: hidden, tiny, transparent and off-screen text is left out.
  const parts = [];
  let length = 0;
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
  const seen = new Map();
  while (walker.nextNode() && length < 12000) {
    const node = walker.currentNode, parent = node.parentElement, text = clean(node.textContent);
    if (!text || !parent || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(parent.tagName)) continue;
    let ok = seen.get(parent);
    if (ok === undefined) {
      const style = getComputedStyle(parent);
      ok = visible(parent) && parseFloat(style.fontSize) >= 7 && !/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(style.color);
      seen.set(parent, ok);
    }
    if (ok) { parts.push(text); length += text.length + 1; }
  }
  return {
    url: location.href.slice(0, 4000), title: clean(document.title).slice(0, 300), elements, text: parts.join(" ").slice(0, 12000),
    captcha: [...document.querySelectorAll('iframe[src*="captcha"],iframe[src*="challenges.cloudflare.com"],[data-sitekey],.g-recaptcha,.h-captcha,.cf-turnstile')].some(visible),
    password: [...document.querySelectorAll('input[type="password"]')].some(visible),
  };
})()`

/** The element numbered `id` right now, as it would be described: compared with the snapshot before acting. */
export const check = (id: number) => String.raw`(() => {
  ${SHARED}
  const found = document.querySelectorAll('[data-naruvi-el="${id}"]');
  if (found.length !== 1) return null;
  const element = found[0];
  const box = () => { const { x, y, width, height } = element.getBoundingClientRect(); return { x, y, width, height }; };
  if (element.tagName === "IFRAME") return visible(element) && /^https?:/.test(element.src) ? { role: "link", type: "", autocomplete: "", frame: element.src, box: box() } : null;
  const role = roleOf(element);
  if (!role || !shown(element, role)) return null;
  element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  return { role, type: (element.getAttribute("type") || "").toLowerCase(), autocomplete: (element.getAttribute("autocomplete") || "").toLowerCase(), box: box() };
})()`

/** Whether the focused element is an open list, where Enter picks an option. */
export const FOCUS_IN_LIST = String.raw`(() => {
  const element = document.activeElement;
  if (!element) return false;
  const role = (element.getAttribute("role") || "").toLowerCase();
  return (role === "combobox" || element.getAttribute("aria-haspopup") === "listbox") && element.getAttribute("aria-expanded") === "true";
})()`

/** Everything filled in on the page, as the person approves it. */
export const FILLED = String.raw`(() => {
  ${SHARED}
  const rows = [];
  for (const element of document.querySelectorAll("input,textarea,select,[role=combobox],[contenteditable=true]")) {
    const role = roleOf(element);
    if (!role || role === "button" || !shown(element, role)) continue;
    let value = "";
    if (role === "checkbox" || role === "radio") { if (!(element.checked || element.getAttribute("aria-checked") === "true")) continue; value = role === "radio" ? clean([...(element.labels || [])].map((label) => label.innerText).join(" ")) || element.value : "✓"; }
    else if (role === "file") value = [...(element.files || [])].map((file) => file.name).join(", ");
    // A placeholder option sends nothing; a pre-chosen real one is sent, so it is shown.
    else if (role === "select") { const option = element.selectedOptions?.[0]; value = option && option.value !== "" ? clean(option.label) : ""; }
    else value = String(element.value ?? element.innerText ?? "");
    if (!clean(value)) continue;
    const label = role === "radio" ? clean(element.closest("fieldset")?.querySelector("legend")?.innerText) || labelOf(element) : labelOf(element);
    rows.push({ label: label.slice(0, 200) || "(no label)", value: value.slice(0, 3000) });
    if (rows.length >= 120) break;
  }
  return rows;
})()`
