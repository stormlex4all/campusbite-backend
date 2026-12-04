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
	const vendor = await provisionVendor(admin, { store: { storeName: 'Campus Cafe', building: 'Main Building', counterLocation: 'Counter 2', pickupInstructions: 'Ask for Sam' } });
	const customer = await registerCustomer();
	const listing = (
		await http()
			.post('/api/vendor/listings')
			.set(bearer(vendor.token))
			.send({ source: 'one_off', title: 'Veggie Wrap', description: 'Fresh', price: 4.5, quantityTotal: 3, pickupStart: hours(1), pickupEnd: hours(3), ...listingOver })
	).body.data;
	return { vendor, customer, listing };
}
const terms = (l, over = {}) => ({ price: l.price, pickupStart: l.pickupStart, pickupEnd: l.pickupEnd, ...over });
const reserve = (customer, l, quantity = 1, expected = terms(l)) => http().post('/api/reservations').set(bearer(customer.token)).send({ listingId: l.id, quantity, expected });
const stock = async (l) => (await Listing.findById(l.id)).quantityAvailable;

describe('POST /api/reservations', () => {
	test('reserves portions: stock goes down, the reservation keeps price, window, place and a pickup code', async () => {
		const { customer, listing } = await setup();
		const res = await reserve(customer, listing, 2);
		expect(res.status).toBe(201);
		expect(res.body.data).toMatchObject({
			title: 'Veggie Wrap',
			quantity: 2,
			unitPrice: 4.5,
			total: 9,
			status: 'active',
			payment: 'at_pickup',
			pickup: { storeName: 'Campus Cafe', building: 'Main Building', counterLocation: 'Counter 2', instructions: 'Ask for Sam' },
		});
		expect(res.body.data.pickupCode).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
		expect(await stock(listing)).toBe(1);
	});

	test('only one request can take the last portion', async () => {
		const { listing } = await setup({ quantityTotal: 1 });
		const people = await Promise.all([registerCustomer(), registerCustomer(), registerCustomer(), registerCustomer()]);
		const results = await Promise.all(people.map((p) => reserve(p, listing, 1)));
		expect(results.filter((r) => r.status === 201)).toHaveLength(1);
		expect(results.filter((r) => r.status === 409).map((r) => r.body.error.code)).toEqual(['SOLD_OUT', 'SOLD_OUT', 'SOLD_OUT']);
		expect(await stock(listing)).toBe(0);
		expect(await Reservation.countDocuments({ listing: listing.id })).toBe(1);
	});

	test('asking for more than is left says how many are left, and takes nothing', async () => {
		const { customer, listing } = await setup({ quantityTotal: 2 });
		const res = await reserve(customer, listing, 3);
		expect(res.status).toBe(409);
		expect(res.body.error).toMatchObject({ code: 'NOT_ENOUGH_PORTIONS', details: [expect.objectContaining({ available: 2 })] });
		expect(await stock(listing)).toBe(2);
	});

	test('a price that changed after the customer saw it is refused with the current offer, and takes nothing', async () => {
		const { vendor, customer, listing } = await setup();
		await http().patch(`/api/vendor/listings/${listing.id}`).set(bearer(vendor.token)).send({ price: 6 });
		const res = await reserve(customer, listing, 1);
		expect(res.status).toBe(409);
		expect(res.body.error.code).toBe('LISTING_TERMS_CHANGED');
		expect(res.body.error.details[0].current).toMatchObject({ id: listing.id, price: 6, quantityAvailable: 3 });
		expect(await stock(listing)).toBe(3);
		// confirming again with the new terms works
		expect((await reserve(customer, listing, 1, terms(listing, { price: 6 }))).status).toBe(201);
	});

	test('a pickup window that was widened or moved after the customer saw it is refused too', async () => {
		const { vendor, customer, listing } = await setup();
		await http().patch(`/api/vendor/listings/${listing.id}`).set(bearer(vendor.token)).send({ pickupStart: listing.pickupStart, pickupEnd: hours(4) });
		const res = await reserve(customer, listing, 1);
		expect(res.status).toBe(409);
		expect(res.body.error.code).toBe('LISTING_TERMS_CHANGED');
		expect(await stock(listing)).toBe(3);
	});

	test('editing a listing later does not change a reservation already made', async () => {
		const { vendor, customer, listing } = await setup();
		const made = (await reserve(customer, listing, 1)).body.data;
		await http().patch(`/api/vendor/listings/${listing.id}`).set(bearer(vendor.token)).send({ price: 9, pickupStart: listing.pickupStart, pickupEnd: hours(5) });
		const again = await http().get(`/api/reservations/${made.id}`).set(bearer(customer.token));
		expect(again.body.data).toMatchObject({ unitPrice: 4.5, total: 4.5, pickupEnd: listing.pickupEnd });
	});

	test('closed, archived and ended offers cannot be reserved', async () => {
		const { vendor, customer, listing } = await setup();
		await http().post(`/api/vendor/listings/${listing.id}/close`).set(bearer(vendor.token));
		let res = await reserve(customer, listing);
		expect([res.status, res.body.error.code]).toEqual([409, 'OFFER_UNAVAILABLE']);
		await http().post(`/api/vendor/listings/${listing.id}/reopen`).set(bearer(vendor.token));
		await Listing.updateOne({ _id: listing.id }, { pickupStart: new Date(Date.now() - 7200e3), pickupEnd: new Date(Date.now() - 3600e3) });
		res = await reserve(customer, listing, 1, terms(listing, { pickupStart: new Date(Date.now() - 7200e3).toISOString(), pickupEnd: new Date(Date.now() - 3600e3).toISOString() }));
		expect([res.status, res.body.error.code]).toEqual([409, 'OFFER_UNAVAILABLE']);
		expect(await stock(listing)).toBe(3);
	});

	test('unknown offers are not found, and bad input gets field messages', async () => {
		const { customer, listing } = await setup();
		const missing = await reserve(customer, { ...listing, id: '64b0000000000000000000ff' });
		expect(missing.status).toBe(404);
		const bad = await http().post('/api/reservations').set(bearer(customer.token)).send({ listingId: listing.id, quantity: 0, expected: { price: 0 } });
		expect(bad.status).toBe(400);
		expect(bad.body.error.details.map((d) => d.field)).toEqual(expect.arrayContaining(['quantity', 'expected.price', 'expected.pickupStart', 'expected.pickupEnd']));
	});

	test('the vendor sets how many one customer can reserve at once (10 unless changed), and can change it', async () => {
		const { vendor, customer, listing } = await setup({ quantityTotal: 30, maxPerReservation: 2 });
		expect(listing.maxPerReservation).toBe(2);
		const over = await reserve(customer, listing, 3);
		expect([over.status, over.body.error.code]).toEqual([422, 'QUANTITY_LIMIT_EXCEEDED']);
		expect(over.body.error.details[0].max).toBe(2);
		expect(await stock(listing)).toBe(30);
		expect((await reserve(customer, listing, 2)).status).toBe(201);

		await http().patch(`/api/vendor/listings/${listing.id}`).set(bearer(vendor.token)).send({ maxPerReservation: 5 });
		expect((await reserve(customer, listing, 5)).status).toBe(201);
		const offer = await http().get(`/api/listings/${listing.id}`).set(bearer(customer.token));
		expect(offer.body.data.maxPerReservation).toBe(5);

		const plain = (await http().post('/api/vendor/listings').set(bearer(vendor.token)).send({ source: 'one_off', title: 'Soup', price: 3, quantityTotal: 30, pickupStart: hours(1), pickupEnd: hours(3) })).body.data;
		expect(plain.maxPerReservation).toBe(10);
		expect([(await reserve(customer, plain, 11)).status, (await reserve(customer, plain, 10)).status]).toEqual([422, 201]);
	});

	test('only customers can reserve', async () => {
		const { vendor, listing } = await setup();
		const admin = await createAdmin();
		expect((await http().post('/api/reservations').set(bearer(vendor.token)).send({ listingId: listing.id, quantity: 1, expected: terms(listing) })).status).toBe(403);
		expect((await http().post('/api/reservations').set(bearer(admin.token)).send({ listingId: listing.id, quantity: 1, expected: terms(listing) })).status).toBe(403);
		expect((await http().post('/api/reservations').send({})).status).toBe(401);
	});
});

