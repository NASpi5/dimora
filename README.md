# Dimora

**Your home, as a floor plan you can touch.** Dimora is a dashboard for Home Assistant that looks
like your home: draw your rooms, drop in furniture, connect your devices, then tap the lamp to switch
it and swipe to dim it. It runs on your own network: no accounts, no cloud, no tracking.

Dimora is a fork of [Nidorama](https://github.com/Nidorrery/Nidorama), by the Nidorama authors,
under the same licence. Almost everything here is their work. Dimora is not Nidorama, and it is not
made, approved or supported by the Nidorama project: please report problems with Dimora here, not
there.

![The plan with its widget panel](addon/dimora/screenshots/widget-panel.png)

## What Dimora adds

- **Start from an address.** Type the address of your building and Dimora draws its outside from
  [OpenStreetMap](https://www.openstreetmap.org/copyright): the outline, one plan per floor, the
  roof, a first guess at the front door and the windows, and the buildings and street around it on
  the whole-site view. Walls shared with the house next door get no windows, and a terrace's roof
  runs from one party wall to the other. In England, the Environment Agency's LiDAR measures the
  building's walls and roof, for its floors, storey height and roof shape. You then draw the rooms
  inside. Nothing is sent anywhere until you press Find my home, and the address is not kept in the home.
- **A London terrace to try.** A made-up Victorian terraced house: hall and stairs, a knocked-through
  front and dining room, a kitchen in the back extension with a side return, two bedrooms and a
  bathroom upstairs, a slate roof, and the houses next door. Every device in it is pretend.
- **Its own name, icon and app id** (`io.github.naspi5.dimora`), so it installs beside Nidorama,
  and an add-on that keeps its files in `/share/dimora`.

## What it does

Everything Nidorama does:

- **A home builder, a bit like The Sims.** Draw walls, doors and windows, paint floors, drop in
  furniture, and connect each thing to its device as you go: the lamp on the plan is your lamp.
- **Everything does what you tell it.** Tap, hold and swipe on any piece of furniture can each do
  something different: tap the lamp to switch it, swipe to dim it, hold for every control.
- **Zoom into rooms.** Double-tap a room and you're in it, with that room's controls beside you.
- **Your whole property.** Several levels, roofs you can lift off, sheds and granny flats, the
  garden and the pool, all in one 3D view.
- **As many dashboards as you like.** A plan for each level, and widget dashboards (weather,
  clocks, thermostats, music, cameras, calendars). The panel beside a plan can also show one of
  your Home Assistant dashboards.
- **Shared or private.** Share dashboards with the whole household, or keep some just for you.
- **Made for wall tablets.** Use it as the tablet's home screen or in kiosk mode.
- **From a rough paper sketch to a plan,** with a step-by-step guide, if drawing isn't your thing.
- **Looks how you like.** Plan styles from illustrated to realistic, and themes with their own
  day and night looks.

## Getting it

**Home Assistant add-on:** Settings → Add-ons → Add-on store → ⋮ → Repositories, add
`https://github.com/NASpi5/dimora`, then install *Dimora*. It shows in the sidebar, and also
answers on port 8766 for wall tablets and browsers. It can be installed next to the Nidorama add-on.

**Android:** builds signed with this repository's key are published on the
[releases page](https://github.com/NASpi5/dimora/releases). Without one, build the APK yourself:
`npm run android:sync`, then open `android/` in Android Studio.

**Any browser:** open the add-on from Home Assistant on any computer, phone or tablet.

## The code

- `src/`: the web app. `scene.js` (three.js renderer and styles), `editor.js` (designer),
  `dashboard.js` (home pages), `store.js` (library, import/export, sync), `ha.js` (Home Assistant).
  Dimora's additions: `osm.js` and `addressimport.js` (start from an address), `terrace.js`
  (the London terrace).
- `android/`: Capacitor shell for the APK (launcher mode, open-HA-app button, file export).
- `addon/dimora/`, `Dockerfile.addon`, `repository.yaml`: the Home Assistant add-on.
- `docs/home-format.md`: the home file format. `test/`: tests for the address importer, group buttons and sync.

## Developing

```sh
npm install
npm run dev            # http://localhost:5173
npm test               # address importer, group buttons and sync (no network; Node 22)
npm run android:sync   # build + copy into android/ (then open android/ in Android Studio)
```

## Licence

Free software under the GNU AGPL, version 3, with the additional permission for app stores
described in [`NOTICE`](NOTICE): see [`LICENSE`](LICENSE). Dimora's changes are under the same
licence. "Nidorama" and its icon belong to the Nidorama project and are not used for this fork:
see [`TRADEMARKS.md`](TRADEMARKS.md), the Nidorama project's policy, which Dimora follows.

Map data used by "Start from an address" is © OpenStreetMap contributors, available under the
Open Database Licence; heights in England are © Environment Agency copyright and/or database right
2022, under the Open Government Licence v3.0. None of it is bundled with the app.
