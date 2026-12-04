// A draft of a home's outside from its address: the building's footprint, floors and roof from
// OpenStreetMap. Only the typed address (to Nominatim) and the point it finds (to Overpass) leave the
// device, and only when the user asks for an import. The result is a nidorama.home/1 file with
// outside walls, one level per floor and a roof, for the user to correct in the designer.
//
// OpenStreetMap data is © OpenStreetMap contributors, under the Open Database Licence (ODbL). A home
// made from it is a "produced work": it carries that credit in `sources`, and the app shows it.

export const NOMINATIM = 'https://nominatim.openstreetmap.org/search';
export const OVERPASS = 'https://overpass-api.de/api/interpreter';
export const OSM_SOURCE = {
  name: 'OpenStreetMap', credit: '© OpenStreetMap contributors', licence: 'ODbL 1.0',
  licenceUrl: 'https://opendatacommons.org/licenses/odbl/', url: 'https://www.openstreetmap.org/copyright',
};
const PARTY_GAP = 0.6; // metres: a neighbour's wall this close and parallel is a shared (party) wall

// ------------------------------------------------------------------ lookups (network)

/** The address, found by Nominatim (one request, only when the user presses Import). */
export async function findAddress(text, fetchFn = fetch) {
  const q = new URLSearchParams({ q: text, format: 'jsonv2', limit: '1', addressdetails: '1' });
  const r = await fetchFn(`${NOMINATIM}?${q}`, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`The address search answered ${r.status}. Try again in a minute.`);
  const hit = (await r.json())[0];
  if (!hit) throw new Error('That address was not found. Try the house number, street and town, or the postcode as well.');
  return { lat: +hit.lat, lon: +hit.lon, osm: hit.osm_type && hit.osm_id ? `${hit.osm_type}/${hit.osm_id}` : null, label: hit.display_name || text,
    number: hit.address?.house_number || typedNumber(text), street: hit.address?.road || null };
}

/** The house number as typed ("12A Example Road", "Flat 3, 12 Example Road"), for when the search found a
 *  shop or attraction at the address and so gives no house number of its own. */
export function typedNumber(text) {
  const parts = String(text || '').split(',').map((s) => s.trim());
  for (const p of parts) {
    if (/^(flat|apartment|apt|unit|suite|room|floor)\b/i.test(p)) continue;
    const m = /^(\d+[A-Za-z]?)(?:\s*[-–]\s*\d+)?\s+\D/.exec(p);
    if (m) return m[1].toUpperCase();
  }
  return null;
}

/** Buildings around a point, with their outlines and tags (one Overpass request). */
export async function buildingsNear(lat, lon, fetchFn = fetch, radius = 80) {
  const query = `[out:json][timeout:25];way(around:${radius},${lat},${lon})["building"];out tags geom;`;
  const r = await fetchFn(OVERPASS, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(query)}` });
  if (!r.ok) throw new Error(`OpenStreetMap's building service answered ${r.status}. Try again in a minute.`);
  return ((await r.json()).elements || []).filter((e) => e.type === 'way' && e.geometry?.length >= 4)
    .map((e) => ({ id: `way/${e.id}`, tags: e.tags || {}, ring: e.geometry.map((g) => [g.lon, g.lat]) }));
}

/** Address in, draft home out. */
export async function homeFromAddress(text, { fetchFn = fetch, now = Date.now() } = {}) {
  const place = await findAddress(text, fetchFn);
  const near = await buildingsNear(place.lat, place.lon, fetchFn);
  return draftHome({ place, buildings: near, name: shortName(place.label, text), now });
}

const shortName = (label, typed) => (String(label || typed).split(',').slice(0, 2).join(',').trim() || 'Imported home');

// ------------------------------------------------------------------ geometry (pure)

/** Longitude/latitude to metres around a point: x east, y south. Fine at the size of one building. */
export function projector(lat0, lon0) {
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110540;
  return ([lon, lat]) => [(lon - lon0) * kx, -(lat - lat0) * ky];
}

const area2 = (p) => p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + q[0] * r[1] - r[0] * q[1]; }, 0);
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function pointInRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distToRing(p, ring) {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) best = Math.min(best, distToSegment(p, ring[i], ring[(i + 1) % ring.length]));
  return best;
}
function distToSegment(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
  const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
  return dist(p, [a[0] + t * dx, a[1] + t * dy]);
}

