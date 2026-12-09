// Start from an address (Dimora): the outside of a building, from OpenStreetMap.
// The person types an address and presses Find my home. Nominatim finds it (one search per press, never
// while typing), then Overpass returns the buildings and named streets within a few tens of metres.
// Only the building's outline, floors and roof are used; the buildings next to it tell party walls from
// outside walls, and the street tells which side is the front. The plan is in metres from its own corner:
// no address, coordinates or map ids are kept in the home.
// Map data © OpenStreetMap contributors, under the Open Database Licence 1.0.
// In England, measured heights (src/lidar.js) can replace the guesses: see withHeights.
import { uid } from './catalog.js';
import { LIDAR_CREDIT, metresPerDegree } from './lidar.js';
import { newPiece, roofLevel, makeSite } from './site.js';

const WAIT_MS = 25000; // the public map servers sometimes accept a request and never answer
export const SOURCES = {
  search: 'https://nominatim.openstreetmap.org/search',
  overpass: 'https://overpass-api.de/api/interpreter',
};
export const CREDIT = { name: 'OpenStreetMap', text: '© OpenStreetMap contributors', licence: 'ODbL 1.0', url: 'https://www.openstreetmap.org/copyright' };

// ---------- asking OpenStreetMap ----------

/** Up to five places for what the person typed: [{ label, lat, lon, country, road, number, osm }]. `osm` (the map object
 *  the search landed on) only helps choose the building; it is never kept. */
export async function searchAddress(q, { fetch = globalThis.fetch, lang = '' } = {}) {
  const params = new URLSearchParams({ q: q.trim(), format: 'jsonv2', addressdetails: '1', limit: '5' });
  if (lang) params.set('accept-language', lang);
  const res = await fetch(`${SOURCES.search}?${params}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(WAIT_MS) });
  if (!res.ok) throw new Error(`The address search did not answer (HTTP ${res.status}). Try again in a minute.`);
  const list = await res.json();
  // A search often lands on a museum's or a shop's pin, which has no house number of its own (221B Baker Street is a
  // museum): then the number is the one the result's name or the person's words start with, to find the building by.
  const lead = (s) => /^\s*(\d+[a-z]?)\b/i.exec(s || '')?.[1] || '';
  return (Array.isArray(list) ? list : []).map((r) => ({
    label: r.display_name || '', lat: +r.lat, lon: +r.lon,
    country: (r.address?.country_code || '').toLowerCase(), road: r.address?.road || '', number: r.address?.house_number || lead(r.name) || lead(q),
    osm: ['way', 'relation'].includes(r.osm_type) && r.osm_id ? `${r.osm_type}/${r.osm_id}` : '',
  })).filter((r) => Number.isFinite(r.lat) && Number.isFinite(r.lon));
}

/** The Overpass question: buildings near a point, and the named streets a little further out. */
export function overpassQuery(lat, lon, radius = 60) {
  const at = `${lat.toFixed(6)},${lon.toFixed(6)}`;
  return `[out:json][timeout:25];(way["building"](around:${radius},${at});relation["building"]["type"="multipolygon"](around:${radius},${at}););out geom;way["highway"]["name"](around:${radius + 40},${at});out geom;`;
}

/** Buildings and streets around a point, as returned by Overpass, in plain form. */
export async function buildingsNear(lat, lon, { fetch = globalThis.fetch, radius = 60 } = {}) {
  const res = await fetch(SOURCES.overpass, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(overpassQuery(lat, lon, radius))}`, signal: AbortSignal.timeout(WAIT_MS) });
  if (!res.ok) throw new Error(`The map service is busy (HTTP ${res.status}). Try again in a minute.`);
  const answer = await res.json();
  // an overloaded server answers 200 with a remark and nothing in it
  if (answer.remark && !answer.elements?.length) throw new Error('The map service is busy. Try again in a minute.');
  return readOverpass(answer);
}

/** Overpass JSON → { buildings: [{ id, tags, ring: [[lat, lon]…] }], streets: [{ name, line: [[lat, lon]…] }] }. */
export function readOverpass(data) {
  const buildings = [], streets = [];
  const pts = (geom) => (geom || []).filter(Boolean).map((g) => [g.lat, g.lon]);
  for (const el of data?.elements || []) {
    const tags = el.tags || {};
    if (el.type === 'way' && tags.highway && tags.name) { streets.push({ name: tags.name, line: pts(el.geometry) }); continue; }
    if (!tags.building || tags.building === 'no') continue;
    if (el.type === 'way') {
      const ring = pts(el.geometry);
      if (ring.length >= 4) buildings.push({ id: `way/${el.id}`, tags, ring });
    } else if (el.type === 'relation') {
      const rings = joinRings((el.members || []).filter((m) => m.type === 'way' && (m.role || 'outer') === 'outer').map((m) => pts(m.geometry)));
      const ring = rings.sort((a, b) => Math.abs(latLonArea(b)) - Math.abs(latLonArea(a)))[0];
      if (ring && ring.length >= 4) buildings.push({ id: `relation/${el.id}`, tags, ring });
    }
  }
  return { buildings, streets };
}

