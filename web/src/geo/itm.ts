/**
 * EPSG:4326 (WGS 84, degrees) to EPSG:2039 (Israel 1993 / Israeli TM Grid, metres), forward only.
 * The one use is the govmap link, whose `c` parameter govmap's own client writes in ITM metres.
 * The web app measures nothing with this: lengths and areas come from the pipeline.
 */
import { GOVMAP } from "../config.ts";

export interface ItmPoint {
  /** EPSG:2039 metres. */
  easting: number;
  northing: number;
}

const RAD = Math.PI / 180;
const ARCSEC = Math.PI / 648000;

const WGS84 = { a: 6378137, f: 1 / 298.257223563 };
const GRS80 = { a: 6378137, f: 1 / 298.257222101 };

// EPSG:2039 projection parameters (Transverse Mercator on GRS80).
const LAT0 = 31.7343936111111 * RAD;
const LNG0 = 35.2045169444444 * RAD;
const K0 = 1.0000067;
const FALSE_EASTING = 219529.584;
const FALSE_NORTHING = 626907.39;

// "Israel 1993 to WGS 84 (2)" (the operation PROJ picks, accuracy 0.5 m): a seven-parameter
// Helmert, coordinate-frame convention, applied here in reverse.
const HELMERT = { x: 23.772, y: 17.49, z: 17.859, rx: 0.3132 * ARCSEC, ry: 1.85274 * ARCSEC, rz: -1.67299 * ARCSEC, scale: 1 - 5.4262e-6 };

// Krüger series for the transverse Mercator, to n³: under 0.1 mm within 4° of the central meridian.
const N3 = GRS80.f / (2 - GRS80.f);
const RECTIFYING_RADIUS = (GRS80.a / (1 + N3)) * (1 + N3 ** 2 / 4 + N3 ** 4 / 64);
const ALPHA = [N3 / 2 - (2 * N3 ** 2) / 3 + (5 * N3 ** 3) / 16, (13 * N3 ** 2) / 48 - (3 * N3 ** 3) / 5, (61 * N3 ** 3) / 240];
const CONFORMAL = (2 * Math.sqrt(N3)) / (1 + N3);

function krueger(lat: number, dLng: number): { xi: number; eta: number } {
  const t = Math.sinh(Math.atanh(Math.sin(lat)) - CONFORMAL * Math.atanh(CONFORMAL * Math.sin(lat)));
  const xi0 = Math.atan2(t, Math.cos(dLng));
  const eta0 = Math.atanh(Math.sin(dLng) / Math.sqrt(1 + t * t));
  let xi = xi0;
  let eta = eta0;
  ALPHA.forEach((alpha, j) => {
    const k = 2 * (j + 1);
    xi += alpha * Math.sin(k * xi0) * Math.cosh(k * eta0);
    eta += alpha * Math.cos(k * xi0) * Math.sinh(k * eta0);
  });
  return { xi, eta };
}

const XI0 = krueger(LAT0, 0).xi;

/** Converts a point from EPSG:4326 degrees to EPSG:2039 metres. */
export function wgs84ToItm(lng: number, lat: number): ItmPoint {
  if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) >= 90) throw new RangeError(`wgs84ToItm: (${lng}, ${lat}) is not an EPSG:4326 longitude, latitude`);
  // WGS 84 geodetic to geocentric, at ellipsoid height 0.
  const e2Wgs = WGS84.f * (2 - WGS84.f);
  const phi = lat * RAD;
  const lambda = lng * RAD;
  const primeVertical = WGS84.a / Math.sqrt(1 - e2Wgs * Math.sin(phi) ** 2);
  const xw = primeVertical * Math.cos(phi) * Math.cos(lambda) - HELMERT.x;
  const yw = primeVertical * Math.cos(phi) * Math.sin(lambda) - HELMERT.y;
  const zw = primeVertical * (1 - e2Wgs) * Math.sin(phi) - HELMERT.z;
  // Inverse of the small-angle coordinate-frame rotation, then the scale.
  const x = (xw - HELMERT.rz * yw + HELMERT.ry * zw) / HELMERT.scale;
  const y = (HELMERT.rz * xw + yw - HELMERT.rx * zw) / HELMERT.scale;
  const z = (-HELMERT.ry * xw + HELMERT.rx * yw + zw) / HELMERT.scale;
  // Geocentric to GRS80 geodetic.
  const e2 = GRS80.f * (2 - GRS80.f);
  const r = Math.hypot(x, y);
  let latItm = Math.atan2(z, r * (1 - e2));
  for (let i = 0; i < 6; i += 1) {
    const nu = GRS80.a / Math.sqrt(1 - e2 * Math.sin(latItm) ** 2);
    latItm = Math.atan2(z + e2 * nu * Math.sin(latItm), r);
  }
  const { xi, eta } = krueger(latItm, Math.atan2(y, x) - LNG0);
  return { easting: FALSE_EASTING + K0 * RECTIFYING_RADIUS * eta, northing: FALSE_NORTHING + K0 * RECTIFYING_RADIUS * (xi - XI0) };
}

/**
 * Link that opens govmap at a point (EPSG:4326 degrees) with the streams layer on.
 * Format, from govmap's client code (app 1.2.0): `c` is `x,y` in the display projection, which
 * defaults to ITM and is otherwise recognised by its extent; `z` is the map level minus 7;
 * `lay` is a comma-separated list of layer ids.
 */
export function govmapUrl(lng: number, lat: number): string {
  const { easting, northing } = wgs84ToItm(lng, lat);
  const { minX, maxX, minY, maxY } = GOVMAP.itmExtent;
  if (easting < minX || easting > maxX || northing < minY || northing > maxY) {
    throw new RangeError(`govmapUrl: (${lng}, ${lat}) is outside the extent govmap reads as ITM`);
  }
  return `${GOVMAP.url}?c=${Math.round(easting)},${Math.round(northing)}&z=${GOVMAP.z}&lay=${GOVMAP.layer}`;
}
