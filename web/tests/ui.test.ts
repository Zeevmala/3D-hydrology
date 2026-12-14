import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { STRINGS, format, langFromSearch, t, type Lang } from "../src/i18n.ts";
import { displayName, formatKm, formatLatLng, showCard, viaLabels } from "../src/ui/card.ts";
import { escapeClosesCard } from "../src/ui/dom.ts";
import { formatPercent, shareRows } from "../src/ui/legend.ts";
import { findLocality, localityOptions } from "../src/ui/search.ts";
import type { Locality, Manifest } from "../src/data/load.ts";

describe("i18n", () => {
  it("has Hebrew and English for every string, with the same placeholders", () => {
    for (const [key, entry] of Object.entries(STRINGS)) {
      expect(entry.he.trim(), key).not.toBe("");
      expect(entry.en.trim(), key).not.toBe("");
      const holes = (s: string): string[] => (s.match(/\{\w+\}/g) ?? []).sort();
      expect(holes(entry.he), key).toEqual(holes(entry.en));
    }
  });

  it("uses Hebrew unless ?lang=en", () => {
    expect(langFromSearch("")).toBe("he");
    expect(langFromSearch("?lang=en")).toBe("en");
    expect(langFromSearch("?lang=fr&t=x")).toBe("he");
  });

  it("fills placeholders and refuses a missing one", () => {
    expect(format(t("dropIn", "en"), { place: "Haifa", reach: t("reach1", "en") })).toBe("A drop that falls in Haifa reaches the Mediterranean");
    expect(() => format("{a} {b}", { a: "x" })).toThrowError(/\{b\}/);
  });

  it("has no word the voice rules ban and no emoji", () => {
    const banned = /seamless|robust|leverage|cutting-edge|game-changer|delve|unlock|empower|blazing/i;
    for (const [key, entry] of Object.entries(STRINGS)) {
      expect(entry.en, key).not.toMatch(banned);
      expect(`${entry.he}${entry.en}`, key).not.toMatch(/\p{Emoji_Presentation}/u);
    }
  });
});

describe("card formatting", () => {
  it("writes km with one decimal below 100 and whole numbers from 100", () => {
    expect(formatKm(6.2)).toBe("6.2");
    expect(formatKm(0)).toBe("0.0");
    expect(formatKm(99.94)).toBe("99.9");
    expect(formatKm(99.96)).toBe("100");
    expect(formatKm(123.4)).toBe("123");
  });

  it("writes coordinates latitude first, four decimals, with hemisphere letters", () => {
    expect(formatLatLng(35.22, 31.78)).toBe("31.7800° N 35.2200° E");
    expect(formatLatLng(-70.5, -33.45)).toBe("33.4500° S 70.5000° W");
  });

  it("shows a name in the interface language and falls back to the other", () => {
    expect(displayName({ he: "נחל שורק", en: "Sorek" }, "he")).toBe("נחל שורק");
    expect(displayName({ he: "נחל שורק", en: "Sorek" }, "en")).toBe("Sorek");
    expect(displayName({ he: null, en: "Sorek" }, "he")).toBe("Sorek");
    expect(displayName({ he: "נחל שורק", en: null }, "en")).toBe("נחל שורק");
    expect(displayName({ he: null, en: null }, "en")).toBeNull();
  });

  it("lists the names on the way in order, without repeating a name or listing an empty one", () => {
    const names = [
      { he: "נחל א", en: "Stream A" },
      { he: "נחל א", en: "Stream A" },
      { he: null, en: null },
      { he: "הירדן", en: "Jordan" },
    ];
    expect(viaLabels(names, [0, 1, 2, 3], "en")).toEqual(["Stream A", "Jordan"]);
    expect(viaLabels(names, [3, 0], "he")).toEqual(["הירדן", "נחל א"]);
    expect(() => viaLabels(names, [7], "he")).toThrowError(/name 7/);
  });
});

