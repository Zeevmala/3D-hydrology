/* Cartowolf — generated from design/tokens by design/scripts/build.mjs. Do not edit. */

/**
 * MapLibre recipes: the design system's rules for drawing data, labels and relief,
 * as paint and layout objects ready to hand to `map.addLayer`. The app supplies
 * the layer id, the source and the filter; the recipe supplies how it looks.
 *
 * This file has no imports. The build appends the resolved token values and
 * writes it to `dist/maplibre.mjs`, which an app copies and uses as:
 *
 *   import { cartowolf } from "./design/maplibre.mjs";
 *   const cw = cartowolf("light", "muted");
 *   map.addLayer({ id: "density", type: "fill", source: "tracts", ...cw.choropleth(cw.classes("seq-hydro", ["get", "density"], [50, 100, 250, 500])) }, cw.slot.bottom);
 *
 * Expressions use `interpolate-oklab`, which needs MapLibre GL JS 6.19 or later.
 * Pass `{ interpolate: "interpolate-lab" }` for an older renderer.
 *
 * @typedef {unknown[]} Expression a MapLibre style expression
 * @typedef {{ size: number, sizeMax: number, weight: number, tracking: number }} LabelClass
 * @typedef {{
 *   theme: "light" | "dark", emphasis: "default" | "muted",
 *   color: Record<string, string>, cat: string[], ramps: Record<string, Record<string, string[]>>, biv: string[][],
 *   opacity: Record<string, number>, stroke: Record<string, number>, size: Record<string, number>,
 *   relief: { direction: number, exaggeration: number },
 *   label: Record<string, LabelClass> & { haloRatio: number, maxWidth: number },
 * }} Values resolved tokens for one theme and emphasis
 */

/** Label classes set in capitals, in scripts that have them. */
const UPPERCASE = ["country", "region", "neighbourhood"];
/** Zoom range over which each label class grows from its first size to its largest. */
const LABEL_ZOOMS = { country: [2, 6], region: [4, 8], city: [4, 12], town: [8, 14], neighbourhood: [11, 15], road: [12, 17], water: [3, 12], poi: [14, 18] };
/** Font face per weight, as named in the bundled IBM Plex files. */
const FACE = { 400: "Regular", 500: "Medium", 600: "SemiBold" };

/** Bundled font files per face name. The system bundles no italic: the slanted face falls back to the upright one. */
const FONT_FILES = { Regular: 400, Italic: 400, Medium: 500, SemiBold: 600 };

/**
 * The style's `font-faces`: tells the renderer which bundled file draws each
 * face the label recipes name, Latin and Hebrew. With it a map needs no glyph
 * server. Set it on the style root: `style["font-faces"] = fontFaces("/design/fonts/")`.
 * Needs MapLibre GL JS 6.7 or later.
 * @param {string} base URL of the folder holding the system's font files, ending in a slash
 * @returns {Record<string, { url: string, "unicode-range": string[] }[]>}
 */
export function fontFaces(base) {
  return Object.fromEntries(
    Object.entries(FONT_FILES).map(([face, weight]) => [
      `IBM Plex Sans ${face}`,
      [
        { url: `${base}ibm-plex-sans-latin-${weight}-normal.woff2`, "unicode-range": ["U+0000-024F", "U+2000-206F", "U+20A0-20CF"] },
        { url: `${base}ibm-plex-sans-hebrew-hebrew-${weight}-normal.woff2`, "unicode-range": ["U+0590-05FF", "U+FB1D-FB4F"] },
      ],
    ]),
  );
}

/**
 * Sentinel layers that mark where data goes in the basemap's stack. Insert them
 * with `withSlots`, then add each data layer before the slot it belongs to.
 */
export const SLOTS = {
  /** Above land, landuse and water; below roads. Choropleths and other area data. */
  bottom: "cw-slot-bottom",
  /** Above roads and buildings; below labels. Routes, lines, markers drawn by the renderer. */
  middle: "cw-slot-middle",
  /** Above labels. Selection only. */
  top: "cw-slot-top",
};

/**
 * Add the three slot layers to a basemap's layer list.
 * `bottom` goes before the first road layer, `middle` before the first label, `top` last.
 * @param {{ id: string, type: string, "source-layer"?: string }[]} layers a basemap's layers, bottom to top
 * @returns {object[]} a new list with the slots inserted
 */
