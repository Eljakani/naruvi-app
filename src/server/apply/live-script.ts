/**
 * Scripts for the live agent. They run in Naruvi's own JavaScript world, so the
 * page can't swap the functions they use, but everything they read is still the
 * page's to decide: the results are untrusted.
 */

const SHARED = String.raw`
  const clean = (value) => (value || "").replace(/\s+/g, " ").trim();
  const visible = (element) => {
    if (!element || !element.isConnected || element.closest('[aria-hidden="true"],[inert]')) return false;
    // How far the boxes around it are scrolled: a field scrolled out of a pop-up's view is still part of the form.
    let down = scrollY, across = scrollX;
    for (let node = element; node && node !== document.documentElement; node = node.parentElement) {
      if (node !== element && node !== document.body) { down += node.scrollTop; across += Math.abs(node.scrollLeft); }
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden" || style.visibility === "collapse" || Number(style.opacity) < 0.05) return false;
      if (style.clipPath && /inset\((?:50|100)%/.test(style.clipPath)) return false;
    }
    const box = element.getBoundingClientRect();
    return box.width >= 4 && box.height >= 4 && box.right + across > 0 && box.bottom + down > 0 && box.left < Math.max(innerWidth, document.documentElement.scrollWidth);
  };
  // A box too small to type in is there for bots.
  const roomy = (element) => { const box = element.getBoundingClientRect(); return box.width >= 24 && box.height >= 10; };
  const byIds = (ids) => clean((ids || "").split(/\s+/).map((id) => document.getElementById(id)?.innerText || "").join(" "));
  const typeOf = (element) => (element.getAttribute("type") || "text").toLowerCase();
  const INPUTS = 'input:not([type="hidden"]),textarea,select,[role="combobox"],[role="checkbox"],[role="radio"],[role="switch"],[aria-haspopup="listbox"],[contenteditable="true"]';
  const LISTS = '[role="listbox"],[role="menu"],[role="tree"]';
  // Drop-downs are built from a wrapper, a text box and a button or two. One of them stands for the whole:
  // the text box when there is one, otherwise the outermost part.
  const wrapperOf = (element) => element.parentElement?.closest('[role="combobox"],[aria-haspopup="listbox"]') || null;
  const boxIn = (wrapper) => [...wrapper.querySelectorAll("input")].find((input) => /^(text|search|tel|email|url)$/.test(typeOf(input)) && !input.closest(LISTS) && getComputedStyle(input).display !== "none" && !input.closest('[aria-hidden="true"]')) || null;
  const isPart = (element) => {
    const wrapper = wrapperOf(element);
    if (wrapper && !element.closest(LISTS)) return boxIn(wrapper) !== element;
    return element.tagName !== "INPUT" && element.getAttribute("role") === "combobox" && Boolean(boxIn(element));
  };
  // A search box inside a drop-down can be two pixels wide until it is typed in: its frame is what a person sees.
  const frameOf = (element) => {
    let node = element;
    for (let up = 0; up < 5 && node; up += 1, node = node.parentElement) { const box = node.getBoundingClientRect(); if (box.width >= 24 && box.height >= 10) return node; }
    return element;
  };
  const listOf = (element) => {
    const wrapper = wrapperOf(element);
    for (const node of [element, wrapper]) {
      if (!node) continue;
      for (const id of ((node.getAttribute("aria-controls") || "") + " " + (node.getAttribute("aria-owns") || "")).split(/\s+/)) { const list = id && document.getElementById(id); if (list && visible(list)) return list; }
      const inside = [...node.querySelectorAll(LISTS)].find(visible);
      if (inside) return inside;
    }
    if (element.getAttribute("aria-expanded") !== "true" && wrapper?.getAttribute("aria-expanded") !== "true") return null;
    const open = [...document.querySelectorAll('[role="listbox"]')].filter(visible);
    return open.length === 1 ? open[0] : null;
  };
  const optionsIn = (list) => {
    const marked = [...list.querySelectorAll('[role="option"],[role="menuitem"],[role="menuitemradio"],[role="treeitem"]')];
    return (marked.length ? marked : [...list.querySelectorAll("li")]).filter((option) => visible(option) && option.getAttribute("aria-disabled") !== "true" && clean(option.innerText)).slice(0, 80);
  };
  // The words around a node, without lists, labels, placeholders and what is inside other fields.
  const wordsIn = (root, skip) => {
    const parts = [], walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode() && parts.length < 60) {
      const parent = walker.currentNode.parentElement, text = clean(walker.currentNode.textContent);
      if (text && parent && !parent.closest(skip) && !/^(SCRIPT|STYLE|TEXTAREA|OPTION)$/.test(parent.tagName) && visible(parent)) parts.push(text);
    }
    return clean(parts.join(" "));
  };
  // The part of the page that belongs to this field alone.
  const areaOf = (element) => {
    const own = wrapperOf(element) || element;
    let area = null;
    for (let node = own.parentElement, up = 0; node && up < 6 && !/^(BODY|FORM|FIELDSET|DIALOG|MAIN|SECTION|TABLE|TR)$/.test(node.tagName); node = node.parentElement, up += 1) {
      if ([...node.querySelectorAll(INPUTS)].some((other) => other !== own && !own.contains(other) && !other.contains(own) && !other.closest(LISTS))) break;
      if (clean(node.innerText).length > 400) break;
      area = node;
    }
    return area;
  };
  const labelNear = (element) => {
    const area = areaOf(element), own = wrapperOf(element) || element;
    // Laid out flat, the label is simply what comes right before.
    const before = own.previousElementSibling;
    const above = before && !before.htmlFor && !before.matches(INPUTS + ",button,a") && !before.querySelector(INPUTS + ",button") && visible(before) ? clean(before.innerText) : "";
    if (!area) return above.length <= 120 ? above : "";
    return clean([...area.querySelectorAll('label,legend,[class*="label" i]')].find((label) => !own.contains(label) && !label.contains(own) && visible(label) && clean(label.innerText))?.innerText) || (above.length <= 120 ? above : "");
  };
  const labelOf = (element) => byIds(element.getAttribute("aria-labelledby")) || clean([...(element.labels || [])].map((label) => label.innerText).join(" ")) || clean(element.getAttribute("aria-label"))
    || (element.type === "radio" || element.type === "checkbox" ? "" : labelNear(element))
    || clean(element.placeholder) || clean(element.closest("fieldset")?.querySelector("legend")?.innerText) || clean(element.getAttribute("title")) || clean(element.name);
  const groupOf = (element) => {
    const legend = clean(element.closest("fieldset")?.querySelector("legend")?.innerText);
    if (legend) return legend;
    const group = element.closest('[role="radiogroup"],[role="group"]');
    const named = group && (byIds(group.getAttribute("aria-labelledby")) || clean(group.getAttribute("aria-label")));
    if (named) return named;
    if (element.type !== "radio" || !element.name) return "";
    const all = [...document.querySelectorAll('input[type="radio"]')].filter((radio) => radio.name === element.name && radio.form === element.form);
    for (let node = element.parentElement, up = 0; node && up < 8 && node !== document.body && node.tagName !== "FORM"; node = node.parentElement, up += 1) {
      if (!all.every((radio) => node.contains(radio))) continue;
      const answers = new Set(all.flatMap((radio) => [...(radio.labels || [])]));
      const parts = [], walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) { const parent = walker.currentNode.parentElement; if (parent && ![...answers].some((label) => label.contains(parent)) && visible(parent)) parts.push(walker.currentNode.textContent); }
      const text = clean(parts.join(" "));
      if (text) return text.slice(0, 200);
    }
    return "";
  };
  const placeholderShown = (element) => element.hasAttribute("data-placeholder") || Boolean(element.querySelector("[data-placeholder]"));
  const valueOf = (element, role) => {
    if (role === "file") return [...(element.files || [])].map((file) => file.name).join(", ");
    // A placeholder option sends nothing; a pre-chosen real one is sent, so it is shown.
    if (role === "select") { const option = element.selectedOptions?.[0]; return option && option.value !== "" ? clean(option.label) : ""; }
    if (role === "combobox") {
      if (element.value) return String(element.value);
      const root = element.tagName === "INPUT" ? (roomy(element) ? null : frameOf(element).parentElement) : element;
      if (!root || placeholderShown(root)) return "";
      const skip = LISTS + ',label,[class*="placeholder" i],[aria-live]';
      // Without the arrow and the clear button, unless the value itself is a button.
      return wordsIn(root, skip + ",button") || wordsIn(root, skip);
    }
    return /^(textbox|textarea)$/.test(role) ? String(element.value ?? element.innerText ?? "") : "";
  };
  const errorOf = (element, value) => {
    const said = byIds(element.getAttribute("aria-errormessage")) || clean([...(areaOf(element)?.querySelectorAll('[role="alert"],[class*="error" i]') || [])].filter((node) => visible(node) && !node.contains(element)).map((node) => node.innerText)[0]);
    if (said) return said.slice(0, 200);
    if (value && element.validity && !element.validity.valid) return clean(element.validationMessage).slice(0, 200);
    return element.getAttribute("aria-invalid") === "true" ? "marked as invalid" : "";
  };
  const roleOf = (element) => {
    const role = (element.getAttribute("role") || "").toLowerCase(), tag = element.tagName, type = (element.getAttribute("type") || "text").toLowerCase();
    if (role === "combobox" || element.getAttribute("aria-haspopup") === "listbox" || tag === "INPUT" && /^(text|search)$/.test(type) && (/^(list|both)$/.test(element.getAttribute("aria-autocomplete") || "") || wrapperOf(element))) return "combobox";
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
    : visible(element) && (!/^(textbox|textarea|combobox|select)$/.test(role) || roomy(element)) || role === "combobox" && element.tagName === "INPUT" && visible(frameOf(element));
  const SELECTOR = 'input,textarea,select,button,a[href],[role],[contenteditable="true"]';
`