/** A multipolygon's outer ways joined end to end into closed rings. */
export function joinRings(ways) {
  const same = (a, b) => a && b && a[0] === b[0] && a[1] === b[1];
  const left = ways.filter((w) => w.length >= 2).map((w) => [...w]), rings = [];
  while (left.length) {
    let ring = left.shift();
    for (let grew = true; grew && !same(ring[0], ring.at(-1));) {
      grew = false;
      for (let i = 0; i < left.length; i++) {
        const w = left[i];
        if (same(ring.at(-1), w[0])) ring = ring.concat(w.slice(1));
        else if (same(ring.at(-1), w.at(-1))) ring = ring.concat([...w].reverse().slice(1));
        else continue;
        left.splice(i, 1); grew = true; break;
      }
    }
    if (same(ring[0], ring.at(-1)) && ring.length >= 4) rings.push(ring);
  }
  return rings;
}
const latLonArea = (ring) => ring.reduce((s, p, i) => { const q = ring[(i + 1) % ring.length]; return s + p[1] * q[0] - q[1] * p[0]; }, 0);

// ---------- plane geometry (metres; x east, y south, as in a home file) ----------

/** Latitude and longitude → metres from a point, x east and y south. Plenty for one street. */
export function projector(lat0, lon0) {
  const [kx, ky] = metresPerDegree(lat0);
  return ([lat, lon]) => [(lon - lon0) * kx, (lat0 - lat) * ky];
}
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = (v) => Math.hypot(v[0], v[1]);
const rot = (p, a) => [p[0] * Math.cos(a) - p[1] * Math.sin(a), p[0] * Math.sin(a) + p[1] * Math.cos(a)];
const r2 = (v) => Math.round(v * 100) / 100;
const deg = (a) => (a * 180) / Math.PI;

/** Twice the signed area; positive when the corners run clockwise on the plan (y points down the page). */
export const area2 = (poly) => poly.reduce((s, p, i) => { const q = poly[(i + 1) % poly.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0);

export function pointIn(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function distToSeg(p, a, b) {
  const d = sub(b, a), l2 = d[0] * d[0] + d[1] * d[1];
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * d[0] + (p[1] - a[1]) * d[1]) / l2)) : 0;
  return len(sub(p, [a[0] + d[0] * t, a[1] + d[1] * t]));
}
const distToRing = (p, ring) => Math.min(...ring.map((a, i) => distToSeg(p, a, ring[(i + 1) % ring.length])));

/** An outline without its repeated closing corner, corners closer than 20 cm, or corners on a straight run. Clockwise. */
export function cleanRing(ring) {
  let p = ring.slice();
  if (p.length > 1 && len(sub(p[0], p.at(-1))) < 1e-6) p.pop();
  for (let changed = true; changed && p.length > 3;) {
    changed = false;
    for (let i = 0; i < p.length && p.length > 3; i++) {
      const a = p[(i - 1 + p.length) % p.length], b = p[i], c = p[(i + 1) % p.length];
      const u = sub(b, a), v = sub(c, b), turn = Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1]));
      if (len(u) < 0.2 || turn < (6 * Math.PI) / 180 || turn > (174 * Math.PI) / 180) { p.splice(i, 1); changed = true; i--; }
    }
  }
  if (area2(p) < 0) p.reverse();
  return p;
}

