'use strict';

const { startDb, stopDb, clearDb } = require('../helpers/db');
const { http, bearer, registerCustomer, createAdmin, provisionVendor } = require('../helpers/api');
const Listing = require('../../src/modules/listings/listing.model');

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();

async function setup() {
	const admin = await createAdmin();
	const vendor = await provisionVendor(admin);
	const other = await provisionVendor(admin);
	const customer = await registerCustomer();
	return { vendor, other, customer };
}
const createListing = async (vendor, body = {}) =>
	(
		await http()
			.post('/api/vendor/listings')
			.set(bearer(vendor.token))
			.send({ source: 'one_off', title: 'Veggie Wrap', description: 'Fresh', price: 5, quantityTotal: 10, pickupStart: hours(1), pickupEnd: hours(3), ...body })
	).body.data;
const edit = (vendor, id, body) => http().patch(`/api/vendor/listings/${id}`).set(bearer(vendor.token)).send(body);
const post = (vendor, id, action) => http().post(`/api/vendor/listings/${id}/${action}`).set(bearer(vendor.token));
const customerSees = async (vendor, customer) => (await http().get(`/api/vendors/${vendor.vendorId}/listings`).set(bearer(customer.token))).body.data;

describe('editing a listing', () => {
	test('changes name, description, price and pickup window', async () => {
		const { vendor, customer } = await setup();
		const listing = await createListing(vendor);
		const res = await edit(vendor, listing.id, { title: 'Spicy Wrap', description: 'Now spicy', price: 4.25, pickupStart: hours(2), pickupEnd: hours(5) });
		expect(res.status).toBe(200);
		expect(res.body.data).toMatchObject({ id: listing.id, title: 'Spicy Wrap', description: 'Now spicy', price: 4.25, quantityTotal: 10, quantityAvailable: 10, state: 'live' });
		expect(new Date(res.body.data.pickupStart).getTime()).toBeGreaterThan(new Date(listing.pickupStart).getTime());
		expect((await customerSees(vendor, customer))[0]).toMatchObject({ title: 'Spicy Wrap', price: 4.25 });
	});

	test('editing a listing from a menu item does not change the menu item', async () => {
		const { vendor } = await setup();
		const item = (await http().post('/api/vendor/menu-items').set(bearer(vendor.token)).send({ name: 'Butter Wrap', defaultPrice: 6.5 })).body.data;
		const listing = await createListing(vendor, { source: 'menu_item', menuItemId: item.id, title: undefined, description: undefined, price: undefined });
		expect((await edit(vendor, listing.id, { price: 3 })).body.data.price).toBe(3);
		expect((await http().get(`/api/vendor/menu-items/${item.id}`).set(bearer(vendor.token))).body.data.defaultPrice).toBe(6.5);
	});

	test('portions: the total moves the portions left with it, and never drops below what is reserved', async () => {
		const { vendor } = await setup();
		const listing = await createListing(vendor); // 10 of 10
		expect((await edit(vendor, listing.id, { quantityTotal: 12 })).body.data).toMatchObject({ quantityTotal: 12, quantityAvailable: 12 });

		await Listing.updateOne({ _id: listing.id }, { $inc: { quantityAvailable: -4 } }); // pretend 4 are reserved (Feature 6)
		const lowered = await edit(vendor, listing.id, { quantityTotal: 8 });
		expect(lowered.body.data).toMatchObject({ quantityTotal: 8, quantityAvailable: 4, quantityReserved: 4 });

		const tooLow = await edit(vendor, listing.id, { quantityTotal: 3 });
		expect(tooLow.status).toBe(409);
		expect(tooLow.body.error.code).toBe('QUANTITY_BELOW_RESERVED');
		expect(tooLow.body.error.message).toMatch(/4 portions are already reserved/);
		expect((await edit(vendor, listing.id, { quantityTotal: 4 })).body.data).toMatchObject({ quantityTotal: 4, quantityAvailable: 0 }); // exactly what is reserved
	});

	test('rejects bad input, a window in the past, other vendors and customers', async () => {
		const { vendor, other, customer } = await setup();
		const listing = await createListing(vendor);
		expect((await edit(vendor, listing.id, {})).status).toBe(400);
		expect((await edit(vendor, listing.id, { pickupStart: hours(1) })).status).toBe(400);
		expect((await edit(vendor, listing.id, { pickupStart: hours(1), pickupEnd: hours(20) })).status).toBe(400);
		expect((await edit(vendor, listing.id, { quantityTotal: 0 })).status).toBe(400);
		const past = await edit(vendor, listing.id, { pickupStart: hours(-3), pickupEnd: hours(-1) });
		expect(past.status).toBe(422);
		expect(past.body.error.code).toBe('PICKUP_WINDOW_IN_PAST');

		expect((await edit(other, listing.id, { title: 'Stolen' })).status).toBe(404);
		expect((await edit(customer, listing.id, { title: 'Nope' })).status).toBe(403);
		expect((await http().patch(`/api/vendor/listings/${listing.id}`).send({ title: 'Nope' })).status).toBe(401);
		expect((await http().get(`/api/vendor/listings/${listing.id}`).set(bearer(vendor.token))).body.data.title).toBe('Veggie Wrap');
	});

	test('a closed listing can be edited and stays closed; an ended listing cannot be edited', async () => {
		const { vendor, customer } = await setup();
		const listing = await createListing(vendor);
		await post(vendor, listing.id, 'close');
		const res = await edit(vendor, listing.id, { price: 2 });
		expect(res.body.data).toMatchObject({ price: 2, status: 'closed', state: 'closed' });
		expect(await customerSees(vendor, customer)).toHaveLength(0);

		await Listing.updateOne({ _id: listing.id }, { pickupStart: new Date(Date.now() - 7200 * 1000), pickupEnd: new Date(Date.now() - 3600 * 1000) });
		const ended = await edit(vendor, listing.id, { price: 1 });
		expect(ended.status).toBe(409);
		expect(ended.body.error.code).toBe('LISTING_ENDED');
	});
});

