// A London terrace (Dimora): a made-up Victorian terraced house to try the app with. Two floors and a back
// extension, a slate roof, yellow stock brick, a front garden and a long back garden, with the houses next door
// as plain blocks. Built here like the sample cottage; nothing in it comes from a real home. Every device is a
// pretend one (`*.sample_terrace_*`) that the demo mode plays along with.
import { CATALOG, makeObject, uid } from './catalog.js';
import { newPiece, roofLevel } from './site.js';

const BRICK = { finish: 'brick', color: '#c4a46c' }; // London stock brick
const WHITE = '#f4f1ea';

export function buildTerrace() {
  const home = { schema: 'nidorama.home/1', id: uid('home'), name: 'London terrace', units: 'metres', axes: 'x east, y south, z up from finished floor',
    homeAssistant: { heating: 'climate.sample_terrace_heating' }, levels: [], pages: [], sample: true, siteV: 2, updatedAt: Date.now() };
  const level = (name, floor, ceilingHeight) => ({ id: uid('level'), name, floor, place: { x: 0, y: 0, rot: 0 }, elevation: 0, ceilingHeight, walls: [], rooms: [], floors: [], voids: [], stairs: [], objects: [], lights: [], roomControls: {}, buttons: [], viewButtonsAdded: true });
  const G = level('Ground floor', 0, 2.8), F = level('First floor', 1, 2.6);

  // ----- walls: solid brick outside (the two long sides are party walls), studwork inside -----
  const wall = (L, a, b, exterior, openings = [], extra = {}) => L.walls.push({ id: uid('w'), a, b, thickness: exterior ? 0.3 : 0.12, height: L.ceilingHeight, exterior,
    openings: openings.map((o) => ({ id: uid('o'), ...o })), ...(exterior ? { sides: { l: { ...BRICK } } } : {}), ...extra });
  const sash = (offset, width, sill = 0.75, head = 2.35, style = 'double-hung') => ({ type: 'window', offset, width, sill, head, style, color: WHITE });
  const door = (offset, width = 0.8, extra = {}) => ({ type: 'door', offset, width, sill: 0, head: 2.05, style: 'hinged', ...extra });
  const garden = (a, b, height, openings = []) => wall(G, a, b, false, openings, { thickness: 0.23, height, sides: { l: { ...BRICK }, r: { ...BRICK } } });

  // Ground floor: the hall runs down the left, past the front room, to the stairs and the kitchen door.
  wall(G, [0, 0], [5.4, 0], true, [door(0.25, 0.9, { color: '#1f3b4d', trim: WHITE }), sash(2.3, 1.7, 0.6, 2.45)]);
  wall(G, [5.4, 0], [5.4, 9.6], true);
  wall(G, [5.4, 9.6], [2.8, 9.6], true, [{ type: 'door', offset: 0.5, width: 1.5, sill: 0, head: 2.2, style: 'double', color: WHITE }]);
  wall(G, [2.8, 9.6], [2.8, 13.8], true, [sash(1.0, 1.4, 0.95, 2.2, 'sliding')]);
  wall(G, [2.8, 13.8], [0, 13.8], true, [{ type: 'slider', offset: 0.35, width: 2.1, sill: 0, head: 2.2 }]);
  wall(G, [0, 13.8], [0, 0], true);
  wall(G, [1.2, 0], [1.2, 4.6], false, [door(3.0)]);
  wall(G, [1.2, 4.6], [2.2, 4.6], false);
  wall(G, [2.2, 4.6], [5.4, 4.6], false, [{ type: 'opening', offset: 0.6, width: 2.2, sill: 0, head: 2.4 }]); // knocked through
  wall(G, [2.2, 4.6], [2.2, 9.6], false, [door(3.4)]);
  wall(G, [0, 9.6], [2.8, 9.6], false, [door(1.1)]);
  // garden walls and the low front wall with its gate
  garden([0, -2.4], [5.4, -2.4], 0.9, [{ type: 'opening', offset: 0.25, width: 0.9, sill: 0, head: 0.9 }]);
  garden([5.4, 9.6], [5.4, 23.8], 1.8);
  garden([5.4, 23.8], [0, 23.8], 1.8);
  garden([0, 23.8], [0, 13.8], 1.8);

  // First floor: two bedrooms and the bathroom over the kitchen.
  wall(F, [0, 0], [5.4, 0], true, [sash(1.0, 1.1), sash(3.3, 1.1)]);
  wall(F, [5.4, 0], [5.4, 9.6], true);
  wall(F, [5.4, 9.6], [2.8, 9.6], true, [sash(0.7, 1.1)]);
  wall(F, [2.8, 9.6], [2.8, 13.8], true, [sash(2.4, 0.8, 1.2, 2.1, 'fixed')]);
  wall(F, [2.8, 13.8], [0, 13.8], true, [sash(1.0, 0.8, 1.1, 2.2)]);
  wall(F, [0, 13.8], [0, 0], true);
  wall(F, [0, 4.4], [5.4, 4.4], false, [door(1.15)]);
  wall(F, [2.2, 4.4], [2.2, 9.6], false, [door(0.45)]);
  wall(F, [0, 9.6], [2.8, 9.6], false, [door(1.15, 0.75)]);
  // a low wall round the stairwell
  wall(F, [0.15, 4.9], [1.0, 4.9], false, [], { thickness: 0.05, height: 0.9 });
  wall(F, [1.0, 4.9], [1.0, 8.3], false, [], { thickness: 0.05, height: 0.9 });
  F.voids.push({ id: uid('void'), rect: [0.1, 4.9, 1.0, 8.3] });

  // ----- rooms -----
  const box = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const room = (L, id, name, polygon, floor, labelAt, extra = {}) => L.rooms.push({ id, name, polygon, floor, labelAt, ...extra });
  room(G, 'hall', 'Hall', [[0, 0], [1.2, 0], [1.2, 4.6], [2.2, 4.6], [2.2, 9.6], [0, 9.6]], 'mosaic-tile', [0.6, 2.2]);
  room(G, 'front', 'Front room', box(1.2, 0, 5.4, 4.6), 'timber-dark', [3.3, 3.8]);
  room(G, 'dining', 'Dining room', box(2.2, 4.6, 5.4, 9.6), 'timber-dark', [3.8, 5.3]);
  room(G, 'kitchen', 'Kitchen', box(0, 9.6, 2.8, 13.8), 'slate-tile', [1.6, 10.3]);
  room(G, 'side', 'Side return', box(2.8, 9.6, 5.4, 13.8), 'paving', [4.1, 10.2], { outdoor: true });
  room(G, 'garden', 'Garden', box(0, 13.8, 5.4, 23.8), 'grass', [2.7, 19], { outdoor: true });
  room(G, 'frontgarden', 'Front garden', box(0, -2.4, 5.4, 0), 'paving', [3.6, -1.2], { outdoor: true });
  room(F, 'main', 'Main bedroom', box(0, 0, 5.4, 4.4), 'carpet-grey', [1.2, 1.4]);
  room(F, 'landing', 'Landing', [[0, 4.4], [2.2, 4.4], [2.2, 9.6], [0, 9.6]], 'timber-oak', [1.6, 9]);
  room(F, 'second', 'Second bedroom', box(2.2, 4.4, 5.4, 9.6), 'carpet-cream', [3.1, 7.6]);
  room(F, 'bathroom', 'Bathroom', box(0, 9.6, 2.8, 13.8), 'mosaic-tile', [1.7, 10.5]);

  // ----- furniture and pretend devices -----
  const put = (L, kind, x, y, roomId, rot = 0, entity = '') => {
    const item = CATALOG.find((c) => c.id === kind);
    if (!item) return null;
    const { object, light } = makeObject(item, x, y, roomId);
    object.rotation = rot;
    L.objects.push(object);
    if (light) { light.entity = entity; L.lights.push(light); } else if (entity) object.entity = entity;
    return object;
  };
  // the stairs rise from the hall towards the back, 3.1 m up to the landing
  const stairs = put(G, 'stairs', 0.55, 6.6, 'hall', 180);
  if (stairs) sized(stairs, [0.9, 3.4, 3.1]);
  put(G, 'rug', 3.3, 2.3, 'front', 90); put(G, 'sofa', 1.74, 2.3, 'front', 270); put(G, 'coffee-table', 3.3, 2.3, 'front', 90);
  put(G, 'tv-unit', 5.04, 2.3, 'front', 90); put(G, 'tv', 5.2, 2.3, 'front', 90, 'media_player.sample_terrace_tv');
  put(G, 'armchair', 4.4, 0.75, 'front', 0); put(G, 'floor-lamp', 1.6, 0.5, 'front', 0, 'light.sample_terrace_floor_lamp');
  put(G, 'speaker', 5.1, 3.7, 'front', 90, 'media_player.sample_terrace_speaker');
  put(G, 'table-rect', 3.8, 7.0, 'dining', 90); put(G, 'fireplace', 5.07, 5.6, 'dining', 90);
  for (const [x, y, r] of [[3.08, 6.5, 270], [3.08, 7.5, 270], [4.52, 6.5, 90], [4.52, 7.5, 90]]) put(G, 'chair', x, y, 'dining', r);
  put(G, 'pendant', 3.8, 7.0, 'dining', 0, 'light.sample_terrace_dining_pendant'); put(G, 'plant', 5.0, 9.1, 'dining');
  put(G, 'kitchen-bench', 0.45, 11.45, 'kitchen', 270); put(G, 'fridge', 0.51, 13.1, 'kitchen', 270);
  put(G, 'stool', 1.6, 11.0, 'kitchen'); put(G, 'stool', 1.6, 11.9, 'kitchen');
  put(G, 'outdoor-table', 4.1, 12.0, 'side', 90); put(G, 'planter', 5.1, 10.6, 'side', 90);
  put(G, 'tree', 1.6, 21.6, 'garden'); put(G, 'lounger', 4.3, 17.2, 'garden'); put(G, 'bbq', 0.6, 15.6, 'garden', 270);
  put(G, 'planter', 4.4, -0.45, 'frontgarden', 180);
  put(F, 'bed-king', 2.9, 3.3, 'main', 180); put(F, 'bedside', 1.7, 4.1, 'main', 180); put(F, 'bedside', 4.1, 4.1, 'main', 180);
  put(F, 'table-lamp', 1.7, 4.1, 'main', 0, 'light.sample_terrace_bedside'); put(F, 'wardrobe', 4.95, 1.6, 'main', 90);
  put(F, 'blind', 3.85, 0.2, 'main', 0, 'cover.sample_terrace_bedroom_blind');
  put(F, 'desk', 4.15, 9.19, 'second', 180); put(F, 'chair', 4.15, 8.55, 'second', 0); put(F, 'bed-single', 4.27, 6.0, 'second', 90);
  put(F, 'table-lamp', 4.6, 9.3, 'second', 0, 'light.sample_terrace_desk_lamp');
  put(F, 'bath', 0.54, 12.8, 'bathroom', 270); put(F, 'toilet', 1.9, 13.31, 'bathroom', 180); put(F, 'vanity', 2.4, 11.0, 'bathroom', 90);

  const main = (L, id, name) => { L.lights.push({ id: uid('light'), name: 'Ceiling light', room: id, kind: 'ceiling', entity: `light.sample_terrace_${name}` }); L.roomControls[id] = { mainLight: `light.sample_terrace_${name}` }; };
  main(G, 'hall', 'hall'); main(G, 'front', 'front_room'); main(G, 'dining', 'dining'); main(G, 'kitchen', 'kitchen');
  main(F, 'main', 'main_bedroom'); main(F, 'landing', 'landing'); main(F, 'second', 'second_bedroom'); main(F, 'bathroom', 'bathroom');
  Object.assign(G.roomControls.front, { climate: 'climate.sample_terrace_heating', temperature: 'sensor.sample_terrace_front_room_temperature' });
  Object.assign(F.roomControls.main, { cover: 'cover.sample_terrace_bedroom_blind', temperature: 'sensor.sample_terrace_bedroom_temperature' });

  G.buttons.push(
    { id: uid('b'), name: 'Front door', entity: 'lock.sample_terrace_front_door', icon: 'lock', size: 'small', at: [0.7, 0.6] },
    { id: uid('b'), name: 'Heating', entity: 'climate.sample_terrace_heating', icon: 'flame', size: 'expand', at: [0.6, 3.9] },
    { id: uid('b'), name: 'Garden lights', entity: 'light.sample_terrace_garden', icon: 'leaf', size: 'small', at: [2.7, 16] });
  F.buttons.push({ id: uid('b'), name: 'Bedroom blind', entity: 'cover.sample_terrace_bedroom_blind', icon: 'blind', size: 'small', at: [3.85, 0.7] });
  const c = (o) => ({ id: uid('c'), ...o });
  G.panelPage = { id: uid('page'), name: 'Panel', sections: [
    { id: uid('s'), title: 'Today', hideTitle: true, tiles: [c({ kind: 'clock', name: 'Clock', w: 2, h: 1 }), c({ kind: 'weather', entity: 'weather.sample_home', name: 'Weather', w: 2, h: 1 })] },
    { id: uid('s'), title: 'Rooms', tiles: [c({ kind: 'room', room: 'front', name: 'Front room' }), c({ kind: 'room', room: 'dining', name: 'Dining room' }), c({ kind: 'room', room: 'kitchen', name: 'Kitchen' }), c({ kind: 'room', room: 'hall', name: 'Hall' }),
      c({ kind: 'alloff', name: 'All lights off', w: 2, h: 1 })] }] };
  home.more = [{ id: uid('m'), type: 'all-lights-off', name: 'All lights off', icon: 'power' }, { id: uid('m'), name: 'Front door', entity: 'lock.sample_terrace_front_door', icon: 'lock' }];
  home.levels.push(G, F);

  // ----- the roof: slate, the ridge running from one party wall to the other, a lean-to over the back extension -----
  home.levels.push(roofLevel('Roof', 2, { x: 0, y: 0, rot: 0 }, [
    newPiece([2.7, 4.8], 5.4, 9.6, { type: 'gable', pitch: 38, overhang: 0.15, material: 'slate', turn: true }),
    newPiece([1.4, 11.7], 2.8, 4.2, { type: 'skillion', pitch: 18, overhang: 0.15, material: 'slate', rot: 180 })]));

  // ----- the whole site: the street, and the houses next door as plain blocks -----
  const site = { id: uid('level'), name: 'Whole site', site: true, elevation: 0, ceilingHeight: 2.4, walls: [], floors: [], voids: [], stairs: [], objects: [], lights: [], roomControls: {}, buttons: [], viewButtonsAdded: true, dragButtonAdded: true, navFixed: true,
    rooms: [
      { id: uid('yard'), name: 'Pavement', outdoor: true, floor: 'paving', polygon: box(-11, -4.4, 16.4, -2.4), labelAt: [2.7, -3.4] },
      { id: uid('yard'), name: 'Street', outdoor: true, floor: 'concrete', polygon: box(-11, -11.4, 16.4, -4.4), labelAt: [-4, -7.9] }] };
  // next door's outside faces stop at this house's; each house in the row in its own shade of brick
  for (const [xa, xb, name, col] of [[-5.4, -0.15, 'Next door', '#cdb791'], [5.55, 10.8, 'Next door', '#c9ae86'], [-10.8, -5.4, 'Two doors down', '#bf9f7a'], [10.8, 16.2, 'Two doors down', '#d3c09c']]) site.objects.push(neighbour(xa, xb, name, col));
  site.homeView = { cx: 2.7, cy: 6, zoom: 1.0, az: 30 };
  site.panelPage = { id: uid('page'), name: 'Panel', sections: [{ id: uid('s'), title: 'Outside', hideTitle: true, tiles: [
    c({ kind: 'weather', entity: 'weather.sample_home', name: 'Weather', w: 2, h: 1 }), c({ entity: 'light.sample_terrace_garden', name: 'Garden lights', w: 1, h: 1 }), c({ entity: 'lock.sample_terrace_front_door', name: 'Front door', w: 1, h: 1 })] }] };
  home.levels.push(site);
  return home;
}

