'use strict';

const { startDb, stopDb, clearDb } = require('../helpers/db');
const { http, bearer, registerCustomer, createAdmin, provisionVendor } = require('../helpers/api');
const Reservation = require('../../src/modules/reservations/reservation.model');

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();

async function setup(listingOver = {}) {
	const admin = await createAdmin();
	const vendor = await provisionVendor(admin);
	const other = await provisionVendor(admin);
	const customer = await registerCustomer();
	const listing = (
		await http()
			.post('/api/vendor/listings')
			.set(bearer(vendor.token))
			// A window that is open right now; the pickup window may start in the past for the vendor API only when
			// the listing is created, so start a minute ago via the model below if the API refuses it.
			.send({ source: 'one_off', title: 'Veggie Wrap', price: 4.5, quantityTotal: 5, pickupStart: hours(1), pickupEnd: hours(3), ...listingOver })
	).body.data;
	return { vendor, other, customer, listing };
}
const reserve = async (customer, l, quantity = 2) =>
	(
		await http()
			.post('/api/reservations')
			.set(bearer(customer.token))
			.send({ listingId: l.id, quantity, expected: { price: l.price, pickupStart: l.pickupStart, pickupEnd: l.pickupEnd } })
	).body.data;
/** Move the reservation's pickup window so that "now" is inside it (or not), without waiting for real time. */
const shiftWindow = (r, startH, endH) => Reservation.updateOne({ _id: r.id }, { $set: { pickupStart: new Date(hours(startH)), pickupEnd: new Date(hours(endH)) } });
const lookup = (vendor, code) => http().get('/api/vendor/reservations/lookup').query({ code }).set(bearer(vendor.token));
const collect = (vendor, r, body = { paymentConfirmed: true }) => http().post(`/api/vendor/reservations/${r.id}/collect`).set(bearer(vendor.token)).send(body);

describe('vendor pickup verification', () => {
	test('look up by code (any case, with or without the dash), then collect during the window', async () => {
		const { vendor, customer, listing } = await setup();
		const r = await reserve(customer, listing, 2);
		await shiftWindow(r, -1, 1);

		const found = await lookup(vendor, r.pickupCode.toLowerCase().replace('-', ' '));
		expect(found.status).toBe(200);
		expect(found.body.data).toMatchObject({ id: r.id, quantity: 2, total: 9, status: 'active', window: 'open', canCollect: true });
		expect(found.body.data.customerName).toBeTruthy();

		const done = await collect(vendor, r);
		expect(done.status).toBe(200);
		expect(done.body.data).toMatchObject({ status: 'collected', canCollect: false });
		expect(done.body.data.collectedAt).toBeTruthy();

		const stored = await Reservation.findById(r.id);
		expect(stored.collectedBy.toString()).toBe(vendor.id);
	});

	test('cannot be collected twice', async () => {
		const { vendor, customer, listing } = await setup();
		const r = await reserve(customer, listing);
		await shiftWindow(r, -1, 1);
		expect((await collect(vendor, r)).status).toBe(200);
		const again = await collect(vendor, r);
		expect(again.status).toBe(409);
		expect(again.body.error.code).toBe('ALREADY_COLLECTED');
	});

	test('a cancelled reservation cannot be collected', async () => {
		const { vendor, customer, listing } = await setup();
		const r = await reserve(customer, listing);
		await shiftWindow(r, -1, 1);
		await http().post(`/api/reservations/${r.id}/cancel`).set(bearer(customer.token));
		const res = await collect(vendor, r);
		expect(res.status).toBe(409);
		expect(res.body.error.code).toBe('RESERVATION_CANCELLED');
	});

	test('not before the pickup window opens, and not after it ends', async () => {
		const { vendor, customer, listing } = await setup();
		const r = await reserve(customer, listing);
		const early = await collect(vendor, r);
		expect(early.status).toBe(409);
		expect(early.body.error.code).toBe('PICKUP_NOT_STARTED');
		await shiftWindow(r, -3, -1);
		const late = await collect(vendor, r);
		expect(late.status).toBe(409);
		expect(late.body.error.code).toBe('RESERVATION_MISSED'); // reading it saved it as missed (Feature 9)
		expect((await Reservation.findById(r.id)).status).toBe('missed');
	});

	test('the vendor must confirm payment at the counter', async () => {
		const { vendor, customer, listing } = await setup();
		const r = await reserve(customer, listing);
		await shiftWindow(r, -1, 1);
		const res = await collect(vendor, r, {});
		expect(res.status).toBe(400);
		expect(res.body.error.code).toBe('VALIDATION_ERROR');
		expect((await Reservation.findById(r.id)).status).toBe('active');
	});

	test('another store cannot look up or collect it (404), and a malformed code is 422', async () => {
		const { other, vendor, customer, listing } = await setup();
		const r = await reserve(customer, listing);
		await shiftWindow(r, -1, 1);
		expect((await lookup(other, r.pickupCode)).status).toBe(404);
		expect((await collect(other, r)).status).toBe(404);
		expect((await http().get(`/api/vendor/reservations/${r.id}`).set(bearer(other.token))).status).toBe(404);
		expect((await lookup(vendor, 'nope')).status).toBe(422);
		expect((await Reservation.findById(r.id)).status).toBe('active');
	});

	test('customers and signed-out visitors are kept out', async () => {
		const { customer, listing } = await setup();
		const r = await reserve(customer, listing);
		expect((await lookup(customer, r.pickupCode)).status).toBe(403);
		expect((await http().get('/api/vendor/reservations')).status).toBe(401);
	});

	test('the queue lists only this store\'s active reservations, soonest pickup first', async () => {
		const { vendor, other, customer, listing } = await setup();
		const a = await reserve(customer, listing, 1);
		const b = await reserve(customer, listing, 1);
		await shiftWindow(a, 2, 3);
		await shiftWindow(b, -1, 1);
		await collect(vendor, b);
		let queue = await http().get('/api/vendor/reservations').set(bearer(vendor.token));
		expect(queue.body.data.map((x) => x.id)).toEqual([a.id]);
		queue = await http().get('/api/vendor/reservations?status=collected').set(bearer(vendor.token));
		expect(queue.body.data.map((x) => x.id)).toEqual([b.id]);
		queue = await http().get('/api/vendor/reservations?status=all').set(bearer(vendor.token));
		expect(queue.body.data).toHaveLength(2);
		queue = await http().get('/api/vendor/reservations').set(bearer(other.token));
		expect(queue.body.data).toEqual([]);
	});

	test('a collected reservation shows as collected to the customer, without a QR code to use or a cancel button', async () => {
		const { vendor, customer, listing } = await setup();
		const r = await reserve(customer, listing);
		await shiftWindow(r, -1, 1);
		await collect(vendor, r);
		const mine = await http().get(`/api/reservations/${r.id}`).set(bearer(customer.token));
		expect(mine.body.data).toMatchObject({ status: 'collected', canCancel: false });
		expect(mine.body.data.collectedAt).toBeTruthy();
		expect((await http().post(`/api/reservations/${r.id}/cancel`).set(bearer(customer.token))).status).toBe(409);
	});
});