/** The few DOM members `showCard` uses, so the card can be filled without a browser. */
class FakeElement {
  hidden = false;
  textContent = "";
  children: unknown[] = [];
  attributes = new Map<string, string>();
  style = { setProperty: (): void => undefined };
  get href(): string {
    return this.attributes.get("href") ?? "";
  }
  set href(value: string) {
    this.attributes.set("href", value);
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  replaceChildren(): void {
    this.children = [];
  }
  append(...nodes: unknown[]): void {
    this.children.push(...nodes);
  }
}

function fakeDocument(): Map<string, FakeElement> {
  const elements = new Map<string, FakeElement>();
  const document = {
    getElementById: (id: string): FakeElement => {
      if (!elements.has(id)) elements.set(id, new FakeElement());
      return elements.get(id) as FakeElement;
    },
    createElement: (): FakeElement => new FakeElement(),
  };
  (globalThis as { document?: unknown }).document = document;
  return elements;
}

describe("card", () => {
  afterEach(() => {
    delete (globalThis as { document?: unknown }).document;
  });

  it("links to govmap at a point inside the extent govmap reads as ITM", () => {
    const elements = fakeDocument();
    elements.set("card", Object.assign(new FakeElement(), { hidden: true }));
    showCard({ result: { status: "direct", dest: 1, distKm: 0.4 }, lng: 35.2163, lat: 31.7963, place: null, names: [], lang: "en" });
    expect(elements.get("card")?.hidden).toBe(false);
    expect(elements.get("card-govmap")?.hidden).toBe(false);
    expect(elements.get("card-govmap")?.href).toMatch(/^https:\/\/www\.govmap\.gov\.il\/\?c=\d+,\d+/);
  });

  it("shows the card without the govmap link for a point outside that extent", () => {
    // Inside the camera's bounds, outside the domain and outside govmap's ITM extent (west, east, south).
    for (const [lng, lat] of [
      [33.0, 31.5],
      [37.0, 31.0],
      [33.0, 30.0],
      [35.0, 28.9],
    ] as const) {
      const elements = fakeDocument();
      elements.set("card", Object.assign(new FakeElement(), { hidden: true }));
      // A link left by an earlier card must not survive under the new title.
      const link = new FakeElement();
      link.href = "https://www.govmap.gov.il/?c=220579,633731&z=6&lay=53";
      elements.set("card-govmap", link);
      showCard({ result: { status: "nodata" }, lng, lat, place: null, names: [], lang: "en" });
      expect(elements.get("card")?.hidden, `${lng},${lat}`).toBe(false);
      expect(elements.get("card-title")?.textContent).toBe("No flow data here");
      expect(link.hidden).toBe(true);
      expect(link.attributes.has("href")).toBe(false);
    }
  });
});

describe("Escape", () => {
  const open = { cardHidden: false, aboutOpen: false };
  const key = (target: unknown, extra: object = {}): Parameters<typeof escapeClosesCard>[0] => ({ key: "Escape", defaultPrevented: false, target: target as EventTarget, ...extra });

  it("closes the open card when focus is on the map or the page", () => {
    expect(escapeClosesCard(key({ tagName: "CANVAS" }), open)).toBe(true);
    expect(escapeClosesCard(key({ tagName: "BODY" }), open)).toBe(true);
    expect(escapeClosesCard(key(null), open)).toBe(true);
    expect(escapeClosesCard(key({ tagName: "BUTTON" }), open)).toBe(true);
  });

  it("leaves Escape to a text field, a select, or a handler that already took it", () => {
    expect(escapeClosesCard(key({ tagName: "INPUT" }), open)).toBe(false);
    expect(escapeClosesCard(key({ tagName: "TEXTAREA" }), open)).toBe(false);
    expect(escapeClosesCard(key({ tagName: "SELECT" }), open)).toBe(false);
    expect(escapeClosesCard(key({ tagName: "DIV", isContentEditable: true }), open)).toBe(false);
    expect(escapeClosesCard(key({ tagName: "CANVAS" }, { defaultPrevented: true }), open)).toBe(false);
  });

  it("does nothing for another key, a hidden card or an open about dialog", () => {
    expect(escapeClosesCard({ key: "Enter", defaultPrevented: false, target: null }, open)).toBe(false);
    expect(escapeClosesCard(key(null), { cardHidden: true, aboutOpen: false })).toBe(false);
    expect(escapeClosesCard(key(null), { cardHidden: false, aboutOpen: true })).toBe(false);
  });
});

describe("index.html", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");

  it("uses only strings the table has", () => {
    const keys = [...html.matchAll(/data-i18n(?:-label|-placeholder)?="([^"]+)"/g)].map((m) => m[1] as string);
    expect(keys.length).toBeGreaterThan(20);
    for (const key of keys) expect(Object.keys(STRINGS), key).toContain(key);
  });

  it("names the controls landmark as controls, not as the map", () => {
    const nav = /<nav[^>]*>/.exec(html)?.[0] ?? "";
    expect(nav).toContain('data-i18n-label="controlsLabel"');
    expect(STRINGS.controlsLabel.en).not.toBe(STRINGS.mapLabel.en);
  });

  it("allows only the terrain tile prefix of the shared S3 host", () => {
    const csp = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)?.[1] ?? "";
    expect(csp).toContain("connect-src 'self' blob: data: https://s3.amazonaws.com/elevation-tiles-prod/terrarium/;");
    // Every mention of the host carries the bucket and prefix; the bare host would allow any bucket.
    expect(csp.match(/https:\/\/s3\.amazonaws\.com(?!\/elevation-tiles-prod\/terrarium\/)/g)).toBeNull();
    // Tiles are fetched and decoded from blobs (map/terrain.ts), never loaded as <img>.
    expect(/img-src ([^;]+);/.exec(csp)?.[1]).toBe("'self' blob: data:");
  });

