# LogiRoute

LogiRoute is a dispatch console for a small delivery fleet in Tallinn. A dispatcher sees every vehicle on a route map, gets a planned stop order for each one, moves deliveries through their statuses, and watches alerts for zone crossings, speeding and low battery. An Express API with SQLite storage backs it; a demo build runs the same rules in the browser.

[![CI](https://github.com/Taan1el/logiroute/actions/workflows/ci.yml/badge.svg)](https://github.com/Taan1el/logiroute/actions/workflows/ci.yml)
[![Pages](https://github.com/Taan1el/logiroute/actions/workflows/pages.yml/badge.svg)](https://github.com/Taan1el/logiroute/actions/workflows/pages.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Live demo:** https://taan1el.github.io/logiroute/

The demo runs entirely in your browser. In "Sample data" nothing is stored; reloading the page or choosing "Reset sample data" restores the start state. In "Your workspace" it is also a stop planner for your own deliveries: see [Use it with your own data](#use-it-with-your-own-data).

## Screenshots

![Route map with the stop timeline and vehicle list](docs/screenshots/01-dashboard.png)

More: [the same routes as a table](docs/screenshots/02-route-table.png), [deliveries and the assign control](docs/screenshots/03-dispatch.png), [phone width](docs/screenshots/04-mobile.png).

The map takes about 60 percent of the screen and the full height between the header and the status bar. Routes are drawn in green on a flat ground, stops are numbered in visit order. The right column holds the stop timeline of the selected vehicle, the vehicle list, deliveries, alerts and a form for sending position pings. A single status line at the bottom shows fleet counts.

## Features

- **Route map** of central Tallinn drawn as inline SVG: vehicles with heading, one planned route per vehicle with numbered stops, pending drop-offs, zones and a 1 km scale bar. It has a text description and a table view of the same stops.
- **Stop order per vehicle** from a nearest-neighbour heuristic. It is not an optimal tour (see [Design notes and limitations](#design-notes-and-limitations)).
- **Stop timeline** for the selected vehicle: leg distance, straight-line total and ETA per stop.
- **Delivery statuses** that move one step at a time: pending, dispatched, in transit, arrived, completed. A pending delivery is assigned to an idle vehicle; a vehicle in maintenance cannot take work.
- **Alert rules** applied to every position ping: zone entered or left, speed above 50 km/h, battery falling below 15%.
- **ETAs** recomputed from the remaining straight-line distance after each ping; an in-transit delivery within 80 m of its drop-off becomes "arrived".
- **Ping tools**: a form for one position report, a button that moves every en-route vehicle 20 percent of the way to its first stop, and shortcuts for an overspeed and a low-battery ping.
- **Status bar** with vehicles, en route, active deliveries, completed and alerts in the last 24 hours, and average battery.
- **Demo build for GitHub Pages** that needs no server.
- **Stop planner** (Pages build): import your own stops, plan an order per vehicle with nearest neighbour and 2-opt, check time windows, reorder by hand and export CSV, GPX and Google Maps links. See [Use it with your own data](#use-it-with-your-own-data).

## Use it with your own data

The live page doubles as a stop planner. It plans routes from your stop list; it does not track vehicles. There is no server, no account and no API key: everything runs and stays in your browser, and the page works offline after the first visit.

Switch **Data source** from "Sample data" to "Your workspace", then import a CSV file or paste CSV text.

- **What to import.** One stop per line with a header row. Required columns: `name`, `lat`, `lng`. Optional: `vehicle`, `window_start` and `window_end` (HH:MM), `service_minutes`, `address`, `notes`. Columns can be in any order and other columns are ignored. The first stop is the depot; you can pick another one afterwards.

  ```csv
  name,lat,lng,vehicle,window_start,window_end,service_minutes
  Central depot,59.4338,24.7453,,,,
  Telliskivi 60a,59.4398,24.7290,Van A,09:00,11:00,6
  Rotermanni 8,59.4385,24.7570,Van A,,10:30,
  Sadama 25,59.4445,24.7640,Van B,08:30,09:30,
  ```

  Latitude and longitude must be decimal numbers in range. A bad row is skipped and listed with its line number, for example `stops.csv, line 7, lat: expected a number from -90 to 90, got "95"`. A file where half or more of the rows are bad is refused, and so is a file with more than 5000 stops or larger than 2 MB. Rows without a vehicle stay unassigned until you put them on one. A file without any vehicle column puts every stop on one vehicle.
- **What you get.** A map fitted to your stops with a scale bar, a stop order per vehicle (nearest neighbour, then 2-opt, with haversine distances), and per vehicle the distance, driving time and the time the vehicle is back at the depot. Average speed, time at each stop and departure time are editable. A stop that arrives after its window closes is marked late with the minutes; arriving early shows the wait. The plan does not move stops to fit windows. You can move a stop up or down with buttons, drag it, or move it to another vehicle.
- **Exports.** `logiroute-plan.csv` lists the depot, then each vehicle's stops in order; it can be imported again. `logiroute-plan.gpx` has one route per vehicle. Each vehicle also gets a Google Maps directions link, split into parts of at most 10 waypoints. The link is text until you open it; nothing is sent to Google by the page.
- **What stays on your machine.** The workspace is saved in this browser's IndexedDB, with a revision number so a second tab cannot silently overwrite it. Nothing is uploaded. The Pages build sets a Content-Security-Policy with no other hosts and the page makes no requests to them. Clear the browser's site data or use "Clear workspace" to remove it. The page reminds you quietly to export a CSV after you change the plan.
- **What this is not.** It does not track vehicles, read positions or live traffic, and it does not use roads: distances are straight lines and times are estimates at the average speed. Live pings, alerts and fleet counts exist only in the sample data. 2-opt improves an order but does not find the best one, and the time windows are checked, not solved for.

## Getting started

### Prerequisites

- Node.js 22.13 or newer (the server uses the built-in `node:sqlite`; CI runs 22 and 24)
- npm 10 or newer

### Install and run

```bash
git clone https://github.com/Taan1el/logiroute.git
cd logiroute
npm install
npm run dev:server   # API on http://localhost:4000
npm run dev:client   # console on http://localhost:5173, proxies /api to the API
```

Open http://localhost:5173. The server creates `server/data/logiroute.db` on first start and fills it with four vehicles, four zones, three deliveries and two alerts. The file is ignored by git.

### Environment variables

None is required.

| Variable | Used by | Default | Purpose |
|---|---|---|---|
| `PORT` | server | `4000` | Port the API listens on. See `server/.env.example`. |
| `DATABASE_URL` | server | `./data/logiroute.db` | SQLite file path; `:memory:` is accepted. |
| `CLIENT_DIST` | server | built `client/dist` if found | Folder with the built client to serve next to the API. |
| `VITE_API_TARGET` | client (dev only) | `http://localhost:4000` | Where the Vite dev server proxies `/api`. See `client/.env.example`. |

## Scripts

| Command | What it does |
|---|---|
| `npm run dev:server` / `npm run dev:client` | Start the API with `tsx watch` / the Vite dev server. |
| `npm run build` | Compile the server to `server/dist` and bundle the client to `client/dist`. |
| `npm run build:pages` | Build the client in demo mode with the `/logiroute/` base path. |
| `npm test` | Run the server and client test suites. |
| `npm run lint` | Type-check both workspaces with `tsc --noEmit`. |
| `npm start --workspace=server` | Run the compiled server (after `npm run build`); it also serves `client/dist`. |

To preview the demo build locally: `npm run build:pages`, then `npx vite preview --mode pages` from `client/`, and open `/logiroute/`.

## How it works

```
shared/          pure rules: types, geometry, validation, statuses, alerts, ETAs, metrics, route order
server/src/      Express routes, controllers, services, repositories, SQLite schema and seed
client/src/      React console; services/ picks the HTTP client or the demo backend
client/src/demo/ in-memory backend and fixed sample data used by the Pages build
client/src/local/ browser workspace store, offline worker registration and update notice
```

The stop planner lives in `shared/`: `stops.ts` (CSV reader), `planner.ts` (nearest neighbour, 2-opt, schedule and time windows), `workspace.ts` (saved data and edits), `planExport.ts` (CSV, GPX, links) and `projection.ts` (map fitting).

- **Ping handling.** `POST /api/telemetry/ingest` validates the report, evaluates the alert rules against the previous position, stores the ping and any alerts, updates the vehicle, then recomputes ETAs and arrival for its deliveries. These reads and writes share one SQLite transaction. If any write fails, all changes roll back so a retry still evaluates alerts against the previous position and battery level. Alerts come back after the transaction commits.
- **Delivery writes.** Creation, assignment and manual status transitions run in SQLite transactions together with their vehicle updates. Failed writes roll back the entire operation, so a retry starts from the previous state.
- **Routes.** The client builds routes from vehicles and deliveries with `buildFleetRoutes`: each vehicle with dispatched or in-transit deliveries gets its stops ordered nearest first from its current position.
- **Demo mode.** `vite --mode pages` sets the base path and `VITE_DEMO_MODE`. The client then uses `createDemoBackend`, which applies the same shared rules to in-memory sample data.
- **Docker.** The image builds both workspaces, runs `node dist/server/src/index.js` as a non-root user, serves the built client and keeps the database in the `/data` volume.

## API reference

All responses are `{ success, data }` or `{ success: false, error }`.

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Health check with a timestamp. |
| `GET` | `/api/vehicles` | List vehicles with their last reported state. |
| `GET` | `/api/vehicles/:id` | One vehicle. |
| `GET` | `/api/vehicles/:id/pings` | Stored position reports, newest first; cursor pagination with `?limit=` and `&before=`. |
| `PATCH` | `/api/vehicles/:id/status` | Set `idle`, `en_route` or `maintenance`. A vehicle with active deliveries must stay `en_route`. |
| `GET` | `/api/geofences` | List circular zones. |
| `POST` | `/api/geofences` | Create a zone (`name`, `center_lat`, `center_lng`, `radius_meters`). |
| `GET` | `/api/deliveries` | List deliveries, optionally `?status=`. |
| `GET` | `/api/deliveries/:id` | One delivery. |
| `POST` | `/api/deliveries` | Create a delivery; with `vehicle_id` it is dispatched at once. |
| `PATCH` | `/api/deliveries/:id/status` | Move to the next status only. |
| `POST` | `/api/deliveries/:id/assign` | Assign an idle vehicle to a pending delivery. |
| `POST` | `/api/telemetry/ingest` | Send one position report and get the alerts it raised. |
| `GET` | `/api/alerts` | Newest alerts first, `?limit=` (default 50, at most 500). |
| `GET` | `/api/metrics` | Counts for vehicles, en route, active deliveries, completed and alerts in 24 hours, average battery. |

`POST /api/deliveries` needs a non-empty `destination_address` and finite numeric `dropoff_lat` (-90..90) and `dropoff_lng` (-180..180); zero is valid, numeric strings and `null` are rejected with 400. `pickup_lat` and `pickup_lng` default to 59.4335 and 24.745 when omitted. Addresses are trimmed.

### Position history

`GET /api/vehicles/:id/pings` returns `{ success: true, data: { items, next_cursor } }`. Each item contains `id`, `vehicle_id`, `lat`, `lng`, `speed_kmh`, `battery_percent`, `heading_deg` and the server receipt time `created_at`. The default page size is 50; `limit` must be an integer from 1 to 200.

Pass `next_cursor` as `before` to read the next page. A null cursor means the page reached the end. Reports sort by `created_at` descending, then `id` descending to resolve equal timestamps. Newer reports do not shift subsequent pages; refresh without a cursor to see them. This is not a frozen snapshot across requests. Invalid queries and unknown or other-vehicle cursors return 400; a missing vehicle returns 404. An existing vehicle without reports returns an empty page. Stored reports from earlier versions remain readable.

In server mode, select a vehicle and open its Position history section in the dispatch details. Each page shows up to 20 reports with receipt time, coordinates, speed, battery and heading. Older reports loads the next page; Refresh history returns to the newest page. History does not auto-refresh with fleet polling. Failed requests preserve the current page and offer a retry. The browser demo explains that report history requires the server; it does not store reports.

## Testing

```bash
npm test
```

104 server tests cover the routes, validation errors, status transitions, alert rules, metrics and the route heuristic (including a case where it is not optimal) using in-memory SQLite. Failure-injection tests verify delivery and telemetry rollback and retry after rejected database writes, including threshold alerts and multiple delivery updates. 160 client tests cover the console with React Testing Library against a `fetch` stub, the demo backend and the demo bar, plus the stop planner: the CSV reader, map fitting, 2-opt (never longer than its input, with a pinned result), haversine distance, time-window warnings, GPX validity, link splitting, the browser workspace store, the offline worker and update notice, the built page's Content-Security-Policy, and the planner screens with accessibility checks. Timers are faked, so the suites do not sleep. CI runs lint, tests, both builds and a Docker build on Node 22 and 24.

The client suite includes automated accessibility checks (axe, WCAG 2 A and AA rules) for the map view, the table view and the new delivery dialog. Color contrast is checked outside jsdom, because jsdom does not compute colors.

Expected API validation failures return HTTP 400, and missing delivery or vehicle resources return HTTP 404. An unknown vehicle supplied for delivery creation or assignment remains a validation error (400). Unexpected service or storage failures return HTTP 500 with `Internal Server Error`; database details are not returned to clients. Failed delivery commands and telemetry reports still roll back their writes.

## Deployment

- **Docker:** `docker compose up --build`, then open http://localhost:4000. The database lives in the `logiroute-data` volume.
- **GitHub Pages:** `.github/workflows/pages.yml` builds with `npm run build:pages` and deploys `client/dist` when the repository is public.

## Design notes and limitations

- Route order is a nearest-neighbour heuristic. It is quick and predictable and can produce a longer tour than the best one. Legs are straight lines, not streets, and ETAs assume 30 km/h with no traffic or service time.
- The sample map is schematic: the bay, lake and streets are rough shapes, and coordinates outside 59.400..59.455 N and 24.690..24.830 E are clamped to the edge of the picture. The workspace map has no decoration and fits whatever stops are loaded; it uses an equirectangular projection, so it suits a city or a region and not stops that span continents or the 180th meridian.
- Planning in your workspace is nearest neighbour plus 2-opt. Routes over 800 stops skip the 2-opt pass. There are no vehicle capacities and no time-window solver.
- The console polls the API every 3.5 seconds. There is no push channel, so it is not a live tracker; positions are whatever the last ping said.
- Position pings can be read through the paginated API and console. History refresh is manual and is unavailable in the browser demo.
- There is no authentication, and vehicles and zones cannot be created from the console.
- SQLite calls are synchronous. Delivery commands and telemetry reports each use a transaction; separate requests are independent. Reports have no idempotency key, so resending a successfully committed report stores another ping.
- Zones are circles only.

The decisions behind these choices are in [docs/adr](docs/adr).

## Roadmap

- Road-aware distances and a solver that plans around time windows.
- Vehicle and zone management in the console.
- Idempotency keys for safely retrying position reports.

## License

MIT, see [LICENSE](LICENSE).
