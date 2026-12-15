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
const { DemoConnection } = await import('../src/ha.js');
const { HomeyConnection } = await import('../src/homey.js');
const { syncMyModels, keepModel, forgetModel, myModels } = await import('../src/mymodels.js');
const { device } = await import('../src/store.js');

// ---------- one button for a group ----------
/** A house with these things, as { entity: [state, device class] }, all in one group. `pressed` presses the group's button and says what was sent. */
function group(things) {
  const calls = [], states = new Map(Object.entries(things).map(([entity_id, [state, device_class]]) => [entity_id, { entity_id, state, attributes: { device_class } }]));
  app.conn = { states, call: (domain, service, data, ids) => calls.push(`${domain}.${service} ${ids}`) };
  return { calls, control: { id: 'g', name: 'Hall', subs: Object.keys(things).map((entity) => ({ id: entity, entity })) } };
}
const pressed = (things) => { const { calls, control } = group(things); page.kids = []; controlRow(control).find('tog').on.click(); return calls; };
const lit = (el) => el.className.split(' ').includes('on');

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

test('the blinds of a Homey and of the demo open with their group, a possible door does not', () => {
  const homey = ['blinds', 'curtain', 'sunshade', 'windowcoverings', 'other'].map((kind) =>
    HomeyConnection.prototype._entity({ id: kind, class: kind, capabilities: ['windowcoverings_set'], capabilitiesObj: { windowcoverings_set: { value: 0 } } }));
  const demo = new DemoConnection(['cover.lounge_blind', 'cover.garage']).states.values();
  assert.deepEqual(pressed(Object.fromEntries([...homey, ...demo].map((s) => [s.entity_id, [s.state, s.attributes.device_class]]))),
    ['cover.open_cover homey:cover.blinds,homey:cover.curtain,homey:cover.sunshade,homey:cover.windowcoverings,cover.lounge_blind']);
});

test('a sensor or a person in a group does not count as something that is on', () => {
  assert.deepEqual(pressed({ 'light.hall': ['off'], 'binary_sensor.motion': ['on'], 'person.one': ['home'], 'device_tracker.phone': ['home'] }), ['light.turn_on light.hall']);
});

