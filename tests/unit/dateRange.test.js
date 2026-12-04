'use strict';

const { isDay, startOfDay, dayOf, addDays, daysBetween, rangeBounds } = require('../../src/utils/dateRange');

// New York has fixed, well-known rules (UTC-5 in winter, UTC-4 in summer, clocks change on Mar 8 and Nov 1, 2026), so these tests do not depend on how a computer's time zone data treats Alberta.
const EDM = 'America/New_York';

describe('isDay', () => {
	test.each(['2026-12-31', '2024-02-29'])('accepts %s', (d) => expect(isDay(d)).toBe(true));
	test.each(['2026-02-30', '2026-13-01', '2026-1-1', 'tomorrow', '', undefined])('rejects %p', (d) => expect(isDay(d)).toBe(false));
});

describe('startOfDay in the school\'s time zone', () => {
	test('winter: the zone is 5 hours behind UTC', () => expect(startOfDay('2026-12-01', EDM).toISOString()).toBe('2026-12-01T05:00:00.000Z'));
	test('summer: 4 hours behind', () => expect(startOfDay('2026-07-01', EDM).toISOString()).toBe('2026-07-01T04:00:00.000Z'));
	test('the day daylight saving starts is 23 hours long', () => {
		const { start, end } = rangeBounds('2026-03-08', '2026-03-08', EDM);
		expect((end - start) / 3600000).toBe(23);
	});
	test('the day it ends is 25 hours long', () => {
		const { start, end } = rangeBounds('2026-11-01', '2026-11-01', EDM);
		expect((end - start) / 3600000).toBe(25);
	});
	test('UTC needs no shift', () => expect(startOfDay('2026-12-01', 'UTC').toISOString()).toBe('2026-12-01T00:00:00.000Z'));
});

describe('days', () => {
	test('dayOf uses the zone, not UTC: 9 pm on Dec 3 in the zone is already Dec 4 in UTC', () => {
		expect(dayOf(new Date('2026-12-04T02:00:00Z'), EDM)).toBe('2026-12-03');
	});
	test('addDays crosses months and years', () => {
		expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
		expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
	});
	test('daysBetween', () => expect(daysBetween('2026-12-01', '2026-12-07')).toBe(6));
});