/** An open ring without repeated, too-close or straight-through points. */
export function cleanRing(ring, minEdge = 0.15, straightDeg = 4) {
  let p = ring.slice();
  if (p.length > 1 && dist(p[0], p[p.length - 1]) < 1e-9) p.pop();
  for (let changed = true; changed && p.length > 3;) {
    changed = false;
    for (let i = 0; i < p.length && p.length > 3; i++) {
      const a = p[(i - 1 + p.length) % p.length], b = p[i], c = p[(i + 1) % p.length];
      const turn = Math.abs(Math.atan2((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]), (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1])));
      if (dist(a, b) < minEdge || turn < (straightDeg * Math.PI) / 180) { p.splice(i, 1); changed = true; i--; }
    }
  }
  return p;
}

/** The turn (degrees, -45..45] that lines the building's longest wall up with the plan's axes. */
export function alignment(ring) {
  let best = 0, len = -1;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length], l = dist(a, b);
    if (l > len) { len = l; best = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI; }
  }
  let r = ((best % 90) + 90) % 90; // 0..90
  if (r > 45) r -= 90;
  return r;
}
/** A plan point turned back by `deg`, as fromSite() in site.js does for a level placed at rot = deg. */
export const unturn = (deg) => { const r = (deg * Math.PI) / 180, c = Math.cos(r), s = Math.sin(r); return ([x, y]) => [x * c + y * s, -x * s + y * c]; };

/** A ring moved inwards by d (the outside face of the footprint to the middle of the wall). */
export function inset(ring, d) {
  const sign = area2(ring) > 0 ? 1 : -1; // with y south, a positive area runs clockwise on screen
  const n = ring.length, lines = [];
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n], L = dist(a, b) || 1;
    const nx = (-(b[1] - a[1]) / L) * sign, ny = ((b[0] - a[0]) / L) * sign; // points into the shape
    lines.push([[a[0] + nx * d, a[1] + ny * d], [b[0] + nx * d, b[1] + ny * d]]);
  }
  return lines.map((l, i) => {
    const m = lines[(i - 1 + n) % n];
    const p = intersect(m[0], m[1], l[0], l[1]);
    return p || l[0];
  });
}
function intersect(a, b, c, d) {
  const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den;
  return [a[0] + t * r[0], a[1] + t * r[1]];
}

/** Which of the building's edges it shares with a neighbour (terraces, semis). */
export function partyEdges(ring, neighbours) {
  return ring.map((a, i) => {
    const b = ring[(i + 1) % ring.length], L = dist(a, b);
    if (L < 1) return false;
    const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
    let covered = 0;
    for (const nb of neighbours) for (let j = 0; j < nb.length; j++) {
      const c = nb[j], d = nb[(j + 1) % nb.length], M = dist(c, d);
      if (M < 0.5) continue;
      const cross = Math.abs(ux * (d[1] - c[1]) - uy * (d[0] - c[0])) / M;
      if (cross > 0.17) continue; // not parallel (more than ~10°)
      if (distToSegment(c, a, b) > PARTY_GAP && distToSegment(d, a, b) > PARTY_GAP && distToSegment(a, c, d) > PARTY_GAP) continue;
      const t1 = (c[0] - a[0]) * ux + (c[1] - a[1]) * uy, t2 = (d[0] - a[0]) * ux + (d[1] - a[1]) * uy;
      const off = Math.abs((c[0] - a[0]) * uy - (c[1] - a[1]) * ux);
      if (off > PARTY_GAP) continue;
      covered += Math.max(0, Math.min(L, Math.max(t1, t2)) - Math.max(0, Math.min(t1, t2)));
    }
    return covered >= 0.5 * L;
  });
}

// ------------------------------------------------------------------ tags

const num = (v) => { const m = /^\s*(-?\d+(?:\.\d+)?)/.exec(String(v ?? '')); return m ? +m[1] : null; };
const HOUSES = new Set(['house', 'detached', 'semidetached_house', 'terrace', 'bungalow', 'residential', 'cabin', 'farm']);
const ROOFS = { gabled: 'gable', 'half-hipped': 'hip', hipped: 'hip', pyramidal: 'hip', flat: 'flat', skillion: 'skillion', mansard: 'hip', gambrel: 'gable', saltbox: 'gable' };
const FINISH = { brick: 'brick', stone: 'stone', sandstone: 'sandstone', limestone: 'stone', plaster: 'render', render: 'render', concrete: 'render', wood: 'weatherboard', timber_framing: 'timber', timber: 'timber' };

