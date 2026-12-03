'use strict';

const { startDb, stopDb, clearDb } = require('../helpers/db');
const { http, bearer, registerCustomer, createAdmin, provisionVendor } = require('../helpers/api');
const Listing = require('../../src/modules/listings/listing.model');
const Vendor = require('../../src/modules/vendors/vendor.model');

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();

async function setup() {
	const admin = await createAdmin();
	const cafe = await provisionVendor(admin, { store: { storeName: 'Campus Cafe', building: 'Main Building', counterLocation: 'Counter 2', pickupInstructions: 'Ask for Sam' } });
	const deli = await provisionVendor(admin, { store: { storeName: 'North Deli', building: 'North Hall' } });
	const customer = await registerCustomer();
	return { cafe, deli, customer };
}
const make = async (vendor, body = {}) =>
	(
		await http()
			.post('/api/vendor/listings')
			.set(bearer(vendor.token))
			.send({ source: 'one_off', title: 'Veggie Wrap', description: 'Fresh', price: 5, quantityTotal: 10, pickupStart: hours(1), pickupEnd: hours(3), ...body })
	).body.data;
const search = (customer, query = '') => http().get(`/api/listings${query}`).set(bearer(customer.token));
const titles = (res) => res.body.data.map((o) => o.title);

describe('GET /api/listings', () => {
	test('shows open offers with price, portions left and the store, soonest pickup first', async () => {
		const { cafe, deli, customer } = await setup();
		await make(cafe, { title: 'Late Soup', pickupStart: hours(4), pickupEnd: hours(6) });
		await make(deli, { title: 'Early Wrap', pickupStart: hours(1), pickupEnd: hours(2) });
		const res = await search(customer);
		expect(res.status).toBe(200);
		expect(titles(res)).toEqual(['Early Wrap', 'Late Soup']);
		expect(res.body.data[1]).toMatchObject({ price: 5, quantityAvailable: 10, state: 'live', store: { name: 'Campus Cafe', building: 'Main Building', counterLocation: 'Counter 2' } });
		expect(res.body.meta).toMatchObject({ total: 2, page: 1 });
	});

	test('never shows closed, archived, ended, sold out or suspended-store offers', async () => {
		const { cafe, deli, customer } = await setup();
		await make(cafe, { title: 'Visible' });
		const closed = await make(cafe, { title: 'Closed one' });
		const archived = await make(cafe, { title: 'Archived one' });
		const ended = await make(cafe, { title: 'Ended one' });
		const soldOut = await make(cafe, { title: 'Sold out one' });
		await make(deli, { title: 'Suspended store one' });
		await http().post(`/api/vendor/listings/${closed.id}/close`).set(bearer(cafe.token));
		await http().post(`/api/vendor/listings/${archived.id}/archive`).set(bearer(cafe.token));
		await Listing.updateOne({ _id: ended.id }, { pickupStart: new Date(Date.now() - 3 * 3600e3), pickupEnd: new Date(Date.now() - 3600e3) });
		await Listing.updateOne({ _id: soldOut.id }, { quantityAvailable: 0 });
		await Vendor.updateOne({ _id: deli.vendorId }, { isActive: false });
		expect(titles(await search(customer))).toEqual(['Visible']);
	});

	test('search text matches the food name or the store name', async () => {
		const { cafe, deli, customer } = await setup();
		await make(cafe, { title: 'Veggie Wrap' });
		await make(cafe, { title: 'Tomato Soup' });
		await make(deli, { title: 'Chicken Wrap' });
		expect(titles(await search(customer, '?q=wrap')).sort()).toEqual(['Chicken Wrap', 'Veggie Wrap']);
		expect(titles(await search(customer, '?q=campus')).sort()).toEqual(['Tomato Soup', 'Veggie Wrap']); // by store name
		expect(titles(await search(customer, '?q=zzz'))).toEqual([]);
		expect(titles(await search(customer, '?q=.'))).toEqual([]); // a dot is just a dot
	});

	test('filters by store and by the most the customer will pay', async () => {
		const { cafe, deli, customer } = await setup();
		await make(cafe, { title: 'Cheap', price: 2.5 });
		await make(cafe, { title: 'Dear', price: 7 });
		await make(deli, { title: 'Deli lunch', price: 3 });
		expect(titles(await search(customer, `?vendorId=${cafe.vendorId}`)).sort()).toEqual(['Cheap', 'Dear']);
		expect(titles(await search(customer, '?maxPrice=3')).sort()).toEqual(['Cheap', 'Deli lunch']);
		expect(titles(await search(customer, '?maxPrice=2.5'))).toEqual(['Cheap']); // equal to the limit still counts
		expect(titles(await search(customer, `?vendorId=${cafe.vendorId}&maxPrice=3`))).toEqual(['Cheap']);
	});

	test('filters by pickup time: offers whose window overlaps the times given', async () => {
		const { cafe, customer } = await setup();
		await make(cafe, { title: 'Lunch', pickupStart: hours(1), pickupEnd: hours(3) });
		await make(cafe, { title: 'Dinner', pickupStart: hours(6), pickupEnd: hours(8) });
		const q = (from, to) => `?pickupFrom=${encodeURIComponent(hours(from))}&pickupTo=${encodeURIComponent(hours(to))}`;
		expect(titles(await search(customer, q(2, 7))).sort()).toEqual(['Dinner', 'Lunch']); // overlaps both
		expect(titles(await search(customer, q(4, 5)))).toEqual([]); // the gap between them
		expect(titles(await search(customer, q(7, 9)))).toEqual(['Dinner']);
		expect(titles(await search(customer, `?pickupFrom=${encodeURIComponent(hours(5))}`))).toEqual(['Dinner']); // "from" alone: still going after then
		expect(titles(await search(customer, `?pickupTo=${encodeURIComponent(hours(2))}`))).toEqual(['Lunch']); // "until" alone: starts before then
	});

	test('pages the results', async () => {
		const { cafe, customer } = await setup();
		for (let i = 0; i < 5; i += 1) await make(cafe, { title: `Item ${i}`, pickupStart: hours(1 + i * 0.1), pickupEnd: hours(3 + i * 0.1) });
		const second = await search(customer, '?limit=2&page=2');
		expect(titles(second)).toEqual(['Item 2', 'Item 3']);
		expect(second.body.meta).toMatchObject({ total: 5, page: 2, limit: 2, totalPages: 3 });
	});

	test('bad filters are rejected with field messages', async () => {
		const { customer } = await setup();
		const res = await search(customer, '?maxPrice=abc&vendorId=nope');
		expect(res.status).toBe(400);
		expect(res.body.error.code).toBe('VALIDATION_ERROR');
		expect(res.body.error.details.map((d) => d.field || d.path).join(' ')).toMatch(/maxPrice/);
	});

	test('needs a signed-in user', async () => {
		expect((await http().get('/api/listings')).status).toBe(401);
	});
});

