# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.2.0] - 2026-12-18

### Added

- Position history in the dispatch console. With the server running, select a vehicle and open Position history in the dispatch details to read its stored reports 20 at a time. The page for sample data says the history needs the server, and your workspace does not show it. The API serves them newest first at `GET /api/vehicles/:id/pings`, with cursor paging.
- `GET /livez` (answers while the process runs) and `GET /readyz` (checks the database, and answers 503 once shutdown has started). `/api/health` stays.
- Graceful shutdown. On SIGTERM or SIGINT the server goes unready, stops accepting connections, closes idle ones, finishes running requests, closes the database and exits, or exits with code 1 after `SHUTDOWN_TIMEOUT_MS` (10 seconds).
- Strong `ETag` headers on single vehicles and deliveries, and `If-Match` on the three change routes: an older tag answers 412 and changes nothing. `If-Match` is optional.
- Structured JSON logs on standard output (startup, shutdown, requests, refused requests, server errors), a request id on every request (`X-Request-Id` is kept when valid and always echoed), and redaction of authorization headers, cookies and secrets. `LOG_LEVEL` sets the level.
- Rate limits: 600 requests a minute for `/api` and 120 a minute for POST and PATCH per client address, answered with 429 and `Retry-After`. `RATE_LIMIT_WINDOW_SECONDS`, `RATE_LIMIT_MAX` and `RATE_LIMIT_WRITE_MAX` change them.
- `TRUST_PROXY` (a number of proxy hops) and `CORS_ORIGINS` (a list of origins). The server checks its settings when it starts.
- The schema version is stored in `PRAGMA user_version`, and a database written by a newer version is refused.
- The workspace now asks the browser to keep it when storage runs low and says whether the browser agreed.
- The new delivery dialog shows a failed submit in a "There is a problem" summary that takes focus and links to the field.

### Changed

- API errors are `application/problem+json` documents with `type`, `title`, `status`, `detail` and `instance`. `success` and `error` are still sent, with the same text as before.
- Request bodies are limited to 16 KB (413) and must be JSON (415). A field or query parameter a route does not list, a list or object where one value belongs, an over-long text, a zone color that is not `#` and six hex digits, and an id that is not 1 to 64 plain characters now answer 400.
- CORS is off by default. Before, every origin was allowed. List the origins that need it in `CORS_ORIGINS`.
- SQLite connections also set `synchronous=NORMAL`.
- The normal client build keeps fonts as files, as the Pages build already did, so the server's Content-Security-Policy can refuse data fonts.
- The container health check calls `/livez` with node and compose no longer overrides it. CI now also checks `/livez`, `/readyz`, the container health state and a clean stop.
- The console keeps what it shows when a refresh fails or is limited, instead of emptying the lists, and reads error text from problem responses.

### Fixed

- Delivery and vehicle updates, and telemetry reports, are applied in one transaction each, so a failed write leaves the previous state.
- Storage failures answer with a fixed 500 and no database details.
- At narrow widths the sticky status bar and the toast could hide the control that had focus. Scrolling now leaves room below them.
- After removing a vehicle or clearing the workspace, focus moves to the Vehicles or the empty workspace heading instead of falling back to the page.
- When a save fails, for example because browser storage is full, the status bar says to export a CSV and free space, and the change stays on screen.

### Security

- Security headers on every response: a Content-Security-Policy with no external source, Strict-Transport-Security, `nosniff`, a strict referrer policy, a Permissions-Policy that denies camera, microphone and geolocation, Cross-Origin-Opener-Policy `same-origin`, no `X-Powered-By`, and `Cache-Control: no-store` on `/api`.
- Server errors never return stack traces, SQL or file paths.
- Updated `body-parser`, `proxy-addr` and `qs` to patched versions.
- Workflow actions are pinned to commit SHAs.

## [1.1.0] - 2026-12-13

### Added

