'use strict';

jest.mock('../../src/modules/reservations/reservation.model', () => ({ findOne: jest.fn(), find: jest.fn(), findOneAndUpdate: jest.fn(), countDocuments: jest.fn(), updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }) }));
jest.mock('../../src/core/EventBus', () => {
	const publish = jest.fn().mockResolvedValue({});
	return { getInstance: () => ({ publish }), publish };
});

const Reservation = require('../../src/modules/reservations/reservation.model');
const EventBus = require('../../src/core/EventBus');
const service = require('../../src/modules/reservations/pickup.service');
const { normalizePickupCode } = require('../../src/utils/pickupCode');
const { presentVendorReservation } = require('../../src/modules/reservations/reservation.presenter');
const v = require('../../src/modules/reservations/pickup.validators');

const at = (h) => new Date(Date.now() + h * 3600 * 1000);
const vendor = { _id: '64b000000000000000000001' };
const actor = { _id: '64b0000000000000000000v1', name: 'Val', email: 'val@campusbite.test', role: 'vendor' };
const reservation = (over = {}) => ({
	_id: '64b0000000000000000000r1',
	customer: { _id: '64b0000000000000000000c1', name: 'Sam' },
	listing: '64b0000000000000000000a1',
	vendor: vendor._id,
	title: 'Veggie Wrap',
	quantity: 2,
	unitPriceCents: 450,
	totalCents: 900,
	pickupStart: at(-1),
	pickupEnd: at(1),
	pickupCode: 'K7M2-9QXP',
	status: 'active',
	collectedAt: null,
	cancelledAt: null,
	...over,
});

// Reservation.findOne(...).populate(...) and findOneAndUpdate(...).populate(...)
const chain = (value) => ({ populate: jest.fn().mockResolvedValue(value), then: undefined });

let stored;
beforeEach(() => {
	jest.clearAllMocks();
	stored = reservation();
	Reservation.findOne.mockImplementation(() => chain(stored));
	Reservation.findOneAndUpdate.mockImplementation(() => chain(reservation({ status: 'collected', collectedAt: new Date() })));
});

describe('normalizePickupCode', () => {
	test.each([
		['K7M2-9QXP', 'K7M2-9QXP'],
		['k7m2-9qxp', 'K7M2-9QXP'],
		['  K7M2 9QXP ', 'K7M2-9QXP'],
		['K7M29QXP', 'K7M2-9QXP'],
	])('accepts %p', (input, expected) => expect(normalizePickupCode(input)).toBe(expected));

	test.each(['', 'K7M2', 'K7M2-9QXPP', 'K7M2-9QX0', 'K7M2-9QXI', null, undefined])('rejects %p', (input) => expect(normalizePickupCode(input)).toBeNull());
});

describe('lookup', () => {
	test('searches only this vendor\'s reservations, using the normalised code', async () => {
		const r = await service.lookup(vendor, ' k7m2 9qxp');
		expect(Reservation.findOne).toHaveBeenCalledWith({ pickupCode: 'K7M2-9QXP', vendor: vendor._id });
		expect(r.pickupCode).toBe('K7M2-9QXP');
	});

	test('a malformed code is 422 INVALID_PICKUP_CODE and never queries the database', async () => {
		await expect(service.lookup(vendor, 'hello')).rejects.toMatchObject({ statusCode: 422, code: 'INVALID_PICKUP_CODE' });
		expect(Reservation.findOne).not.toHaveBeenCalled();
	});

	test('another store\'s code looks the same as an unknown one: 404', async () => {
		stored = null;
		await expect(service.lookup(vendor, 'K7M2-9QXP')).rejects.toMatchObject({ statusCode: 404, code: 'RESERVATION_NOT_FOUND' });
	});
});

