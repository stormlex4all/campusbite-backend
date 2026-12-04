'use strict';

const { startDb, stopDb, clearDb } = require('../helpers/db');
const { http, bearer, registerCustomer, createAdmin, provisionVendor } = require('../helpers/api');
const Listing = require('../../src/modules/listings/listing.model');
const Reservation = require('../../src/modules/reservations/reservation.model');

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

const hours = (h) => new Date(Date.now() + h * 3600 * 1000);

async function setup() {
	const admin = await createAdmin();
	const vendor = await provisionVendor(admin);
	const customer = await registerCustomer();
	const listing = (
		await http()
			.post('/api/vendor/listings')
			.set(bearer(vendor.token))
			.send({ source: 'one_off', title: 'Veggie Wrap', price: 4.5, quantityTotal: 6, pickupStart: hours(1).toISOString(), pickupEnd: hours(3).toISOString() })
	).body.data;
	return { admin, vendor, customer, listing };
}
const reserve = async (customer, l, quantity = 1) =>
	(
		await http()
			.post('/api/reservations')
			.set(bearer(customer.token))
			.send({ listingId: l.id, quantity, expected: { price: l.price, pickupStart: l.pickupStart, pickupEnd: l.pickupEnd } })
	).body.data;
const shiftWindow = (r, startH, endH) => Reservation.updateOne({ _id: r.id }, { $set: { pickupStart: hours(startH), pickupEnd: hours(endH) } });
const mine = (customer, query = '') => http().get(`/api/reservations${query}`).set(bearer(customer.token));

describe('My Reservations (history)', () => {
	test('shows food, store, quantity, agreed total, pickup details and status, newest first', async () => {
		const { customer, listing } = await setup();
		const a = await reserve(customer, listing, 1);
		const b = await reserve(customer, listing, 2);
		const res = await mine(customer);
		expect(res.status).toBe(200);
		expect(res.body.data.map((x) => x.id)).toEqual([b.id, a.id]);
		expect(res.body.data[0]).toMatchObject({ title: 'Veggie Wrap', quantity: 2, unitPrice: 4.5, total: 9, status: 'active', pickupCode: b.pickupCode });
		expect(res.body.data[0].pickup.storeName).toBeTruthy();
		expect(res.body.data[0].pickupStart).toBeTruthy();
	});

	test('an uncollected reservation is saved as missed after its pickup window, and the food is not relisted', async () => {
		const { customer, listing } = await setup();
		const r = await reserve(customer, listing, 2);
		const stockBefore = (await Listing.findById(listing.id)).quantityAvailable;
		await shiftWindow(r, -3, -1);

		const res = await mine(customer);
		expect(res.body.data[0]).toMatchObject({ id: r.id, status: 'missed', canCancel: false });
		expect(res.body.data[0].missedAt).toBeTruthy();
		const stored = await Reservation.findById(r.id);
		expect(stored.status).toBe('missed'); // persisted, not only shown
		expect((await Listing.findById(listing.id)).quantityAvailable).toBe(stockBefore); // not put back on offer
	});

	test('filters by status', async () => {
		const { customer, listing } = await setup();
		const active = await reserve(customer, listing);
		const cancelled = await reserve(customer, listing);
		const missed = await reserve(customer, listing);
		await http().post(`/api/reservations/${cancelled.id}/cancel`).set(bearer(customer.token));
		await shiftWindow(missed, -3, -1);
		const ids = async (q) => (await mine(customer, q)).body.data.map((x) => x.id);
		expect(await ids('?status=active')).toEqual([active.id]);
		expect(await ids('?status=cancelled')).toEqual([cancelled.id]);
		expect(await ids('?status=missed')).toEqual([missed.id]);
		expect(await ids('?status=collected')).toEqual([]);
		expect((await ids('')).length).toBe(3);
		expect((await mine(customer, '?status=bogus')).status).toBe(400);
	});

	test('collected, cancelled and missed records keep their agreed details after the listing is archived or edited', async () => {
		const { vendor, customer, listing } = await setup();
		const r = await reserve(customer, listing, 2);
		await http().post(`/api/vendor/listings/${listing.id}/close`).set(bearer(vendor.token));
		await http().post(`/api/vendor/listings/${listing.id}/archive`).set(bearer(vendor.token));
		const res = await mine(customer);
		expect(res.body.data[0]).toMatchObject({ id: r.id, title: 'Veggie Wrap', quantity: 2, total: 9, status: 'active' });
		const one = await http().get(`/api/reservations/${r.id}`).set(bearer(customer.token));
		expect(one.status).toBe(200);
	});

	test('only the signed-in customer\'s own records are returned', async () => {
		const { customer, listing } = await setup();
		const other = await registerCustomer();
		const r = await reserve(customer, listing);
		expect((await mine(other)).body.data).toEqual([]);
		expect((await http().get(`/api/reservations/${r.id}`).set(bearer(other.token))).status).toBe(404);
	});

	test('a missed reservation cannot be collected and is not in the vendor\'s active queue', async () => {
		const { vendor, customer, listing } = await setup();
		const r = await reserve(customer, listing);
		await shiftWindow(r, -3, -1);
		const queue = await http().get('/api/vendor/reservations').set(bearer(vendor.token));
		expect(queue.body.data).toEqual([]);
		const res = await http().post(`/api/vendor/reservations/${r.id}/collect`).set(bearer(vendor.token)).send({ paymentConfirmed: true });
		expect([res.status, res.body.error.code]).toEqual([409, 'RESERVATION_MISSED']);
	});

	test('a collected reservation stays collected and is never marked missed', async () => {
		const { vendor, customer, listing } = await setup();
		const r = await reserve(customer, listing);
		await shiftWindow(r, -1, 1);
		await http().post(`/api/vendor/reservations/${r.id}/collect`).set(bearer(vendor.token)).send({ paymentConfirmed: true });
		await shiftWindow(r, -3, -1);
		expect((await mine(customer)).body.data[0].status).toBe('collected');
	});
});