/** Floors, heights, roof and finish from a building's tags, with what had to be guessed. */
export function readTags(tags = {}, shortSide = 6) {
  const guessed = [];
  const kind = tags.building || 'yes';
  const roofHeight = num(tags['roof:height']);
  let levels = Math.round(num(tags['building:levels']) ?? 0);
  const height = num(tags.height);
  const wallTop = height != null ? height - (roofHeight ?? 0) : null;
  if (!levels) {
    if (wallTop) levels = Math.max(1, Math.round(wallTop / 2.8));
    else { levels = ['bungalow', 'garage', 'garages', 'shed', 'hut', 'carport'].includes(kind) ? 1 : 2; guessed.push('floors'); }
  }
  levels = Math.min(Math.max(levels, 1), 40);
  const ceiling = wallTop ? Math.min(3.6, Math.max(2.3, wallTop / levels)) : 2.5;
  if (!wallTop) guessed.push('storey height');
  let type = ROOFS[tags['roof:shape']];
  if (!type) { type = HOUSES.has(kind) || kind === 'yes' && levels <= 3 ? 'gable' : 'flat'; guessed.push('roof shape'); }
  let pitch = num(tags['roof:angle']);
  if (pitch == null && roofHeight != null && type !== 'flat') pitch = (Math.atan2(roofHeight, shortSide / 2) * 180) / Math.PI;
  if (pitch == null) { pitch = type === 'flat' ? 0 : type === 'hip' ? 30 : 35; if (type !== 'flat') guessed.push('roof pitch'); }
  const finish = FINISH[tags['building:material']] || null;
  if (!finish) guessed.push('wall finish');
  return { kind, levels, ceiling: +ceiling.toFixed(2), roof: { type, pitch: Math.round(pitch), orientation: tags['roof:orientation'] || null }, finish, guessed };
}

// ------------------------------------------------------------------ the home

const NAMES = ['Ground floor', 'First floor', 'Second floor', 'Third floor', 'Fourth floor'];
const levelName = (i) => NAMES[i] || `Floor ${i}`;

/** Does a building's own address (`addr:housenumber`, which may be "12A", "218-226" or "1;3") include this number? */
export function numberMatches(tag, want) {
  const w = String(want || '').trim().toUpperCase();
  if (!tag || !w) return false;
  return String(tag).toUpperCase().split(/[;,]/).map((s) => s.trim()).some((s) => {
    if (s === w) return true;
    const r = /^(\d+)\s*[-–]\s*(\d+)$/.exec(s), n = /^(\d+)$/.exec(w);
    return !!(r && n && +n[1] >= +r[1] && +n[1] <= +r[2]);
  });
}
const sameStreet = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

/** Pick the building at the address: the one Nominatim named; else one whose own address tags match (the
 *  search often lands on a shop or museum pin, not the building); else the one around the point; else the nearest. */
export function pickBuilding(place, buildings, project) {
  const byId = place.osm && buildings.find((b) => b.id === place.osm);
  if (byId) return byId;
  const p = project([place.lon, place.lat]);
  const rings = buildings.map((b) => ({ b, ring: b.ring.map(project) }));
  const byAddress = rings.filter((r) => numberMatches(r.b.tags['addr:housenumber'], place.number) && (!place.street || !r.b.tags['addr:street'] || sameStreet(r.b.tags['addr:street'], place.street)))
    .map((r) => ({ ...r, d: pointInRing(p, r.ring) ? 0 : distToRing(p, r.ring) })).sort((a, b) => a.d - b.d)[0];
  if (byAddress) return byAddress.b;
  const inside = rings.filter((r) => pointInRing(p, r.ring));
  if (inside.length) return inside.sort((a, b) => Math.abs(area2(a.ring)) - Math.abs(area2(b.ring)))[0].b;
  const near = rings.map((r) => ({ ...r, d: distToRing(p, r.ring) })).filter((r) => r.d <= 15).sort((a, b) => a.d - b.d)[0];
  return near?.b || null;
}

