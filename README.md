# Kollektiv Skåne: Pebble Time 2

A personal Pebble Time 2 (Emery) watchapp showing live Skånetrafiken departures (not affiliated with Skånetrafiken), built with Pebble **Alloy** (Moddable JS).

- **Watch** (`src/embeddedjs/`) renders the stop list, departure board and departure details with Poco. Countdowns tick locally, and the last board per stop is cached for offline display.
- **Phone** (`src/pkjs/`) owns the settings, calls the Trafiklab Realtime API, filters and sorts, and sends compact boards to the watch.
- **Settings page** (`src/pkjs/config.html`) is bundled into the app (`configPage`). It's where you enter the API key, search stops, pick lines/directions/platform, and set display preferences.

## Data source
[Trafiklab Realtime API](https://www.trafiklab.se/api/our-apis/trafiklab-realtime-apis/) (JSON, covers Skånetrafiken):
- `GET /v1/departures/{areaId}`: departures for the next 60 minutes, with live time, delay, `canceled` and platform.
- `GET /v1/stops/name/{query}`: stop search.

Free Bronze keys allow 25 calls/min and 100k calls/month. The app refreshes only while a board is open (default every 30 s), caches each stop for at least 15 s, keeps a 20/min local guard, and backs off exponentially on errors (30 s up to 5 min).

Vehicle tracking uses GTFS-RT `VehiclePositions` from GTFS Regional (a separate, optional key) plus the Trafiklab Trips endpoint (beta) for the trip's stops and coordinates.

### What the live data looks like (checked 2026-12-27)
- **Stop search:** handles å/ä/ö. Search results are stop groups (`area_type` `RIKSHALLPLATS`), and departures report a short stop ID (`"3"` for Malmö C).
- **Platforms:** letters for buses (A–L), `1b`/`3a` for trains. Pågatåg departures often have no platform.
- **Line numbers:** `route.designation` is the line number for buses and trams but the **train number** for trains. The app labels trains `Påg`, `Øtåg`, `SJ` or `Vy`, and shows the train number in details.
- **SkåneExpressen:** these buses reuse city line numbers (city bus 8 vs SkåneExpressen 8) and are recognised by a `SkåneExpressen` prefix in `route.direction`. The app labels them `SE8` and filters lines by an ID made of mode + label (`B8`, `BSE8`, `S1` for tram, `TPåg`).
- **Arrivals:** trips ending at the queried stop are included in the response. The app drops them (`destination.id === stop.id`).
- **Live data coverage:** live predictions exist for roughly 20–40 % of departures at a time, mostly city buses. The rest show as `~ scheduled`.
- **Trip IDs:** these are 18-digit Samtrafiken IDs (e.g. `121120100402235166`, trains `400000000000004693`).

### Vehicle positions (feasibility check, 2026-12-27)
`tools/vehicles-probe.js` reads `GTFS_RT_KEY` (GTFS Regional Realtime) and `TRAFIKLAB_KEY` from `.env`.
- **Feed:** Skånetrafiken `VehiclePositions.pb` is about 75 KB per fetch (gzip handled by the transport) and decodes in under 10 ms in Node with `src/pkjs/gtfsrt.js`.
- **Contents:** about 1,050 vehicles, positions 3–4 s old, all with bearing and speed. About 350 carry a `trip_id`; `route_id` is almost never set.
- **Matching:** Realtime API `trip_id` **matches GTFS-RT `trip_id` directly**. In practice, a departure with live data (`is_realtime`) has a matching vehicle. Pågatåg, SJ, Vy and other scheduled-only departures don't.
- **Route context:** `GET /v1/trips/{trip_id}/{start_date}` (Trafiklab Trips, beta) returns the trip's ordered `calls` with stop name, lat/lon and times (about 12 KB). It's enough to draw the route as a stop-to-stop polyline without static GTFS shapes.
- **On the phone:** binary download (`responseType = 'arraybuffer'`) works in the Pebble Android app (verified 2026-12-27).

## Getting an API key
1. Create an account at <https://www.trafiklab.se/> and a project.
2. Add the **Trafiklab Realtime APIs** to the project and copy its key.
3. Open the app settings in the Pebble phone app and paste it. The key is stored only in the phone app's local storage. It is never in this repo or in the `.pbw`.
4. Optional, for vehicle tracking: add **GTFS Regional Realtime** to the same project and paste that key under *Vehicle tracking* in the settings page. Each key has its own status box (working / not working / not used yet).

## Build & run
Requirements: macOS with Homebrew, or Debian 13 (trixie).
```sh
# macOS
brew install node libpng uv
# Debian 13 (Node 20 from apt; the libraries are for the QEMU emulator)
sudo apt install nodejs npm libpng-dev libfdt1 libpixman-1-0 libsdl2-2.0-0 libglib2.0-0t64 curl
curl -LsSf https://astral.sh/uv/install.sh | sh   # installs to ~/.local/bin, which must be on PATH

uv tool install --python 3.13 pebble-tool   # Python 3.14 is not supported yet
pebble sdk install latest                    # SDK 4.44 at the time of writing

pebble build
pebble install --emulator emery              # emulator
pebble login                                 # once; same account as the Pebble phone app
pebble install --cloudpebble                 # Pebble Time 2 via the phone app's Dev Connection (cloud relay)
pebble logs --cloudpebble                    # live app logs from the watch/phone
node --test tests/                           # unit + integration tests (no network)
```
To install on the watch, turn on **Dev Connection** in the Pebble phone app first (Devices → ⋮ on your watch → Dev Connection). The phone and Mac don't need to share a network. Nothing needs to be enabled on the watch itself. For a local-network install instead, enable Settings → Phone → Connectivity → "Use LAN developer connection" and run `pebble install --phone <IPv4>`.

Without an API key the app shows clearly labelled **demo data**, so the UI can be tried in the emulator.

API prototype (Phase 1):
```sh
echo 'TRAFIKLAB_KEY=your-key' > .env               # gitignored; or export TRAFIKLAB_KEY
node tools/probe.js "Malmö C"                       # search + next departures
node tools/probe.js --id 740000003 --lines 3,8 --save
```
`--save` writes the raw response to `tests/fixtures/*.raw.json`. These files are gitignored; review them, then rename to keep them as fixtures.

## Watch controls
| Screen | Up/Down | Select | Long Select | Back | Touch |
|---|---|---|---|---|---|
| Trips / Stops | move | open board | refresh list | exit | tap entry |

With *Show the last departure* on (phone settings, default on), the board starts with the stop's last departure as a greyed row ("Departed 11:45 · 3 min ago"), followed by the number of upcoming departures set under *Upcoming departures*. The highlight starts on the next departure; press Up to select the departed one, which opens details and, with a tracking key, the vehicle map ("Passed your stop").

**Trips** (phone settings → *Trips*) pair two of your stops, e.g. *Malmö Höja → Lund Scheeleparken*, optionally with the return trip. They're listed first on the watch as `Höja → Scheeleparken` (the city is dropped when the rest is a full name, unless both ends would then read the same, as in `Malmö Centralstation → Lund Centralstation`), and the list is titled **Trips** (**Stops** when there are none). A trip board shows only the departures from the origin that reach the destination, each with `Arr 14:03` (the arrival there) on its status line. Stops can be unchecked so they're only used in trips. Arrivals and details on a trip board default the destination to the trip's end.

Each entry in the list previews its **last departure** (grey, e.g. `8 3m ago`) and the **next two** (`5 2 min`, `8 7 min`), after the stop's line and direction filters, skipping cancelled departures. The list refreshes this every 60 s while it's on screen, for a window of 8 entries starting at the first row shown (scrolling to rows without previews asks right away), so long lists cost no more API calls; countdowns tick locally.
| Board | move | details | refresh now | stops | tap row to select, tap again for details; tap header to refresh |
| Details | choose action row (Arrives / Vehicle) | open it (back if none) | – | back | tap an action row; elsewhere to go back |
| Arrivals | move | set as destination, back to details | refresh | details | tap a stop to set it |
| Vehicle | Up: whole route · Down: near my stop | show stop names one by one (next stop first), 3 s each | refresh now | details | tap a stop for its name; tap elsewhere to toggle zoom |

Status is never shown by colour alone:
- Delay is shown as `+3 min`.
- A cancelled departure is struck through and labelled `Cancelled`.
- A departure without live data shows `~ scheduled` and a `~` before the minutes.
- The banner shows `Updated HH:MM`, `Stale - updated HH:MM`, or `No phone - data from HH:MM`.

## Message protocol (v1)
AppMessage keys are `TYPE`, `VER`, `SEQ` and `DATA`. `DATA` is records separated by `\x1e`, with fields separated by `\x1f`.

| TYPE | Direction | DATA |
|---|---|---|
| 1 STOPS | phone→watch | `refreshSec, prefFlags` then `idx, name` per stop |
| 2 BOARD | phone→watch | `stopIdx, stopName, fetchedAtEpoch, status` then rows `line, dest, schedEpoch, predEpoch, delaySec, platform, flags, mode, tripId, trainNo, arrEpoch` (arrival at the trip destination; empty on stop boards) |
| 3 ERROR | phone→watch | status code |
| 4 VEHICLE | phone→watch | `tripId, status, posTs, fetchedAt, zoom, vx, vy, bearing, stopsAway, meters, state, nextStop, myStop` then points `x, y, flags, stopIndex, name, dt` |
| 10 REQ_STOPS | watch→phone | – |
| 11 REQ_BOARD | watch→phone | stop index |
| 5 SUMMARY | phone→watch | per stop: `idx` + 3 × `line, mode, predEpoch, flags` (last, next, after next; empty fields if none) |
| 13 REQ_SUMMARY | watch→phone | – |
| 6 TRIP | phone→watch | `tripId, status, fetchedAt, baseEpoch` then per stop from mine to the end: `name, dt, flags` (1 live, 2 cancelled, 4 my stop, 8 favourite). Kept under 1,100 bytes: names are cut to 16 characters, then the stops furthest from mine are dropped (the end of the line stays) |
| 14 REQ_TRIP | watch→phone | `stopIdx, tripId` |
| 12 REQ_VEHICLE | watch→phone | `stopIdx, tripId, zoom` (0 = near, 1 = whole route) |

- **Row flags:** 1 = realtime, 2 = cancelled, 4 = has trip ID, 8 = departed (the stop's last departure, sent first).
- **Pref flags:** 1 = auto-open, 2 = platform, 4 = delay, 8 = demo, 16 = tracking available, 32 = list has trips.
- **Entry index:** `stopIdx`/`idx` in BOARD, SUMMARY and the requests index the watch list (enabled trips, then enabled stops), not the stops in settings.
- **Vehicle points:** pixel coordinates in the 200×158 map area, already projected on the phone. Flags: 1 = passed, 2 = my stop, 4 = route end. `state`: 0 approaching, 1 passed, 2 at my stop, 3 not on its way yet (still on its previous trip). `bearing` −1 = unknown. Names drop the city prefix when it matches your stop's city ("Malmö Triangeln" → "Triangeln", but "Lund C" stays). If a long route would exceed 1,300 bytes, the names furthest from your stop are left out first, and the watch shows those as "Stop N".
- **Stop times (`dt`):** seconds relative to `posTs`. For passed stops it's the trip's live (actual) departure. For stops ahead it's the predicted arrival (departure for your own stop, matching the board), corrected by *drift*: how far the vehicle is ahead of or behind where the trip predicted it would be at the position's timestamp. That keeps ETAs fresh from the 15 s position updates while the trip itself stays cached for 5 min, so no extra API calls.
- **Status codes:** 0 OK, 1 no internet, 2 bad key, 3 quota, 4 server, 5 bad data, 6 no key, 7 no stops, 8 no vehicle position, 9 no tracking key, 10 phone can't download binary data, 11 arrival times unavailable.

A 10-row board is under 1 KB. The watch opens AppMessage with a 2 KB inbox.

API times are Swedish local time without an offset. `src/pkjs/time.js` converts them to UTC epoch seconds using the EU DST rules, so the result doesn't depend on the phone's timezone.

## Platform notes (verified with SDK 4.44)
- **Module names:** Alloy watch modules must be listed in `src/embeddedjs/manifest.json`. Under `"*"` they are flattened to basenames, so this project maps them explicitly (`"lib/ui": "./lib/ui"`) to keep relative imports working.
- **VM memory (the main constraint):** the ~122 KB app heap holds the system, the XS VM and, at launch, the whole JS archive. A VM of 74 KB made launch fail with `fxMapArchive failed` once the archive reached 43 KB. `src/c/mdbl.c` now uses stack 4 KB, slots 45 KB and chunks 17 KB (66 KB total), from measurements with `kModdableCreationFlagLogInstrumentation`:
  - ~31 KB of slots are live right after startup (runtime, fonts, UI). Screen modules themselves cost almost nothing.
  - Peak is the vehicle map. A 57-stop stress route stays at ≤ 41 KB of slots after GC. Map points and trip stops are therefore decoded into parallel typed arrays, not one object per point.
  - The **chunk heap** (strings) runs out first on large messages. A stress walkthrough on 2026-12-27 (11-row board, 57-stop trip and route) crashed Arrivals with `Chunk allocation ... failed` when trip messages were up to 1.8 KB. Since then trips are capped at 1,100 bytes and vehicle messages at 1,300 bytes. The watch also decodes them in place (`indexOf`, no `split` copy of the whole message), and Arrivals reuses the trip that Details just loaded. The live chunk floor is now ~9.9 KB on the vehicle map and ~11.7–13.0 KB on Arrivals.
  - Only the open stop's board is kept decoded, and vehicle and arrival data are dropped when their screens close.
  - The VM is now 4/45/17 KB (stack/slots/chunks), 66 KB in total. At launch the whole JS archive is loaded into the C heap (`applib_resource_mmap_or_load`, and `fxMapArchive` writes into it), plus ~1.3 KB of scratch, 2 B per symbol and the MAPS section, so watch code costs launch memory. The limit is **not linear**, though: at 4/45/17 a 46,027 B archive launched, while 45,947 B (fewer log strings, two more symbols) and 46,307 B failed, and taking 1 KB from the VM gained anywhere from almost nothing to ~1 KB. `node tools/archive-budget.js` (after `pebble build`) therefore compares the build with the largest size actually seen to launch for the current VM and exits 1 past it. Chunks went from 18 to 17 KB on 2026-12-27 after a stress walkthrough (57-stop trip and route; no crashes). A 44 KB slot heap also worked, but kept ~41.8 KB in use while scrolling the 57-stop Arrivals list and ran GC twice as often, so slots stay at 45 KB.
  - **Don't include `manifest_typings.json`** in `src/embeddedjs/manifest.json`. Its `"*": "$(TYPINGS)/*"` entry compiles the typings folder's `package.json` and `tsconfig.*.json` into the archive as modules (~2.8 KB). Dropping it on 2026-12-28 took the archive from 46,307 to 43,460 B, ~2.6 KB under the largest size known to launch. A manifest change needs `pebble clean` before `pebble build` to take effect.
  - The vehicle map is capped at 40 points (enough for a 200 px wide map), and old vehicle and trip data are released before the next update is decoded.
  - When adding watch features: run `tools/archive-budget.js`. If it reports a size past the tested one, launch the build in the emulator and check `pebble logs` for `fxMapArchive failed` (the emulator just restarts the app over and over when that happens). Then re-run the stress walkthrough with instrumentation on.
  - **Instrumentation:** `pebble build --debug` no longer launches (the debugger connection itself runs the VM out of memory). Instead, temporarily set `.flags = kModdableCreationFlagLogInstrumentation` in the release branch of `src/c/mdbl.c`. `pebble logs` then prints an `instruments:` line every second; fields 8–11 are chunk used/available and slot used/available. "Used" includes garbage until the next GC, so judge the margin by the lowest values on a screen. For stress data, temporarily enlarge the demo data in `src/pkjs/index.js` (more entries, 10 board rows, a long `demoTrip` and `DEMO_ROUTE`), and press emulator buttons one at a time (`pebble emu-button click down`) with a short pause between them.
- **AppMessage:** opening at maximum size costs 8 KB of heap each way, so the watch requests 2 KB in and 256 B out. `onWritable` fires after every completed write, not only on connect.
- **Redraws:** several `render.begin()/end()` cycles within one display frame can lose content, so redraws are coalesced over 50 ms.
- **Header clock:** every screen has the time centred at the top, like the system status bar. Redraws are minute-aligned. The header is 16 px clock + 18 px title + 14 px status, so lists keep their row count.
- **Buttons:** the Back button supports single click only (no long press). At the root screen the app calls `watch.exit()`.
- **Touch:** available as `device.sensor.Touch` (`sample()` returns `[{x, y}]` while touching). The emulator can't generate touch events, so test touch on the watch.
- **Settings page:** `configPage` requires Pebble mobile app 2.0+. Messaging between the page and the app is `Pebble.sendMessage('pkjs', msg)` ↔ `configmessage` / `e.respond()`.
- **Network permissions:** declared in `package.json` → `usesPermissions` (Internet: `realtime-api.trafiklab.se`, `opendata.samtrafiken.se`).

## Status
- Phases 0–5 are implemented and tested in the emulator with demo data and with Node tests against synthetic fixtures.
- Verified on hardware (2026-12-27): installs on a Pebble Time 2 via the LAN Dev Connection (`pebble install --phone <IP>`) from an Android phone, and runs with live Trafiklab data.
- Phase 6 (vehicle tracking) is implemented. It's tested with Node tests (geometry on a recorded line 8 trip, feed source, end-to-end phone flow), in the emulator with a simulated bus in demo mode, and on hardware (2026-12-27): the Pebble Android app downloads the binary GTFS-RT feed, and the watch showed the live map for a line 5 bus from Malmö Västra Skrävlinge. If a phone app can't do binary downloads, the settings page and watch say "phone app cannot load vehicle data".
- **Last departure:** the departures API window starts at the current minute, so a bus that just left is no longer in the response. The phone remembers what it has seen per stop (`src/pkjs/history.js`, persisted, forgotten after 90 min) and promotes rows whose time has passed. Only when nothing is remembered does it make one extra request per stop per session, using the API's start-time form `/departures/{id}/{YYYY-MM-DDTHH:mm}` 30 min back. Steady state: one request per stop per minute while the list is open, shared with the board's cache.
- **Expected arrival:** details shows *Arrives* at the destination: a stop you picked for this favourite stop, line and direction; else the first of your **other favourite stops** on the route (so a commute pair like Malmö Höja ⇄ Lund Scheeleparken just works); else the end of the line. The phone flags favourites in the trip data by matching area IDs (flag 8). Selecting it lists the remaining stops with expected arrival times. The live time comes from the Trips endpoint and needs only the normal API key. Selecting a stop remembers it as the destination for that favourite stop, line and direction (watch localStorage). Choosing the default (favourite or end of line) clears it. Cost: one trip request when details opens, cached 60 s.
- **Trips:** matched on the phone (`src/pkjs/trips.js`) by GTFS trip ID: departures at the origin plus arrivals at the destination (`/arrivals/{id}`, now and 45 min ahead), keeping trips that arrive after they depart (a trip in the other direction arrives first and is dropped). Cost per trip per refresh: departures (shared with the origin's stop board) + one arrivals request (cached like departures) + one arrivals request for the later window (cached 5 min). Checked live 2026-12-27: Höja → Scheeleparken finds line 170 (13:34 → 14:03) and drops line 13. The departures window is about an hour, so a board shows the trips leaving within it.
- Tracking cost while the map is open: one ~75 KB feed download every 15 s (shared across trips, cached 10 s) plus one ~12 KB trip lookup per trip (cached 5 min). Nothing is fetched when the map is closed.

## Releasing
The app is on the Rebble appstore. Each store upload has a matching GitHub release with the same `.pbw` and notes from [CHANGELOG.md](CHANGELOG.md).
1. While working, note user-facing changes under `## [Unreleased]` in `CHANGELOG.md`.
2. To release, raise `"version"` in `package.json` (the store needs a higher version for every upload), rename `[Unreleased]` to `## [X.Y.Z] - YYYY-MM-DD` and add a fresh `[Unreleased]` above it. Commit and push `main`.
3. `tools/release.sh --dry-run` checks the tree matches `origin/main`, builds from scratch, runs the tests, the launch memory check and a scan for API keys, and prints the notes. `tools/release.sh` then tags `vX.Y.Z`, pushes the tag and creates the GitHub release with the `.pbw` attached.
4. Upload the same `build/pebble-kollektiv-skane.pbw` to [dev-portal.rebble.io](https://dev-portal.rebble.io) and paste the printed notes as its release notes.

## License and data
- **Code:** MIT, see [LICENSE](LICENSE).
- **App store assets:** icons, banner and screenshots are in `store/`; the 25×25 watch menu icon is `resources/images/menu-icon.png` (regenerate all with `tools/store-assets.py`).
- **Transit data:** departures, stops and trips come from the [Trafiklab](https://www.trafiklab.se/) Realtime APIs under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), which asks for credit to Trafiklab.se. The settings page carries that credit, and it also covers the recorded responses in `tests/fixtures/*-live.json`. Vehicle positions come from GTFS Regional, which is [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) (checked 2026-12-27).
- Not affiliated with Skånetrafiken or Trafiklab.
