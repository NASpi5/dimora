// Measured heights (src/lidar.js) on a made-up terrace with made-up LiDAR grids (no real place or data).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readGrid, fetchLidar, measureHeights, inCoverage, gridUrl, LIDAR, metresPerDegree } from '../src/lidar.js';
import { readOverpass, pickBuilding, studyBuilding, withHeights, homeFromStudy } from '../src/osm.js';
import { gridText } from './fixtures/lidar-grid.mjs';

const LAT = 51.5, LON = -0.12, TURN = (23 * Math.PI) / 180;
const [kx, ky] = metresPerDegree(LAT);
// The made-up street's metres (x along the fronts, y back from them), turned 23°, and back again.
const geo = ([x, y]) => {
  const u = x - 7.5, v = y - 4.5;
  const e = u * Math.cos(TURN) - v * Math.sin(TURN), s = u * Math.sin(TURN) + v * Math.cos(TURN);
  return { lat: LAT - s / ky, lon: LON + e / kx };
};
const plan = ({ lat, lon }) => {
  const e = (lon - LON) * kx, s = (LAT - lat) * ky;
  return [e * Math.cos(TURN) + s * Math.sin(TURN) + 7.5, -e * Math.sin(TURN) + s * Math.cos(TURN) + 4.5];
};
const way = (id, pts, tags) => ({ type: 'way', id, tags, geometry: pts.map(geo) });
const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const GROUND = 31.4;

// Three terraced houses 5 m wide and 9 m deep; the middle one (tagged with nothing but `terrace`) has a
// 3 x 5 m back extension. Their roofs run along the street: eaves 5.8 m, ridge 8.8 m.
const terrace = {
  elements: [
    way(1, box(0, 0, 5, 9), { building: 'terrace' }),
    way(2, [[5, 0], [10, 0], [10, 9], [8, 9], [8, 14], [5, 14], [5, 0]], { building: 'terrace' }),
    way(3, box(10, 0, 15, 9), { building: 'terrace' }),
    way(9, [[-20, -6], [35, -6]], { highway: 'residential', name: 'Example Road' }),
  ],
};
const terraceHeight = ([x, y]) => {
  if (x > 0 && x < 15 && y > 0 && y < 9) return GROUND + 8.8 - (3 * Math.abs(y - 4.5)) / 4.5;
  if (x > 5 && x < 8 && y >= 9 && y < 14) return GROUND + 3.1;
  return GROUND + 0.05;
};
const grids = (height, nodata) => ({ surface: readGrid(gridText({ plan, geo, height, nodata })), ground: readGrid(gridText({ plan, geo, height: () => GROUND, nodata })) });
const study = (found, id) => {
  const f = readOverpass(found), b = f.buildings.find((x) => x.id === id) || pickBuilding(f, LAT, LON);
  return { b, st: studyBuilding(f, b, LAT, LON, { country: 'gb', road: 'Example Road' }) };
};

test('reads the plain-text grid, its gaps and an error answer', () => {
  const g = readGrid(gridText({ plan, geo, height: ([x]) => (x > 0 ? 12 : 10), nodata: ([, y]) => y > 25 }));
  assert.ok(g.cells.length > 1000);
  const a = geo([3, 3]), b = geo([-3, 3]), gap = geo([3, 28]);
  assert.equal(g.at(a.lat, a.lon), 12);
  assert.equal(g.at(b.lat, b.lon), 10);
  assert.equal(g.at(gap.lat, gap.lon), null);
  assert.equal(readGrid('<?xml version="1.0"?><ows:ExceptionReport>no coverage</ows:ExceptionReport>'), null);
  assert.equal(readGrid(gridText({ plan, geo, height: () => 0, nodata: () => true })), null);
});

