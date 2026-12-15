// What one button may do to a house, and whose copy of a home wins. Run without a browser: these few stand-ins are all
// the page the modules need.
import test from 'node:test';
import assert from 'node:assert/strict';

class Node {
  constructor(tag) { Object.assign(this, { tag, nodeType: 1, kids: [], on: {}, style: {}, dataset: {}, className: '' }); }
  append(...kids) { this.kids.push(...kids); }
  setAttribute() {}
  addEventListener(name, fn) { this.on[name] = fn; }
  find(cls) { return this.className?.split?.(' ').includes(cls) ? this : this.kids.map((k) => k.find?.(cls)).find(Boolean); }
}
globalThis.document = { createElement: (tag) => new Node(tag), createTextNode: (text) => ({ nodeType: 3, text }) };

const { app } = await import('../src/ui.js');
const { controlRow } = await import('../src/controls.js');
const { scriptFor } = await import('../src/alerts.js');
const { stepText } = await import('../src/steps.js');
const { remote } = await import('../src/remote.js');
const { lib, saveLibrary } = await import('../src/store.js');

test('one button for a group never opens a door, and never runs a scene to switch off', () => {
  const calls = [], states = new Map();
  const set = (entity_id, state, attributes = {}) => states.set(entity_id, { entity_id, state, attributes });
  app.conn = { states, call: (domain, service, data, ids) => calls.push(`${domain}.${service} ${ids}`) };
  const hall = { id: 'g', name: 'Hall', subs: ['light.hall', 'lock.front', 'cover.garage', 'cover.blind', 'scene.film'].map((entity) => ({ id: entity, entity })) };
  const press = (light, lock, garage, blind) => {
    calls.length = 0;
    set('light.hall', light); set('lock.front', lock); set('cover.garage', garage, { device_class: 'garage' }); set('cover.blind', blind); set('scene.film', '2026-01-01T20:00:00');
    controlRow(hall).find('tog').on.click();
    return calls;
  };
  assert.deepEqual(press('off', 'locked', 'closed', 'closed'), ['light.turn_on light.hall', 'cover.open_cover cover.blind', 'scene.turn_on scene.film']);
  assert.deepEqual(press('on', 'unlocked', 'open', 'open'), ['light.turn_off light.hall', 'lock.lock lock.front', 'cover.close_cover cover.garage,cover.blind']);
});

test('a step says what it does to a lock or a blind', () => {
  const words = (entity) => ['on', 'off', 'toggle'].map((action) => stepText({ type: 'do', entity, action }).split(' front')[0]);
  assert.deepEqual(words('lock.front'), ['Unlock', 'Lock', 'Switch']);
  assert.deepEqual(words('cover.front'), ['Open', 'Close', 'Switch']);
  assert.deepEqual(words('light.front'), ['Turn on', 'Turn off', 'Switch']);
});

test('heating switched off is written so that Home Assistant reads "off", not false', () => {
  assert.match(scriptFor([{ type: 'do', entity: 'climate.lounge', action: 'off' }]), /hvac_mode: "off"/);
});

test('a save tried again does not replace a newer one made elsewhere meanwhile', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  t.mock.method(console, 'warn', () => {});
  const later = async (ms) => { t.mock.timers.tick(ms); for (let i = 0; i < 20; i++) await new Promise(setImmediate); };
  for (const [there, written] of [[200, 0], [50, 1]]) { // when the add-on is back, its copy is newer, or older
    const home = { id: `h${there}`, name: 'Home', levels: [], updatedAt: 100 };
    let reachable = false, puts = 0;
    remote.base = 'http://addon.test/';
    globalThis.fetch = async (url, { method } = {}) => {
      if (!reachable) throw new TypeError('no answer');
      if (method === 'PUT') { puts++; return Response.json({}); }
      return Response.json({ ...home, updatedAt: there });
    };
    lib.homes = [home];
    saveLibrary();
    await later(300); await later(800);
    reachable = true;
    await later(30000); await later(800);
    saveLibrary(); // another save, with this home unchanged
    await later(300); await later(800);
    assert.equal(puts, written, `the shared copy is from ${there}, ours from 100`);
  }
});