test('a tap on the tile of a group does what its button does', () => {
  const { calls, control } = group({ 'light.one': ['off'], 'light.two': ['on'] });
  const tile = controlTile(control);
  assert.ok(lit(tile) && lit(controlRow(control).find('tog')));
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
const home = (id, updatedAt) => ({ schema: 'nidorama.home/1', id, name: id, levels: [{ id: 'l' }], pages: [], updatedAt });

/** The add-on, and time that passes when told to. `refuse(method, file)` makes it fail: true for no answer, or the status it answers. */
function household(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'warn', () => {});
  const files = new Map(), hh = { files, writes: [], refuse: () => false, at: (id) => files.has(`${id}.json`) && JSON.parse(files.get(`${id}.json`).text).updatedAt };
  let clock = 0;
  A.lib.deleted = {}; B.lib.deleted = {};
  remote.base = 'http://addon.test/';
  globalThis.fetch = async (url, { method = 'GET', body } = {}) => {
    const file = new URL(url).pathname.replace(/^\/(assets\/(homes\/)?)?/, ''), no = hh.refuse(method, file);
    if (no === true) throw new TypeError('no answer');
    if (no) return Response.json({ error: 'Refused.' }, { status: no });
    if (file === 'whoami') return Response.json({ id: 'someone' });
    if (url.endsWith('list/homes')) return Response.json({ files: [...files].map(([name, f]) => ({ name, modified: f.modified })) });
    if (method === 'PUT') { hh.writes.push(file); files.set(file, { text: await body.text(), modified: ++clock }); return Response.json({ ok: true }); }
    if (!files.has(file)) return Response.json({ error: 'Not found.' }, { status: 404 });
    const { text } = files.get(file); // a damaged file fails as in Safari, whose error is not JavaScript's own SyntaxError
    return Object.assign(new Response(text), { json: async () => { try { return JSON.parse(text); } catch { throw new DOMException('', 'SyntaxError'); } } });
  };
  hh.read = (file) => JSON.parse(files.get(file).text);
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

for (const no of [true, 401, 500]) test(`nothing is written over a file that could not be read (${no === true ? 'no answer' : no}), and it is tried again`, async (t) => {
  const hh = household(t), id = `h2-${no}`;
  hh.put(`${id}.json`, home(id, 50)); hh.put('_deleted.json', { y: 10 });
  A.lib.homes = [home(id, 100)]; A.lib.deleted = { z: 20 };
  for (const [file, before, after] of [['_deleted.json', { y: 10 }, { y: 10, z: 20 }], [`${id}.json`, home(id, 100), home(id, 200)]]) {
    hh.refuse = (method, f) => method === 'GET' && f === file && no;
    await hh.save(A);
    assert.deepEqual(hh.read(file), before);
    hh.refuse = () => false;
    await hh.wait(30000); await hh.wait(800);
    assert.deepEqual(hh.read(file), after);
    A.lib.homes = [home(id, 200)];
  }
});

test('a damaged file is replaced by the next save', async (t) => {
  const hh = household(t);
  hh.files.set('h6.json', { text: '{"id":"h6","lev', modified: 1 });
  A.lib.homes = [home('h6', 100)];
  await hh.save(A);
  assert.equal(hh.at('h6'), 100);
});

test('what is saved, undone, deleted or imported counts as newer, even if the clock of this device is behind', async (t) => {
  const hh = household(t), ahead = Date.now() + 3600e3, both = async () => { await hh.wait(300); await hh.wait(800); await hh.sync(B); return B.lib.homes.map((x) => x.name); };
  hh.put('h7.json', home('h7', ahead));
  A.lib.homes = [home('h7', ahead)]; B.lib.homes = [home('h7', ahead)];
  A.mutate(A.lib.homes[0], (x) => { x.name = 'renamed'; });
  assert.deepEqual(await both(), ['renamed']);
  A.undo(A.lib.homes[0]);
  assert.deepEqual(await both(), ['h7']);
  A.deleteHome('h7');
  assert.deepEqual(await both(), []);
  await A.importHome(JSON.stringify(home('h7', 1)));
  assert.deepEqual(await both(), ['h7']);
  await A.importHome(JSON.stringify({ ...home('h7', 1), name: 'restored' }));
  assert.deepEqual(await both(), ['restored']);
});

test('a home that arrives from Home Assistant while the folder is read is there once', async (t) => {
  const hh = household(t);
  hh.put('h8.json', home('h8', 100));
  A.lib.homes = [];
  hh.refuse = (method, file) => { if (file === 'h8.json') A.lib.homes = [home('h8', 100)]; };
  await hh.sync(A);
  assert.equal(A.lib.homes.length, 1);
});

test('a home that was stored twice is one again after a start: the newer, with the private dashboards of both', async () => {
  const twice = [['older', 100, 'mine'], ['newer', 200, 'also mine']].map(([name, updatedAt, own]) =>
    ({ ...home('h9', updatedAt), name, pages: [{ id: 'kitchen' }, { id: 'in both', private: true }, { id: own, private: true }], levels: [{ id: 'l' }, { id: `${own} too`, private: true }] }));
  for (const homes of [twice, twice.toReversed()]) {
    globalThis.localStorage = { getItem: () => JSON.stringify({ homes: [...homes, home('h10', 100)] }) };
    await A.initStore();
    assert.deepEqual(A.lib.homes.map((x) => [x.name, ...[...x.pages, ...x.levels].map((d) => d.id)]), [['newer', 'kitchen', 'in both', 'also mine', 'mine', 'l', 'also mine too', 'mine too'], ['h10', 'l']]);
  }
  delete globalThis.localStorage;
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
  hh.put('h4.json', home('h4', 100)); hh.put('_deleted.json', { old: 10 });
  A.lib.homes = [home('h4', 100)]; A.lib.deleted = { old: 10 };
  await hh.sync(A);
  assert.deepEqual(hh.writes, []);
});

test('homes deleted on two devices all stay deleted', async (t) => {
  const hh = household(t);
  hh.put('_deleted.json', { y: 10, z: 200 }); // z has just been deleted on another device
  A.lib.homes = [home('h5', 100), home('z', 100)]; A.lib.deleted = { y: 20 };
  B.lib.homes = [home('z', 100)];
  await hh.save(A);
  for (const device of [A, B]) {
    await hh.sync(device);
    assert.deepEqual(device.lib.homes.map((x) => x.id), ['h5']);
    assert.deepEqual(device.lib.deleted, { y: 20, z: 200 });
  }
  assert.deepEqual(hh.read('_deleted.json'), { y: 20, z: 200 });
});

const MINE = 'mymodels/someone/models.json';
const model = (id, name = id) => ({ id, name, parts: [{ shape: 'box', min: [0, 0, 0], max: [1, 1, 1], color: '#aabbcc' }] });
const names = (models) => models.map((m) => m.name).sort();

test('models kept on other devices stay when the first look at them fails', async (t) => {
  const hh = household(t);
  device.models = []; device.modelsGone = {};
  hh.put(MINE, { models: [{ ...model('lamp'), updated: 5 }], gone: {} });
  hh.refuse = (method, file) => method === 'GET' && file === MINE;
  await syncMyModels({});
  keepModel(model('chair')); await hh.wait(800);
  assert.deepEqual(names(hh.read(MINE).models), ['lamp']);
  hh.refuse = () => false;
  await hh.wait(30000); await hh.wait(800);
  assert.deepEqual(names(hh.read(MINE).models), ['chair', 'lamp']);
});

test('models go to the file of the person who is signed in, also while it is asked again who that is', async (t) => {
  const hh = household(t);
  await syncMyModels({});
  const again = syncMyModels({});
  await hh.wait(800); await again; await hh.wait(800);
  assert.deepEqual([...hh.files.keys()], [MINE]);
});

test('a model that is kept again, changed or deleted counts as newer, even if the clock of this device is behind', async (t) => {
  const hh = household(t), ahead = Date.now() + 3600e3, opened = async () => { await syncMyModels({}); await hh.wait(800); return names(myModels()); }; // the file is still as it was when it is read
  device.models = []; device.modelsGone = { lamp: 5 };
  hh.put(MINE, { models: [{ ...model('lamp'), updated: ahead }], gone: { lamp: 5 } });
  assert.deepEqual(await opened(), ['lamp']);
  keepModel(model('lamp', 'new lamp'));
  assert.deepEqual(await opened(), ['new lamp']);
  forgetModel('lamp');
  assert.deepEqual(await opened(), []);
  keepModel(model('lamp', 'kept again'));
  assert.deepEqual(await opened(), ['kept again']);
});