  it("gives the error box a close button and separate text for a failure that is not the data", () => {
    expect(html).toMatch(/<button id="error-close"[^>]*data-i18n-label="close"/);
    expect(html).toContain('id="error-title"');
    expect(html).toContain('id="error-note"');
    expect(STRINGS.fatalTitle.en).not.toBe(STRINGS.errorTitle.en);
    expect(STRINGS.fatalNote.en).not.toMatch(/without streams/);
  });
});

describe("legend", () => {
  const manifest = { shares: { area_km2: 28197, by_dest: { "1": 0.445, "2": 0.464, "3": 0.022, "4": 0.07, "5": 0 } } } as unknown as Manifest;

  it("gives one row per destination, in code order, with its share", () => {
    expect(shareRows(manifest)).toEqual([
      { dest: 1, fraction: 0.445 },
      { dest: 2, fraction: 0.464 },
      { dest: 3, fraction: 0.022 },
      { dest: 4, fraction: 0.07 },
      { dest: 5, fraction: 0 },
    ]);
  });

  it("treats a destination the manifest leaves out as a share of 0, and rejects an unknown code", () => {
    const partial = { shares: { area_km2: 10, by_dest: { "2": 1 } } } as unknown as Manifest;
    expect(shareRows(partial).map((row) => row.fraction)).toEqual([0, 1, 0, 0, 0]);
    const unknown = { shares: { area_km2: 10, by_dest: { "9": 1 } } } as unknown as Manifest;
    expect(() => shareRows(unknown)).toThrowError(/destination 9/);
  });

  it("writes percentages with one decimal", () => {
    expect(formatPercent(0.445)).toBe("44.5%");
    expect(formatPercent(0)).toBe("0.0%");
    expect(formatPercent(1)).toBe("100.0%");
  });
});

describe("search", () => {
  const places: Locality[] = [
    { he: "חיפה", en: "Haifa", lng: 34.99, lat: 32.79, kind: "city" },
    { he: "תל אביב-יפו", en: "Tel Aviv-Yafo", lng: 34.78, lat: 32.08, kind: "city" },
    { he: "תל מונד", en: "Tel Mond", lng: 34.92, lat: 32.25, kind: "town" },
    { he: "ירוחם", en: null, lng: 34.93, lat: 30.99, kind: "town" },
    { he: null, en: "Ein Yahav", lng: 35.18, lat: 30.66, kind: "village" },
  ];

  it("finds a locality by its Hebrew or English name, ignoring case, spacing and hyphens", () => {
    expect(findLocality(places, "חיפה")?.en).toBe("Haifa");
    expect(findLocality(places, "  haifa ")?.he).toBe("חיפה");
    expect(findLocality(places, "tel aviv yafo")?.he).toBe("תל אביב-יפו");
    expect(findLocality(places, "תל אביב־יפו")?.en).toBe("Tel Aviv-Yafo");
    expect(findLocality(places, "EIN YAHAV")?.kind).toBe("village");
  });

  it("prefers the name as written over a name that differs only by a geresh or an apostrophe", () => {
    // Order as in localities.json: the name without the mark comes first.
    const twins: Locality[] = [
      { he: "בית דגן", en: "Beit Dagan", lng: 34.83016, lat: 32.00194, kind: "town" },
      { he: "בית דג'ן", en: "Beit Dajan", lng: 35.37214, lat: 32.19195, kind: "village" },
      { he: "ג'בע", en: "Jaba", lng: 35.07, lat: 32.32, kind: "village" },
      { he: "גבע", en: "Jaba'", lng: 35.26, lat: 31.86, kind: "village" },
    ];
    expect(findLocality(twins, "בית דג'ן")?.en).toBe("Beit Dajan");
    expect(findLocality(twins, " בית דגן ")?.en).toBe("Beit Dagan");
    expect(findLocality(twins, "Jaba'")?.he).toBe("גבע");
    expect(findLocality(twins, "Jaba")?.he).toBe("ג'בע");
    // Without a literal match the normalised one still answers.
    expect(findLocality(twins, "beit dajan")?.he).toBe("בית דג'ן");
    for (const lang of ["he", "en"] as const) for (const place of twins) expect(findLocality(twins, displayName(place, lang) ?? "")).toBe(place);
  });

  it("falls back to the first locality whose name starts with the query, cities first", () => {
    expect(findLocality(places, "tel")?.en).toBe("Tel Aviv-Yafo");
    expect(findLocality(places, "תל מ")?.en).toBe("Tel Mond");
  });

  it("returns nothing for an empty or unknown query", () => {
    expect(findLocality(places, "")).toBeUndefined();
    expect(findLocality(places, "   ")).toBeUndefined();
    expect(findLocality(places, "Atlantis")).toBeUndefined();
  });

  it("offers each locality once in the interface language, with the other name as a hint", () => {
    const langs: Lang[] = ["he", "en"];
    for (const lang of langs) expect(localityOptions(places, lang)).toHaveLength(5);
    expect(localityOptions(places, "he")[0]).toEqual({ value: "חיפה", hint: "Haifa" });
    expect(localityOptions(places, "en")[3]).toEqual({ value: "ירוחם", hint: "" });
  });
});
