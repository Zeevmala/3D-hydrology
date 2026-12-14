/** Locality search: a text box with a datalist, by Hebrew or English name. */
import type { Locality } from "../data/load.ts";
import type { Lang } from "../i18n.ts";
import { displayName } from "./card.ts";

const KIND_RANK: Record<Locality["kind"], number> = { city: 0, town: 1, village: 2 };

/** Case, spacing, hyphens (ASCII and the Hebrew maqaf) and apostrophes do not matter in a query. */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[-־‐-―]/g, " ")
    .replace(/['"׳״‘’]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** The locality a query names: an exact match on either name, else the first name that starts with it, cities first. */
export function findLocality(localities: readonly Locality[], query: string): Locality | undefined {
  const wanted = normalise(query);
  if (wanted === "") return undefined;
  const namesOf = (place: Locality): string[] => [place.he, place.en].filter((name): name is string => name !== null).map(normalise);
  const exact = localities.find((place) => namesOf(place).includes(wanted));
  if (exact) return exact;
  return localities
    .filter((place) => namesOf(place).some((name) => name.startsWith(wanted)))
    .sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind])[0];
}

/** Datalist entries: the name in the interface language, with the other name as a hint. */
export function localityOptions(localities: readonly Locality[], lang: Lang): { value: string; hint: string }[] {
  return localities.map((place) => {
    const value = displayName(place, lang) ?? "";
    const other = lang === "he" ? place.en : place.he;
    return { value, hint: other !== null && other !== value ? other : "" };
  });
}

export interface SearchHandlers {
  onFound: (place: Locality) => void;
  onMissing: (query: string) => void;
}

/** Wires the search form. Names from data are set through DOM properties, never as markup. */
export function initSearch(form: HTMLFormElement, input: HTMLInputElement, list: HTMLDataListElement, localities: readonly Locality[], lang: Lang, handlers: SearchHandlers): void {
  list.replaceChildren(
    ...localityOptions(localities, lang).map(({ value, hint }) => {
      const option = document.createElement("option");
      option.value = value;
      if (hint) option.label = hint;
      return option;
    }),
  );
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = input.value;
    if (query.trim() === "") return;
    const place = findLocality(localities, query);
    if (place) handlers.onFound(place);
    else handlers.onMissing(query.trim());
  });
}
