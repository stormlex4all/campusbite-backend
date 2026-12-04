'use strict';

jest.mock('../../src/modules/listings/listing.model', () => ({ updateOne: jest.fn() }));
jest.mock('../../src/modules/vendors/vendor.model', () => ({}));
jest.mock('../../src/modules/reservations/reservation.model', () => ({ findOne: jest.fn(), findOneAndUpdate: jest.fn(), updateOne: jest.fn() }));
jest.mock('../../src/core/Database', () => ({ getInstance: () => ({ withTransaction: (work) => work(null) }) }));
jest.mock('../../src/core/EventBus', () => {
	const publish = jest.fn().mockResolvedValue({});
	return { getInstance: () => ({ publish }), publish };
});

const Listing = require('../../src/modules/listings/listing.model');
const Reservation = require('../../src/modules/reservations/reservation.model');
const EventBus = require('../../src/core/EventBus');
const service = require('../../src/modules/reservations/reservation.service');
const { presentReservation } = require('../../src/modules/reservations/reservation.presenter');

const at = (h) => new Date(Date.now() + h * 3600 * 1000);
const customer = { _id: '64b0000000000000000000c1', name: 'Sam', email: 'sam@rdpolytech.ca', role: 'customer' };
const reservation = (over = {}) => ({
	_id: '64b0000000000000000000r1',
	customer: customer._id,
	listing: '64b0000000000000000000a1',
	vendor: '64b000000000000000000001',
	title: 'Veggie Wrap',
	quantity: 2,
	unitPriceCents: 450,
	totalCents: 900,
	pickupStart: at(2),
	pickupEnd: at(4),
	pickup: { storeName: 'Campus Cafe', building: 'Main' },
	pickupCode: 'K7M2-9QXP',
	status: 'active',
	cancelledAt: null,
	...over,
});

let stored;
beforeEach(() => {
	jest.clearAllMocks();
	stored = reservation();
	Reservation.findOne.mockImplementation(async () => stored);
	Reservation.findOneAndUpdate.mockImplementation(async () => reservation({ status: 'cancelled', cancelledAt: new Date() }));
});

