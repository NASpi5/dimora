// What one button may do to a house, and whose copy of a home wins. Run without a browser: these few stand-ins are all
// the page the modules need.
import test from 'node:test';
import assert from 'node:assert/strict';

class Node {
  constructor(tag) { Object.assign(this, { tag, nodeType: 1, kids: [], on: {}, style: {}, dataset: {}, className: '' }); }
  append(...kids) { this.kids.push(...kids); }
  setAttribute() {}
  remove() {}
  addEventListener(name, fn) { this.on[name] = fn; }
  find(cls) { return this.className?.split?.(' ').includes(cls) ? this : this.kids.map((k) => k.find?.(cls)).find(Boolean); }
}
const page = new Node('div');
globalThis.document = { createElement: (tag) => new Node(tag), createTextNode: (text) => ({ nodeType: 3, text }), querySelector: () => null, getElementById: () => page };

const { app } = await import('../src/ui.js');
const { controlRow, controlTile } = await import('../src/controls.js');
const { scriptFor } = await import('../src/alerts.js');
const { stepText } = await import('../src/steps.js');
const { remote } = await import('../src/remote.js');

// ---------- one button for a group ----------
/** A house with these things, as { entity: [state, device class] }, all in one group. `pressed` presses the group's button and says what was sent. */
function group(things) {
  const calls = [], states = new Map(Object.entries(things).map(([entity_id, [state, device_class]]) => [entity_id, { entity_id, state, attributes: { device_class } }]));
  app.conn = { states, call: (domain, service, data, ids) => calls.push(`${domain}.${service} ${ids}`) };
  return { calls, control: { id: 'g', name: 'Hall', subs: Object.keys(things).map((entity) => ({ id: entity, entity })) } };
}
const pressed = (things) => { const { calls, control } = group(things); page.kids = []; controlRow(control).find('tog').on.click(); return calls; };

test('switching a group on leaves locks and possible doors closed, and says so', () => {
  assert.deepEqual(pressed({ 'light.hall': ['off'], 'lock.front': ['locked'], 'cover.garage': ['closed', 'garage'], 'cover.side': ['closed', 'gate'], 'cover.unnamed': ['closed'],
    'cover.blind': ['closed', 'blind'], 'scene.film': ['2026-01-01T20:00:00'] }), ['light.turn_on light.hall', 'cover.open_cover cover.blind', 'scene.turn_on scene.film']);
  assert.match(page.kids[0].kids[0].text, /stay closed/);
});

test('switching a group off closes and locks, and runs no scene', () => {
  assert.deepEqual(pressed({ 'light.hall': ['on'], 'lock.front': ['unlocked'], 'cover.garage': ['open', 'garage'], 'scene.film': ['2026-01-01T20:00:00'] }),
    ['light.turn_off light.hall', 'lock.lock lock.front', 'cover.close_cover cover.garage']);
  assert.equal(page.kids.length, 0);
});

test('a sensor or a person in a group does not count as something that is on', () => {
  assert.deepEqual(pressed({ 'light.hall': ['off'], 'binary_sensor.motion': ['on'], 'person.one': ['home'] }), ['light.turn_on light.hall']);
});

test('a tap on the tile of a group does what its button does', () => {
  const { calls, control } = group({ 'light.one': ['off'], 'light.two': ['on'] });
  const tile = controlTile(control);
  assert.ok(tile.className.split(' ').includes('on'));
  tile.on.pointerup();
  assert.deepEqual(calls, ['light.turn_off light.one,light.two']);
});

// ---------- what is written and said ----------
test('a step says what it does to a lock or a blind', () => {
  const words = (entity) => ['on', 'off', 'toggle'].map((action) => stepText({ type: 'do', entity, action }).split(' front')[0]);
  assert.deepEqual(words('lock.front'), ['Unlock', 'Lock', 'Switch']);
  assert.deepEqual(words('cover.front'), ['Open', 'Close', 'Switch']);
  assert.deepEqual(words('light.front'), ['Turn on', 'Turn off', 'Switch']);
});

test('heating switched off is written so that Home Assistant reads "off", not false', () => {
  assert.match(scriptFor([{ type: 'do', entity: 'climate.lounge', action: 'off' }]), /hvac_mode: "off"/);
});