test('measures the terrace: floors, storey height, a gable roof and its pitch, and the lower extension', () => {
  const { st } = study(terrace, 'way/2');
  const m = measureHeights(grids(terraceHeight), st.outline, st.toPlan);
  assert.ok(Math.abs(m.eaves - 5.8) < 0.5 && Math.abs(m.ridge - 8.8) < 0.4, JSON.stringify(m));
  assert.equal(m.flat, false); assert.equal(m.hipped, false);
  assert.ok(m.lower && Math.abs(m.lower.height - 3.1) < 0.3, 'the extension is reported');
  const s2 = withHeights(st, m), info = s2.info;
  assert.equal(info.floors, 2); assert.equal(info.roof, 'gable');
  assert.ok(info.ceiling >= 2.4 && info.ceiling <= 3.1, `ceiling ${info.ceiling}`);
  assert.deepEqual(Object.keys(s2.measured).sort(), ['ceiling', 'floors', 'pitch', 'roof']);
  const home = homeFromStudy(s2, { name: 'Test', country: 'gb' });
  const roof = home.levels.find((L) => L.roof)?.roofs[0];
  assert.equal(roof.type, 'gable');
  assert.ok(roof.pitch >= 25 && roof.pitch <= 45, `pitch ${roof.pitch}`);
  assert.deepEqual(home.sources.map((x) => x.name), ['OpenStreetMap', 'Environment Agency LiDAR']);
  assert.equal(home.levels.filter((L) => !L.roof && L.kind !== 'site' && L.walls?.length).length, 2);
});

test('what the map says wins over a measurement; the rest is measured', () => {
  const tagged = { elements: terrace.elements.map((e) => (e.id === 2 ? { ...e, tags: { building: 'terrace', 'building:levels': '3', 'roof:shape': 'hipped' } } : e)) };
  const { st } = study(tagged, 'way/2');
  const s2 = withHeights(st, measureHeights(grids(terraceHeight), st.outline, st.toPlan));
  assert.equal(s2.info.floors, 3); assert.equal(s2.info.roof, 'hip');
  // 3 floors do not fit under walls 5.8 m high: the storey height is the lowest allowed, not a measurement
  assert.equal(s2.info.ceiling, 2.3);
  assert.deepEqual(Object.keys(s2.measured), ['pitch']);
});

test('a degree in metres at London\'s latitude', () => {
  const [east, north] = metresPerDegree(51.5);
  assert.ok(Math.abs(north - 111258) < 5, String(north));
  assert.ok(Math.abs(east - 69440) < 5, String(east));
});

test('a detached hipped house and a flat-roofed block', () => {
  const hip = { elements: [way(5, box(0, 0, 12, 8), { building: 'house' })] };
  const hipHeight = ([x, y]) => (x > 0 && x < 12 && y > 0 && y < 8 ? GROUND + Math.min(8, 5.5 + 2.5 * Math.min(1, (4 - Math.abs(y - 4)) / 4, (6 - Math.abs(x - 6)) / 4)) : GROUND);
  const a = study(hip, 'way/5'), ma = measureHeights(grids(hipHeight), a.st.outline, a.st.toPlan);
  const ha = withHeights(a.st, ma);
  assert.equal(ha.info.roof, 'hip'); assert.equal(ha.info.floors, 2);
  const flat = { elements: [way(6, box(0, 0, 20, 15), { building: 'apartments' })] };
  const b = study(flat, 'way/6'), mb = measureHeights(grids(([x, y]) => (x > 0 && x < 20 && y > 0 && y < 15 ? GROUND + 12.2 : GROUND)), b.st.outline, b.st.toPlan);
  const hb = withHeights(b.st, mb);
  assert.equal(hb.info.roof, 'flat'); assert.equal(hb.info.floors, 4);
  // A different number of floors shares the measured walls between them.
  const five = homeFromStudy(hb, { floors: 5 }), four = homeFromStudy(hb, {});
  assert.ok(five.levels[0].ceilingHeight < four.levels[0].ceilingHeight);
});

