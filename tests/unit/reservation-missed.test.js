'use strict';

jest.mock('../../src/modules/listings/listing.model', () => ({ updateOne: jest.fn(), findById: jest.fn() }));
jest.mock('../../src/modules/vendors/vendor.model', () => ({}));
jest.mock('../../src/modules/reservations/reservation.model', () => ({
	find: jest.fn(),
	findOne: jest.fn(),
	countDocuments: jest.fn(),
	updateMany: jest.fn().mockResolvedValue({ modifiedCount: 1 }),
}));
jest.mock('../../src/core/Database', () => ({ getInstance: () => ({ withTransaction: (work) => work(null) }) }));
jest.mock('../../src/core/EventBus', () => ({ getInstance: () => ({ publish: jest.fn() }) }));

const Listing = require('../../src/modules/listings/listing.model');
const Reservation = require('../../src/modules/reservations/reservation.model');
const { markMissed } = require('../../src/modules/reservations/missed');
const service = require('../../src/modules/reservations/reservation.service');
const { presentReservation } = require('../../src/modules/reservations/reservation.presenter');

const customer = { _id: '64b0000000000000000000c1' };
const now = new Date('2026-12-03T20:00:00Z');

beforeEach(() => {
	jest.clearAllMocks();
	Reservation.updateMany.mockResolvedValue({ modifiedCount: 1 });
	const query = { sort: jest.fn().mockReturnThis(), skip: jest.fn().mockReturnThis(), limit: jest.fn().mockResolvedValue([]) };
	Reservation.find.mockReturnValue(query);
	Reservation.countDocuments.mockResolvedValue(0);
	Reservation.findOne.mockResolvedValue({ _id: 'r1' });
});

describe('markMissed', () => {
	test('only active reservations whose pickup window has ended become missed, with the time it was noticed', async () => {
		const n = await markMissed({ customer: customer._id }, now);
		expect(Reservation.updateMany).toHaveBeenCalledWith(
			{ customer: customer._id, status: 'active', pickupEnd: { $lte: now } },
			{ $set: { status: 'missed', missedAt: now } },
		);
		expect(n).toBe(1);
	});

	test('never puts food back on offer: the listing is not touched', async () => {
		await markMissed({ customer: customer._id }, now);
		expect(Listing.updateOne).not.toHaveBeenCalled();
	});
});

describe('history reads save missed reservations first, only for the signed-in customer', () => {
	test('listMine', async () => {
		await service.listMine(customer, { status: 'missed' }, now);
		expect(Reservation.updateMany.mock.calls[0][0]).toMatchObject({ customer: customer._id });
		expect(Reservation.find).toHaveBeenCalledWith({ customer: customer._id, status: 'missed' });
		expect(Reservation.updateMany.mock.invocationCallOrder[0]).toBeLessThan(Reservation.find.mock.invocationCallOrder[0]);
	});

	test('getMine', async () => {
		await service.getMine(customer, 'r1', now);
		expect(Reservation.updateMany.mock.calls[0][0]).toMatchObject({ customer: customer._id });
		expect(Reservation.updateMany.mock.invocationCallOrder[0]).toBeLessThan(Reservation.findOne.mock.invocationCallOrder[0]);
	});
});

describe('presentReservation', () => {
	test('a missed reservation shows when it was marked missed and can no longer be cancelled', () => {
		const r = {
			_id: 'r1', listing: 'l1', title: 'Wrap', quantity: 1, unitPriceCents: 450, totalCents: 450,
			pickupStart: new Date('2026-12-03T17:00:00Z'), pickupEnd: new Date('2026-12-03T19:00:00Z'),
			pickup: { storeName: 'Cafe', building: 'Main' }, pickupCode: 'K7M2-9QXP', status: 'missed', missedAt: now,
		};
		expect(presentReservation(r, now)).toMatchObject({ status: 'missed', missedAt: now, canCancel: false });
	});
});
