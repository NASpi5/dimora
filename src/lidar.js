// Measured heights for "Start from an address" (Dimora), in England: the Environment Agency's 1 m LiDAR
// Composite. Two small requests for the box around the chosen building (a few metres wider than it): the
// surface model (roofs, trees) and the terrain model (bare ground). The difference is how tall the building
// is at each square metre, which gives its walls, its floors and its roof. Only the box's corners are sent,
// never the address; nothing from here is kept in the home but the credit.
// © Environment Agency copyright and/or database right 2022. All rights reserved.
// Contains public sector information licensed under the Open Government Licence v3.0.

export const LIDAR = {
  server: 'https://environment.data.gov.uk/spatialdata',
  surface: ['lidar-composite-digital-surface-model-last-return-dsm-1m', '9ba4d5ac-d596-445a-9056-dae3ddec0178__Lidar_Composite_Elevation_LZ_DSM_1m'],
  ground: ['lidar-composite-digital-terrain-model-dtm-1m', '13787b9a-26a4-4775-8523-806d13af58fc__Lidar_Composite_Elevation_DTM_1m'],
};
export const LIDAR_CREDIT = {
  name: 'Environment Agency LiDAR', text: '© Environment Agency copyright and/or database right 2022',
  licence: 'Open Government Licence v3.0', url: 'https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/',
};

// A box around England (the service covers England only). Outside it nothing is asked; inside it but over
// Wales or Scotland, the service answers with no data and the import carries on without heights.
const ENGLAND = { s: 49.85, n: 55.82, w: -6.45, e: 1.78 };
export const inCoverage = (lat, lon) => lat > ENGLAND.s && lat < ENGLAND.n && lon > ENGLAND.w && lon < ENGLAND.e;

/** The WCS address for one model over a box { s, n, w, e } (degrees), as a plain-text grid. */
export function gridUrl([path, id], box) {
  const f = (v) => v.toFixed(7);
  return `${LIDAR.server}/${path}/wcs?service=WCS&version=2.0.1&request=GetCoverage&coverageId=${id}`
    + `&subset=Lat(${f(box.s)},${f(box.n)})&subset=Long(${f(box.w)},${f(box.e)})`
    + '&subsettingCrs=http://www.opengis.net/def/crs/EPSG/0/4326&format=text/plain';
}

/** Metres in one degree of longitude and of latitude at a latitude (WGS84 series), as [east, north]. */
export function metresPerDegree(lat) {
  const f = (lat * Math.PI) / 180;
  return [111412.84 * Math.cos(f) - 93.5 * Math.cos(3 * f), 111132.92 - 559.82 * Math.cos(2 * f) + 1.175 * Math.cos(4 * f)];
}

/** Surface and ground grids around a ring of [lat, lon] corners, or null: outside England, no data there,
 *  the service down or slow (after `timeout` ms). Never throws: heights are a bonus, not a need. */
export async function fetchLidar(ring, { fetch = globalThis.fetch, timeout = 15000, margin = 3 } = {}) {
  try {
    const lats = ring.map((p) => p[0]), lons = ring.map((p) => p[1]);
    const [kx, ky] = metresPerDegree(lats[0]);
    const dy = margin / ky, dx = margin / kx;
    const box = { s: Math.min(...lats) - dy, n: Math.max(...lats) + dy, w: Math.min(...lons) - dx, e: Math.max(...lons) + dx };
    if (!inCoverage(box.s, box.w) || !inCoverage(box.n, box.e)) return null;
    if ((box.n - box.s) * ky > 300 || (box.e - box.w) * kx > 300) return null; // not a home
    const stop = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = stop ? setTimeout(() => stop.abort(), timeout) : null;
    try {
      const get = async (layer) => {
        const res = await fetch(gridUrl(layer, box), stop ? { signal: stop.signal } : {});
        return res.ok ? readGrid(await res.text()) : null;
      };
      const [surface, ground] = await Promise.all([get(LIDAR.surface), get(LIDAR.ground)]);
      return surface && ground ? { surface, ground } : null;
    } finally { if (timer) clearTimeout(timer); }
  } catch { return null; }
}

/** The WCS plain-text grid → { at(lat, lon), cells: [[lat, lon, height]…] }, or null (an error, or no data). */
export function readGrid(text) {
  const num = (k) => { const m = new RegExp(`"${k}",\\s*(-?[\\d.]+(?:[Ee][+-]?\\d+)?)`).exec(text); return m ? +m[1] : null; };
  const range = /GeneralGridEnvelope\[(\d+)\.\.(\d+),\s*(\d+)\.\.(\d+)\]/.exec(text);
  const body = String(text).split(/Band 0:\s*/)[1];
  const a = { dlon: num('elt_0_0'), lon0: num('elt_0_2'), dlat: num('elt_1_1'), lat0: num('elt_1_2') };
  if (!range || !body || Object.values(a).some((v) => v == null)) return null;
  const rows = body.trim().split(/\r?\n/).map((l) => l.trim().split(/\s+/).map(Number));
  const gx = +range[1], gy = +range[3], ok = (v) => Number.isFinite(v) && v > -1000 && v < 10000;
  const cells = [];
  rows.forEach((row, r) => row.forEach((v, c) => { if (ok(v)) cells.push([a.lat0 + (gy + r) * a.dlat, a.lon0 + (gx + c) * a.dlon, v]); }));
  if (!cells.length) return null;
  const at = (lat, lon) => { const v = rows[Math.round((lat - a.lat0) / a.dlat) - gy]?.[Math.round((lon - a.lon0) / a.dlon) - gx]; return ok(v) ? v : null; };
  return { at, cells };
}

