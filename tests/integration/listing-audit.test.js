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
	return { admin, vendor, other, customer };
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
const history = (vendor, id) => http().get(`/api/vendor/listings/${id}/history`).set(bearer(vendor.token));

describe('listing history', () => {
	test('records creation and each real edit, newest first, with from and to values and who did it', async () => {
		const { vendor } = await setup();
		const listing = await createListing(vendor);
		await edit(vendor, listing.id, { price: 4.25, title: 'Spicy Wrap' });
		await edit(vendor, listing.id, { pickupStart: listing.pickupStart, pickupEnd: hours(4) });

		const res = await history(vendor, listing.id);
		expect(res.status).toBe(200);
		expect(res.body.data.map((h) => h.action)).toEqual(['listing.updated', 'listing.updated', 'listing.created']);
		expect(res.body.data[0].changes).toEqual({ pickupEnd: { from: listing.pickupEnd, to: expect.any(String) } });
		expect(res.body.data[1].changes).toEqual({ price: { from: 5, to: 4.25 }, title: { from: 'Veggie Wrap', to: 'Spicy Wrap' } });
		expect(res.body.data[0].by).toBe('Val Vendor');
		expect(res.body.data[0]).not.toHaveProperty('actor');
		expect(res.body.meta.total).toBe(3);
	});

	test('an edit that changes nothing is not recorded; repeated close/archive actions are recorded once', async () => {
		const { vendor } = await setup();
		const listing = await createListing(vendor);
		await edit(vendor, listing.id, { title: 'Veggie Wrap', price: 5 });
		await post(vendor, listing.id, 'close');
		await post(vendor, listing.id, 'close');
		await post(vendor, listing.id, 'reopen');
		await post(vendor, listing.id, 'reopen');
		await post(vendor, listing.id, 'archive');
		await post(vendor, listing.id, 'archive');
		await post(vendor, listing.id, 'restore');
		const actions = (await history(vendor, listing.id)).body.data.map((h) => h.action);
		expect(actions).toEqual(['listing.restored', 'listing.archived', 'listing.reopened', 'listing.closed', 'listing.created']);
	});

	test('failed edits are not recorded', async () => {
		const { vendor } = await setup();
		const listing = await createListing(vendor);
		await Listing.updateOne({ _id: listing.id }, { $inc: { quantityAvailable: -4 } }); // 4 reserved
		expect((await edit(vendor, listing.id, { quantityTotal: 3 })).status).toBe(409);
		expect((await history(vendor, listing.id)).body.data.map((h) => h.action)).toEqual(['listing.created']);
	});

	test('only the owner can read it', async () => {
		const { vendor, other, customer } = await setup();
		const listing = await createListing(vendor);
		expect((await history(other, listing.id)).status).toBe(404);
		expect((await http().get(`/api/vendor/listings/${listing.id}/history`).set(bearer(customer.token))).status).toBe(403);
		expect((await http().get(`/api/vendor/listings/${listing.id}/history`)).status).toBe(401);
	});
});

describe('shortening the pickup window', () => {
	test('is allowed while nothing is reserved', async () => {
		const { vendor } = await setup();
		const listing = await createListing(vendor);
		const res = await edit(vendor, listing.id, { pickupStart: hours(1.5), pickupEnd: hours(2) });
		expect(res.status).toBe(200);
	});

	test('is refused once portions are reserved, but widening is fine', async () => {
		const { vendor } = await setup();
		const listing = await createListing(vendor);
		await Listing.updateOne({ _id: listing.id }, { $inc: { quantityAvailable: -2 } }); // 2 reserved

		const earlierEnd = await edit(vendor, listing.id, { pickupStart: listing.pickupStart, pickupEnd: hours(2) });
		expect(earlierEnd.status).toBe(409);
		expect(earlierEnd.body.error.code).toBe('WINDOW_SHORTENING_BLOCKED');
		const laterStart = await edit(vendor, listing.id, { pickupStart: hours(2), pickupEnd: listing.pickupEnd });
		expect(laterStart.body.error.code).toBe('WINDOW_SHORTENING_BLOCKED');

		const widened = await edit(vendor, listing.id, { pickupStart: hours(0.5), pickupEnd: hours(4) });
		expect(widened.status).toBe(200);
		expect(new Date(widened.body.data.pickupEnd).getTime()).toBeGreaterThan(new Date(listing.pickupEnd).getTime());
		const last = (await history(vendor, listing.id)).body.data[0];
		expect(Object.keys(last.changes).sort()).toEqual(['pickupEnd', 'pickupStart']);
	});
});

describe('admin audit log', () => {
	test('shows administrator actions by default and a listing\'s history on request', async () => {
		const { admin, vendor } = await setup();
		const listing = await createListing(vendor);
		await edit(vendor, listing.id, { price: 3 });

		const adminRows = (await http().get('/api/admin/audit-logs').set(bearer(admin.token))).body.data;
		expect(adminRows.length).toBeGreaterThan(0);
		expect(adminRows.every((r) => r.action.startsWith('admin.'))).toBe(true);

		const rows = (await http().get(`/api/admin/audit-logs?entityType=listing&entityId=${listing.id}`).set(bearer(admin.token))).body.data;
		expect(rows.map((r) => r.action).sort()).toEqual(['listing.created', 'listing.updated']);
		expect(rows[0]).toMatchObject({ entity: { type: 'listing', id: listing.id, label: expect.any(String) }, actor: { role: 'vendor' } });
	});
});