/** The turn (radians, −45° to 45°) that lines a shape up with the plan: the sides of its smallest bounding box. */
export function mainAngle(poly) {
  let best = { a: 0, area: Infinity };
  for (let i = 0; i < poly.length; i++) {
    const d = sub(poly[(i + 1) % poly.length], poly[i]);
    let a = Math.atan2(d[1], d[0]);
    a = ((((a + Math.PI / 4) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2)) - Math.PI / 4;
    const q = poly.map((p) => rot(p, -a)), xs = q.map((p) => p[0]), ys = q.map((p) => p[1]);
    const ar = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
    if (ar < best.area - 1e-6) best = { a, area: ar };
  }
  return best.a;
}

/** Make a shape with sides within 10° of square exactly square, so walls run along the plan's grid. Null if it is not. */
export function squareUp(poly) {
  const tol = Math.tan((10 * Math.PI) / 180), n = poly.length;
  const edges = poly.map((a, i) => { const b = poly[(i + 1) % n], d = sub(b, a); return Math.abs(d[1]) <= Math.abs(d[0]) * tol ? { h: true, v: (a[1] + b[1]) / 2 } : Math.abs(d[0]) <= Math.abs(d[1]) * tol ? { h: false, v: (a[0] + b[0]) / 2 } : null; });
  if (edges.some((e) => !e) || edges.some((e, i) => e.h === edges[(i + 1) % n].h)) return null;
  const merge = (vals) => { const s = [...vals].sort((a, b) => a - b), groups = []; for (const v of s) { const g = groups.at(-1); if (g && v - g.at(-1) < 0.12) g.push(v); else groups.push([v]); } return (v) => { const g = groups.find((x) => x.includes(v)); return g.reduce((a, b) => a + b, 0) / g.length; }; };
  const mx = merge(edges.filter((e) => !e.h).map((e) => e.v)), my = merge(edges.filter((e) => e.h).map((e) => e.v));
  const out = poly.map((_, i) => { const e0 = edges[(i - 1 + n) % n], e1 = edges[i], v = e0.h ? e1 : e0, hz = e0.h ? e0 : e1; return [mx(v.v), my(hz.v)]; });
  const clean = cleanRing(out);
  return clean.length >= 4 ? clean : null;
}

/** Rectangles that together cover a square-cornered shape (few, as large as they come). */
export function rectangles(poly) {
  const xs = [...new Set(poly.map((p) => +p[0].toFixed(3)))].sort((a, b) => a - b), ys = [...new Set(poly.map((p) => +p[1].toFixed(3)))].sort((a, b) => a - b);
  const W = xs.length - 1, H = ys.length - 1, inside = [], used = [];
  for (let j = 0; j < H; j++) { inside.push([]); used.push([]); for (let i = 0; i < W; i++) { inside[j].push(pointIn([(xs[i] + xs[i + 1]) / 2, (ys[j] + ys[j + 1]) / 2], poly)); used[j].push(false); } }
  const out = [];
  for (;;) { // the largest rectangle of cells not yet covered, until none are left
    let best = null;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      if (!inside[j][i] || used[j][i]) continue;
      for (let i1 = i; i1 < W && inside[j][i1] && !used[j][i1]; i1++) {
        let j1 = j;
        while (j1 + 1 < H && [...Array(i1 - i + 1).keys()].every((k) => inside[j1 + 1][i + k] && !used[j1 + 1][i + k])) j1++;
        const a = (xs[i1 + 1] - xs[i]) * (ys[j1 + 1] - ys[j]);
        if (!best || a > best.a + 1e-9) best = { a, i, j, i1, j1 };
      }
    }
    if (!best) break;
    for (let j = best.j; j <= best.j1; j++) for (let i = best.i; i <= best.i1; i++) used[j][i] = true;
    out.push([xs[best.i], ys[best.j], xs[best.i1 + 1], ys[best.j1 + 1]]);
  }
  return out;
}

/** Wall centre lines: the outline moved in by half a wall (corners where the moved sides meet). */
export function insetRing(poly, d) {
  const n = poly.length, lines = poly.map((a, i) => {
    const b = poly[(i + 1) % n], u = sub(b, a), l = len(u) || 1, nn = [-u[1] / l, u[0] / l]; // the inside is to the right
    return [[a[0] + nn[0] * d, a[1] + nn[1] * d], [u[0] / l, u[1] / l]];
  });
  return lines.map((l1, i) => {
    const [p, u] = lines[(i - 1 + n) % n], [q, v] = l1, den = u[0] * v[1] - u[1] * v[0];
    if (Math.abs(den) < 1e-6) return q;
    const t = ((q[0] - p[0]) * v[1] - (q[1] - p[1]) * v[0]) / den;
    return [p[0] + u[0] * t, p[1] + u[1] * t];
  });
}

/** A point well inside a shape (for a label): the grid point furthest from its sides. */
export function innerPoint(poly) {
  const xs = poly.map((p) => p[0]), ys = poly.map((p) => p[1]);
  let best = null;
  for (let i = 1; i < 20; i++) for (let j = 1; j < 20; j++) {
    const p = [Math.min(...xs) + ((Math.max(...xs) - Math.min(...xs)) * i) / 20, Math.min(...ys) + ((Math.max(...ys) - Math.min(...ys)) * j) / 20];
    if (!pointIn(p, poly)) continue;
    const d = distToRing(p, poly);
    if (!best || d > best.d) best = { p, d };
  }
  return best ? best.p : poly[0];
}

// ---------- reading a building's tags ----------

