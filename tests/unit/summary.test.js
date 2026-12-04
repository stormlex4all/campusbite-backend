'use strict';

jest.mock('../../src/config', () => ({ get: () => ({ timezone: 'America/New_York' }) }));
jest.mock('../../src/modules/listings/listing.model', () => ({ aggregate: jest.fn(), find: jest.fn(), countDocuments: jest.fn() }));
jest.mock('../../src/modules/reservations/reservation.model', () => ({ aggregate: jest.fn(), find: jest.fn(), countDocuments: jest.fn(), updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }) }));

const Listing = require('../../src/modules/listings/listing.model');
const Reservation = require('../../src/modules/reservations/reservation.model');
const service = require('../../src/modules/summary/summary.service');
const { summaryQuery } = require('../../src/modules/summary/summary.validators');

const vendor = { _id: '64b000000000000000000001' };
const now = new Date('2026-12-04T02:00:00Z'); // 9 pm on Dec 3 in New York (still Dec 4 in UTC)
const sorted = (rows) => ({ sort: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), populate: jest.fn().mockResolvedValue(rows), then: undefined });
const listingQuery = (rows) => {
	const q = { sort: jest.fn().mockReturnThis(), limit: jest.fn().mockResolvedValue(rows) };
	return q;
};

beforeEach(() => {
	jest.clearAllMocks();
	Reservation.updateMany.mockResolvedValue({ modifiedCount: 0 });
	Listing.aggregate.mockResolvedValue([{ _id: null, listings: 3, initial: 30, current: 28 }]);
	Reservation.aggregate.mockResolvedValue([
		{ _id: 'collected', portions: 9, reservations: 4, valueCents: 4050 },
		{ _id: 'cancelled', portions: 3, reservations: 2, valueCents: 1350 },
		{ _id: 'missed', portions: 2, reservations: 1, valueCents: 900 },
		{ _id: 'active', portions: 1, reservations: 1, valueCents: 450 },
	]);
	Listing.find.mockReturnValue(listingQuery([{ _id: 'l1', title: 'Wrap', priceCents: 450, quantityTotal: 5, quantityAvailable: 0, pickupStart: now, pickupEnd: now }]));
	Listing.countDocuments.mockResolvedValue(1);
	Reservation.find.mockReturnValue(sorted([]));
	Reservation.countDocuments.mockResolvedValue(0);
});

describe('summarize', () => {
	test('counts portions by outcome and adds up only the collected sales, from each reservation\'s own price', async () => {
		const s = await service.summarize(vendor, { from: '2026-12-01', to: '2026-12-03' }, now);
		expect(s.portions).toEqual({ listed: 30, adjusted: -2, collected: 9, cancelled: 3, missed: 2, reserved: 1 });
		expect(s.collectedValue).toBe(40.5);
		expect(s.collectedReservations).toBe(4);
		expect(s.listings).toBe(3);
	});

	test('every query is limited to this vendor', async () => {
		await service.summarize(vendor, { from: '2026-12-01', to: '2026-12-03' }, now);
		expect(Listing.aggregate.mock.calls[0][0][0].$match.vendor).toBe(vendor._id);
		expect(Reservation.aggregate.mock.calls[0][0][0].$match.vendor).toBe(vendor._id);
		expect(Listing.find.mock.calls[0][0].vendor).toBe(vendor._id);
		expect(Reservation.find.mock.calls[0][0].vendor).toBe(vendor._id);
		expect(Reservation.updateMany.mock.calls[0][0].vendor).toBe(vendor._id);
	});

	test('the range runs from the start of the first day to the start of the day after the last, in the school\'s time zone', async () => {
		await service.summarize(vendor, { from: '2026-12-01', to: '2026-12-03' }, now);
		const { pickupStart } = Listing.aggregate.mock.calls[0][0][0].$match;
		expect(pickupStart.$gte.toISOString()).toBe('2026-12-01T05:00:00.000Z');
		expect(pickupStart.$lt.toISOString()).toBe('2026-12-04T05:00:00.000Z');
	});

	test('without dates it shows the last 7 days up to today in the school\'s time zone', async () => {
		const s = await service.summarize(vendor, {}, now);
		expect(s.range).toMatchObject({ from: '2026-11-27', to: '2026-12-03' });
	});

	test('uncollected reservations are saved as missed before counting', async () => {
		await service.summarize(vendor, {}, now);
		expect(Reservation.updateMany.mock.invocationCallOrder[0]).toBeLessThan(Reservation.aggregate.mock.invocationCallOrder[0]);
	});

	test('older listings with no recorded first quantity fall back to their total', async () => {
		await service.summarize(vendor, {}, now);
		const group = Listing.aggregate.mock.calls[0][0][1].$group;
		expect(group.initial).toEqual({ $sum: { $ifNull: ['$quantityInitial', '$quantityTotal'] } });
	});

	test('an empty range is all zeros, not an error', async () => {
		Listing.aggregate.mockResolvedValue([]);
		Reservation.aggregate.mockResolvedValue([]);
		const s = await service.summarize(vendor, {}, now);
		expect(s.portions).toEqual({ listed: 0, adjusted: 0, collected: 0, cancelled: 0, missed: 0, reserved: 0 });
		expect(s.collectedValue).toBe(0);
	});

	test('active listings and upcoming pickups only include what is still ahead', async () => {
		await service.summarize(vendor, {}, now);
		expect(Listing.find.mock.calls[0][0]).toMatchObject({ status: 'active', pickupEnd: { $gt: now } });
		expect(Reservation.find.mock.calls[0][0]).toMatchObject({ status: 'active', pickupEnd: { $gt: now } });
	});
});

describe('summaryQuery', () => {
	test('both dates are optional', () => expect(summaryQuery.safeParse({}).success).toBe(true));
	test('accepts a range', () => expect(summaryQuery.safeParse({ from: '2026-12-01', to: '2026-12-07' }).success).toBe(true));
	test('rejects a bad date, an end before the start, and a range over a year', () => {
		expect(summaryQuery.safeParse({ from: '2026-02-30' }).success).toBe(false);
		expect(summaryQuery.safeParse({ from: '2026-12-07', to: '2026-12-01' }).success).toBe(false);
		expect(summaryQuery.safeParse({ from: '2025-01-01', to: '2026-12-01' }).success).toBe(false);
	});
});
