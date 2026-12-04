'use strict';

/**
 * Calendar days in the school's time zone. A vendor picks days ("2026-12-01" to "2026-12-07"); the database stores
 * instants. These helpers turn a day into the instant its local midnight happens, so "December 1st" means the
 * school's December 1st whatever time zone the server runs in, and daylight saving changes are handled.
 */
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 3600 * 1000;

/** True for a real calendar day written as YYYY-MM-DD (so 2026-02-30 is not). */
function isDay(text) {
	const m = DAY.exec(String(text));
	if (!m) return false;
	const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
	const t = new Date(Date.UTC(y, mo - 1, d));
	return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/** How far ahead of UTC the zone is at this instant, in milliseconds. */
function offsetMs(instant, timeZone) {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
			.formatToParts(instant)
			.map((p) => [p.type, p.value]),
	);
	const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
	return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** The instant a day starts (local midnight) in the zone. */
function startOfDay(day, timeZone) {
	const [y, m, d] = day.split('-').map(Number);
	const guess = Date.UTC(y, m - 1, d);
	let start = guess - offsetMs(new Date(guess), timeZone);
	start = guess - offsetMs(new Date(start), timeZone); // again, in case the offset changed (daylight saving) between the two instants
	return new Date(start);
}

/** The calendar day (YYYY-MM-DD) an instant falls on in the zone. */
function dayOf(instant, timeZone) {
	return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(instant);
}

/** The day `n` days after (or before, if negative) a YYYY-MM-DD day. */
function addDays(day, n) {
	const [y, m, d] = day.split('-').map(Number);
	return new Date(Date.UTC(y, m - 1, d) + n * DAY_MS).toISOString().slice(0, 10);
}

/** Whole days from one day to another (a to b), both YYYY-MM-DD. */
function daysBetween(a, b) {
	const t = (x) => Date.UTC(...x.split('-').map((v, i) => (i === 1 ? Number(v) - 1 : Number(v))));
	return Math.round((t(b) - t(a)) / DAY_MS);
}

/** The instants that bound whole days: from the start of `from` up to (not including) the start of the day after `to`. */
function rangeBounds(from, to, timeZone) {
	return { start: startOfDay(from, timeZone), end: startOfDay(addDays(to, 1), timeZone) };
}

module.exports = { isDay, startOfDay, dayOf, addDays, daysBetween, rangeBounds };
