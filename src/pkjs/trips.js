// Trips (origin -> destination): of the departures at the origin, keep those whose trip also
// arrives at the destination later, and attach that arrival. Two requests (departures at A,
// arrivals at B) instead of one trip lookup per departure; matched by GTFS trip_id.
var toEpoch = require('./time').stockholmToEpoch;

// arrivalJsons: Trafiklab /arrivals responses (nulls allowed, e.g. a failed second window).
function arrivalIndex(arrivalJsons) {
  var idx = {};
  arrivalJsons.forEach(function (json) {
    ((json && json.arrivals) || []).forEach(function (a) {
      var id = a && a.trip && a.trip.trip_id;
      var t = a && (toEpoch(a.realtime) || toEpoch(a.scheduled));
      if (id && t) idx[String(id)] = { t: t, rt: !!a.is_realtime, cancelled: !!a.canceled };
    });
  });
  return idx;
}

// deps: normalized departures at the origin. Returns copies with arr (epoch) and arrCancelled.
function match(deps, arrivalJsons) {
  var idx = arrivalIndex(arrivalJsons);
  var out = [];
  deps.forEach(function (d) {
    var a = d.tripId && idx[d.tripId];
    if (!a || a.t < d.pred) return;	// not via the destination, or the reverse direction
    out.push(Object.assign({}, d, { arr: a.t, arrCancelled: a.cancelled }));
  });
  return out;
}

module.exports = { match: match, arrivalIndex: arrivalIndex };