describe('My Reservations', () => {
	test('lists the customer\'s own reservations newest first, and each can be opened', async () => {
		const { customer, listing } = await setup();
		const other = await registerCustomer();
		const first = (await reserve(customer, listing, 1)).body.data;
		const second = (await reserve(customer, listing, 1)).body.data;
		await reserve(other, listing, 1);
		const list = await http().get('/api/reservations').set(bearer(customer.token));
		expect(list.status).toBe(200);
		expect(list.body.data.map((r) => r.id)).toEqual([second.id, first.id]);
		expect(list.body.meta).toMatchObject({ total: 2 });
		const one = await http().get(`/api/reservations/${first.id}`).set(bearer(customer.token));
		expect(one.body.data.pickupCode).toBe(first.pickupCode);
		expect((await http().get('/api/reservations?status=cancelled').set(bearer(customer.token))).body.data).toEqual([]);
	});

	test('someone else\'s reservation looks like one that does not exist', async () => {
		const { customer, listing } = await setup();
		const other = await registerCustomer();
		const mine = (await reserve(customer, listing, 1)).body.data;
		const res = await http().get(`/api/reservations/${mine.id}`).set(bearer(other.token));
		expect([res.status, res.body.error.code]).toEqual([404, 'RESERVATION_NOT_FOUND']);
	});
});