// ---------- two devices and the add-on's shared folder ----------
const A = await import('../src/store.js?a'), B = await import('../src/store.js?b'); // each with its own library
const home = (id, updatedAt) => ({ id, name: id, levels: [{ id: 'l' }], pages: [], updatedAt });

/** The add-on, and time that passes when told to. `refuse(method, file)` makes it fail. */
function household(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'warn', () => {});
  const files = new Map(), hh = { files, writes: [], refuse: () => false, at: (id) => files.has(`${id}.json`) && JSON.parse(files.get(`${id}.json`).text).updatedAt };
  let clock = 0;
  remote.base = 'http://addon.test/';
  globalThis.fetch = async (url, { method = 'GET', body } = {}) => {
    const file = new URL(url).pathname.split('/').at(-1);
    if (hh.refuse(method, file)) throw new TypeError('no answer');
    if (url.endsWith('list/homes')) return Response.json({ files: [...files].map(([name, f]) => ({ name, modified: f.modified })) });
    if (method === 'PUT') { hh.writes.push(file); files.set(file, { text: await body.text(), modified: ++clock }); return Response.json({ ok: true }); }
    return files.has(file) ? new Response(files.get(file).text) : Response.json({ error: 'Not found.' }, { status: 404 });
  };
  hh.put = (file, value) => files.set(file, { text: JSON.stringify(value), modified: ++clock });
  hh.wait = async (ms) => { t.mock.timers.tick(ms); for (let i = 0; i < 40; i++) await new Promise(setImmediate); };
  hh.save = async (device) => { device.saveLibrary(); await hh.wait(300); await hh.wait(800); };
  hh.sync = async (device) => { await device.syncHousehold(); await hh.wait(800); };
  return hh;
}

test('a save that could not be sent does not replace a newer one made elsewhere meanwhile', async (t) => {
  const hh = household(t);
  hh.put('h1.json', home('h1', 50));
  A.lib.homes = [home('h1', 100)]; B.lib.homes = [home('h1', 200)];
  hh.refuse = () => true;
  await hh.save(A);
  hh.refuse = () => false;
  await hh.save(B);
  hh.refuse = (method, file) => method === 'GET' && file === 'h1.json'; // the look fails, a write would get through
  await hh.wait(30000); await hh.wait(800);
  assert.equal(hh.at('h1'), 200);
  hh.refuse = () => false;
  await hh.wait(30000); await hh.wait(800); await hh.sync(A);
  assert.deepEqual([hh.at('h1'), A.lib.homes[0].updatedAt], [200, 200]);
});

test('a save that could not be sent is sent later', async (t) => {
  const hh = household(t);
  hh.put('h2.json', home('h2', 50));
  A.lib.homes = [home('h2', 100)];
  hh.refuse = () => true;
  await hh.save(A);
  hh.refuse = () => false;
  await hh.wait(30000); await hh.wait(800);
  assert.equal(hh.at('h2'), 100);
});

test('an older copy that got into the folder is replaced by the newer one', async (t) => {
  const hh = household(t);
  A.lib.homes = [home('h3', 100)];
  await hh.save(A);
  assert.equal(hh.at('h3'), 100); // a new home: there was no file yet
  hh.put('h3.json', home('h3', 70));
  await hh.sync(A);
  assert.equal(hh.at('h3'), 100);
});

test('opening the app writes nothing when nothing changed', async (t) => {
  const hh = household(t);
  hh.put('h4.json', home('h4', 100));
  A.lib.homes = [home('h4', 100)];
  await hh.sync(A);
  assert.deepEqual(hh.writes, []);
});

test('homes deleted on two devices all stay deleted', async (t) => {
  const hh = household(t);
  hh.put('_deleted.json', { old: 10, z: 200 }); // z has just been deleted on another device
  A.lib.homes = [home('h5', 100), home('z', 100)]; A.lib.deleted = { old: 10, y: 20 };
  await hh.save(A);
  assert.deepEqual(JSON.parse(hh.files.get('_deleted.json').text), { old: 10, z: 200, y: 20 });
  await hh.sync(A);
  assert.deepEqual(A.lib.homes.map((x) => x.id), ['h5']);
});
