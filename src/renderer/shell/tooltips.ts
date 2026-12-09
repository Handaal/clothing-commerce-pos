/**
 * One themed tooltip for the whole POS. Windows draws `title` hints as plain dark rectangles that ignore
 * the app's colours, so while the pointer or keyboard focus is on an element its `title` is taken off and
 * shown in our own bubble (`.app-tooltip`), then put back. Screens keep writing ordinary `title`s.
 */
const SHOW_DELAY_MS = 350;
const GAP = 8;

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function isControl(element: Element | null): element is Control {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement
  );
}

export function installTooltips(doc: Document = document): () => void {
  let owner: Element | null = null;
  let text = "";
  let addedLabel = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let bubble: HTMLDivElement | null = null;

  function hide() {
    if (timer) clearTimeout(timer);
    timer = undefined;
    bubble?.remove();
    bubble = null;
    if (owner) {
      // React may have written a newer title meanwhile; that one wins.
      if (!owner.getAttribute("title")) owner.setAttribute("title", text);
      if (addedLabel) owner.removeAttribute("aria-label");
    }
    owner = null;
    addedLabel = false;
  }

  function show() {
    if (!owner?.isConnected) return hide();
    const next = doc.createElement("div");
    next.className = "app-tooltip";
    next.setAttribute("role", "tooltip");
    next.dir = "auto";
    next.textContent = text;
    doc.body.appendChild(next);
    bubble = next;
    const anchor = owner.getBoundingClientRect();
    const size = next.getBoundingClientRect();
    const view = doc.documentElement;
    const left = anchor.left + anchor.width / 2 - size.width / 2;
    const below = anchor.bottom + GAP;
    const fitsBelow = below + size.height <= view.clientHeight - GAP;
    next.style.left = `${Math.max(GAP, Math.min(left, view.clientWidth - size.width - GAP))}px`;
    next.style.top = `${fitsBelow ? below : Math.max(GAP, anchor.top - size.height - GAP)}px`;
  }

  function enter(event: Event) {
    const target = event.target instanceof Element ? event.target : null;
    // Without this the browser explains an empty required field (or file input) in its own black box.
    if (isControl(target) && !target.hasAttribute("title")) target.setAttribute("title", "");
    const next = target?.closest("[title]") ?? null;
    if (owner && target && owner.contains(target) && (next === null || next === owner)) return;
    const title = next?.getAttribute("title") ?? "";
    hide();
    if (!next || title.trim() === "") return;
    // A keyboard user focusing a text field wants to type, not read a hint over it.
    if (event.type === "focusin" && (isControl(next) || !next.matches(":focus-visible"))) return;
    owner = next;
    text = title;
    next.setAttribute("title", "");
    // Keep the accessible name of icon-only elements that relied on their title.
    if (!next.hasAttribute("aria-label") && !next.textContent?.trim()) {
      next.setAttribute("aria-label", title);
      addedLabel = true;
    }
    timer = setTimeout(show, SHOW_DELAY_MS);
  }

  function leave(event: MouseEvent) {
    const to = event.relatedTarget;
    if (owner && !(to instanceof Node && owner.contains(to))) hide();
  }

  function escape(event: KeyboardEvent) {
    if (event.key === "Escape") hide();
  }

  doc.addEventListener("mouseover", enter);
  doc.addEventListener("mouseout", leave);
  doc.addEventListener("focusin", enter);
  doc.addEventListener("focusout", hide);
  doc.addEventListener("pointerdown", hide, true);
  doc.addEventListener("scroll", hide, true);
  doc.addEventListener("keydown", escape, true);
  return () => {
    hide();
    doc.removeEventListener("mouseover", enter);
    doc.removeEventListener("mouseout", leave);
    doc.removeEventListener("focusin", enter);
    doc.removeEventListener("focusout", hide);
    doc.removeEventListener("pointerdown", hide, true);
    doc.removeEventListener("scroll", hide, true);
    doc.removeEventListener("keydown", escape, true);
  };
}