- A stop planner for your own deliveries on the Pages build. Switch Data source to "Your workspace", then import stops from a CSV file or pasted text with the columns name, lat and lng and, optionally, vehicle, window_start, window_end, service_minutes, address and notes. The header row is required; a byte order mark, CRLF line ends, quoted values and semicolon files with decimal commas are read. Latitude and longitude are checked, a minority of bad rows is skipped and listed with its line in the file, and a file where half or more of the rows are bad is refused.
- A map that fits whatever stops are loaded, with a scale bar. It is plain SVG with no map tiles, no geocoding and no requests to other hosts. The Tallinn bay and streets stay on the sample data only.
- Route planning per vehicle: nearest neighbour first, then a 2-opt pass, with haversine distances. The depot is the first stop or one you choose. Average speed, time at each stop, departure time and whether vehicles return to the depot can be edited.
- Totals per vehicle (distance, driving time and the time the vehicle is back or done), and time windows shown as warnings: an arrival after a window closes is marked late with the minutes, and an early arrival shows the wait. The plan is not changed to fit windows.
- Manual changes to a route: move a stop up or down with buttons, drag it, or move it to another vehicle or to none. Add, rename and remove vehicles.
- Exports: the plan as CSV (the same file can be imported again), GPX with one route per vehicle, and a Google Maps directions link per vehicle, split into parts of at most 10 waypoints. The links are plain text until you open one.
- The workspace is saved in this browser (IndexedDB) with a revision check, so a change made in another tab is picked up instead of overwritten. Saved data that cannot be read is explained and can be cleared. Importing over a saved workspace says how many stops and vehicles it replaces.
- Live telemetry, pings, alerts and fleet counts are hidden in your workspace, since they need a server. They stay in the sample data.
- Offline use. After one visit the Pages build loads without a network. When a new version is published the page shows "A new version is ready." with a Reload button and never reloads by itself.
- A Content-Security-Policy for the Pages build that allows no other hosts, a line on the page saying your stops stay in this browser and that the tool plans routes from your stop list and does not track vehicles, and a quiet reminder to export a CSV after you change the plan.
- Automated accessibility checks (axe, WCAG 2 A and AA rules) for the map view, the table view and the new delivery dialog. The checks found no violations, so no UI changes were needed.
- A test that checks every sideways scroll area (route map and stops table) is a named region reachable by keyboard, so the fix cannot regress unnoticed.
- Tests for the CSV reader, the map fitting, 2-opt (never longer than its input, with a pinned result), haversine distance, time-window warnings, GPX validity, link splitting, the workspace store and the screens, with accessibility checks for each new screen.

### Fixed

- The route map no longer clamps stops to central Tallinn when you plan your own stops; it fits the stops that are loaded.
- The planning speed is no longer fixed at 30 km/h in your workspace. `planRoute` and `buildFleetRoutes` take an optional average speed and default to 30 km/h.

## [1.0.0] - 2026-10-02

### Added

- Route map of central Tallinn as inline SVG with numbered stops, one planned route per vehicle, zones, pending drop-offs and a text description, plus a table view of the same stops.
- Stop order per vehicle from a nearest-neighbour heuristic, with straight-line leg distances and ETAs at a planning speed of 30 km/h.
- Stop timeline, vehicle list, delivery list, alert list and a position ping form in a single dispatch column, with a status bar of fleet counts.
- New delivery dialog that reports validation errors from the API without closing.
- Shared rules in `shared/` (geometry, validation, status transitions, alert evaluation, ETAs, metrics, route planning) used by the server and the client.
- In-browser demo backend with fixed sample data, a demo bar, and a Pages build (`npm run build:pages`) that works under the `/logiroute/` base path.
- GitHub Actions workflows: CI on Node 22 and 24 (lint, tests, builds, Docker build) and a Pages workflow that deploys only when the repository is public.
- Server tests for routes, validation and rules, and client tests for the console, the demo backend and the demo bar.
- Architecture decision records, MIT license, environment examples and package metadata.

### Fixed

- Delivery coordinates are validated before distance and ETA are calculated (finite numbers in range, zero allowed, strings and `null` rejected).
- Delivery statuses move one step forward only, and a vehicle is required once a delivery is dispatched.
- Vehicles in maintenance can no longer be assigned deliveries, and a vehicle with active deliveries cannot be set idle or into maintenance.
- Metrics count completed deliveries and alerts from the last 24 hours; completed deliveries used to be counted without a time limit.
- Malformed JSON bodies get a 400 response, unknown `/api` paths a 404, and unknown vehicles and deliveries a 404 instead of a 500.
- The alert limit is clamped, and the client metrics fallback uses the field names the API returns.
- The low-battery shortcut picks a vehicle that is still above the threshold so it raises an alert.
- The database file is ignored by git, the start script and Docker entry point match the compiled output, and the image serves the built client.
