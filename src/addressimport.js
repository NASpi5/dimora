// "Start from an address" (Dimora): the screens around src/osm.js. The person types an address and presses
// Find my home; nothing is sent before that, and the note above the button says what is sent and where.
import { h, nodes, icon, modal, seg, len } from './ui.js';
import { searchAddress, buildingsNear, pickBuilding, studyBuilding, withHeights, homeFromStudy, projector, cleanRing, CREDIT } from './osm.js';
import { fetchLidar, measureHeights, inCoverage, LIDAR_CREDIT } from './lidar.js';

const ROOFS = [['gable', 'Gable'], ['hip', 'Hip'], ['skillion', 'Lean-to'], ['flat', 'Flat']];
const offline = (e) => (e instanceof TypeError ? 'OpenStreetMap could not be reached. Check the internet connection and try again.'
  : e.name === 'TimeoutError' ? 'OpenStreetMap took too long to answer. Try again in a minute.' : e.message || String(e));

/** Open the importer. `onHome(home)` gets the finished home; `onDraw()` is for drawing one by hand instead. */
export function openAddressImport({ onHome, onDraw }) {
  const s = { step: 'ask', query: '', note: '', places: [], place: null, found: null, chosen: null, study: null, opts: null, heights: new Map() };
  const box = h('div', { class: 'menu addr' });
  const close = modal(box);
  const head = (title) => h('div', { class: 'panel-head' }, h('h2', {}, title), h('button', { class: 'round small', 'aria-label': 'Close', onclick: () => close() }, icon('close')));
  const credit = () => h('p', { class: 'hint addr-credit' }, 'Map data ', h('a', { href: CREDIT.url, target: '_blank', rel: 'noopener' }, CREDIT.text), ', under the Open Database Licence. Heights in England ',
    LIDAR_CREDIT.text, ', under the ', h('a', { href: LIDAR_CREDIT.url, target: '_blank', rel: 'noopener' }, LIDAR_CREDIT.licence), '.');

  async function lookUp() {
    const q = s.query.trim();
    if (q.length < 4) { s.note = 'Type the address: the house number, the street and the town or postcode.'; return draw(); }
    s.step = 'busy'; s.note = 'Looking up the address…'; draw();
    try {
      s.places = await searchAddress(q, { lang: navigator.language || '' });
      if (!s.places.length) { s.step = 'ask'; s.note = 'Nothing was found for that address. Add the town or the postcode, and try again.'; return draw(); }
      if (s.places.length === 1) return choosePlace(s.places[0]);
      s.step = 'places'; s.note = ''; draw();
    } catch (e) { s.step = 'ask'; s.note = offline(e); draw(); }
  }
  async function choosePlace(place) {
    s.place = place; s.step = 'busy'; s.note = 'Fetching the buildings around it…'; draw();
    try {
      s.found = await buildingsNear(place.lat, place.lon);
      const b = pickBuilding(s.found, place.lat, place.lon, place);
      if (!b) { s.step = 'none'; s.note = ''; return draw(); }
      await chooseBuilding(b);
    } catch (e) { s.step = 'ask'; s.note = offline(e); draw(); }
  }
  async function chooseBuilding(b) {
    s.chosen = b;
    const study = studyBuilding(s.found, b, s.place.lat, s.place.lon, { country: s.place.country, road: s.place.road });
    // In England, measure the building (once per building). Any failure just leaves the map's figures and guesses.
    if (!s.heights.has(b.id) && inCoverage(s.place.lat, s.place.lon)) {
      s.step = 'busy'; s.note = 'Measuring its height…'; draw();
      const grids = await fetchLidar(b.ring);
      let m = null;
      try { m = measureHeights(grids, study.outline, study.toPlan); } catch { m = null; }
      s.heights.set(b.id, m);
      if (s.chosen !== b) return; // another building was chosen meanwhile
    }
    s.study = withHeights(study, s.heights.get(b.id));
    const info = s.study.info;
    s.opts = { name: s.opts?.name || 'My home', floors: info.floors, only: null, roof: info.roof, openings: true, neighbours: true };
    s.step = 'building'; s.note = ''; draw();
  }
  function make() {
    const home = homeFromStudy(s.study, { ...s.opts, country: s.place.country });
    close();
    onHome(home);
  }

  /** The buildings around the place, seen from above; tap one to choose it. */
  function map() {
    const P = projector(s.place.lat, s.place.lon), shapes = s.found.buildings.map((b) => ({ b, ring: cleanRing(b.ring.map(P)) })).filter((x) => x.ring.length >= 3);
    const me = shapes.find((x) => x.b === s.chosen), pts = me.ring;
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length, R = 26;
    const path = (ring) => `M${ring.map((p) => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`).join('L')}Z`;
    const streets = s.study.streets.map((st) => `<path class="st" d="M${st.site.map((p) => `${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('L')}"/>`).join('');
    const shared = s.study.outline.map((p, i) => (s.study.party[i] ? [p, s.study.outline[(i + 1) % s.study.outline.length]] : null)).filter(Boolean)
      .map(([a, b]) => { const toSite = (q) => { const r = s.study.angle, x = q[0] * Math.cos(r) - q[1] * Math.sin(r), y = q[0] * Math.sin(r) + q[1] * Math.cos(r); return [x + s.study.place.x, y + s.study.place.y]; }; const [p, q] = [toSite(a), toSite(b)]; return `<path class="party" d="M${p[0].toFixed(2)} ${p[1].toFixed(2)}L${q[0].toFixed(2)} ${q[1].toFixed(2)}"/>`; }).join('');
    const svg = h('div', { class: 'addr-map', html: `<svg viewBox="${(cx - R).toFixed(1)} ${(cy - R * 0.75).toFixed(1)} ${2 * R} ${1.5 * R}" role="img" aria-label="The buildings around the address, seen from above">${streets}${shapes.map((x, i) => `<path class="b${x === me ? ' me' : ''}" data-i="${i}" d="${path(x.ring)}"/>`).join('')}${shared}</svg>` });
    svg.addEventListener('click', (e) => { const i = e.target.closest?.('[data-i]')?.dataset.i; if (i != null && shapes[+i].b !== s.chosen) chooseBuilding(shapes[+i].b); });
    return svg;
  }

  function buildingScreen() {
    const st = s.study, info = st.info, o = s.opts, said = info.said, got = st.measured || {}, H = info.heights;
    const guess = (k) => (got[k] ? ' (measured)' : said[k] ? ' (from the map)' : ' (a guess)');
    const tried = s.heights.has(s.chosen.id);
    const name = h('input', { type: 'text', value: o.name, autocomplete: 'off', 'aria-label': 'Name of the home', oninput: (e) => { o.name = e.target.value; } });
    const floors = h('div', { class: 'btns addr-step' },
      h('button', { class: 'round small', 'aria-label': 'One floor fewer', disabled: o.floors <= 1, onclick: () => { o.floors -= 1; if (o.only != null) o.only = Math.min(o.only, o.floors - 1); draw(); } }, icon('minus')),
      h('b', {}, String(o.floors)),
      h('button', { class: 'round small', 'aria-label': 'One floor more', disabled: o.floors >= 40, onclick: () => { o.floors += 1; draw(); } }, icon('plus')));
    const levels = Array.from({ length: o.floors }, (_, f) => [f, f ? `Level ${f}` : 'Ground']);
    return nodes(
      head('Is this your building?'),
      map(),
      h('p', { class: 'hint pad' }, 'Tap another building to choose it instead. Darker lines are walls shared with the building next door: they get no windows.'),
      h('p', { class: 'pad addr-facts' }, `About ${len(st.size[0], 1)} by ${len(st.size[1], 1)}, ${info.floors} floor${info.floors === 1 ? '' : 's'}${guess('floors')}, ${ROOFS.find((r) => r[0] === info.roof)?.[1].toLowerCase()} roof${guess('roof')}.`),
      H ? h('p', { class: 'hint pad' }, `Measured by the Environment Agency's LiDAR: walls about ${len(H.eaves, 1)} high and the top of the roof about ${len(H.ridge, 1)}${got.roof || got.pitch ? '' : ' (its shape is not clear from above, so the roof is from the map or guessed)'}${got.ceiling ? `, so each floor is ${len(info.ceiling, 2)} to the ceiling` : `. That does not fit ${info.floors} floors, so check the number of floors`}${got.pitch ? ', and the roof\'s slope is measured too' : ''}.`
        + (H.lower ? ` Part of the outline is lower, about ${len(H.lower.height, 1)} (an extension?): it is drawn as tall as the rest, so lower it in edit mode.` : ''))
        : tried ? h('p', { class: 'hint pad' }, 'Its height could not be measured here, so the floors and the roof are from the map or guessed.') : null,
      h('label', { class: 'field pad' }, h('span', {}, 'Name of the home'), name),
      h('div', { class: 'row pad' }, h('div', { class: 'row-label' }, h('div', {}, 'Floors'), h('div', { class: 'sub' }, 'Above the ground, not counting the roof')), floors),
      h('div', { class: 'row pad' }, h('div', { class: 'row-label' }, h('div', {}, 'Make plans for')),
        seg([['all', 'Every floor'], ['one', 'One floor']], o.only == null ? 'all' : 'one', (v) => { o.only = v === 'all' ? null : 0; draw(); })),
      o.only != null ? h('div', { class: 'row pad' }, h('div', { class: 'row-label' }, h('div', {}, 'Which floor'), h('div', { class: 'sub' }, 'Your flat, for example')),
        o.floors <= 6 ? seg(levels, o.only, (v) => { o.only = v; draw(); })
          : h('select', { 'aria-label': 'Which floor', onchange: (e) => { o.only = +e.target.value; } }, levels.map(([f, label]) => h('option', { value: f, selected: f === o.only }, label)))) : null,
      h('div', { class: 'row pad' }, h('div', { class: 'row-label' }, h('div', {}, 'Roof')), seg(ROOFS, o.roof, (v) => { o.roof = v; draw(); })),
      h('label', { class: 'check pad' }, h('input', { type: 'checkbox', checked: o.openings, onchange: (e) => { o.openings = e.target.checked; } }), 'Windows and a front door, as a first guess to move or delete'),
      h('label', { class: 'check pad' }, h('input', { type: 'checkbox', checked: o.neighbours, onchange: (e) => { o.neighbours = e.target.checked; } }), 'The buildings and streets around it, as plain blocks on the whole-site view'),
      h('p', { class: 'hint pad' }, 'You get the outside walls and the roof. Draw the rooms inside in edit mode; each floor starts as one open area you can draw over, then delete.'),
      h('div', { class: 'stack pad' }, h('button', { class: 'wide primary', onclick: make }, icon('check'), 'Make this home')),
      credit());
  }

  function draw() {
    if (s.step === 'building') return box.replaceChildren(...buildingScreen());
    if (s.step === 'none') {
      return box.replaceChildren(...nodes(head('No building there'),
        h('p', { class: 'hint pad' }, 'OpenStreetMap has no building drawn at that spot yet. You can draw your home yourself instead.'),
        h('div', { class: 'stack pad' },
          h('button', { class: 'wide primary', onclick: () => { close(); onDraw?.(); } }, icon('edit'), 'Draw it myself'),
          h('button', { class: 'wide ghost', onclick: () => { s.step = 'ask'; draw(); } }, 'Try another address')),
        credit()));
    }
    if (s.step === 'places') {
      return box.replaceChildren(...nodes(head('Which one?'),
        h('div', { class: 'picker-list' }, s.places.map((p) => h('button', { class: 'menu-item', onclick: () => choosePlace(p) }, icon('home'), h('span', { class: 'grow' }, p.label)))),
        h('button', { class: 'wide ghost', onclick: () => { s.step = 'ask'; draw(); } }, 'Change the address'),
        credit()));
    }
    const input = h('input', { type: 'search', value: s.query, placeholder: 'House number, street, town', autocomplete: 'street-address', enterkeyhint: 'search', 'aria-label': 'Address',
      oninput: (e) => { s.query = e.target.value; }, onkeydown: (e) => { if (e.key === 'Enter' && s.step !== 'busy') lookUp(); } });
    const busy = s.step === 'busy';
    box.replaceChildren(...nodes(head('Find my home by its address'),
      h('p', { class: 'pad' }, 'Type your address. Dimora finds your building on the map and draws its outside walls, its floors and its roof. Then you add the rooms.'),
      h('div', { class: 'addr-ask pad' }, input, h('button', { class: 'wide primary', disabled: busy, onclick: lookUp }, icon('search'), busy ? 'Looking…' : 'Find my home')),
      s.note ? h('p', { class: 'hint pad' + (busy ? '' : ' warn'), role: 'status' }, s.note) : null,
      h('p', { class: 'hint pad' }, 'Nothing is sent until you press Find my home. Your address goes to OpenStreetMap to find the building. In England, the building\'s position (never the address) also goes to the Environment Agency to measure its height. Nothing is kept.'),
      h('details', { class: 'pad addr-privacy-more' }, h('summary', {}, 'Exactly what is sent, and where'),
        h('p', { class: 'hint addr-privacy' }, 'When you press Find my home, what you typed goes to OpenStreetMap\'s address search (nominatim.openstreetmap.org), and the spot it finds goes to the Overpass map service (overpass-api.de) to fetch the buildings around it. If the building is in England, its position (the corners of a small box around it, never the address) then goes to the Environment Agency\'s height service (environment.data.gov.uk) to measure its walls and roof. Nothing else is sent, and neither the address nor the position is kept in the home.')),
      credit()));
    if (!busy) setTimeout(() => input.focus(), 50);
  }
  draw();
}