const num = (v) => { const m = /-?\d+(\.\d+)?/.exec(String(v ?? '')); return m ? +m[0] : null; };
const PITCHED_TYPES = ['house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'cabin', 'farm', 'farm_auxiliary', 'barn', 'shed', 'hut', 'static_caravan', 'garage', 'residential'];

/** What OpenStreetMap says (or a fair guess): floors, ceiling height, roof type and pitch, finishes. `said` marks what came from tags. */
export function readTags(tags = {}, country = '') {
  const said = {}, type = tags.building || 'yes';
  let floors = num(tags['building:levels']);
  if (floors != null) said.floors = true;
  const height = num(tags.height), roofHeight = num(tags['roof:height']);
  if (floors == null && height) floors = Math.round((height - (roofHeight ?? 1.5)) / 3);
  if (floors == null) floors = ['bungalow', 'garage', 'garages', 'shed', 'hut', 'cabin', 'carport', 'kiosk'].includes(type) ? 1 : ['apartments', 'office', 'hotel', 'commercial'].includes(type) ? 4 : 2;
  floors = Math.max(1, Math.min(40, Math.round(floors)));
  const shapes = { gabled: 'gable', hipped: 'hip', 'half-hipped': 'hip', side_hipped: 'hip', pyramidal: 'hip', mansard: 'hip', dome: 'hip', onion: 'hip', round: 'gable', gambrel: 'gable', saltbox: 'gable', skillion: 'skillion', lean_to: 'skillion', flat: 'flat' };
  let roof = shapes[tags['roof:shape']];
  if (roof) said.roof = true;
  else roof = PITCHED_TYPES.includes(type) || (type === 'yes' && floors <= 3) ? 'gable' : 'flat';
  let pitch = num(tags['roof:angle']);
  if (pitch != null) said.pitch = true;
  const mats = { roof_tiles: 'tiles', tile: 'tiles', tiles: 'tiles', clay: 'tiles', slate: 'slate', metal: 'metal', metal_sheet: 'metal', copper: 'metal', zinc: 'metal', tin: 'metal', steel: 'metal', aluminium: 'metal' };
  const roofMaterial = mats[tags['roof:material']] || (roof === 'flat' ? 'charcoal' : ['gb', 'ie'].includes(country) ? 'slate' : 'tiles');
  const walls = { brick: 'brick', stone: 'stone', sandstone: 'sandstone', limestone: 'stone', granite: 'stone', wood: 'timber', timber_framing: 'timber', plaster: 'render', render: 'render', concrete: 'render', cement_block: 'render', stucco: 'render' };
  const finish = walls[tags['building:material']] || (['gb', 'ie', 'nl', 'be', 'dk'].includes(country) ? 'brick' : 'render');
  const color = /^#[0-9a-f]{6}$/i.test(tags['building:colour'] || '') ? tags['building:colour'].toLowerCase() : null;
  let ceiling = 2.5;
  if (height && floors) ceiling = (height - (roof === 'flat' ? 0.3 : roofHeight ?? 2.5)) / floors - 0.3;
  ceiling = Math.max(2.3, Math.min(4, Math.round(ceiling * 20) / 20));
  return { type, floors, ceiling, roof, pitch, roofHeight, roofMaterial, orientation: tags['roof:orientation'] || '', finish, color, street: tags['addr:street'] || '', said };
}

// ---------- choosing the building ----------

/** Does a building's own house number tag ("12A", "218-226", "1;3") include this number? */
export function numberMatches(tag, want) {
  const w = String(want || '').trim().toUpperCase();
  if (!tag || !w) return false;
  return String(tag).toUpperCase().split(/[;,]/).map((s) => s.trim()).some((s) => {
    if (s === w) return true;
    const r = /^(\d+)\s*[-–]\s*(\d+)$/.exec(s), n = /^(\d+)[A-Z]?$/.exec(w); // 221B is in 215-229
    if (!r || !n || +n[1] < +r[1] || +n[1] > +r[2]) return false;
    // A range with both ends even (or both odd) is one side of the street, as in most British streets: 218-226 is not 221.
    return (+r[1] - +r[2]) % 2 !== 0 || (+n[1] - +r[1]) % 2 === 0;
  });
}
const exactNumber = (tag, want) => String(tag || '').toUpperCase().split(/[;,]/).some((s) => s.trim() === String(want || '').trim().toUpperCase());
const sameStreet = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/** The building at the place found: the one the search named; else one whose own address tags match (a search
 *  often lands on a shop or a museum's pin, not the building); else the smallest one around the point; else the
 *  nearest within 25 m. Distances in the place's metres. */
export function pickBuilding(found, lat, lon, place = {}) {
  const byId = place.osm && found.buildings.find((b) => b.id === place.osm);
  if (byId) return byId;
  const P = projector(lat, lon), shapes = found.buildings.map((b) => ({ b, ring: b.ring.map(P) }));
  const byAddress = shapes.filter((s) => numberMatches(s.b.tags['addr:housenumber'], place.number) && (!place.road || !s.b.tags['addr:street'] || sameStreet(s.b.tags['addr:street'], place.road)))
    // The building tagged with exactly this number comes before a block whose range takes it in, however near the pin that is.
    .map((s) => ({ b: s.b, exact: exactNumber(s.b.tags['addr:housenumber'], place.number), d: pointIn([0, 0], s.ring) ? 0 : distToRing([0, 0], s.ring) }))
    .sort((a, b) => b.exact - a.exact || a.d - b.d)[0];
  if (byAddress && byAddress.d < 60) return byAddress.b;
  const hit = shapes.filter((s) => pointIn([0, 0], s.ring)).sort((a, b) => Math.abs(area2(a.ring)) - Math.abs(area2(b.ring)))[0];
  if (hit) return hit.b;
  const near = shapes.map((s) => ({ b: s.b, d: distToRing([0, 0], s.ring) })).sort((a, b) => a.d - b.d)[0];
  return near && near.d <= 25 ? near.b : null;
}

// ---------- the home ----------

const levelName = (f) => (f ? `Level ${f}` : 'Ground floor');
const emptyLevel = (name, floor, place, ceilingHeight) => ({ id: uid('level'), name, floor, place: { ...place }, elevation: 0, ceilingHeight, walls: [], rooms: [], floors: [], voids: [], stairs: [], objects: [], lights: [], roomControls: {}, buttons: [] });

/** Everything needed to draw and make a home from one building: its outline lined up with the plan, where it
 *  stands, which walls it shares, which side faces the street, and what its tags say. */
export function studyBuilding(found, chosen, lat, lon, { country = '', road = '' } = {}) {
  const P = projector(lat, lon);
  const site = cleanRing(chosen.ring.map(P));
  const a = mainAngle(site), turned = site.map((p) => rot(p, -a));
  const square = squareUp(turned), shape = square || turned;
  const m = [Math.min(...shape.map((p) => p[0])), Math.min(...shape.map((p) => p[1]))];
  let outline = shape.map((p) => [r2(p[0] - m[0]), r2(p[1] - m[1])]);
  const toPlan = (p) => { const q = rot(p, -a); return [q[0] - m[0], q[1] - m[1]]; };
  const others = found.buildings.filter((b) => b !== chosen).map((b) => ({ b, site: cleanRing(b.ring.map(P)) })).filter((o) => o.site.length >= 3);
  const otherPlans = others.map((o) => o.site.map(toPlan));
  const nearOther = (x) => otherPlans.some((ring) => distToRing(x, ring) < 0.7);
  // A side only partly against the next building is cut where the neighbour ends, so each wall is either shared or not.
  outline = outline.flatMap((p, i) => {
    const q = outline[(i + 1) % outline.length], side = len(sub(q, p)), steps = Math.floor(side / 0.25);
    const at = (t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
    const near = Array.from({ length: steps }, (_, k) => nearOther(at((k + 0.5) / steps)));
    const k0 = near.indexOf(true), k1 = near.lastIndexOf(true);
    if (k0 < 0) return [p];
    // Cut at the neighbour's own corner where it has one on this side (joined terraces share their corners).
    const corners = otherPlans.flat().filter((v) => distToSeg(v, p, q) < 0.35).map((v) => ((v[0] - p[0]) * (q[0] - p[0]) + (v[1] - p[1]) * (q[1] - p[1])) / (side * side));
    const exact = (t) => corners.filter((c) => Math.abs(c - t) * side < 0.75).sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0] ?? t;
    const cuts = [k0 / steps, (k1 + 1) / steps].map(exact).filter((t) => t * side >= 0.8 && (1 - t) * side >= 0.8);
    return [p, ...cuts.map((t) => at(Math.round(t * side * 20) / 20 / side).map(r2))];
  });
  // A side is shared (a party wall) when most of it runs along another building.
  const party = outline.map((p, i) => {
    const q = outline[(i + 1) % outline.length], probes = [0.15, 0.35, 0.5, 0.65, 0.85].map((t) => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]);
    return probes.filter(nearOther).length >= 3;
  });
  const info = readTags(chosen.tags, country);
  // The front: the outside side that faces the nearest stretch of the building's street (else any named street).
  const want = info.street || road;
  const streets = found.streets.map((s) => ({ name: s.name, site: s.line.map(P) })).filter((s) => s.site.length >= 2).map((s) => ({ ...s, line: s.site.map(toPlan) }));
  const mine = streets.filter((s) => want && s.name === want);
  let front = -1, best = Infinity;
  outline.forEach((p, i) => {
    const q = outline[(i + 1) % outline.length], side = len(sub(q, p));
    if (party[i] || side < 1.4) return;
    const mid = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], out = [(q[1] - p[1]) / side, -(q[0] - p[0]) / side];
    for (const s of (mine.length ? mine : streets)) for (let k = 1; k < s.line.length; k++) {
      const d = distToSeg(mid, s.line[k - 1], s.line[k]);
      const a0 = s.line[k - 1], ab = sub(s.line[k], a0), l2 = ab[0] * ab[0] + ab[1] * ab[1] || 1;
      const t = Math.max(0, Math.min(1, ((mid[0] - a0[0]) * ab[0] + (mid[1] - a0[1]) * ab[1]) / l2)), z = [a0[0] + ab[0] * t, a0[1] + ab[1] * t], v = sub(z, mid);
      if (d < best && (v[0] * out[0] + v[1] * out[1]) / (len(v) || 1) > 0.3) { best = d; front = i; }
    }
  });
  const place = { x: r2(rot(m, a)[0]), y: r2(rot(m, a)[1]), rot: r2(deg(a)) };
  const xs = outline.map((p) => p[0]), ys = outline.map((p) => p[1]);
  // toPlan puts a latitude and longitude on the plan (for measuring heights); it is never kept in the home.
  return { toPlan: (ll) => toPlan(P(ll)), outline, square: !!square, party, front: best < 60 ? front : -1, place, info, size: [r2(Math.max(...xs)), r2(Math.max(...ys))], others: others.map((o) => ({ tags: o.b.tags, site: o.site, plan: o.site.map(toPlan) })), streets, site, angle: a };
}