describe('collect', () => {
	test('marks an active reservation collected inside its window with one conditional update, and publishes the event', async () => {
		const now = new Date();
		const r = await service.collect(vendor, stored._id, actor, now);
		const [filter, update] = Reservation.findOneAndUpdate.mock.calls[0];
		expect(filter).toMatchObject({ _id: stored._id, vendor: vendor._id, status: 'active', pickupStart: { $lte: now }, pickupEnd: { $gt: now } });
		expect(update).toEqual({ $set: { status: 'collected', collectedAt: now, collectedBy: actor._id } });
		expect(r.status).toBe('collected');
		expect(EventBus.publish).toHaveBeenCalledWith('reservation.collected', expect.objectContaining({ entity: expect.objectContaining({ type: 'reservation' }) }));
	});

	test('someone else\'s reservation is 404 and nothing changes', async () => {
		stored = null;
		await expect(service.collect(vendor, '64b0000000000000000000r9', actor)).rejects.toMatchObject({ statusCode: 404 });
		expect(Reservation.findOneAndUpdate).not.toHaveBeenCalled();
	});

	test.each([
		['collected', 'ALREADY_COLLECTED'],
		['cancelled', 'RESERVATION_CANCELLED'],
		['missed', 'RESERVATION_MISSED'],
	])('a %s reservation cannot be collected (409 %s)', async (status, code) => {
		stored = reservation({ status });
		await expect(service.collect(vendor, stored._id, actor)).rejects.toMatchObject({ statusCode: 409, code });
		expect(Reservation.findOneAndUpdate).not.toHaveBeenCalled();
		expect(EventBus.publish).not.toHaveBeenCalled();
	});

	test('before the pickup window opens: 409 PICKUP_NOT_STARTED', async () => {
		stored = reservation({ pickupStart: at(1), pickupEnd: at(3) });
		await expect(service.collect(vendor, stored._id, actor)).rejects.toMatchObject({ statusCode: 409, code: 'PICKUP_NOT_STARTED' });
		expect(Reservation.findOneAndUpdate).not.toHaveBeenCalled();
	});

	test('after the pickup window ends: 409 PICKUP_WINDOW_ENDED', async () => {
		stored = reservation({ pickupStart: at(-3), pickupEnd: at(-1) });
		await expect(service.collect(vendor, stored._id, actor)).rejects.toMatchObject({ statusCode: 409, code: 'PICKUP_WINDOW_ENDED' });
	});

	test('if it is cancelled between the check and the update, the vendor is told why', async () => {
		let reads = 0;
		Reservation.findOne.mockImplementation(() => chain(reads++ === 0 ? stored : reservation({ status: 'cancelled' })));
		Reservation.findOneAndUpdate.mockImplementation(() => chain(null));
		await expect(service.collect(vendor, stored._id, actor)).rejects.toMatchObject({ statusCode: 409, code: 'RESERVATION_CANCELLED' });
		expect(EventBus.publish).not.toHaveBeenCalled();
	});
});

describe('queue', () => {
	test('defaults to active reservations of this vendor, soonest pickup first', async () => {
		const sort = jest.fn().mockReturnThis();
		const query = { sort, skip: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), populate: jest.fn().mockResolvedValue([stored]) };
		Reservation.find.mockReturnValue(query);
		Reservation.countDocuments.mockResolvedValue(1);
		const { items, meta } = await service.queue(vendor, {});
		expect(Reservation.find).toHaveBeenCalledWith({ vendor: vendor._id, status: 'active' });
		expect(sort).toHaveBeenCalledWith({ pickupStart: 1, _id: 1 });
		expect(items).toHaveLength(1);
		expect(meta.total).toBe(1);
	});

	test('"all" drops the status filter', async () => {
		const query = { sort: jest.fn().mockReturnThis(), skip: jest.fn().mockReturnThis(), limit: jest.fn().mockReturnThis(), populate: jest.fn().mockResolvedValue([]) };
		Reservation.find.mockReturnValue(query);
		Reservation.countDocuments.mockResolvedValue(0);
		await service.queue(vendor, { status: 'all' });
		expect(Reservation.find).toHaveBeenCalledWith({ vendor: vendor._id });
	});
});

describe('presentVendorReservation', () => {
	test('can be collected only while active and inside the window', () => {
		const now = new Date();
		expect(presentVendorReservation(reservation(), now)).toMatchObject({ window: 'open', canCollect: true, customerName: 'Sam', total: 9 });
		expect(presentVendorReservation(reservation({ pickupStart: at(1), pickupEnd: at(2) }), now)).toMatchObject({ window: 'upcoming', canCollect: false });
		expect(presentVendorReservation(reservation({ pickupStart: at(-2), pickupEnd: at(-1) }), now)).toMatchObject({ window: 'ended', canCollect: false });
		expect(presentVendorReservation(reservation({ status: 'collected' }), now).canCollect).toBe(false);
	});
});

describe('validators', () => {
	test('collecting needs the payment confirmation', () => {
		expect(v.collectBody.safeParse({}).success).toBe(false);
		expect(v.collectBody.safeParse({ paymentConfirmed: false }).success).toBe(false);
		expect(v.collectBody.safeParse({ paymentConfirmed: true }).success).toBe(true);
	});
	test('look-up needs a code', () => {
		expect(v.lookupQuery.safeParse({}).success).toBe(false);
		expect(v.lookupQuery.safeParse({ code: '  ' }).success).toBe(false);
		expect(v.lookupQuery.safeParse({ code: 'K7M2-9QXP' }).success).toBe(true);
	});
});
