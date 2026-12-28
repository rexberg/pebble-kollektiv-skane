# Changelog

One section per release, newest first. `tools/release.sh` copies the section for the version in
`package.json` into the GitHub release, and the same text goes into the Rebble developer portal's
release notes. Keep each section user-facing: what changed for someone wearing the watch.

## [Unreleased]

## [1.0.0] - 2026-12-28

First release: live Skånetrafiken departures on your Pebble Time 2.

- **Favourite trips and stops.** Set them up on your phone, with line, direction and platform filters. Each one in the list previews the last departure and the next two.
- **Departure board** with live times, delays, cancellations and platforms. Departures without live data are marked as scheduled.
- **Departure details** and arrival times along the trip.
- **Live vehicle map** showing where your bus or train is on its route (needs the optional GTFS Regional key).
- Works offline with the last board cached, and touch and button navigation both work.
- Demo mode until you add a free Trafiklab API key in the settings.

Transit data from Trafiklab.se (CC BY 4.0). Not affiliated with Skånetrafiken.