const pct = (arr, q) => { const s = [...arr].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.max(0, Math.round(q * (s.length - 1))))]; };
const inside = ([x, y], poly) => {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};
const edgeDist = (p, poly) => Math.min(...poly.map((a, i) => {
  const b = poly[(i + 1) % poly.length], d = [b[0] - a[0], b[1] - a[1]], l2 = d[0] * d[0] + d[1] * d[1];
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0;
  return Math.hypot(p[0] - a[0] - d[0] * t, p[1] - a[1] - d[1] * t);
}));

/** How tall the building is, from the grids. `outline` is its plan (metres) and `toPlan([lat, lon])` puts a
 *  reading on that plan. Measured on the main, tallest block: an outline often takes in a lower back extension,
 *  given as `lower`. Heights are metres above the ground; `ridgeAlongX` says which way the ridge runs on the plan
 *  (`sure` when the slopes say so clearly); `roofClear` is false when the roof is neither flat nor clearly pitched, and
 *  then only the walls count. Null when too little of the building was measured. */
export function measureHeights(grids, outline, toPlan) {
  if (!grids || !outline || outline.length < 3) return null;
  const all = [];
  for (const [lat, lon, top] of grids.surface.cells) {
    const p = toPlan([lat, lon]);
    if (!inside(p, outline) || edgeDist(p, outline) < 0.5) continue; // half a metre in: the walls' tops, not the street
    const g = grids.ground.at(lat, lon);
    if (g != null) all.push({ p, top, g });
  }
  if (all.length < 8) return null;
  const ground = pct(all.map((c) => c.g), 0.5);
  for (const c of all) c.h = c.top - ground;
  const tall = pct(all.map((c) => c.h), 0.95);
  if (!(tall > 2.2)) return null;
  const cut = Math.max(1.8, 0.55 * tall);
  const main = all.filter((c) => c.h >= cut), low = all.filter((c) => c.h > 1.2 && c.h < cut);
  if (main.length < 6) return null;
  // A pitched roof's readings spread about evenly from the eaves to the ridge: stretch the 10–90 % range back out.
  const p10 = pct(main.map((c) => c.h), 0.1), p90 = pct(main.map((c) => c.h), 0.9), spread = (p90 - p10) / 8;
  const eaves = p10 - spread, ridge = p90 + spread;
  if (!(eaves > 1.8)) return null;
  const xs = main.map((c) => c.p[0]), ys = main.map((c) => c.p[1]);
  const W = Math.max(...xs) - Math.min(...xs) + 1, D = Math.max(...ys) - Math.min(...ys) + 1;
  const cx = (Math.max(...xs) + Math.min(...xs)) / 2, cy = (Math.max(...ys) + Math.min(...ys)) / 2;
  const flat = ridge - eaves < 0.8;
  // The ridge runs along x when the roof falls away with distance from the middle in y more than in x. `fit` is
  // how well a steady fall explains the heights (r²): a pitched roof fits well, an uneven flat roof does not.
  const fall = (f) => {
    const v = main.map((c) => [f(c.p), c.h]), mx = v.reduce((s, q) => s + q[0], 0) / v.length, my = v.reduce((s, q) => s + q[1], 0) / v.length;
    const sxy = v.reduce((s, q) => s + (q[0] - mx) * (q[1] - my), 0), sxx = v.reduce((s, q) => s + (q[0] - mx) ** 2, 0) || 1, syy = v.reduce((s, q) => s + (q[1] - my) ** 2, 0) || 1;
    return { slope: -sxy / sxx, fit: (sxy * sxy) / (sxx * syy) };
  };
  const fy = fall((p) => Math.abs(p[1] - cy)), fx = fall((p) => Math.abs(p[0] - cx)), fallY = fy.slope, fallX = fx.slope;
  const ridgeAlongX = flat ? W >= D : fallY >= fallX;
  // Not flat, but no clear slopes either (plant rooms, a stepped or mixed roof): the walls are measured, the roof is not.
  const pitched = !flat && Math.max(fy.fit, fx.fit) >= 0.45 && Math.max(fallX, fallY) > 0.1;
  const walls = flat || pitched ? eaves : pct(main.map((c) => c.h), 0.3);
  const sure = !flat && Math.max(fallX, fallY) > 0.15 && Math.max(fallX, fallY) > 2 * Math.max(0.02, Math.min(fallX, fallY));
  // Hipped: along the ridge line, the readings near its ends are well down towards the eaves.
  const span = ridgeAlongX ? D : W, length = ridgeAlongX ? W : D;
  let hipped = false;
  if (pitched && length > span * 0.8) {
    const ends = main.filter((c) => (ridgeAlongX ? Math.abs(c.p[1] - cy) < 1 && Math.abs(c.p[0] - cx) > length / 2 - 1.5 : Math.abs(c.p[0] - cx) < 1 && Math.abs(c.p[1] - cy) > length / 2 - 1.5)).map((c) => c.h);
    hipped = ends.length >= 2 && pct(ends, 0.5) < eaves + 0.5 * (ridge - eaves);
  }
  const r1 = (v) => Math.round(v * 10) / 10;
  const out = { eaves: r1(walls), ridge: r1(ridge), flat, pitched, roofClear: flat || pitched, hipped, ridgeAlongX, sure: sure && pitched, readings: all.length };
  if (low.length >= 0.15 * all.length) out.lower = { height: r1(pct(low.map((c) => c.h), 0.75)), share: Math.round((low.length / all.length) * 100) / 100 };
  return out;
}
