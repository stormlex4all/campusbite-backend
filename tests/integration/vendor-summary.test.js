'use strict';

const { startDb, stopDb, clearDb } = require('../helpers/db');
const { http, bearer, registerCustomer, createAdmin, provisionVendor } = require('../helpers/api');
const Config = require('../../src/config');
const { dayOf, addDays } = require('../../src/utils/dateRange');
const Reservation = require('../../src/modules/reservations/reservation.model');

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

const hours = (h) => new Date(Date.now() + h * 3600 * 1000);
const today = () => dayOf(new Date(), Config.get().timezone);

async function setup(quantityTotal = 10) {
	const admin = await createAdmin();
	const vendor = await provisionVendor(admin);
	const customer = await registerCustomer();
	const listing = await newListing(vendor, { quantityTotal });
	return { admin, vendor, customer, listing };
}
const newListing = async (vendor, over = {}) =>
	(
		await http()
			.post('/api/vendor/listings')
			.set(bearer(vendor.token))
			.send({ source: 'one_off', title: 'Veggie Wrap', price: 4.5, quantityTotal: 10, pickupStart: hours(1).toISOString(), pickupEnd: hours(3).toISOString(), ...over })
	).body.data;
const reserve = async (customer, l, quantity) =>
	(
		await http()
			.post('/api/reservations')
			.set(bearer(customer.token))
			.send({ listingId: l.id, quantity, expected: { price: l.price, pickupStart: l.pickupStart, pickupEnd: l.pickupEnd } })
	).body.data;
const shiftWindow = (r, startH, endH) => Reservation.updateOne({ _id: r.id }, { $set: { pickupStart: hours(startH), pickupEnd: hours(endH) } });
const summary = (vendor, query = '') => http().get(`/api/vendor/summary${query}`).set(bearer(vendor.token));

describe('GET /api/vendor/summary', () => {
	test('portions listed, collected, cancelled and missed, and the collected sales value', async () => {
		const { vendor, customer, listing } = await setup(10);
		const collected = await reserve(customer, listing, 2);
		const cancelled = await reserve(customer, listing, 3);
		const missed = await reserve(customer, listing, 1);
		await reserve(customer, listing, 1); // still waiting
		await shiftWindow(collected, -1, 1);
		await http().post(`/api/vendor/reservations/${collected.id}/collect`).set(bearer(vendor.token)).send({ paymentConfirmed: true });
		await http().post(`/api/reservations/${cancelled.id}/cancel`).set(bearer(customer.token));
		await shiftWindow(missed, -3, -1);

		const res = await summary(vendor);
		expect(res.status).toBe(200);
		expect(res.body.data.portions).toEqual({ listed: 10, adjusted: 0, collected: 2, cancelled: 3, missed: 1, reserved: 1 });
		expect(res.body.data.collectedValue).toBe(9); // 2 x $4.50: cancelled, missed and waiting orders add nothing
		expect(res.body.data.listings).toBe(1);
		expect(res.body.data.range.to).toBe(today());
	});

	test('sales value uses the price agreed when reserving, even if the vendor changes the price later', async () => {
		const { vendor, customer, listing } = await setup(10);
		const r = await reserve(customer, listing, 2);
		await http().patch(`/api/vendor/listings/${listing.id}`).set(bearer(vendor.token)).send({ price: 8 });
		await shiftWindow(r, -1, 1);
		await http().post(`/api/vendor/reservations/${r.id}/collect`).set(bearer(vendor.token)).send({ paymentConfirmed: true });
		expect((await summary(vendor)).body.data.collectedValue).toBe(9);
	});

	test('the quantity first listed is kept when the vendor later changes the number of portions', async () => {
		const { vendor, customer, listing } = await setup(10);
		await reserve(customer, listing, 2);
		await http().patch(`/api/vendor/listings/${listing.id}`).set(bearer(vendor.token)).send({ quantityTotal: 8 });
		const res = await summary(vendor);
		expect(res.body.data.portions).toMatchObject({ listed: 10, adjusted: -2, reserved: 2 });
	});

	test('only the date range chosen is counted, by the day the pickup window starts', async () => {
		const { vendor, customer, listing } = await setup(10);
		await reserve(customer, listing, 2);
		const t = today();
		const inRange = await summary(vendor, `?from=${t}&to=${t}`);
		expect(inRange.body.data.portions.listed).toBe(10);
		const past = await summary(vendor, `?from=${addDays(t, -10)}&to=${addDays(t, -5)}`);
		expect(past.body.data.portions).toEqual({ listed: 0, adjusted: 0, collected: 0, cancelled: 0, missed: 0, reserved: 0 });
		expect(past.body.data.collectedValue).toBe(0);
	});

	test('never includes another store\'s listings or reservations', async () => {
		const { admin, vendor, customer, listing } = await setup(10);
		const other = await provisionVendor(admin);
		const theirs = await newListing(other, { quantityTotal: 50, title: 'Their Soup' });
		await reserve(customer, theirs, 4);
		await reserve(customer, listing, 1);
		const mine = (await summary(vendor)).body.data;
		expect(mine.portions.listed).toBe(10);
		expect(mine.portions.reserved).toBe(1);
		expect(mine.activeListings.items.map((l) => l.title)).toEqual(['Veggie Wrap']);
		expect(mine.upcomingPickups.total).toBe(1);
	});

	test('shows active listings and upcoming pickups, soonest first', async () => {
		const { vendor, customer, listing } = await setup(5);
		const later = await newListing(vendor, { title: 'Later Soup', pickupStart: hours(5).toISOString(), pickupEnd: hours(7).toISOString() });
		await reserve(customer, later, 1);
		await reserve(customer, listing, 1);
		const data = (await summary(vendor)).body.data;
		expect(data.activeListings.items.map((l) => l.title)).toEqual(['Veggie Wrap', 'Later Soup']);
		expect(data.upcomingPickups.items.map((r) => r.title)).toEqual(['Veggie Wrap', 'Later Soup']);
		expect(data.upcomingPickups.items[0].customerName).toBeTruthy();
	});

	test('a bad or backwards range is refused, and customers cannot use it', async () => {
		const { vendor, customer } = await setup();
		expect((await summary(vendor, '?from=2026-02-30')).status).toBe(400);
		expect((await summary(vendor, '?from=2026-12-07&to=2026-12-01')).status).toBe(400);
		expect((await summary(vendor, '?from=2020-01-01&to=2026-12-01')).status).toBe(400);
		expect((await summary(customer)).status).toBe(403);
		expect((await http().get('/api/vendor/summary')).status).toBe(401);
	});
});
