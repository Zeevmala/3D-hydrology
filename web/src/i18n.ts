/** Interface text. One typed table, Hebrew (default, right-to-left) and English (`?lang=en`). */

export type Lang = "he" | "en";

export const STRINGS = {
  title: { he: "לאן זורם הגשם", en: "Where the rain goes" },
  description: {
    he: "מפה תלת־ממדית של הנחלים בישראל ובשכנותיה. בוחרים נקודה ורואים את הדרך של המים ממנה עד הים.",
    en: "A 3D map of the streams of Israel and its neighbours. Pick a point and see the path its water takes to the sea.",
  },
  mapLabel: {
    he: "מפה תלת־ממדית של נחלים. לחיצה על נקודה מציירת את מסלול המים ממנה. מקש Enter מחשב את המסלול ממרכז המפה.",
    en: "3D map of streams. Click a point to draw the path of its water. Enter traces from the centre of the map.",
  },
  controlsLabel: { he: "פקדי המפה", en: "Map controls" },
  searchLabel: { he: "חיפוש יישוב", en: "Search for a locality" },
  searchPlaceholder: { he: "שם יישוב", en: "Locality name" },
  searchButton: { he: "הצגת המסלול", en: "Show the path" },
  searchNotFound: { he: "לא נמצא יישוב בשם {query}", en: "No locality named {query}" },
  zoomIn: { he: "התקרבות", en: "Zoom in" },
  zoomOut: { he: "התרחקות", en: "Zoom out" },
  resetView: { he: "חזרה למבט הפתיחה", en: "Back to the opening view" },
  basins: { he: "הצגת אגני הניקוז", en: "Show basins" },
  legendToggle: { he: "הצגת המקרא", en: "Show the legend" },
  langSwitch: { he: "English", en: "עברית" },
  exaggeration: { he: "הגזמת גובה", en: "Vertical exaggeration" },
  legendTitle: { he: "לאן מגיעים המים", en: "Where the water ends up" },
  legendAreaNote: {
    he: "האחוזים הם חלק מהשטח שבתוך הקו המקווקו במפה: ישראל, הגדה המערבית ועזה. רמת הגולן בפנים, כפי שהיא משורטטת ב־Natural Earth.",
    en: "Percentages are shares of the area inside the dashed line on the map: Israel, the West Bank and Gaza. The Golan is inside, as Natural Earth draws it.",
  },
  legendArea: { he: "שטח", en: "Area" },
  legendWidth: { he: "עובי הקו: שטח הניקוז במעלה הנחל", en: "Line width: upstream area" },
  dest1: { he: "הים התיכון", en: "Mediterranean" },
  dest2: { he: "ים המלח", en: "Dead Sea" },
  dest3: { he: "ים סוף", en: "Red Sea" },
  dest4: { he: "הים התיכון, דרך סיני", en: "Mediterranean, through Sinai" },
  dest5: { he: "אחר: יוצא מהמפה", en: "Other: leaves the map" },
  reach1: { he: "מגיעה לים התיכון", en: "reaches the Mediterranean" },
  reach2: { he: "מגיעה לים המלח", en: "reaches the Dead Sea" },
  reach3: { he: "מגיעה לים סוף", en: "reaches the Red Sea" },
  reach4: { he: "מגיעה לים התיכון דרך סיני", en: "reaches the Mediterranean through Sinai" },
  reach5: { he: "יוצאת מגבולות המפה", en: "leaves the map" },
  dropHere: { he: "טיפה שנופלת כאן {reach}", en: "A drop that falls here {reach}" },
  dropIn: { he: "טיפה שנופלת ב{place} {reach}", en: "A drop that falls in {place} {reach}" },
  distance: { he: "מרחק זרימה", en: "Flow distance" },
  onTheWay: { he: "בדרך", en: "On the way" },
  sinaiNote: {
    he: "הקשר בין סיני לים התיכון, דרך ואדי אל־עריש, לקוח מהספרות. הוא לא חושב במפה הזו.",
    en: "The link from Sinai to the Mediterranean, through Wadi El-Arish, is from the literature, not from this map.",
  },
  otherNote: { he: "המים חוצים את קצה המפה. ההמשך לא חושב.", en: "The water crosses the edge of the map. Its path beyond the edge was not computed." },
  directNote: { he: "המים מגיעים ליעד בלי להצטרף לנחל שמופיע במפה.", en: "The water reaches its destination without joining a mapped stream." },
  nodataTitle: { he: "אין כאן נתוני זרימה", en: "No flow data here" },
  nodataNote: { he: "הנקודה בים או מחוץ לתחום המפה.", en: "The point is at sea or outside the map." },
  traceFailed: { he: "המסלול לא חושב", en: "The path could not be traced" },
  traceFailedNote: { he: "הנתונים בנקודה הזו סותרים זה את זה.", en: "The data at this point is inconsistent." },
  govmap: { he: "בדיקת המקום ב־govmap (שכבה 53, המרכז למיפוי ישראל)", en: "Check this place on govmap (layer 53, Survey of Israel)" },
  close: { he: "סגירה", en: "Close" },
  synthetic: { he: "נתונים סינתטיים", en: "Synthetic data" },
  syntheticNote: { he: "המפה מציגה נתוני בדיקה שנוצרו במחשב, לא מדידות.", en: "The map shows generated test data, not measurements." },
  loading: { he: "טוען נתונים…", en: "Loading data…" },
  errorTitle: { he: "הנתונים לא נטענו", en: "The data did not load" },
  errorNote: { he: "המפה מוצגת בלי נחלים. הפירוט:", en: "The map is shown without streams. Details:" },
  fatalTitle: { he: "המפה לא נטענה", en: "The map did not start" },
  fatalNote: { he: "אי אפשר להציג את המפה בדפדפן הזה. הפירוט:", en: "The map cannot be shown in this browser. Details:" },
  terrainUnavailable: { he: "אריחי התבליט לא נטענו. המפה מוצגת שטוחה.", en: "Terrain tiles did not load. The map is flat." },
  aboutData: { he: "על הנתונים", en: "About the data" },
  sourcesTitle: { he: "מקורות הנתונים", en: "Data sources" },
  creditsTitle: { he: "קרדיטים", en: "Credits" },
  licence: { he: "רישיון", en: "Licence" },
  fetched: { he: "תאריך הורדה", en: "Fetched" },
  generated: { he: "הנתונים הופקו ב־{date}.", en: "Data generated {date}." },
  creditTerrain: {
    he: "אריחי תבליט: Mapzen. נתוני SRTM באדיבות U.S. Geological Survey.",
    en: "Terrain tiles: Mapzen. SRTM terrain data courtesy of the U.S. Geological Survey.",
  },
  creditCopernicus: {
    he: "הידרולוגיה: produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.",
    en: "Hydrology: produced using Copernicus WorldDEM-30 © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018 provided under COPERNICUS by the European Union and ESA; all rights reserved.",
  },
  creditNames: { he: "שמות נחלים ויישובים: © OpenStreetMap contributors, Overture Maps Foundation.", en: "Stream and locality names: © OpenStreetMap contributors, Overture Maps Foundation." },
  creditNaturalEarth: { he: "השטח שהאחוזים מחושבים עליו: Natural Earth (נחלת הכלל).", en: "The area the shares are computed on: Natural Earth (public domain)." },
  creditFonts: { he: "גופן: IBM Plex, ברישיון SIL Open Font License 1.1.", en: "Type: IBM Plex, SIL Open Font License 1.1." },
  creditRenderer: { he: "ציור המפה: MapLibre GL JS.", en: "Map renderer: MapLibre GL JS." },
  creditMethod: {
    he: "השיטה בעקבות ״לאן הולך הגשם שלכם?״ מאת Yonatan Back (yonatanback.com/streams).",
    en: "Method after ״לאן הולך הגשם שלכם?״ by Yonatan Back (yonatanback.com/streams).",
  },
  creditPattern: { he: "תבנית התבליט התלת־ממדי בעקבות omap.org.il (רישיון MIT).", en: "3D terrain pattern after omap.org.il (MIT)." },
  creditsShort: { he: "© OpenStreetMap contributors, Overture Maps Foundation · Mapzen, USGS · Copernicus", en: "© OpenStreetMap contributors, Overture Maps Foundation · Mapzen, USGS · Copernicus" },
  km: { he: "ק״מ", en: "km" },
  km2: { he: "קמ״ר", en: "km²" },
} as const satisfies Record<string, Record<Lang, string>>;

