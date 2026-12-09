// Start from an address: the OpenStreetMap side, run on a made-up terrace (no real place or data).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readOverpass, pickBuilding, numberMatches, studyBuilding, homeFromStudy, readTags, cleanRing, squareUp, rectangles, insetRing, joinRings, searchAddress, buildingsNear, overpassQuery } from '../src/osm.js';
import { metresPerDegree } from '../src/lidar.js';

const LAT = 51.5, LON = -0.12, TURN = (17 * Math.PI) / 180;
const [kx, ky] = metresPerDegree(LAT);
// Plan metres of the made-up street (x along the fronts, y back from them) → latitude and longitude, turned 17°.
const geo = ([x, y]) => {
  const u = x - 2.7, v = y - 4.8; // the place searched for is inside the middle house
  const e = u * Math.cos(TURN) - v * Math.sin(TURN), s = u * Math.sin(TURN) + v * Math.cos(TURN);
  return { lat: LAT - s / ky, lon: LON + e / kx };
};
// Three terraced houses, each 5.4 m wide and 9.6 m deep, with a 2.8 x 4.2 m back extension on its left.
const house = (x0) => [[x0, 0], [x0 + 5.4, 0], [x0 + 5.4, 9.6], [x0 + 2.8, 9.6], [x0 + 2.8, 13.8], [x0, 13.8], [x0, 0]];
const way = (id, pts, tags) => ({ type: 'way', id, tags, geometry: pts.map(geo) });
const overpass = {
  elements: [
    way(1, house(-5.4), { building: 'house', 'building:levels': '2' }),
    way(2, house(0), { building: 'terrace', 'building:levels': '2', 'roof:shape': 'gabled', 'addr:street': 'Example Road' }),
    way(3, house(5.4), { building: 'house' }),
    way(4, [[-3, 24], [9, 24], [9, 32], [-3, 32], [-3, 24]], { building: 'yes', 'building:levels': '3', 'roof:shape': 'flat' }),
    way(5, [[-25, -6], [30, -6]], { highway: 'residential', name: 'Example Road' }),
    way(6, [[-25, -40], [30, -40]], { highway: 'residential', name: 'Other Street' }),
  ],
};
const close = (a, b, tol = 0.06) => Math.abs(a - b) <= tol;

test('reads buildings and streets from Overpass', () => {
  const found = readOverpass(overpass);
  assert.equal(found.buildings.length, 4);
  assert.deepEqual(found.streets.map((s) => s.name), ['Example Road', 'Other Street']);
  assert.equal(pickBuilding(found, LAT, LON).id, 'way/2');
});

test('chooses the building the search named, else the one with that house number', () => {
  const found = readOverpass(overpass);
  assert.equal(pickBuilding(found, LAT, LON, { osm: 'way/3' }).id, 'way/3');
  // A pin on the house next door, but the address says number 12, which is tagged on the left-hand house.
  const tagged = readOverpass({ elements: overpass.elements.map((e) => (e.id === 1 ? { ...e, tags: { ...e.tags, 'addr:housenumber': '10-14', 'addr:street': 'Example Road' } } : e)) });
  assert.equal(pickBuilding(tagged, LAT, LON, { number: '12', road: 'Example Road' }).id, 'way/1');
  assert.equal(pickBuilding(tagged, LAT, LON, { number: '12', road: 'Other Street' }).id, 'way/2', 'a different street does not count');
  assert.equal(numberMatches('1;3', '3'), true);
  assert.equal(numberMatches('12A', '12'), false);
  assert.equal(numberMatches('215-229', '221B'), true, 'a lettered number is inside a range');
  assert.equal(numberMatches('12', '12A'), false);
  assert.equal(numberMatches('218-226', '221B'), false, 'an even-numbered range is the other side of the street');
  assert.equal(numberMatches('218-226', '222'), true);
  assert.equal(numberMatches('231-234', '232'), true, 'a range with odd and even ends takes in both');
  // Both a block whose range takes in 12 and the house tagged 12 itself: the house wins, though the block is nearer.
  const both = readOverpass({ elements: overpass.elements.map((e) => (e.id === 2 ? { ...e, tags: { ...e.tags, 'addr:housenumber': '10-14' } } : e.id === 3 ? { ...e, tags: { ...e.tags, 'addr:housenumber': '12' } } : e)) });
  assert.equal(pickBuilding(both, LAT, LON, { number: '12' }).id, 'way/3');
});
test('a search that lands on a museum pin still knows the house number', async () => {
  const museum = [{ display_name: 'Example Museum, Example Road', name: 'Example Museum', lat: '51.5', lon: '-0.12', osm_type: 'node', osm_id: 7, address: { country_code: 'GB', road: 'Example Road' } }];
  const [hit] = await searchAddress('12B Example Road', { fetch: async () => ({ ok: true, json: async () => museum }) });
  assert.equal(hit.number, '12B');
  assert.equal(hit.osm, '', 'a pin is not a building');
  const [named] = await searchAddress('Example Museum', { fetch: async () => ({ ok: true, json: async () => [{ ...museum[0], name: '7 Example Road' }] }) });
  assert.equal(named.number, '7');
});

