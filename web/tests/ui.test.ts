import { describe, expect, it } from "vitest";
import { STRINGS, format, langFromSearch, t, type Lang } from "../src/i18n.ts";
import { displayName, formatKm, formatLatLng, viaLabels } from "../src/ui/card.ts";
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
