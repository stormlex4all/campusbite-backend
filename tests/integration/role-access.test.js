'use strict';

const { startDb, stopDb, clearDb } = require('../helpers/db');
const { http, bearer, registerCustomer, createAdmin, provisionVendor } = require('../helpers/api');

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

async function setup() {
	const admin = await createAdmin();
	const vendor = await provisionVendor(admin);
	const customer = await registerCustomer();
	const offer = (
		await http()
			.post('/api/vendor/listings')
			.set(bearer(vendor.token))
			.send({ source: 'one_off', title: 'Veggie Wrap', price: 5, quantityTotal: 5, pickupStart: new Date(Date.now() + 3600e3).toISOString(), pickupEnd: new Date(Date.now() + 3 * 3600e3).toISOString() })
	).body.data;
	return { admin, vendor, customer, offer };
}

describe('each role only reaches its own areas', () => {
	test('what customers browse is refused to vendors and admins, and open to customers', async () => {
		const { admin, vendor, customer, offer } = await setup();
		const browse = [`/api/listings`, `/api/listings/${offer.id}`, `/api/vendors`, `/api/vendors/${vendor.vendorId}`, `/api/vendors/${vendor.vendorId}/listings`];
		for (const path of browse) {
			for (const other of [vendor, admin]) {
				const res = await http().get(path).set(bearer(other.token));
				expect([path, res.status]).toEqual([path, 403]);
				expect(res.body.error.code).toBe('ROLE_NOT_ALLOWED');
			}
			expect([path, (await http().get(path).set(bearer(customer.token))).status]).toEqual([path, 200]);
		}
	});

	test('vendor and admin areas stay closed to the other roles', async () => {
		const { admin, vendor, customer } = await setup();
		for (const path of ['/api/vendor/listings', '/api/vendor/profile', '/api/vendor/menu-items']) {
			expect([path, (await http().get(path).set(bearer(customer.token))).status]).toEqual([path, 403]);
			expect([path, (await http().get(path).set(bearer(admin.token))).status]).toEqual([path, 403]);
		}
		expect((await http().get('/api/admin/users').set(bearer(customer.token))).status).toBe(403);
		expect((await http().get('/api/admin/users').set(bearer(vendor.token))).status).toBe(403);
	});
});