/** Numbers what a person could see and use, and reads the visible text. */
export const SNAPSHOT = String.raw`(() => {
  ${SHARED}
  document.querySelectorAll("[data-naruvi-el]").forEach((element) => { element.removeAttribute("data-naruvi-el"); element.removeAttribute("data-naruvi-plain"); });
  const elements = [];
  let id = 0;
  const owned = new Set();
  for (const box of document.querySelectorAll('input,[role="combobox"],[aria-haspopup="listbox"]')) {
    if (roleOf(box) !== "combobox" || isPart(box)) continue;
    const list = listOf(box);
    if (list) for (const option of optionsIn(list)) owned.add(option);
  }
  for (const element of document.querySelectorAll(SELECTOR)) {
    if (elements.length >= 300) break;
    const role = roleOf(element);
    if (!role || !shown(element, role) || isPart(element)) continue;
    // The options of an open drop-down are listed with it.
    if (role === "option" && owned.has(element)) continue;
    if (role === "link" && !clean(element.innerText || element.getAttribute("aria-label"))) continue;
    const type = (element.getAttribute("type") || "").toLowerCase();
    const label = clean(role === "button" || role === "link" || role === "option" ? element.innerText || element.value || element.getAttribute("aria-label") || element.title : labelOf(element) || (role === "combobox" ? wordsIn(element, LISTS) : clean(element.innerText))).slice(0, 300);
    if (!label && role !== "textbox" && role !== "textarea") continue;
    id += 1;
    element.setAttribute("data-naruvi-el", String(id));
    const form = element.form || element.closest("form");
    const item = {
      id, role, label: label || "(no label)",
      value: valueOf(element, role).slice(0, 2000),
      required: Boolean(element.required || element.getAttribute("aria-required") === "true"),
      disabled: Boolean(element.disabled || element.getAttribute("aria-disabled") === "true"),
      submits: Boolean(form && (element.tagName === "BUTTON" && (element.getAttribute("type") || "submit").toLowerCase() === "submit" || element.tagName === "INPUT" && /^(submit|image)$/.test(type))),
      secret: /^cc-|^one-time-code$/.test((element.getAttribute("autocomplete") || "").toLowerCase()),
    };
    if (/one-time-code/i.test(element.getAttribute("autocomplete") || "")) item.otp = true;
    if (role === "textbox" && element.tagName === "INPUT" && (element.maxLength === 1 || element.getBoundingClientRect().width <= 64)) item.single = true;
    if (role === "checkbox" || role === "radio") item.checked = Boolean(element.checked || element.getAttribute("aria-checked") === "true");
    if (role === "checkbox" || role === "radio") { const group = groupOf(element); if (group && group !== item.label) item.group = group.slice(0, 200); }
    if (role === "option") { const list = element.closest(LISTS), group = list && (byIds(list.getAttribute("aria-labelledby")) || clean(list.getAttribute("aria-label"))); if (group) item.group = group.slice(0, 200); }
    if (role === "textbox" && /^(number|date|month|week|time|datetime-local|email|tel|url)$/.test(type)) item.kind = type;
    if (/^(number|date|month|time|datetime-local)$/.test(item.kind || "")) for (const limit of ["min", "max"]) { const value = element.getAttribute(limit); if (value) item[limit] = value.slice(0, 40); }
    if (role === "combobox") {
      const list = listOf(element);
      item.editable = element.tagName === "INPUT" && !element.readOnly;
      item.expanded = Boolean(list);
      if (list) item.options = optionsIn(list).map((option) => clean(option.innerText).slice(0, 200));
    }
    if (/^(textbox|textarea|combobox|select|file)$/.test(role)) {
      const area = areaOf(element), error = errorOf(element, item.value);
      const about = clean(byIds(element.getAttribute("aria-describedby")) + " " + (area ? wordsIn(area, LISTS + ",button") : ""));
      const example = clean(element.placeholder);
      const hint = clean([example !== item.label && example, clean(about.split(item.label).join(" ").split(item.value || "\u0000").join(" "))].filter(Boolean).join(" · ")).slice(0, 240);
      if (hint) item.hint = hint;
      if (error) item.error = error;
      const counter = /(\d+)\s*\/\s*(\d{2,5})(?!\d)/.exec(about);
      if (element.maxLength > 0) item.maxLength = element.maxLength;
      else if (counter && Math.abs(Number(counter[1]) - item.value.length) <= 5 && Number(counter[2]) >= 20) item.maxLength = Number(counter[2]);
    }
    if (role === "select") item.options = [...element.options].filter((option) => !option.disabled && option.value !== "").map((option) => clean(option.label)).slice(0, 80);
    if (role === "link") { try { item.host = new URL(element.href).host; } catch {} }
    elements.push(item);
  }
  // Things made to be clicked without saying so: a plain box or list row with a hand pointer.
  let plain = 0;
  for (const element of [...document.querySelectorAll("li,div,span")].slice(0, 4000)) {
    if (elements.length >= 300 || plain >= 60) break;
    const row = element.tagName === "LI";
    if (getComputedStyle(element).cursor !== "pointer" || element.closest('label,[data-naruvi-el],a[href],button,[role="combobox"],[role="option"]') || element.querySelector("[data-naruvi-el],li," + INPUTS)) continue;
    if (!row && element.parentElement && getComputedStyle(element.parentElement).cursor === "pointer") continue;
    const label = clean(element.innerText);
    if (!label || label.length > 120 || !visible(element)) continue;
    id += 1; plain += 1;
    element.setAttribute("data-naruvi-el", String(id));
    element.setAttribute("data-naruvi-plain", row ? "option" : "button");
    elements.push({ id, role: row ? "option" : "button", label, value: "", required: false, disabled: false, submits: false, secret: false });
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
    busy: [...document.querySelectorAll('[aria-busy="true"],[role="progressbar"]:not([aria-valuenow]),[class*="skeleton" i],[class*="spinner" i],[class*="loader" i]')].slice(0, 200).some(visible),
  };
})()`