/** The study with measured heights (src/lidar.js measureHeights) in place of guesses: the floors (unless the map
 *  gives them), the storey height, the roof's shape and pitch (unless the map gives them) and, on a detached
 *  building, which way its ridge runs. `measured` says which values were measured. Without heights, unchanged. */
export function withHeights(study, m) {
  if (!m) return study;
  const info = { ...study.info, heights: { eaves: m.eaves, ridge: m.ridge, ...(m.lower ? { lower: m.lower } : {}) } }, said = info.said, measured = {};
  if (!said.floors) { info.floors = Math.max(1, Math.min(40, Math.round(m.eaves / 3))); measured.floors = true; }
  info.ceiling = storey(m.eaves, info.floors);
  // floors from the map that don't fit the measured walls give a height at the limit: that is not a measurement
  if (info.ceiling > 2.3 && info.ceiling < 4) measured.ceiling = true;
  if (m.roofClear !== false) { // a roof neither flat nor clearly pitched is left to the map and the guesses
    if (!said.roof) { info.roof = m.flat ? 'flat' : m.hipped ? 'hip' : 'gable'; measured.roof = true; }
    if (!said.pitch && !m.flat && info.roof !== 'flat') { info.roofHeight = Math.round((m.ridge - m.eaves) * 10) / 10; measured.pitch = true; }
  }
  if (!info.orientation && m.sure && !study.party.some(Boolean)) info.orientation = m.ridgeAlongX === (study.size[0] >= study.size[1]) ? 'along' : 'across';
  return { ...study, info, measured };
}
/** Storey height (floor to ceiling) for walls `eaves` metres high over `floors` floors. */
const storey = (eaves, floors) => Math.max(2.3, Math.min(4, Math.round((eaves / floors - 0.3) * 20) / 20));

