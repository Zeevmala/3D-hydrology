/** Types for the Cartowolf recipes in maplibre.mjs (copied from Zeevmala/factory at fcbb085). */

export type Expression = unknown[];

export interface Values {
  /** Colour ramps by name, then by class count ("3" to "7"), dark to light. */
  ramps: Record<string, Record<string, string[]>>;
  theme: "light" | "dark";
  emphasis: "default" | "muted";
  color: {
    land: string;
    water: string;
    label: string;
    labelHalo: string;
    labelWater: string;
    poi: string;
    casing: string;
    selection: string;
    route: string;
    routeCasing: string;
    other: string;
    reliefShadow: string;
    reliefHighlight: string;
  };
  cat: string[];
  opacity: { area: number; choropleth: number; dimmed: number; confidenceLow: number; confidenceMedium: number };
  stroke: { hairline: number; casing: number; route: number; routeCasing: number; zoomBase: number };
  size: { markMin: number; marker: number };
  relief: { direction: number; exaggeration: number };
}

export type Paint = Record<string, unknown>;
export type Layout = Record<string, unknown>;
export type LabelKind = "country" | "region" | "city" | "town" | "neighbourhood" | "road" | "water" | "poi";

export interface Recipes {
  values: Values;
  slot: { bottom: string; middle: string; top: string };
  categoryColors: string[];
  categories(input: Expression, kinds: (string | number)[]): Expression;
  area(fill: Expression | string): { fill: { paint: Paint }; outline: { layout: Layout; paint: Paint } };
  line(stroked: Expression | string, px?: number): { casing: { layout: Layout; paint: Paint }; line: { layout: Layout; paint: Paint } };
  point(fill: Expression | string, px?: number): { paint: Paint };
  selection(): { layout: Layout; paint: Paint };
  label(kind: LabelKind): { layout: Layout; paint: Paint };
  hillshade(): { paint: Paint };
  widthByZoom(px: number): Expression;
}

export const SLOTS: { bottom: string; middle: string; top: string };
export const VALUES: Record<string, Values>;
export function fontFaces(base: string): Record<string, { url: string; "unicode-range": string[] }[]>;
export function withSlots<T extends { id: string; type: string }>(layers: T[]): (T | { id: string; type: "background"; layout: { visibility: "none" } })[];
export function cartowolf(theme: "light" | "dark", emphasis: "default" | "muted", options?: { interpolate?: string }): Recipes;
