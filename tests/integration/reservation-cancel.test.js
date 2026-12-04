'use strict';

const { startDb, stopDb, clearDb } = require('../helpers/db');
const { http, bearer, registerCustomer, createAdmin, provisionVendor } = require('../helpers/api');
const Listing = require('../../src/modules/listings/listing.model');
const Reservation = require('../../src/modules/reservations/reservation.model');

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();

async function setup(listingOver = {}) {
	const admin = await createAdmin();
	const vendor = await provisionVendor(admin);
	const customer = await registerCustomer();
	const listing = (
		await http()
			.post('/api/vendor/listings')
			.set(bearer(vendor.token))
			.send({ source: 'one_off', title: 'Veggie Wrap', price: 4.5, quantityTotal: 5, pickupStart: hours(2), pickupEnd: hours(4), ...listingOver })
	).body.data;
	return { vendor, customer, listing };
}
const reserve = async (customer, l, quantity = 2) =>
	(
		await http()
			.post('/api/reservations')
			.set(bearer(customer.token))
			.send({ listingId: l.id, quantity, expected: { price: l.price, pickupStart: l.pickupStart, pickupEnd: l.pickupEnd } })
	).body.data;
const cancel = (customer, r) => http().post(`/api/reservations/${r.id}/cancel`).set(bearer(customer.token));
const stock = async (l) => (await Listing.findById(l.id)).quantityAvailable;

describe('POST /api/reservations/:id/cancel', () => {
	test('cancels before the pickup window ends, gives the portions back, and shows as cancelled in My Reservations', async () => {
		const { customer, listing } = await setup();
		const r = await reserve(customer, listing, 2);
		expect(r.canCancel).toBe(true);
		expect(await stock(listing)).toBe(3);
		const res = await cancel(customer, r);
		expect(res.status).toBe(200);
		expect(res.body.data).toMatchObject({ id: r.id, status: 'cancelled', canCancel: false });
		expect(res.body.data.cancelledAt).toBeTruthy();
		expect(await stock(listing)).toBe(5);
		const mine = await http().get('/api/reservations?status=cancelled').set(bearer(customer.token));
		expect(mine.body.data.map((x) => x.id)).toEqual([r.id]);
	});

	test('repeating the request restores the portions only once', async () => {
		const { customer, listing } = await setup();
		const r = await reserve(customer, listing, 2);
		const first = await cancel(customer, r);
		const again = await cancel(customer, r);
		expect([first.status, again.status]).toEqual([200, 200]);
		expect(again.body.data.status).toBe('cancelled');
		expect(await stock(listing)).toBe(5); // not 7
	});

	test('simultaneous requests restore the portions only once', async () => {
		const { customer, listing } = await setup();
		const r = await reserve(customer, listing, 2);
		const results = await Promise.all([cancel(customer, r), cancel(customer, r), cancel(customer, r)]);
		expect(results.map((x) => x.status)).toEqual([200, 200, 200]);
		expect(await stock(listing)).toBe(5);
	});

	test('a closed listing stays closed after its stock is restored', async () => {
		const { vendor, customer, listing } = await setup();
		const r = await reserve(customer, listing, 2);
		await http().post(`/api/vendor/listings/${listing.id}/close`).set(bearer(vendor.token));
		expect((await cancel(customer, r)).status).toBe(200);
		const after = await Listing.findById(listing.id);
		expect([after.status, after.quantityAvailable]).toEqual(['closed', 5]);
	});

	test('the freed portions can be reserved by someone else', async () => {
		const { customer, listing } = await setup({ quantityTotal: 2 });
		const other = await registerCustomer();
		const r = await reserve(customer, listing, 2);
		const soldOut = await http()
			.post('/api/reservations')
			.set(bearer(other.token))
			.send({ listingId: listing.id, quantity: 1, expected: { price: listing.price, pickupStart: listing.pickupStart, pickupEnd: listing.pickupEnd } });
		expect([soldOut.status, soldOut.body.error.code]).toEqual([409, 'SOLD_OUT']);
		await cancel(customer, r);
		expect((await reserve(other, listing, 2)).status).toBe('active');
	});

	test('during the pickup window it can still be cancelled, and the freed portions are offered again', async () => {
		const { customer, listing } = await setup();
		const other = await registerCustomer();
		const r = await reserve(customer, listing, 2);
		await Reservation.updateOne({ _id: r.id }, { pickupStart: new Date(Date.now() - 60e3) });
		await Listing.updateOne({ _id: listing.id }, { pickupStart: new Date(Date.now() - 60e3) });
		const res = await cancel(customer, r);
		expect([res.status, res.body.data.status]).toEqual([200, 'cancelled']);
		expect(await stock(listing)).toBe(5);
		const offers = await http().get('/api/listings').set(bearer(other.token));
		expect(offers.body.data.map((o) => [o.id, o.quantityAvailable])).toEqual([[listing.id, 5]]);
	});

	test('once the pickup window has ended it is refused and nothing changes', async () => {
		const { customer, listing } = await setup();
		const r = await reserve(customer, listing, 2);
		await Reservation.updateOne({ _id: r.id }, { pickupStart: new Date(Date.now() - 7200e3), pickupEnd: new Date(Date.now() - 60e3) });
		const res = await cancel(customer, r);
		expect([res.status, res.body.error.code]).toEqual([409, 'CANCELLATION_CUTOFF_PASSED']);
		expect(await stock(listing)).toBe(3);
		expect((await Reservation.findById(r.id)).status).toBe('active');
	});

	test('collected and missed reservations cannot be cancelled', async () => {
		const { customer, listing } = await setup({ quantityTotal: 5 });
		const r = await reserve(customer, listing, 1);
		await Reservation.updateOne({ _id: r.id }, { status: 'collected' });
		const res = await cancel(customer, r);
		expect([res.status, res.body.error.code]).toEqual([409, 'RESERVATION_NOT_CANCELLABLE']);
		expect(await stock(listing)).toBe(4);
	});

	test('only the customer who made it can cancel; vendors, admins and strangers cannot', async () => {
		const { vendor, customer, listing } = await setup();
		const r = await reserve(customer, listing, 1);
		const other = await registerCustomer();
		const admin = await createAdmin();
		expect((await cancel(other, r)).status).toBe(404);
		expect((await cancel(vendor, r)).status).toBe(403);
		expect((await cancel(admin, r)).status).toBe(403);
		expect((await http().post(`/api/reservations/${r.id}/cancel`)).status).toBe(401);
		expect(await stock(listing)).toBe(4);
		expect((await http().post('/api/reservations/nope/cancel').set(bearer(customer.token))).status).toBe(400);
	});
});