export function withSlots(layers) {
  const sentinel = (/** @type {string} */ id) => ({ id, type: "background", layout: { visibility: "none" } });
  const isRoad = (/** @type {{ id: string, type: string, "source-layer"?: string }} */ layer) =>
    layer.type === "line" && /road|transport|street|highway|tunnel|bridge/i.test(`${layer["source-layer"] ?? ""} ${layer.id}`);
  const firstSymbol = layers.findIndex((layer) => layer.type === "symbol");
  const middleAt = firstSymbol === -1 ? layers.length : firstSymbol;
  const firstRoad = layers.findIndex(isRoad);
  const bottomAt = firstRoad === -1 || firstRoad > middleAt ? middleAt : firstRoad;
  return [
    ...layers.slice(0, bottomAt),
    sentinel(SLOTS.bottom),
    ...layers.slice(bottomAt, middleAt),
    sentinel(SLOTS.middle),
    ...layers.slice(middleAt),
    sentinel(SLOTS.top),
  ];
}

/**
 * The recipes for one theme and emphasis.
 * @param {Values} values
 * @param {{ interpolate?: "interpolate-oklab" | "interpolate-lab" | "interpolate-hcl" | "interpolate" }} [options]
 */
export function recipes(values, options = {}) {
  const interpolate = options.interpolate ?? "interpolate-oklab";
  const { color, opacity, stroke, size } = values;

  /**
   * @param {string} name ramp name, e.g. "seq-hydro" or "div-earth"
   * @param {number} count number of classes
   * @returns {string[]}
   */
  const ramp = (name, count) => {
    const colours = values.ramps[name]?.[String(count)];
    if (!colours) {
      const known = Object.keys(values.ramps).join(", ");
      throw new Error(values.ramps[name] ? `Ramp ${name} has 3 to 7 classes, not ${count}` : `No ramp "${name}". Ramps: ${known}`);
    }
    return colours;
  };

  /**
   * A width that grows with zoom along the system's curve: the given width at zoom 14,
   * half of it at zoom 10 and twice at zoom 18.
   * @param {number} px width at zoom 14
   * @returns {Expression}
   */
  const widthByZoom = (px) => ["interpolate", ["exponential", stroke.zoomBase], ["zoom"], 10, px / 2, 14, px, 18, px * 2];

  return {
    values,
    slot: SLOTS,

    /** The six category colours in order, then `other`. */
    categoryColors: [...values.cat, color.other],

    /**
     * Colour by category. Values beyond the sixth, and anything unlisted, get `other`.
     * @param {Expression} input e.g. `["get", "kind"]`
     * @param {(string | number)[]} kinds the category values, most important first
     * @returns {Expression}
     */
    categories(input, kinds) {
      if (kinds.length === 0) throw new Error("categories() needs at least one category value");
      return ["match", input, ...kinds.slice(0, values.cat.length).flatMap((kind, i) => [kind, values.cat[i]]), color.other];
    },

    /**
     * Classed colour for an amount: one colour per class, breaks given by the caller.
     * Step 1 is the class below the first break.
     * @param {string} name ramp name
     * @param {Expression} input e.g. `["get", "density"]`; must be a rate or a density, not a raw count per area
     * @param {number[]} breaks ascending class breaks; two to six of them, for three to seven classes
     * @returns {Expression}
     */
    classes(name, input, breaks) {
      if (breaks.some((b, i) => i > 0 && b <= breaks[i - 1])) throw new Error("classes(): breaks must ascend");
      const colours = ramp(name, breaks.length + 1);
      return ["step", input, colours[0], ...breaks.flatMap((b, i) => [b, colours[i + 1]])];
    },

    /**
     * Continuous colour for an amount, for rasters and dense point data. Polygons read better classed.
     * @param {string} name ramp name
     * @param {Expression} input
     * @param {number} min value drawn in the first colour
     * @param {number} max value drawn in the last colour; for a diverging ramp the midpoint is halfway
     * @returns {Expression}
     */
    continuous(name, input, min, max) {
      if (!(max > min)) throw new Error("continuous(): max must be above min");
      const colours = ramp(name, 7);
      const stops = colours.flatMap((c, i) => [min + ((max - min) * i) / (colours.length - 1), c]);
      return interpolate === "interpolate" ? ["interpolate", ["linear"], input, ...stops] : [interpolate, ["linear"], input, ...stops];
    },

    /**
     * Colour for two variables at once, three classes each.
     * @param {Expression} first the variable drawn in blue
     * @param {[number, number]} firstBreaks
     * @param {Expression} second the variable drawn in orange
     * @param {[number, number]} secondBreaks
     * @returns {Expression}
     */
    bivariate(first, firstBreaks, second, secondBreaks) {
      const row = (/** @type {string[]} */ colours) => ["step", second, colours[0], secondBreaks[0], colours[1], secondBreaks[1], colours[2]];
      return ["step", first, row(values.biv[0]), firstBreaks[0], row(values.biv[1]), firstBreaks[1], row(values.biv[2])];
    },

    /**
     * A choropleth fill: classes stay apart after blending, and a hairline in the
     * land colour separates neighbours so one class does not tint the next.
     * Returns the fill layer's paint; draw `choroplethOutline()` on a line layer above it.
     * @param {Expression | string} fill a colour or an expression from `classes`, `continuous` or `bivariate`
     * @param {Expression} [confidence] optional 0..1 expression from `confidence()`
     * @returns {{ paint: Record<string, unknown> }}
     */
    choropleth(fill, confidence) {
      return { paint: { "fill-color": fill, "fill-opacity": confidence ?? opacity.choropleth, "fill-antialias": true } };
    },

    /** @returns {{ paint: Record<string, unknown> }} */
    choroplethOutline() {
      return { paint: { "line-color": color.land, "line-width": stroke.hairline, "line-opacity": 0.7 } };
    },

    /**
     * Value-by-alpha: fade a class toward the basemap where the estimate is weak.
     * @param {Expression} input a reliability measure, higher is more reliable
     * @param {[number, number]} breaks below the first is low, above the second is high
     * @returns {Expression}
     */
    confidence(input, breaks) {
      return ["step", input, opacity.confidenceLow, breaks[0], opacity.confidenceMedium, breaks[1], opacity.choropleth];
    },

    /**
     * A zone, an isochrone, a footprint: a light fill the basemap reads through,
     * with an opaque outline in the same colour.
     * @param {Expression | string} fill
     * @returns {{ fill: { paint: Record<string, unknown> }, outline: { layout: Record<string, unknown>, paint: Record<string, unknown> } }}
     */
    area(fill) {
      return {
        fill: { paint: { "fill-color": fill, "fill-opacity": opacity.area } },
        outline: { layout: { "line-join": "round" }, paint: { "line-color": fill, "line-width": stroke.casing } },
      };
    },

    /**
     * A data line with its casing. Add `casing` first, then `line`, on the same source.
     * @param {Expression | string} stroked
     * @param {number} [px] width at zoom 14
     */
    line(stroked, px = stroke.route) {
      const layout = { "line-cap": "round", "line-join": "round" };
      return {
        casing: { layout, paint: { "line-color": color.casing, "line-width": widthByZoom(px + stroke.routeCasing - stroke.route) } },
        line: { layout, paint: { "line-color": stroked, "line-width": widthByZoom(px) } },
      };
    },

    /** The route line and its casing. */
    route() {
      const layout = { "line-cap": "round", "line-join": "round" };
      return {
        casing: { layout, paint: { "line-color": color.routeCasing, "line-width": widthByZoom(stroke.routeCasing) } },
        line: { layout, paint: { "line-color": color.route, "line-width": widthByZoom(stroke.route) } },
      };
    },

    /**
     * Point data as circles with a casing. Never smaller than the smallest mark
     * that can carry a category by colour.
     * @param {Expression | string} fill
     * @param {number} [px] diameter at zoom 14
     * @returns {{ paint: Record<string, unknown> }}
     */
    point(fill, px = size.markMin * 1.5) {
      const radius = Math.max(size.markMin, px) / 2;
      return {
        paint: {
          "circle-color": fill,
          "circle-radius": ["interpolate", ["exponential", stroke.zoomBase], ["zoom"], 8, size.markMin / 2, 14, radius, 18, radius * 1.5],
          "circle-stroke-color": color.casing,
          "circle-stroke-width": stroke.casing,
        },
      };
    },

    /** The outline of the one selected feature. Draw it in the top slot. */
    selection() {
      return { layout: { "line-join": "round" }, paint: { "line-color": color.selection, "line-width": 3 } };
    },

    /**
     * Opacity that dims everything except the features an expression picks out.
     * @param {Expression} isActive boolean expression, e.g. `["==", ["get", "id"], hoveredId]`
     * @param {number} [full] opacity of the active features
     * @returns {Expression}
     */
    dimUnless(isActive, full = 1) {
      return ["case", isActive, full, opacity.dimmed * full];
    },

    /**
     * Layout and paint for a label class.
     * @param {"country" | "region" | "city" | "town" | "neighbourhood" | "road" | "water" | "poi"} kind
     * @returns {{ layout: Record<string, unknown>, paint: Record<string, unknown> }}
     */
    label(kind) {
      const spec = values.label[kind];
      const zooms = LABEL_ZOOMS[kind];
      if (!spec || !zooms) throw new Error(`No label class "${kind}"`);
      const sized = (/** @type {number} */ scale) => ["interpolate", ["linear"], ["zoom"], zooms[0], spec.size * scale, zooms[1], spec.sizeMax * scale];
      const italic = kind === "water" ? " Italic" : "";
      /** @type {Record<string, unknown>} */
      const layout = {
        "text-font": [`IBM Plex Sans ${FACE[spec.weight] ?? "Regular"}${italic}`.replace("Regular Italic", "Italic")],
        "text-size": sized(1),
        "text-letter-spacing": spec.tracking,
        "text-max-width": values.label.maxWidth,
      };
      if (UPPERCASE.includes(kind)) layout["text-transform"] = "uppercase";
      if (kind === "road") {
        layout["symbol-placement"] = "line";
      } else if (kind === "poi" || kind === "town" || kind === "city") {
        // Imhof's order for a point's name: upper right first, then right, above, below, left.
        layout["text-variable-anchor"] = ["bottom-left", "left", "bottom", "top", "right"];
        layout["text-radial-offset"] = 0.5;
        layout["text-justify"] = "auto";
      }
      return {
        layout,
        paint: {
          "text-color": kind === "water" ? color.labelWater : kind === "poi" || kind === "region" ? color.poi : color.label,
          "text-halo-color": kind === "water" ? color.water : color.labelHalo,
          "text-halo-width": sized(values.label.haloRatio),
        },
      };
    },

    /**
     * Hillshade paint. One light from the north-west; quieter under data.
     * @returns {{ paint: Record<string, unknown> }}
     */
    hillshade() {
      return {
        paint: {
          "hillshade-illumination-direction": values.relief.direction,
          "hillshade-illumination-anchor": "map",
          "hillshade-exaggeration": values.relief.exaggeration,
          "hillshade-shadow-color": color.reliefShadow,
          "hillshade-highlight-color": color.reliefHighlight,
          "hillshade-accent-color": color.reliefShadow,
        },
      };
    },

    widthByZoom,
  };
}