/** Windows spread along a side (and the front door on the front), as openings measured from the wall's start.
 *  A long front gets its door in the middle; a narrow one (a terraced house) near one end, with windows beside it. */
function openingsFor(length, { door = false, ceiling, style }) {
  const out = [], head = Math.min(2.2, ceiling - 0.25);
  let spans = [[0, length]];
  if (door && length >= 1.4) {
    const w = 0.95, at = length >= 7 ? (length - w) / 2 : Math.min(0.4, (length - w) / 2);
    out.push({ id: uid('o'), type: 'door', offset: r2(at), width: w, sill: 0, head: Math.min(2.1, ceiling - 0.2), style: 'hinged' });
    spans = [[0, at - 0.35], [at + w + 0.35, length]];
  }
  for (const [s0, s1] of spans) {
    const span = s1 - s0;
    if (span < 1.4) continue;
    const n = Math.max(1, Math.round(span / 3)), w = Math.max(0.6, Math.min(1.3, span / n - 1.1));
    for (let i = 0; i < n; i++) out.push({ id: uid('o'), type: 'window', offset: r2(s0 + (span * (i + 0.5)) / n - w / 2), width: r2(w), sill: 0.9, head: r2(head), style });
  }
  return out.sort((p, q) => p.offset - q.offset);
}

/** Roof pieces over the outline: one per rectangle of a square-cornered building, else one over the whole of it.
 *  Gable ends go on party walls (a terrace's ridge runs from one neighbour to the other); a lean-to rises towards one. */
