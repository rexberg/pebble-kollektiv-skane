// Last-known stops list and boards, persisted on the watch for offline display.
// Raw protocol strings are stored: compact and already validated by the decoder.
function get(k) {
	try { return localStorage.getItem(k); } catch { return null; }
}
function set(k, v) {
	try { localStorage.setItem(k, v); } catch (e) { console.log("cache write failed: " + e); }
}
export const loadStops = () => get("stops");
export const saveStops = data => set("stops", data);
export const loadBoard = name => get("b:" + name);
export const saveBoard = (name, data) => set("b:" + name, data);

// Remembered destination per favourite stop + line + direction (for "Arrives <stop> 11:52").
const destKey = (stopName, d) => "d:" + stopName + "|" + d.line + "|" + d.dest;
export const loadDest = (stopName, d) => get(destKey(stopName, d)) || "";
export const saveDest = (stopName, d, name) => set(destKey(stopName, d), name || "");
