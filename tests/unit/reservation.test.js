'use strict';

jest.mock('../../src/modules/listings/listing.model', () => ({ findById: jest.fn(), findOneAndUpdate: jest.fn(), updateOne: jest.fn() }));
jest.mock('../../src/modules/vendors/vendor.model', () => ({ findOne: jest.fn() }));
jest.mock('../../src/modules/reservations/reservation.model', () => ({ create: jest.fn(), find: jest.fn(), countDocuments: jest.fn(), findOne: jest.fn(), updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }) }));
jest.mock('../../src/core/Database', () => ({ getInstance: () => ({ withTransaction: (work) => work(null) }) }));
jest.mock('../../src/core/EventBus', () => {
	const publish = jest.fn().mockResolvedValue({});
	return { getInstance: () => ({ publish }), publish };
});

const Listing = require('../../src/modules/listings/listing.model');
const Vendor = require('../../src/modules/vendors/vendor.model');
const Reservation = require('../../src/modules/reservations/reservation.model');
const EventBus = require('../../src/core/EventBus');
const service = require('../../src/modules/reservations/reservation.service');
const { createBody } = require('../../src/modules/reservations/reservation.validators');
const { presentReservation } = require('../../src/modules/reservations/reservation.presenter');
const { generatePickupCode, ALPHABET } = require('../../src/utils/pickupCode');

const at = (h) => new Date(Date.now() + h * 3600 * 1000);
const customer = { _id: '64b0000000000000000000c1', name: 'Sam', email: 'sam@rdpolytech.ca', role: 'customer' };
const store = { _id: '64b000000000000000000001', storeName: 'Campus Cafe', building: 'Main', counterLocation: 'Counter 2', pickupInstructions: 'Ask for Sam' };
const start = at(1);
const end = at(3);
const listing = (over = {}) => ({ _id: '64b0000000000000000000a1', vendor: store._id, title: 'Veggie Wrap', priceCents: 450, quantityAvailable: 4, pickupStart: start, pickupEnd: end, status: 'active', images: [], dietary: {}, ...over });
const expected = (over = {}) => ({ price: 4.5, pickupStart: start, pickupEnd: end, ...over });
const body = (over = {}) => ({ listingId: '64b0000000000000000000a1', quantity: 2, expected: expected(), ...over });

let current;
beforeEach(() => {
	jest.clearAllMocks();
	current = listing();
	Listing.findById.mockImplementation(async () => current);
	Vendor.findOne.mockReturnValue({ select: () => ({ lean: async () => store }) });
	Listing.findOneAndUpdate.mockResolvedValue(listing({ quantityAvailable: 2 }));
	Reservation.create.mockImplementation(async ([doc]) => [{ _id: '64b0000000000000000000r1', createdAt: new Date(), status: 'active', ...doc }]);
});

