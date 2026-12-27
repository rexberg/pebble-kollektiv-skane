// Formatting helpers shared by screens. Times are epoch seconds.
export const nowSec = () => Math.floor(Date.now() / 1000);

export function clock(epoch) {
	const d = new Date(epoch * 1000);
	return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
}

// Countdown label: "Now" under a minute, minutes up to an hour, clock time beyond.
export function countdown(pred, now) {
	const s = pred - now;
	if (s < 60) return { big: "Now", small: "" };
	const m = Math.floor(s / 60);
	if (m >= 60) return { big: clock(pred), small: "" };
	return { big: String(m), small: "min" };
}

export function delayText(sec) {
	const m = Math.round(sec / 60);
	if (!m) return "";
	return (m > 0 ? "+" : "") + m + " min";
}

// Trim text with ".." until it fits maxWidth.
export function fit(render, text, font, maxWidth) {
	if (render.getTextWidth(text, font) <= maxWidth) return text;
	let t = text;
	while (t.length > 1 && render.getTextWidth(t + "..", font) > maxWidth)
		t = t.slice(0, -1);
	return t.trimEnd() + "..";
}