/** The element numbered `id` right now, as it would be described: compared with the snapshot before acting. */
export const check = (id: number, scroll = true) => String.raw`(() => {
  ${SHARED}
  const found = document.querySelectorAll('[data-naruvi-el="${id}"]');
  if (found.length !== 1) return null;
  const element = found[0];
  const box = () => { const { x, y, width, height } = frameOf(element).getBoundingClientRect(); return { x, y, width, height }; };
  if (element.tagName === "IFRAME") return visible(element) && /^https?:/.test(element.src) ? { role: "link", type: "", autocomplete: "", frame: element.src, box: box() } : null;
  const role = roleOf(element) || (/^(button|option)$/.test(element.getAttribute("data-naruvi-plain") || "") && !/^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName) ? element.getAttribute("data-naruvi-plain") : null);
  if (!role || !shown(element, role)) return null;
  if (${scroll}) element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
  const value = valueOf(element, role);
  return { value: value.slice(0, 5000), placeholder: clean(element.placeholder).slice(0, 80), error: errorOf(element, value), checked: Boolean(element.checked || element.getAttribute("aria-checked") === "true"), expanded: Boolean(role === "combobox" && listOf(element)),
    role, type: (element.getAttribute("type") || "").toLowerCase(), autocomplete: (element.getAttribute("autocomplete") || "").toLowerCase(), box: box() };
})()`