describe('cancel', () => {
	test('flips active to cancelled with one conditional update, and puts the portions back', async () => {
		const now = new Date();
		const r = await service.cancel(customer, stored._id, now);
		const [filter, update] = Reservation.findOneAndUpdate.mock.calls[0];
		expect(filter).toMatchObject({ _id: stored._id, customer: customer._id, status: 'active', pickupEnd: { $gt: now } });
		expect(update).toEqual({ $set: { status: 'cancelled', cancelledAt: now } });
		expect(Listing.updateOne).toHaveBeenCalledTimes(1);
		expect(Listing.updateOne).toHaveBeenCalledWith({ _id: stored.listing }, { $inc: { quantityAvailable: 2 } }, {});
		expect(r.status).toBe('cancelled');
	});

	test('only the stock changes: the listing status is never touched, so a closed listing stays closed', async () => {
		await service.cancel(customer, stored._id);
		const [, update] = Listing.updateOne.mock.calls[0];
		expect(Object.keys(update)).toEqual(['$inc']);
		expect(Object.keys(update.$inc)).toEqual(['quantityAvailable']);
	});

	test('cancelling again changes nothing and restores nothing', async () => {
		stored = reservation({ status: 'cancelled', cancelledAt: new Date() });
		const r = await service.cancel(customer, stored._id);
		expect(r.status).toBe('cancelled');
		expect(Reservation.findOneAndUpdate).not.toHaveBeenCalled();
		expect(Listing.updateOne).not.toHaveBeenCalled();
		expect(EventBus.publish).not.toHaveBeenCalled();
	});

	test('two requests at the same moment: the one that loses the race restores nothing', async () => {
		Reservation.findOneAndUpdate.mockResolvedValue(null); // the other request already flipped it
		Reservation.findOne.mockResolvedValueOnce(stored).mockResolvedValueOnce(reservation({ status: 'cancelled' }));
		const r = await service.cancel(customer, stored._id);
		expect(r.status).toBe('cancelled');
		expect(Listing.updateOne).not.toHaveBeenCalled();
		expect(EventBus.publish).not.toHaveBeenCalled();
	});

	test('during the pickup window it can still be cancelled, so the food goes back on offer', async () => {
		stored = reservation({ pickupStart: at(-1), pickupEnd: at(1) });
		const r = await service.cancel(customer, stored._id);
		expect(r.status).toBe('cancelled');
		expect(Listing.updateOne).toHaveBeenCalledWith({ _id: stored.listing }, { $inc: { quantityAvailable: 2 } }, {});
	});

	test('once the pickup window has ended it cannot be cancelled', async () => {
		stored = reservation({ pickupStart: at(-3), pickupEnd: at(-1) });
		await expect(service.cancel(customer, stored._id)).rejects.toMatchObject({ statusCode: 409, code: 'CANCELLATION_CUTOFF_PASSED' });
		expect(Reservation.findOneAndUpdate).not.toHaveBeenCalled();
		expect(Listing.updateOne).not.toHaveBeenCalled();
	});

	test('the window ending between the check and the update is caught by the conditional update', async () => {
		Reservation.findOneAndUpdate.mockResolvedValue(null);
		Reservation.findOne.mockResolvedValueOnce(stored).mockResolvedValueOnce(reservation({ pickupStart: at(-3), pickupEnd: at(-0.001) }));
		await expect(service.cancel(customer, stored._id)).rejects.toMatchObject({ code: 'CANCELLATION_CUTOFF_PASSED' });
		expect(Listing.updateOne).not.toHaveBeenCalled();
	});

	test('collected and missed reservations cannot be cancelled', async () => {
		for (const status of ['collected', 'missed']) {
			stored = reservation({ status });
			await expect(service.cancel(customer, stored._id)).rejects.toMatchObject({ statusCode: 409, code: 'RESERVATION_NOT_CANCELLABLE' });
		}
		expect(Listing.updateOne).not.toHaveBeenCalled();
	});

	test('someone else\'s reservation looks like one that does not exist', async () => {
		Reservation.findOne.mockResolvedValue(null);
		await expect(service.cancel(customer, '64b0000000000000000000ff')).rejects.toMatchObject({ statusCode: 404, code: 'RESERVATION_NOT_FOUND' });
	});

	test('without a transaction, a failure while restoring stock puts the reservation back to active', async () => {
		Listing.updateOne.mockRejectedValueOnce(new Error('down'));
		await expect(service.cancel(customer, stored._id)).rejects.toThrow('down');
		expect(Reservation.updateOne).toHaveBeenCalledWith({ _id: stored._id }, { $set: { status: 'active', cancelledAt: null } });
		expect(EventBus.publish).not.toHaveBeenCalled();
	});

	test('publishes reservation.cancelled once', async () => {
		await service.cancel(customer, stored._id);
		expect(EventBus.publish).toHaveBeenCalledTimes(1);
		expect(EventBus.publish).toHaveBeenCalledWith('reservation.cancelled', expect.objectContaining({ entity: expect.objectContaining({ type: 'reservation' }), details: expect.objectContaining({ quantity: 2, customerId: String(customer._id) }) }));
	});
});

describe('presentReservation: canCancel', () => {
	test('true only while active and before the pickup window ends', () => {
		const now = new Date();
		const r = reservation();
		expect(presentReservation(r, now)).toMatchObject({ canCancel: true, cancelUntil: r.pickupEnd });
		expect(presentReservation(reservation({ pickupStart: at(-1), pickupEnd: at(1) }), now).canCancel).toBe(true); // during the window
		expect(presentReservation(reservation({ pickupStart: at(-3), pickupEnd: at(-1) }), now).canCancel).toBe(false);
		expect(presentReservation(reservation({ status: 'cancelled' }), now).canCancel).toBe(false);
		expect(presentReservation(reservation({ status: 'collected' }), now).canCancel).toBe(false);
	});
});