/** A catalogue piece stretched to a size of its own (its parts scaled with it). */
function sized(o, [w, d, ht]) {
  const b = o.bounds, k = [w / (b.max[0] - b.min[0]), d / (b.max[1] - b.min[1]), ht / (b.max[2] - b.min[2])];
  const c = [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2];
  const at = (p) => [+(c[0] + (p[0] - c[0]) * k[0]).toFixed(3), +(c[1] + (p[1] - c[1]) * k[1]).toFixed(3), +(b.min[2] + (p[2] - b.min[2]) * k[2]).toFixed(3)];
  for (const p of o.parts) { p.min = at(p.min); p.max = at(p.max); }
  o.bounds = { min: at(b.min), max: at(b.max) };
  return o;
}

/** A house next door: the same shape as this one, in plain blocks (the house under its slate roof, and its back extension). */
function neighbour(xa, xb, name, col) {
  const eaves = 5.7, ridge = 9.45, slate = '#4f555d', part = (min, max, extra = {}) => ({ min, max, color: col, ...extra });
  return { id: uid('building'), name, kind: 'building', room: null, rotation: 0, bounds: { min: [xa, -0.15, 0], max: [xb, 13.95, ridge] },
    parts: [part([xa, -0.15, 0], [xb, 9.75, eaves]), part([xa, 9.75, 0], [xa + 3.1, 13.95, eaves - 0.3]),
      part([xa, -0.15, eaves], [xb, 4.8, ridge], { shape: 'wedge', slope: 'back', color: slate }),
      part([xa, 4.8, eaves], [xb, 9.75, ridge], { shape: 'wedge', slope: 'front', color: slate })] };
}
