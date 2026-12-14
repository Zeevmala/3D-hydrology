/** Returns the element with `id`, or throws: a missing element is a broken page, not a case to skip. */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`index.html has no element #${id}`);
  return el as T;
}

/** Whether a key event's target is a control that uses Escape itself: a text field, a select, editable text. */
export function isTextEntry(target: EventTarget | null): boolean {
  const el = target as { tagName?: unknown; isContentEditable?: unknown } | null;
  if (el === null || typeof el.tagName !== "string") return false;
  return el.isContentEditable === true || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName.toUpperCase());
}

/**
 * Whether a keydown seen at the document closes the open card. Escape in the search box clears the
 * box and stays there; it does not also close the card and move focus to the map.
 */
export function escapeClosesCard(event: Pick<KeyboardEvent, "key" | "defaultPrevented" | "target">, state: { cardHidden: boolean; aboutOpen: boolean }): boolean {
  if (event.key !== "Escape" || event.defaultPrevented) return false;
  if (state.cardHidden || state.aboutOpen) return false;
  return !isTextEntry(event.target);
}