test('joins the outer ways of a multipolygon', () => {
  const a = [[0, 0], [0, 1], [1, 1]], b = [[0, 0], [1, 0], [1, 1]];
  const rings = joinRings([a, b]);
  assert.equal(rings.length, 1);
  assert.equal(rings[0].length, 5);
});

test('lines the house up with the plan and finds its party walls and its front', () => {
  const found = readOverpass(overpass), chosen = pickBuilding(found, LAT, LON);
  const st = studyBuilding(found, chosen, LAT, LON, { country: 'gb' });
  assert.ok(st.square, 'square cornered');
  assert.ok(close(st.place.rot, 17, 0.2), `turned ${st.place.rot}`);
  assert.ok(close(st.size[0], 5.4) && close(st.size[1], 13.8), `size ${st.size}`);
  // Both long sides are shared; the extension's own side is cut off from the shared part and is not.
  const sides = st.outline.map((p, i) => ({ p, q: st.outline[(i + 1) % st.outline.length], party: st.party[i] }));
  const left = sides.filter((s) => close(s.p[0], 0) && close(s.q[0], 0));
  assert.equal(left.length, 2, 'the left side is cut where the neighbour ends');
  assert.deepEqual(left.map((s) => s.party).sort(), [false, true]);
  assert.ok(sides.some((s) => close(s.p[0], 5.4) && close(s.q[0], 5.4) && s.party), 'right side shared');
  const front = sides[st.front];
  assert.ok(close(front.p[1], 0) && close(front.q[1], 0), 'the front faces Example Road');
});

test('makes floors, walls, openings, a terrace roof and the site', () => {
  const found = readOverpass(overpass), chosen = pickBuilding(found, LAT, LON);
  const st = studyBuilding(found, chosen, LAT, LON, { country: 'gb' });
  const home = homeFromStudy(st, { country: 'gb' });
  const plans = home.levels.filter((L) => !L.roof && !L.site);
  assert.equal(plans.length, 2);
  assert.deepEqual(plans.map((L) => L.floor), [0, 1]);
  for (const L of plans) {
    assert.equal(L.walls.length, st.outline.length);
    assert.ok(L.walls.every((w) => w.exterior && w.thickness === 0.3 && w.sides.l.finish === 'brick'));
    assert.equal(L.rooms.length, 1);
  }
  const ground = plans[0], doors = ground.walls.flatMap((w) => w.openings).filter((o) => o.type === 'door');
  assert.equal(doors.length, 1);
  assert.equal(plans[1].walls.flatMap((w) => w.openings).filter((o) => o.type === 'door').length, 0);
  // Party walls have no windows.
  st.party.forEach((shared, i) => { if (shared) assert.equal(ground.walls[i].openings.length, 0); });
  // Wall centre lines sit 15 cm inside the outline.
  const xs = ground.walls.map((w) => w.a[0]);
  assert.ok(close(Math.min(...xs), 0.15) && close(Math.max(...xs), 5.25));
  const roof = home.levels.find((L) => L.roof);
  assert.equal(roof.floor, 2);
  assert.equal(roof.roofs.length, 2);
  const main = roof.roofs.find((p) => close(p.w, 5.4) && close(p.d, 9.6));
  assert.ok(main, 'the main roof covers the front 9.6 m');
  assert.equal(main.turn, true, 'its ridge runs from one party wall to the other');
  assert.equal(main.type, 'gable');
  assert.equal(main.material, 'slate');
  const back = roof.roofs.find((p) => p !== main);
  assert.ok(!back.turn, 'the extension ridge runs front to back');
  const site = home.levels.find((L) => L.site);
  assert.equal(site.objects.filter((o) => o.kind === 'building').length, 3);
  assert.ok(site.rooms.some((r) => r.name === 'Street'));
  assert.ok(!JSON.stringify(home).includes('Example Road'), 'no street name in the home');
  assert.ok(!JSON.stringify(home).includes('51.5'), 'no coordinates in the home');
  assert.equal(home.sources[0].name, 'OpenStreetMap');
});

