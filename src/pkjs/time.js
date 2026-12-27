// Converts Trafiklab local timestamps ("YYYY-MM-DDTHH:mm:ss", Europe/Stockholm,
// no offset) to UTC epoch seconds, independent of the phone's timezone.

function lastSundayUtc(year, month) {
  // month: 0-based. Returns epoch ms of the last Sunday of that month at 01:00 UTC.
  var d = new Date(Date.UTC(year, month + 1, 0, 1, 0, 0));
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d.getTime();
}

// EU summer time: last Sunday of March 01:00 UTC to last Sunday of October 01:00 UTC.
function isStockholmDst(utcMs) {
  var y = new Date(utcMs).getUTCFullYear();
  return utcMs >= lastSundayUtc(y, 2) && utcMs < lastSundayUtc(y, 9);
}

function stockholmToEpoch(str) {
  if (typeof str !== 'string') return null;
  var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/.exec(str);
  if (!m) return null;
  var asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  var summer = asUtc - 2 * 3600e3;
  var utc = isStockholmDst(summer) ? summer : asUtc - 3600e3;
  return Math.floor(utc / 1000);
}

// Epoch seconds -> "YYYY-MM-DDTHH:mm" Stockholm local time (for Trafiklab's start-time parameter).
function epochToStockholm(sec) {
  var ms = sec * 1000;
  var d = new Date(ms + (isStockholmDst(ms) ? 2 : 1) * 3600e3);
  var p = function (n) { return (n < 10 ? '0' : '') + n; };
  return d.getUTCFullYear() + '-' + p(d.getUTCMonth() + 1) + '-' + p(d.getUTCDate()) + 'T' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
}

module.exports = { stockholmToEpoch: stockholmToEpoch, epochToStockholm: epochToStockholm, isStockholmDst: isStockholmDst };