export function roofPieces(study, { type, pitch, material, orientation = '' }) {
  if (type === 'none') return [];
  const { outline, party } = study;
  const rects = study.square ? rectangles(outline) : [[0, 0, study.size[0], study.size[1]]];
  if (rects.length > 6) rects.splice(0, rects.length, [0, 0, study.size[0], study.size[1]]);
  // How much of one side of a rectangle runs along another building (sampled every 25 cm).
  const near = (p) => study.others.some((o) => distToRing(p, o.plan) < 0.7);
  const shared = (axis, at, from, to) => { let s = 0; for (let t = from + 0.125; t < to; t += 0.25) if (near(axis === 'x' ? [at, t] : [t, at])) s += 0.25; return s; };
  const anyParty = party.some(Boolean);
  return rects.map(([x0, y0, x1, y1]) => {
    const w = x1 - x0, d = y1 - y0, longX = w >= d;
    const ends = { x: shared('x', x0, y0, y1) + shared('x', x1, y0, y1), y: shared('y', y0, x0, x1) + shared('y', y1, x0, x1) };
    // Ridge along x when the party walls are the ends at x0 and x1, and along y when they are at y0 and y1.
    let alongX = longX;
    if (orientation === 'across') alongX = !longX;
    else if (orientation !== 'along' && Math.abs(ends.x - ends.y) > 0.5) alongX = ends.x > ends.y;
    const span = alongX ? d : w;
    let p = pitch ?? (type === 'skillion' ? 12 : type === 'hip' ? 30 : 35);
    if (pitch == null && study.info.roofHeight && type !== 'flat') p = deg(Math.atan(study.info.roofHeight / (type === 'skillion' ? span : span / 2)));
    p = Math.max(type === 'flat' ? 3 : 8, Math.min(60, Math.round(p)));
    const piece = newPiece([r2((x0 + x1) / 2), r2((y0 + y1) / 2)], r2(w), r2(d), { type, pitch: p, overhang: type === 'flat' ? 0.05 : anyParty ? 0.15 : 0.35, material });
    if (alongX !== longX) piece.turn = true;
    if (type === 'skillion') { // high side against the wall it shares, if it shares one
      const low = alongX ? shared('y', y0, x0, x1) : shared('x', x0, y0, y1), high = alongX ? shared('y', y1, x0, x1) : shared('x', x1, y0, y1);
      if (low > high + 0.5) piece.rot = 180;
    }
    return piece;
  });
}

/** Another building as a plain block for the whole-site view, turned to sit where it stands: a box per rectangle
 *  of its outline, under two roof slopes unless its roof is flat (the ridge between its party walls, if it has any;
 *  `rings` are all the buildings' outlines, to find them). */
export function blockFor(other, rings = []) {
  const ring = cleanRing(other.site);
  if (ring.length < 3 || Math.abs(area2(ring)) / 2 < 6) return null;
  const a = mainAngle(ring), turned = ring.map((p) => rot(p, -a)), square = squareUp(turned);
  const shape = square || turned, xs = shape.map((p) => p[0]), ys = shape.map((p) => p[1]);
  const [x0, y0, x1, y1] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const c = rot([(x0 + x1) / 2, (y0 + y1) / 2], a), info = readTags(other.tags);
  const dx = c[0] - (x0 + x1) / 2, dy = c[1] - (y0 + y1) / 2; // turned frame → the block's own frame (centred on c)
  const rects = square ? rectangles(square) : [[x0, y0, x1, y1]];
  const eaves = r2(info.floors * 3 - 0.2), parts = [], WALL = '#d3ccc0', ROOF = '#6d7077';
  for (const [u0, v0, u1, v1] of rects.length <= 8 ? rects : [[x0, y0, x1, y1]]) {
    const [p0, q0, p1, q1] = [r2(u0 + dx), r2(v0 + dy), r2(u1 + dx), r2(v1 + dy)];
    parts.push({ min: [p0, q0, 0], max: [p1, q1, eaves], color: WALL });
    if (info.roof === 'flat') continue;
    const near = (u, v) => { const q = rot([u, v], a); return rings.some((r) => r !== other.site && distToRing(q, r) < 0.7); };
    const shared = (fixed, at, from, to) => { let n = 0; for (let t = from + 0.25; t < to; t += 0.5) if (fixed === 'u' ? near(at, t) : near(t, at)) n += 0.5; return n; };
    const ends = { x: shared('u', u0, v0, v1) + shared('u', u1, v0, v1), y: shared('v', v0, u0, u1) + shared('v', v1, u0, u1) };
    const alongX = Math.abs(ends.x - ends.y) > 1 ? ends.x > ends.y : p1 - p0 >= q1 - q0, rise = r2(Math.min(4, (((alongX ? q1 - q0 : p1 - p0) / 2) * Math.tan((35 * Math.PI) / 180))));
    const top = r2(eaves + rise), pm = r2((p0 + p1) / 2), qm = r2((q0 + q1) / 2), slope = (min, max, side) => ({ min, max, shape: 'wedge', slope: side, color: ROOF });
    if (alongX) parts.push(slope([p0, q0, eaves], [p1, qm, top], 'back'), slope([p0, qm, eaves], [p1, q1, top], 'front'));
    else parts.push(slope([p0, q0, eaves], [pm, q1, top], 'left'), slope([pm, q0, eaves], [p1, q1, top], 'right'));
  }
  const h = Math.max(...parts.map((p) => p.max[2]));
  return { id: uid('building'), name: 'Building', kind: 'building', room: null, rotation: r2(deg(a)),
    bounds: { min: [r2(c[0] - (x1 - x0) / 2), r2(c[1] - (y1 - y0) / 2), 0], max: [r2(c[0] + (x1 - x0) / 2), r2(c[1] + (y1 - y0) / 2), h] }, parts };
}