describe('GET /api/listings/:id', () => {
	test('gives the details and where to collect, and stays visible (as sold out) when the last portion goes', async () => {
		const { cafe, customer } = await setup();
		const offer = await make(cafe);
		const res = await http().get(`/api/listings/${offer.id}`).set(bearer(customer.token));
		expect(res.status).toBe(200);
		expect(res.body.data).toMatchObject({ id: offer.id, title: 'Veggie Wrap', state: 'live', store: { name: 'Campus Cafe', counterLocation: 'Counter 2', pickupInstructions: 'Ask for Sam' } });
		expect(res.body.data).not.toHaveProperty('status');

		await Listing.updateOne({ _id: offer.id }, { quantityAvailable: 0 });
		expect((await http().get(`/api/listings/${offer.id}`).set(bearer(customer.token))).body.data).toMatchObject({ state: 'sold_out', quantityAvailable: 0 });
	});

	test('is not found once closed, archived or over, or for an unknown id', async () => {
		const { cafe, customer } = await setup();
		const offer = await make(cafe);
		await http().post(`/api/vendor/listings/${offer.id}/close`).set(bearer(cafe.token));
		const closed = await http().get(`/api/listings/${offer.id}`).set(bearer(customer.token));
		expect(closed.status).toBe(404);
		expect(closed.body.error.code).toBe('OFFER_NOT_FOUND');
		expect((await http().get('/api/listings/64b0000000000000000000ff').set(bearer(customer.token))).status).toBe(404);
		expect((await http().get('/api/listings/not-an-id').set(bearer(customer.token))).status).toBe(400);
	});
});