export type StringKey = keyof typeof STRINGS;

/** The interface language a query string asks for: English with `?lang=en`, Hebrew otherwise. */
export function langFromSearch(search: string): Lang {
  return new URLSearchParams(search).get("lang") === "en" ? "en" : "he";
}

export function t(key: StringKey, lang: Lang): string {
  return STRINGS[key][lang];
}

/** Fills `{name}` placeholders. A placeholder without a value is an error, not an empty string. */
export function format(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (hole, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`format: no value for ${hole} in "${template}"`);
    return value;
  });
}

/**
 * Writes the language into the document: `lang`, `dir`, the title and description, and every
 * element marked `data-i18n` (text), `data-i18n-label` (aria-label) or `data-i18n-placeholder`.
 */
export function applyLang(doc: Document, lang: Lang): void {
  doc.documentElement.lang = lang;
  doc.documentElement.dir = lang === "he" ? "rtl" : "ltr";
  doc.title = t("title", lang);
  doc.querySelector('meta[name="description"]')?.setAttribute("content", t("description", lang));
  doc.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n as StringKey, lang);
  });
  doc.querySelectorAll<HTMLElement>("[data-i18n-label]").forEach((el) => {
    el.setAttribute("aria-label", t(el.dataset.i18nLabel as StringKey, lang));
  });
  doc.querySelectorAll<HTMLInputElement>("[data-i18n-placeholder]").forEach((el) => {
    el.placeholder = t(el.dataset.i18nPlaceholder as StringKey, lang);
  });
}