describe('archiving a listing', () => {
	test('hides it from customers and the default list, keeps it in history, and can be restored', async () => {
		const { vendor, other, customer } = await setup();
		const listing = await createListing(vendor);
		expect(await customerSees(vendor, customer)).toHaveLength(1);

		const archived = await post(vendor, listing.id, 'archive');
		expect(archived.status).toBe(200);
		expect(archived.body.data).toMatchObject({ status: 'archived', state: 'archived' });
		expect((await post(vendor, listing.id, 'archive')).status).toBe(200); // repeating is fine
		expect(await customerSees(vendor, customer)).toHaveLength(0);

		const list = (status) => http().get(`/api/vendor/listings?status=${status}`).set(bearer(vendor.token));
		expect((await http().get('/api/vendor/listings').set(bearer(vendor.token))).body.data).toHaveLength(0);
		expect((await list('archived')).body.data).toHaveLength(1);
		expect((await list('all')).body.data).toHaveLength(1);
		expect((await http().get(`/api/vendor/listings/${listing.id}`).set(bearer(vendor.token))).status).toBe(200); // still readable

		expect((await post(other, listing.id, 'archive')).status).toBe(404);

		const restored = await post(vendor, listing.id, 'restore');
		expect(restored.body.data).toMatchObject({ status: 'closed', state: 'closed' }); // comes back closed, not live
		expect(await customerSees(vendor, customer)).toHaveLength(0);
		expect((await post(vendor, listing.id, 'restore')).status).toBe(200);
		expect((await post(vendor, listing.id, 'reopen')).body.data.state).toBe('live');
		expect(await customerSees(vendor, customer)).toHaveLength(1);
	});

	test('an archived listing cannot be edited, closed or reopened until it is restored', async () => {
		const { vendor } = await setup();
		const listing = await createListing(vendor);
		await post(vendor, listing.id, 'archive');
		for (const res of [await edit(vendor, listing.id, { price: 1 }), await post(vendor, listing.id, 'close'), await post(vendor, listing.id, 'reopen')]) {
			expect(res.status).toBe(409);
			expect(res.body.error.code).toBe('LISTING_ARCHIVED');
		}
		expect((await http().get(`/api/vendor/listings/${listing.id}`).set(bearer(vendor.token))).body.data.status).toBe('archived');
	});

	test('a listing with reserved portions can be archived and keeps its numbers', async () => {
		const { vendor } = await setup();
		const listing = await createListing(vendor);
		await Listing.updateOne({ _id: listing.id }, { $inc: { quantityAvailable: -3 } });
		const res = await post(vendor, listing.id, 'archive');
		expect(res.body.data).toMatchObject({ price: 5, quantityTotal: 10, quantityAvailable: 7, quantityReserved: 3 });
	});
});