/** The streets as paved strips on the whole site (only the stretches near the home). */
function streetAreas(study) {
  const out = [];
  for (const s of study.streets) {
    const line = s.site;
    for (let k = 1; k < line.length; k++) {
      const a = line[k - 1], b = line[k], u = sub(b, a), l = len(u);
      if (l < 0.5 || Math.min(distToSeg([0, 0], a, b), len(a), len(b)) > 45) continue;
      const n = [(-u[1] / l) * 3, (u[0] / l) * 3];
      out.push({ id: uid('yard'), name: 'Street', outdoor: true, floor: 'concrete', polygon: [[a[0] + n[0], a[1] + n[1]], [b[0] + n[0], b[1] + n[1]], [b[0] - n[0], b[1] - n[1]], [a[0] - n[0], a[1] - n[1]]].map((p) => [r2(p[0]), r2(p[1])]), labelAt: [r2((a[0] + b[0]) / 2), r2((a[1] + b[1]) / 2)] });
    }
  }
  return out.slice(0, 12);
}

/** The home: one plan per floor with the outside walls (and a first guess at windows and the front door), a roof,
 *  and the whole site with the buildings around it as plain blocks. */
export function homeFromStudy(study, opts = {}) {
  const info = study.info;
  const floors = Math.max(1, Math.min(40, opts.floors ?? info.floors));
  const only = opts.only == null ? null : Math.max(0, Math.min(floors - 1, opts.only));
  // With measured walls, a different number of floors shares the same height.
  const ceiling = opts.ceiling ?? (info.heights && floors !== info.floors ? storey(info.heights.eaves, floors) : info.ceiling), t = 0.3;
  const roof = opts.roof || info.roof, openings = opts.openings !== false;
  const style = ['gb', 'ie'].includes(opts.country || '') ? 'double-hung' : 'grid';
  const centre = insetRing(study.outline, t / 2).map((p) => [r2(p[0]), r2(p[1])]);
  const outside = { finish: info.finish, ...(info.color ? { color: info.color } : {}) };
  const home = { schema: 'nidorama.home/1', id: uid('home'), name: (opts.name || 'My home').trim() || 'My home', units: 'metres', axes: 'x east, y south, z up from finished floor',
    homeAssistant: {}, levels: [], pages: [], siteV: 2, updatedAt: Date.now(),
    sources: [{ ...CREDIT, what: 'The outline of the building, its number of floors and its roof' },
      ...(study.measured ? [{ ...LIDAR_CREDIT, what: 'The height of the walls and the roof, measured' }] : [])] };
  for (let f = 0; f < floors; f++) {
    if (only != null && f !== only) continue;
    const L = emptyLevel(levelName(f), f, study.place, ceiling);
    centre.forEach((a, i) => {
      const b = centre[(i + 1) % centre.length], length = len(sub(b, a));
      const ops = openings && !study.party[i] ? openingsFor(length, { door: f === 0 && i === study.front, ceiling, style }) : [];
      L.walls.push({ id: uid('w'), a, b, thickness: t, height: ceiling, exterior: true, openings: ops, sides: { l: { ...outside } } });
    });
    const room = uid('r');
    L.rooms.push({ id: room, name: L.name, polygon: centre.map((p) => [...p]), floor: 'timber-oak', labelAt: innerPoint(centre).map(r2) });
    home.levels.push(L);
  }
  if (only == null || only === floors - 1) {
    const pieces = roofPieces(study, { type: roof, pitch: opts.pitch ?? info.pitch, material: info.roofMaterial, orientation: info.orientation });
    if (pieces.length) home.levels.push(roofLevel('Roof', floors, { ...study.place }, pieces));
  }
  const site = makeSite(home);
  if (opts.neighbours !== false) {
    const rings = [study.site, ...study.others.map((o) => o.site)];
    study.others.map((o) => blockFor(o, rings)).filter(Boolean).filter((o) => Math.hypot((o.bounds.min[0] + o.bounds.max[0]) / 2, (o.bounds.min[1] + o.bounds.max[1]) / 2) < 70).slice(0, 40)
      .forEach((o, i) => { o.name = `Building ${i + 1}`; site.objects.push(o); });
    site.rooms.push(...streetAreas(study));
  }
  home.levels.push(site);
  return home;
}