describe('reserve', () => {
	test('takes the portions with one conditional update that re-checks price, window, state and stock', async () => {
		const r = await service.reserve(customer, body());
		const [filter, update] = Listing.findOneAndUpdate.mock.calls[0];
		expect(filter).toMatchObject({ _id: current._id, status: 'active', priceCents: 450, quantityAvailable: { $gte: 2 } });
		expect(filter.pickupStart).toEqual(start);
		expect(filter.pickupEnd.$eq).toEqual(end);
		expect(update).toEqual({ $inc: { quantityAvailable: -2 } });
		expect(r).toMatchObject({ quantity: 2, unitPriceCents: 450, totalCents: 900, title: 'Veggie Wrap' });
	});

	test('the reservation keeps its own copy of the price, window and pickup place, and has a pickup code', async () => {
		const r = await service.reserve(customer, body());
		const view = presentReservation(r);
		expect(view).toMatchObject({ unitPrice: 4.5, total: 9, quantity: 2, status: 'active', payment: 'at_pickup', pickup: { storeName: 'Campus Cafe', building: 'Main', counterLocation: 'Counter 2', instructions: 'Ask for Sam' } });
		expect(view.pickupCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
	});

	test('publishes reservation.created', async () => {
		await service.reserve(customer, body());
		expect(EventBus.publish).toHaveBeenCalledWith('reservation.created', expect.objectContaining({ entity: expect.objectContaining({ type: 'reservation' }), details: expect.objectContaining({ quantity: 2, total: 9 }) }));
	});

	test('a changed price is refused with LISTING_TERMS_CHANGED, carries the current offer, and takes nothing', async () => {
		current = listing({ priceCents: 500 });
		await expect(service.reserve(customer, body())).rejects.toMatchObject({
			statusCode: 409,
			code: 'LISTING_TERMS_CHANGED',
			details: [expect.objectContaining({ current: expect.objectContaining({ price: 5, quantityAvailable: 4 }) })],
		});
		expect(Listing.findOneAndUpdate).not.toHaveBeenCalled();
	});

	test('a shortened or moved pickup window is refused the same way', async () => {
		current = listing({ pickupEnd: at(2) });
		await expect(service.reserve(customer, body())).rejects.toMatchObject({ code: 'LISTING_TERMS_CHANGED' });
	});

	test('a vendor edit that lands between the check and the update is caught by the atomic update', async () => {
		Listing.findOneAndUpdate.mockResolvedValue(null);
		Listing.findById.mockResolvedValueOnce(listing()).mockResolvedValueOnce(listing({ priceCents: 600 }));
		await expect(service.reserve(customer, body())).rejects.toMatchObject({ code: 'LISTING_TERMS_CHANGED' });
		expect(Reservation.create).not.toHaveBeenCalled();
	});

	test('someone took the last portions first: sold out, or how many are left', async () => {
		Listing.findOneAndUpdate.mockResolvedValue(null);
		Listing.findById.mockResolvedValueOnce(listing()).mockResolvedValueOnce(listing({ quantityAvailable: 0 }));
		await expect(service.reserve(customer, body())).rejects.toMatchObject({ statusCode: 409, code: 'SOLD_OUT' });
		Listing.findById.mockResolvedValueOnce(listing()).mockResolvedValueOnce(listing({ quantityAvailable: 1 }));
		await expect(service.reserve(customer, body())).rejects.toMatchObject({ code: 'NOT_ENOUGH_PORTIONS', details: [expect.objectContaining({ available: 1 })] });
	});

	test('the vendor\'s limit per reservation is enforced (10 when the vendor set none), and nothing is taken', async () => {
		current = listing({ maxPerReservation: 2 });
		await expect(service.reserve(customer, body({ quantity: 3 }))).rejects.toMatchObject({ statusCode: 422, code: 'QUANTITY_LIMIT_EXCEEDED', details: [expect.objectContaining({ max: 2 })] });
		current = listing({ quantityAvailable: 50 });
		await expect(service.reserve(customer, body({ quantity: 11 }))).rejects.toMatchObject({ code: 'QUANTITY_LIMIT_EXCEEDED', details: [expect.objectContaining({ max: 10 })] });
		expect(Listing.findOneAndUpdate).not.toHaveBeenCalled();
		current = listing({ maxPerReservation: 4 });
		await expect(service.reserve(customer, body({ quantity: 4 }))).resolves.toBeTruthy();
	});

	test('closed, archived, over, unknown and inactive-store offers cannot be reserved', async () => {
		for (const over of [{ status: 'closed' }, { status: 'archived' }, { pickupEnd: at(-1) }]) {
			current = listing(over);
			await expect(service.reserve(customer, body({ expected: expected({ pickupEnd: over.pickupEnd || end }) }))).rejects.toMatchObject({ code: 'OFFER_UNAVAILABLE' });
		}
		current = listing();
		Vendor.findOne.mockReturnValue({ select: () => ({ lean: async () => null }) });
		await expect(service.reserve(customer, body())).rejects.toMatchObject({ code: 'OFFER_UNAVAILABLE' });
		Listing.findById.mockResolvedValue(null);
		await expect(service.reserve(customer, body())).rejects.toMatchObject({ statusCode: 404, code: 'OFFER_NOT_FOUND' });
		expect(Listing.findOneAndUpdate).not.toHaveBeenCalled();
	});

	test('without a transaction, a failed insert gives the portions back', async () => {
		Reservation.create.mockRejectedValue(new Error('disk full'));
		await expect(service.reserve(customer, body())).rejects.toThrow('disk full');
		expect(Listing.updateOne).toHaveBeenCalledWith({ _id: current._id }, { $inc: { quantityAvailable: 2 } });
	});

	test('a pickup code clash is retried with a new code', async () => {
		const clash = Object.assign(new Error('dup'), { code: 11000, keyPattern: { pickupCode: 1 } });
		Reservation.create.mockRejectedValueOnce(clash);
		const r = await service.reserve(customer, body());
		expect(r.quantity).toBe(2);
		expect(Reservation.create).toHaveBeenCalledTimes(2);
		expect(Listing.updateOne).toHaveBeenCalledTimes(1); // the first attempt's portions were returned
	});
});

describe('request validation', () => {
	test('needs a listing, a whole number of portions, and the terms the customer saw', () => {
		const iso = { price: 4.5, pickupStart: start.toISOString(), pickupEnd: end.toISOString() };
		const ok = { listingId: '64b0000000000000000000a1', quantity: 2, expected: iso };
		expect(createBody.safeParse(ok).success).toBe(true);
		for (const bad of [{ quantity: 0 }, { quantity: 201 }, { quantity: 1.5 }, { quantity: '2' }, { listingId: 'nope' }, { expected: undefined }, { expected: { ...iso, price: 0 } }, { expected: { ...iso, pickupEnd: 'soon' } }]) {
			expect(createBody.safeParse({ ...ok, ...bad }).success).toBe(false);
		}
	});
});

describe('pickup code', () => {
	test('looks like K7M2-9QXP, uses no confusing characters, and differs each time', () => {
		const codes = new Set(Array.from({ length: 200 }, generatePickupCode));
		expect(codes.size).toBe(200);
		for (const c of codes) expect(c).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
		expect(ALPHABET).not.toMatch(/[01OIL]/);
	});
});