/** The options showing for drop-down `id`, each marked with its place in the list. */
export const openOptions = (id: number) => String.raw`(() => {
  ${SHARED}
  document.querySelectorAll("[data-naruvi-pick]").forEach((element) => element.removeAttribute("data-naruvi-pick"));
  const element = document.querySelector('[data-naruvi-el="${id}"]');
  const list = element && listOf(element);
  if (!list) return [];
  return optionsIn(list).map((option, index) => { option.setAttribute("data-naruvi-pick", String(index)); return clean(option.innerText).slice(0, 200); });
})()`

/** The words of the marked option, read again right before it is clicked. */
export const pickedOption = (index: number) => String.raw`(() => {
  ${SHARED}
  const found = document.querySelectorAll('[data-naruvi-pick="${index}"]');
  return found.length === 1 && visible(found[0]) ? clean(found[0].innerText).slice(0, 200) : null;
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
  for (const element of document.querySelectorAll(INPUTS)) {
    const role = roleOf(element);
    if (!role || role === "button" || !shown(element, role) || isPart(element)) continue;
    let value = valueOf(element, role);
    if (role === "checkbox" || role === "radio") { if (!(element.checked || element.getAttribute("aria-checked") === "true")) continue; value = role === "radio" ? labelOf(element) || element.value : "✓"; }
    if (!clean(value)) continue;
    const label = role === "radio" ? groupOf(element) || labelOf(element) : labelOf(element);
    rows.push({ label: label.slice(0, 200) || "(no label)", value: value.slice(0, 3000) });
    if (rows.length >= 120) break;
  }
  return rows;
})()`