test('a flat roof with plant rooms on it: the walls are measured, the roof is not', () => {
  const blk = { elements: [way(7, box(0, 0, 24, 16), { building: 'office' })] };
  const plant = ([x, y]) => (x > 3 && x < 9 && y > 2 && y < 7 ? 4.5 : x > 15 && x < 22 && y > 9 && y < 14 ? 2.8 : 0);
  const { st } = study(blk, 'way/7');
  const m = measureHeights(grids(([x, y]) => (x > 0 && x < 24 && y > 0 && y < 16 ? GROUND + 12 + plant([x, y]) : GROUND)), st.outline, st.toPlan);
  assert.equal(m.roofClear, false, JSON.stringify(m));
  assert.ok(Math.abs(m.eaves - 12) < 0.3);
  const s2 = withHeights(st, m);
  assert.deepEqual(Object.keys(s2.measured).sort(), ['ceiling', 'floors']);
  assert.equal(s2.info.roof, st.info.roof, 'the roof stays the guess');
});

test('nothing measured: the study is unchanged and the home has one source', () => {
  const { st } = study(terrace, 'way/2');
  assert.equal(withHeights(st, null), st);
  assert.equal(measureHeights(null, st.outline, st.toPlan), null);
  assert.equal(measureHeights(grids(() => GROUND), st.outline, st.toPlan), null, 'a flat field is not a building');
  assert.deepEqual(homeFromStudy(st, {}).sources.map((x) => x.name), ['OpenStreetMap']);
});

test('no coordinates or map ids are kept in the home', () => {
  const { st } = study(terrace, 'way/2');
  const json = JSON.stringify(homeFromStudy(withHeights(st, measureHeights(grids(terraceHeight), st.outline, st.toPlan)), {}));
  assert.ok(!/51\.49|51\.50|-0\.12|way\/|"lat"|"lon"|toPlan|"heights"|readings/.test(json), 'no position, map id or measurement record');
});

test('asks only for the box around the building, in England, and gives up quietly', async () => {
  const ring = [[51.5, -0.12], [51.5001, -0.12], [51.5001, -0.1198], [51.5, -0.1198]];
  const asked = [];
  const ok = async (url) => { asked.push(url); return { ok: true, text: async () => gridText({ plan, geo, height: terraceHeight }) }; };
  const got = await fetchLidar(ring, { fetch: ok });
  assert.ok(got.surface && got.ground);
  assert.equal(asked.length, 2);
  assert.ok(asked.every((u) => u.startsWith(LIDAR.server) && /subset=Lat\(51\.49997\d+,51\.50012\d+\)/.test(u)), asked[0]);
  assert.ok(asked.every((u) => !/Example|Road|address|q=/i.test(u)));
  assert.equal(gridUrl(LIDAR.ground, { s: 1, n: 2, w: 3, e: 4 }).includes(LIDAR.ground[1]), true);

  let called = 0;
  const count = async () => { called++; throw new Error('should not be asked'); };
  assert.equal(await fetchLidar([[48.85, 2.35], [48.851, 2.351]], { fetch: count }), null, 'Paris: not asked');
  assert.equal(called, 0);
  assert.equal(inCoverage(51.5, -0.12), true); assert.equal(inCoverage(40.4, -3.7), false);
  assert.equal(await fetchLidar(ring, { fetch: async () => { throw new TypeError('offline'); } }), null);
  assert.equal(await fetchLidar(ring, { fetch: async () => ({ ok: false, status: 503, text: async () => '' }) }), null);
  assert.equal(await fetchLidar(ring, { fetch: async () => ({ ok: true, text: async () => '<ows:ExceptionReport/>' }) }), null);
  const slow = (url, { signal }) => new Promise((_, no) => signal.addEventListener('abort', () => no(new Error('aborted'))));
  assert.equal(await fetchLidar(ring, { fetch: slow, timeout: 50 }), null, 'a slow service is given up on');
});