/** Resolved token values per theme and emphasis. */
export const VALUES = {
  "light-default": {
    "theme": "light",
    "emphasis": "default",
    "color": {
      "land": "#f2f0ea",
      "water": "#b4d7f0",
      "label": "#262d33",
      "labelHalo": "#f2f0ea",
      "labelWater": "#03507d",
      "poi": "#515a62",
      "casing": "#ffffff",
      "selection": "#b73f7d",
      "route": "#0879b9",
      "routeCasing": "#ffffff",
      "other": "#56595c",
      "reliefShadow": "rgba(91, 79, 61, 0.28)",
      "reliefHighlight": "rgba(255, 255, 255, 0.35)"
    },
    "cat": [
      "#334b81",
      "#801a36",
      "#7f5500",
      "#908d00",
      "#617c61",
      "#0095bd"
    ],
    "ramps": {
      "div-geyser": {
        "3": [
          "#008080",
          "#f6edbd",
          "#ca562c"
        ],
        "4": [
          "#008080",
          "#adc4a6",
          "#edba89",
          "#ca562c"
        ],
        "5": [
          "#008080",
          "#8db39d",
          "#f6edbd",
          "#e6a171",
          "#ca562c"
        ],
        "6": [
          "#008080",
          "#79a997",
          "#cad4af",
          "#f1ce9e",
          "#e19263",
          "#ca562c"
        ],
        "7": [
          "#008080",
          "#6ca293",
          "#adc4a6",
          "#f6edbd",
          "#edba89",
          "#dd8859",
          "#ca562c"
        ]
      },
      "div-earth": {
        "3": [
          "#a16928",
          "#edeac2",
          "#2887a1"
        ],
        "4": [
          "#a16928",
          "#d5bb8b",
          "#b1c6b7",
          "#2887a1"
        ],
        "5": [
          "#a16928",
          "#c9a572",
          "#edeac2",
          "#95b6b2",
          "#2887a1"
        ],
        "6": [
          "#a16928",
          "#c19962",
          "#dfcea1",
          "#c9d4bc",
          "#84acae",
          "#2887a1"
        ],
        "7": [
          "#a16928",
          "#bc9058",
          "#d5bb8b",
          "#edeac2",
          "#b1c6b7",
          "#78a6ac",
          "#2887a1"
        ]
      },
      "seq-hydro": {
        "3": [
          "#e0f1ff",
          "#3497db",
          "#073654"
        ],
        "4": [
          "#e0f1ff",
          "#6eb9f1",
          "#0575b3",
          "#073654"
        ],
        "5": [
          "#e0f1ff",
          "#8dc9f8",
          "#3497db",
          "#02659b",
          "#073654"
        ],
        "6": [
          "#e0f1ff",
          "#9ed3fb",
          "#59abe8",
          "#1d82c3",
          "#015b8d",
          "#073654"
        ],
        "7": [
          "#e0f1ff",
          "#aad9fe",
          "#6eb9f1",
          "#3497db",
          "#0575b3",
          "#005584",
          "#073654"
        ]
      },
      "seq-emrld": {
        "3": [
          "#d3f2a3",
          "#4c9b82",
          "#074050"
        ],
        "4": [
          "#d3f2a3",
          "#68bb8a",
          "#277e7a",
          "#074050"
        ],
        "5": [
          "#d3f2a3",
          "#7dcb90",
          "#4c9b82",
          "#1d6f72",
          "#074050"
        ],
        "6": [
          "#d3f2a3",
          "#89d593",
          "#5dae87",
          "#378a7d",
          "#17666c",
          "#074050"
        ],
        "7": [
          "#d3f2a3",
          "#91dc95",
          "#68bb8a",
          "#4c9b82",
          "#277e7a",
          "#136069",
          "#074050"
        ]
      }
    },
    "biv": [
      [
        "#e3e7e6",
        "#dcb08e",
        "#c07231"
      ],
      [
        "#8ac3e2",
        "#86948c",
        "#756031"
      ],
      [
        "#1294ca",
        "#11707d",
        "#0f492b"
      ]
    ],
    "opacity": {
      "area": 0.35,
      "choropleth": 0.85,
      "dimmed": 0.3,
      "confidenceLow": 0.35,
      "confidenceMedium": 0.65
    },
    "stroke": {
      "hairline": 1,
      "casing": 2,
      "route": 4,
      "routeCasing": 7,
      "zoomBase": 1.6
    },
    "size": {
      "markMin": 8,
      "marker": 28
    },
    "relief": {
      "direction": 315,
      "exaggeration": 0.35
    },
    "label": {
      "country": {
        "size": 11,
        "sizeMax": 15,
        "weight": 500,
        "tracking": 0.1
      },
      "region": {
        "size": 10,
        "sizeMax": 13,
        "weight": 500,
        "tracking": 0.1
      },
      "city": {
        "size": 12,
        "sizeMax": 18,
        "weight": 600,
        "tracking": 0
      },
      "town": {
        "size": 11,
        "sizeMax": 14,
        "weight": 500,
        "tracking": 0
      },
      "neighbourhood": {
        "size": 10,
        "sizeMax": 12,
        "weight": 500,
        "tracking": 0.06
      },
      "road": {
        "size": 10,
        "sizeMax": 12,
        "weight": 500,
        "tracking": 0.01
      },
      "water": {
        "size": 11,
        "sizeMax": 15,
        "weight": 400,
        "tracking": 0.12
      },
      "poi": {
        "size": 10,
        "sizeMax": 12,
        "weight": 500,
        "tracking": 0
      },
      "haloRatio": 0.125,
      "maxWidth": 8
    }
  },
  "light-muted": {
    "theme": "light",
    "emphasis": "muted",
    "color": {
      "land": "#f1f2f3",
      "water": "#d5dee6",
      "label": "#434b52",
      "labelHalo": "#f1f2f3",
      "labelWater": "#445a6b",
      "poi": "#5a636b",
      "casing": "#ffffff",
      "selection": "#b73f7d",
      "route": "#0879b9",
      "routeCasing": "#ffffff",
      "other": "#56595c",
      "reliefShadow": "rgba(79, 86, 93, 0.18)",
      "reliefHighlight": "rgba(255, 255, 255, 0.3)"
    },
    "cat": [
      "#334b81",
      "#801a36",
      "#7f5500",
      "#908d00",
      "#617c61",
      "#0095bd"
    ],
    "ramps": {
      "div-geyser": {
        "3": [
          "#008080",
          "#f6edbd",
          "#ca562c"
        ],
        "4": [
          "#008080",
          "#adc4a6",
          "#edba89",
          "#ca562c"
        ],
        "5": [
          "#008080",
          "#8db39d",
          "#f6edbd",
          "#e6a171",
          "#ca562c"
        ],
        "6": [
          "#008080",
          "#79a997",
          "#cad4af",
          "#f1ce9e",
          "#e19263",
          "#ca562c"
        ],
        "7": [
          "#008080",
          "#6ca293",
          "#adc4a6",
          "#f6edbd",
          "#edba89",
          "#dd8859",
          "#ca562c"
        ]
      },
      "div-earth": {
        "3": [
          "#a16928",
          "#edeac2",
          "#2887a1"
        ],
        "4": [
          "#a16928",
          "#d5bb8b",
          "#b1c6b7",
          "#2887a1"
        ],
        "5": [
          "#a16928",
          "#c9a572",
          "#edeac2",
          "#95b6b2",
          "#2887a1"
        ],
        "6": [
          "#a16928",
          "#c19962",
          "#dfcea1",
          "#c9d4bc",
          "#84acae",
          "#2887a1"
        ],
        "7": [
          "#a16928",
          "#bc9058",
          "#d5bb8b",
          "#edeac2",
          "#b1c6b7",
          "#78a6ac",
          "#2887a1"
        ]
      },
      "seq-hydro": {
        "3": [
          "#e0f1ff",
          "#3497db",
          "#073654"
        ],
        "4": [
          "#e0f1ff",
          "#6eb9f1",
          "#0575b3",
          "#073654"
        ],
        "5": [
          "#e0f1ff",
          "#8dc9f8",
          "#3497db",
          "#02659b",
          "#073654"
        ],
        "6": [
          "#e0f1ff",
          "#9ed3fb",
          "#59abe8",
          "#1d82c3",
          "#015b8d",
          "#073654"
        ],
        "7": [
          "#e0f1ff",
          "#aad9fe",
          "#6eb9f1",
          "#3497db",
          "#0575b3",
          "#005584",
          "#073654"
        ]
      },
      "seq-emrld": {
        "3": [
          "#d3f2a3",
          "#4c9b82",
          "#074050"
        ],
        "4": [
          "#d3f2a3",
          "#68bb8a",
          "#277e7a",
          "#074050"
        ],
        "5": [
          "#d3f2a3",
          "#7dcb90",
          "#4c9b82",
          "#1d6f72",
          "#074050"
        ],
        "6": [
          "#d3f2a3",
          "#89d593",
          "#5dae87",
          "#378a7d",
          "#17666c",
          "#074050"
        ],
        "7": [
          "#d3f2a3",
          "#91dc95",
          "#68bb8a",
          "#4c9b82",
          "#277e7a",
          "#136069",
          "#074050"
        ]
      }
    },
    "biv": [
      [
        "#e3e7e6",
        "#dcb08e",
        "#c07231"
      ],
      [
        "#8ac3e2",
        "#86948c",
        "#756031"
      ],
      [
        "#1294ca",
        "#11707d",
        "#0f492b"
      ]
    ],
    "opacity": {
      "area": 0.35,
      "choropleth": 0.85,
      "dimmed": 0.3,
      "confidenceLow": 0.35,
      "confidenceMedium": 0.65
    },
    "stroke": {
      "hairline": 1,
      "casing": 2,
      "route": 4,
      "routeCasing": 7,
      "zoomBase": 1.6
    },
    "size": {
      "markMin": 8,
      "marker": 28
    },
    "relief": {
      "direction": 315,
      "exaggeration": 0.2
    },
    "label": {
      "country": {
        "size": 11,
        "sizeMax": 15,
        "weight": 500,
        "tracking": 0.1
      },
      "region": {
        "size": 10,
        "sizeMax": 13,
        "weight": 500,
        "tracking": 0.1
      },
      "city": {
        "size": 12,
        "sizeMax": 18,
        "weight": 600,
        "tracking": 0
      },
      "town": {
        "size": 11,
        "sizeMax": 14,
        "weight": 500,
        "tracking": 0
      },
      "neighbourhood": {
        "size": 10,
        "sizeMax": 12,
        "weight": 500,
        "tracking": 0.06
      },
      "road": {
        "size": 10,
        "sizeMax": 12,
        "weight": 500,
        "tracking": 0.01
      },
      "water": {
        "size": 11,
        "sizeMax": 15,
        "weight": 400,
        "tracking": 0.12
      },
      "poi": {
        "size": 10,
        "sizeMax": 12,
        "weight": 500,
        "tracking": 0
      },
      "haloRatio": 0.125,
      "maxWidth": 8
    }
  },
  "dark-default": {
    "theme": "dark",
    "emphasis": "default",
    "color": {
      "land": "#1c2126",
      "water": "#0f2c40",
      "label": "#ecf1f5",
      "labelHalo": "#1c2126",
      "labelWater": "#afd9fc",
      "poi": "#acb4bc",
      "casing": "#161c22",
      "selection": "#ffbed9",
      "route": "#77baee",
      "routeCasing": "#0a1e2c",
      "other": "#6c6f72",
      "reliefShadow": "rgba(0, 0, 0, 0.4)",
      "reliefHighlight": "rgba(185, 199, 214, 0.1)"
    },
    "cat": [
      "#ac89ff",
      "#ee7553",
      "#ffb810",
      "#c4f4ae",
      "#00aa9f",
      "#77daff"
    ],
    "ramps": {
      "div-geyser": {
        "3": [
          "#008080",
          "#f6edbd",
          "#ca562c"
        ],
        "4": [
          "#008080",
          "#adc4a6",
          "#edba89",
          "#ca562c"
        ],
        "5": [
          "#008080",
          "#8db39d",
          "#f6edbd",
          "#e6a171",
          "#ca562c"
        ],
        "6": [
          "#008080",
          "#79a997",
          "#cad4af",
          "#f1ce9e",
          "#e19263",
          "#ca562c"
        ],
        "7": [
          "#008080",
          "#6ca293",
          "#adc4a6",
          "#f6edbd",
          "#edba89",
          "#dd8859",
          "#ca562c"
        ]
      },
      "div-earth": {
        "3": [
          "#a16928",
          "#edeac2",
          "#2887a1"
        ],
        "4": [
          "#a16928",
          "#d5bb8b",
          "#b1c6b7",
          "#2887a1"
        ],
        "5": [
          "#a16928",
          "#c9a572",
          "#edeac2",
          "#95b6b2",
          "#2887a1"
        ],
        "6": [
          "#a16928",
          "#c19962",
          "#dfcea1",
          "#c9d4bc",
          "#84acae",
          "#2887a1"
        ],
        "7": [
          "#a16928",
          "#bc9058",
          "#d5bb8b",
          "#edeac2",
          "#b1c6b7",
          "#78a6ac",
          "#2887a1"
        ]
      },
      "seq-hydro": {
        "3": [
          "#073654",
          "#3497db",
          "#e0f1ff"
        ],
        "4": [
          "#073654",
          "#0575b3",
          "#6eb9f1",
          "#e0f1ff"
        ],
        "5": [
          "#073654",
          "#02659b",
          "#3497db",
          "#8dc9f8",
          "#e0f1ff"
        ],
        "6": [
          "#073654",
          "#015b8d",
          "#1d82c3",
          "#59abe8",
          "#9ed3fb",
          "#e0f1ff"
        ],
        "7": [
          "#073654",
          "#005584",
          "#0575b3",
          "#3497db",
          "#6eb9f1",
          "#aad9fe",
          "#e0f1ff"
        ]
      },
      "seq-emrld": {
        "3": [
          "#074050",
          "#4c9b82",
          "#d3f2a3"
        ],
        "4": [
          "#074050",
          "#277e7a",
          "#68bb8a",
          "#d3f2a3"
        ],
        "5": [
          "#074050",
          "#1d6f72",
          "#4c9b82",
          "#7dcb90",
          "#d3f2a3"
        ],
        "6": [
          "#074050",
          "#17666c",
          "#378a7d",
          "#5dae87",
          "#89d593",
          "#d3f2a3"
        ],
        "7": [
          "#074050",
          "#136069",
          "#277e7a",
          "#4c9b82",
          "#68bb8a",
          "#91dc95",
          "#d3f2a3"
        ]
      }
    },
    "biv": [
      [
        "#e3e7e6",
        "#dcb08e",
        "#c07231"
      ],
      [
        "#8ac3e2",
        "#86948c",
        "#756031"
      ],
      [
        "#1294ca",
        "#11707d",
        "#0f492b"
      ]
    ],
    "opacity": {
      "area": 0.35,
      "choropleth": 0.85,
      "dimmed": 0.3,
      "confidenceLow": 0.35,
      "confidenceMedium": 0.65
    },
    "stroke": {
      "hairline": 1,
      "casing": 2,
      "route": 4,
      "routeCasing": 7,
      "zoomBase": 1.6
    },
    "size": {
      "markMin": 8,
      "marker": 28
    },
    "relief": {
      "direction": 315,
      "exaggeration": 0.35
    },
    "label": {
      "country": {
        "size": 11,
        "sizeMax": 15,
        "weight": 500,
        "tracking": 0.1
      },
      "region": {
        "size": 10,
        "sizeMax": 13,
        "weight": 500,
        "tracking": 0.1
      },
      "city": {
        "size": 12,
        "sizeMax": 18,
        "weight": 600,
        "tracking": 0
      },
      "town": {
        "size": 11,
        "sizeMax": 14,
        "weight": 500,
        "tracking": 0
      },
      "neighbourhood": {
        "size": 10,
        "sizeMax": 12,
        "weight": 500,
        "tracking": 0.06
      },
      "road": {
        "size": 10,
        "sizeMax": 12,
        "weight": 500,
        "tracking": 0.01
      },
      "water": {
        "size": 11,
        "sizeMax": 15,
        "weight": 400,
        "tracking": 0.12
      },
      "poi": {
        "size": 10,
        "sizeMax": 12,
        "weight": 500,
        "tracking": 0
      },
      "haloRatio": 0.125,
      "maxWidth": 8
    }
  },
  "dark-muted": {
    "theme": "dark",
    "emphasis": "muted",
    "color": {
      "land": "#1b2025",
      "water": "#0b161f",
      "label": "#bcc4cb",
      "labelHalo": "#1b2025",
      "labelWater": "#8fa5b6",
      "poi": "#89929a",
      "casing": "#161c22",
      "selection": "#ffbed9",
      "route": "#77baee",
      "routeCasing": "#0a1e2c",
      "other": "#6c6f72",
      "reliefShadow": "rgba(0, 0, 0, 0.3)",
      "reliefHighlight": "rgba(174, 182, 190, 0.07)"
    },
    "cat": [
      "#ac89ff",
      "#ee7553",
      "#ffb810",
      "#c4f4ae",
      "#00aa9f",
      "#77daff"
    ],
    "ramps": {
      "div-geyser": {
        "3": [
          "#008080",
          "#f6edbd",
          "#ca562c"
        ],
        "4": [
          "#008080",
          "#adc4a6",
          "#edba89",
          "#ca562c"
        ],
        "5": [
          "#008080",
          "#8db39d",
          "#f6edbd",
          "#e6a171",
          "#ca562c"
        ],
        "6": [
          "#008080",
          "#79a997",
          "#cad4af",
          "#f1ce9e",
          "#e19263",
          "#ca562c"
        ],
        "7": [
          "#008080",
          "#6ca293",
          "#adc4a6",
          "#f6edbd",
          "#edba89",
          "#dd8859",
          "#ca562c"
        ]
      },
      "div-earth": {
        "3": [
          "#a16928",
          "#edeac2",
          "#2887a1"
        ],
        "4": [
          "#a16928",
          "#d5bb8b",
          "#b1c6b7",
          "#2887a1"
        ],
        "5": [
          "#a16928",
          "#c9a572",
          "#edeac2",
          "#95b6b2",
          "#2887a1"
        ],
        "6": [
          "#a16928",
          "#c19962",
          "#dfcea1",
          "#c9d4bc",
          "#84acae",
          "#2887a1"
        ],
        "7": [
          "#a16928",
          "#bc9058",
          "#d5bb8b",
          "#edeac2",
          "#b1c6b7",
          "#78a6ac",
          "#2887a1"
        ]
      },
      "seq-hydro": {
        "3": [
          "#073654",
          "#3497db",
          "#e0f1ff"
        ],
        "4": [
          "#073654",
          "#0575b3",
          "#6eb9f1",
          "#e0f1ff"
        ],
        "5": [
          "#073654",
          "#02659b",
          "#3497db",
          "#8dc9f8",
          "#e0f1ff"
        ],
        "6": [
          "#073654",
          "#015b8d",
          "#1d82c3",
          "#59abe8",
          "#9ed3fb",
          "#e0f1ff"
        ],
        "7": [
          "#073654",
          "#005584",
          "#0575b3",
          "#3497db",
          "#6eb9f1",
          "#aad9fe",
          "#e0f1ff"
        ]
      },
      "seq-emrld": {
        "3": [
          "#074050",
          "#4c9b82",
          "#d3f2a3"
        ],
        "4": [
          "#074050",
          "#277e7a",
          "#68bb8a",
          "#d3f2a3"
        ],
        "5": [
          "#074050",
          "#1d6f72",
          "#4c9b82",
          "#7dcb90",
          "#d3f2a3"
        ],
        "6": [
          "#074050",
          "#17666c",
          "#378a7d",
          "#5dae87",
          "#89d593",
          "#d3f2a3"
        ],
        "7": [
          "#074050",
          "#136069",
          "#277e7a",
          "#4c9b82",
          "#68bb8a",
          "#91dc95",
          "#d3f2a3"
        ]
      }
    },
    "biv": [
      [
        "#e3e7e6",
        "#dcb08e",
        "#c07231"
      ],
      [
        "#8ac3e2",
        "#86948c",
        "#756031"
      ],
      [
        "#1294ca",
        "#11707d",
        "#0f492b"
      ]
    ],
    "opacity": {
      "area": 0.35,
      "choropleth": 0.85,
      "dimmed": 0.3,
      "confidenceLow": 0.35,
      "confidenceMedium": 0.65
    },
    "stroke": {
      "hairline": 1,
      "casing": 2,
      "route": 4,
      "routeCasing": 7,
      "zoomBase": 1.6
    },
    "size": {
      "markMin": 8,
      "marker": 28
    },
    "relief": {
      "direction": 315,
      "exaggeration": 0.2
    },
    "label": {
      "country": {
        "size": 11,
        "sizeMax": 15,
        "weight": 500,
        "tracking": 0.1
      },
      "region": {
        "size": 10,
        "sizeMax": 13,
        "weight": 500,
        "tracking": 0.1
      },
      "city": {
        "size": 12,
        "sizeMax": 18,
        "weight": 600,
        "tracking": 0
      },
      "town": {
        "size": 11,
        "sizeMax": 14,
        "weight": 500,
        "tracking": 0
      },
      "neighbourhood": {
        "size": 10,
        "sizeMax": 12,
        "weight": 500,
        "tracking": 0.06
      },
      "road": {
        "size": 10,
        "sizeMax": 12,
        "weight": 500,
        "tracking": 0.01
      },
      "water": {
        "size": 11,
        "sizeMax": 15,
        "weight": 400,
        "tracking": 0.12
      },
      "poi": {
        "size": 10,
        "sizeMax": 12,
        "weight": 500,
        "tracking": 0
      },
      "haloRatio": 0.125,
      "maxWidth": 8
    }
  }
};

/**
 * Recipes for one theme and emphasis.
 * @param {"light" | "dark"} theme
 * @param {"default" | "muted"} emphasis muted whenever data is drawn on the map
 * @param {Parameters<typeof recipes>[1]} [options]
 */
export function cartowolf(theme, emphasis, options) {
  const values = VALUES[`${theme}-${emphasis}`];
  if (!values) throw new Error(`No Cartowolf flavor "${theme}-${emphasis}"`);
  return recipes(values, options);
}
