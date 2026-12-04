// The London terrace example: made up, complete and self-consistent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTerrace } from '../src/terrace.js';
import { area2 } from '../src/osm.js';

test('the London terrace is a whole, made-up home', () => {
  const home = buildTerrace();
  assert.equal(home.schema, 'nidorama.home/1');
  assert.equal(home.sample, true);
  const ids = [];
  JSON.stringify(home, (k, v) => { if (k === 'id') ids.push(v); return v; });
  assert.equal(new Set(ids).size, ids.length, 'every id is unique');
  const entities = [];
  JSON.stringify(home, (k, v) => { if (typeof v === 'string' && /^[a-z_]+\.[a-z0-9_]+$/.test(v) && /^(entity|mainLight|cover|climate|temperature|heating)$/.test(k)) entities.push(v); return v; });
  assert.ok(entities.length > 10 && entities.every((e) => /\.sample_/.test(e)), 'only pretend devices');
  const [ground, first, roof, site] = home.levels;
  assert.deepEqual([ground.floor, first.floor, roof.floor], [0, 1, 2]);
  assert.ok(roof.roof && roof.roofs.length === 2 && roof.roofs[0].turn, 'the main ridge runs from party wall to party wall');
  assert.ok(site.site && site.objects.filter((o) => o.kind === 'building').length === 4);
  for (const L of [ground, first]) for (const r of L.rooms) assert.ok(area2(r.polygon) > 0, `${r.name} runs clockwise`);
  assert.equal(first.voids.length, 1, 'a stairwell upstairs');
  const stairs = ground.objects.find((o) => o.kind === 'stairs');
  assert.ok(Math.abs(stairs.bounds.max[2] - 3.1) < 1e-6, 'the stairs reach the landing');
});