/** The draft home file (plain data, `nidorama.home/1`). */
export function draftHome({ place, buildings, name = 'Imported home', now = Date.now() }) {
  const project = projector(place.lat, place.lon);
  const bld = pickBuilding(place, buildings, project);
  if (!bld) throw new Error('No building outline was found at that address in OpenStreetMap. Draw this one yourself, or try the address of the building next door.');
  let ring = cleanRing(bld.ring.map(project));
  if (ring.length < 3) throw new Error('The building outline in OpenStreetMap is too small to use.');
  const rot = alignment(ring), turn = unturn(rot);
  const neighbours = buildings.filter((b) => b !== bld).map((b) => cleanRing(b.ring.map(project)).map(turn));
  ring = ring.map(turn);
  const x0 = Math.min(...ring.map((q) => q[0])), y0 = Math.min(...ring.map((q) => q[1]));
  const shift = ([x, y]) => [+(x - x0).toFixed(3), +(y - y0).toFixed(3)];
  ring = ring.map(shift);
  const nbs = neighbours.map((r) => r.map(shift));
  const W = Math.max(...ring.map((q) => q[0])), D = Math.max(...ring.map((q) => q[1]));
  const T = 0.25, centre = inset(ring, T / 2).map(([x, y]) => [+x.toFixed(3), +y.toFixed(3)]);
  const party = partyEdges(ring, nbs);
  const info = readTags(bld.tags, Math.min(W, D));
  const outside = info.finish ? { finish: info.finish } : null;
  // Facing out is the left of each wall when the outline runs clockwise on screen (positive area with y south).
  const outSide = area2(ring) > 0 ? 'l' : 'r', inSide = outSide === 'l' ? 'r' : 'l';
  const placeAt = { x: 0, y: 0, rot: +rot.toFixed(2) };

  const levels = [];
  for (let f = 0; f < info.levels; f++) {
    levels.push({
      id: `level-${f}`, name: levelName(f), floor: f, place: { ...placeAt }, elevation: 0, ceilingHeight: info.ceiling,
      walls: centre.map((a, i) => {
        const b = centre[(i + 1) % centre.length];
        const w = { id: `w${f}-${i}`, a, b, thickness: T, height: info.ceiling, exterior: true, openings: [] };
        if (party[i]) { w.party = true; w.sides = { l: { finish: 'paint', color: '#f2efe8' }, r: { finish: 'paint', color: '#f2efe8' } }; }
        else if (outside) w.sides = { [outSide]: outside, [inSide]: { finish: 'paint', color: '#f2efe8' } };
        return w;
      }),
      rooms: [{ id: `inside-${f}`, name: levelName(f), polygon: centre, floor: f ? 'carpet-cream' : 'timber-oak' }],
      floors: [], voids: [], stairs: [], objects: [], lights: [], roomControls: {}, buttons: [],
    });
  }
  // One roof piece over the outline's box (an L-shaped house gets a box roof to correct by hand).
  // The ridge runs along the longer side unless turned; between party walls it runs parallel to the street.
  const partyAcrossX = ring.some((a, i) => party[i] && Math.abs(a[0] - ring[(i + 1) % ring.length][0]) < 0.3); // a party wall running north-south in the plan
  let ridgeAlongX = W >= D;
  if (info.roof.orientation === 'across') ridgeAlongX = !ridgeAlongX;
  else if (!info.roof.orientation && party.some(Boolean)) ridgeAlongX = partyAcrossX;
  const roof = { id: 'roof-main', x: +(W / 2).toFixed(3), y: +(D / 2).toFixed(3), w: +W.toFixed(3), d: +D.toFixed(3), rot: 0, type: info.roof.type, pitch: info.roof.pitch, overhang: 0.2, material: 'tiles' };
  if (ridgeAlongX !== (W >= D)) roof.turn = true;
  levels.push({ id: 'level-roof', name: 'Roof', roof: true, hideList: true, floor: info.levels, place: { ...placeAt }, elevation: 0, ceilingHeight: 2.4, walls: [], rooms: [], floors: [], voids: [], stairs: [], objects: [], lights: [], roomControls: {}, buttons: [], roofs: [roof] });

  return {
    schema: 'nidorama.home/1', id: `home-${now.toString(36)}`, name, units: 'metres', axes: 'x east, y south, z up from finished floor', siteV: 2,
    homeAssistant: {}, levels, pages: [], updatedAt: now,
    sources: [{ ...OSM_SOURCE, what: 'outline, floors and roof of the building', ref: bld.id }],
    imported: { from: 'address', at: new Date(now).toISOString(), osm: bld.id, guessed: info.guessed, partyWalls: party.filter(Boolean).length, turn: placeAt.rot },
  };
}