test('one floor only, and no extras', () => {
  const found = readOverpass(overpass), chosen = found.buildings.find((b) => b.id === 'way/4');
  const st = studyBuilding(found, chosen, LAT, LON);
  const home = homeFromStudy(st, { only: 1, openings: false, neighbours: false });
  const plans = home.levels.filter((L) => !L.roof && !L.site);
  assert.deepEqual(plans.map((L) => [L.floor, L.name]), [[1, 'Level 1']]);
  assert.ok(!home.levels.some((L) => L.roof), 'no roof over a middle floor');
  assert.equal(plans[0].walls.flatMap((w) => w.openings).length, 0);
  assert.equal(home.levels.find((L) => L.site).objects.length, 0);
});

test('reads what the tags say, and guesses the rest', () => {
  assert.deepEqual(pick(readTags({ building: 'house' }, 'gb')), { floors: 2, roof: 'gable', finish: 'brick', roofMaterial: 'slate' });
  assert.deepEqual(pick(readTags({ building: 'apartments' }, 'it')), { floors: 4, roof: 'flat', finish: 'render', roofMaterial: 'charcoal' });
  assert.deepEqual(pick(readTags({ building: 'yes', 'building:levels': '7', 'roof:shape': 'hipped', 'roof:material': 'roof_tiles', 'building:material': 'stone' })), { floors: 7, roof: 'hip', finish: 'stone', roofMaterial: 'tiles' });
  assert.equal(readTags({ building: 'yes', height: '9' }).floors, 3);
  assert.ok(readTags({ building: 'house', 'building:levels': '2', height: '11' }).ceiling <= 4);
});
const pick = (t) => ({ floors: t.floors, roof: t.roof, finish: t.finish, roofMaterial: t.roofMaterial });

test('geometry helpers', () => {
  const ring = cleanRing([[0, 0], [0, 4], [2, 4], [2, 4.05], [4, 4], [4, 0], [0, 0]]);
  assert.ok(ring.length === 4, 'drops the repeat and the near-straight corner');
  const sq = squareUp([[0, 0], [5, 0.2], [5, 3], [0.1, 3]]);
  assert.ok(sq && sq.every(([x, y], i) => { const [x2, y2] = sq[(i + 1) % sq.length]; return x === x2 || y === y2; }));
  assert.deepEqual(rectangles([[0, 0], [6, 0], [6, 4], [3, 4], [3, 8], [0, 8]]).length, 2);
  const inset = insetRing([[0, 0], [4, 0], [4, 3], [0, 3]], 0.15);
  assert.deepEqual(inset.map((p) => p.map((v) => +v.toFixed(2))), [[0.15, 0.15], [3.85, 0.15], [3.85, 2.85], [0.15, 2.85]]);
});

test('asks Nominatim once, and Overpass with a small radius', async () => {
  const calls = [];
  const fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('nominatim')) return { ok: true, json: async () => [{ display_name: 'Somewhere', lat: '51.5', lon: '-0.12', address: { country_code: 'GB', road: 'Example Road' } }] };
    return { ok: true, json: async () => overpass };
  };
  const hits = await searchAddress('10 Example Road', { fetch });
  assert.deepEqual(hits, [{ label: 'Somewhere', lat: 51.5, lon: -0.12, country: 'gb', road: 'Example Road', number: '10', osm: '' }]);
  assert.match(calls[0].url, /^https:\/\/nominatim\.openstreetmap\.org\/search\?q=10\+Example\+Road&format=jsonv2/);
  const found = await buildingsNear(51.5, -0.12, { fetch });
  assert.equal(found.buildings.length, 4);
  assert.equal(calls[1].init.method, 'POST');
  assert.match(decodeURIComponent(calls[1].init.body), /around:60,51\.500000,-0\.120000/);
  assert.match(overpassQuery(1, 2), /way\["highway"\]\["name"\]\(around:100,/);
  await assert.rejects(searchAddress('x', { fetch: async () => ({ ok: false, status: 503 }) }), /HTTP 503/);
});

test('an overloaded map server (200, a remark, nothing in it) is an error, not "no building here"', async () => {
  const fetch = async () => ({ ok: true, json: async () => ({ remark: 'runtime error: Query timed out', elements: [] }) });
  await assert.rejects(buildingsNear(51.5, -0.1, { fetch }), /busy/);
});
