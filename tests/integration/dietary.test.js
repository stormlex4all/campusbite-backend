'use strict';

const { startDb, stopDb, clearDb } = require('../helpers/db');
const { http, bearer, registerCustomer, createAdmin, provisionVendor } = require('../helpers/api');

beforeAll(startDb);
afterAll(stopDb);
beforeEach(clearDb);

const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();
const window = () => ({ quantityTotal: 10, pickupStart: hours(1), pickupEnd: hours(3) });

async function setup() {
	const admin = await createAdmin();
	const vendor = await provisionVendor(admin);
	const customer = await registerCustomer();
	return { admin, vendor, customer };
}
const post = (path, token, body) => http().post(path).set(bearer(token)).send(body);
const oneOff = async (vendor, title, extra = {}) => (await post('/api/vendor/listings', vendor.token, { source: 'one_off', title, price: 5, ...window(), ...extra })).body.data;
const search = (customer, query = '') => http().get(`/api/listings${query}`).set(bearer(customer.token));
const titles = (res) => res.body.data.map((o) => o.title).sort();

describe('stating dietary details', () => {
	test('a menu item keeps its tags and notes, and a listing made from it copies them', async () => {
		const { vendor } = await setup();
		const item = await post('/api/vendor/menu-items', vendor.token, { name: 'Veggie Wrap', defaultPrice: 5, dietary: { tags: ['vegetarian', 'dairy_free'], allergenNotes: 'Contains wheat and sesame' } });
		expect(item.status).toBe(201);
		expect(item.body.data.dietary).toEqual({ tags: ['vegetarian', 'dairy_free'], allergenNotes: 'Contains wheat and sesame' });

		const listing = await post('/api/vendor/listings', vendor.token, { source: 'menu_item', menuItemId: item.body.data.id, ...window() });
		expect(listing.body.data.dietary).toEqual({ tags: ['vegetarian', 'dairy_free'], allergenNotes: 'Contains wheat and sesame' });

		// later edits to the menu item do not change an existing listing
		await http().patch(`/api/vendor/menu-items/${item.body.data.id}`).set(bearer(vendor.token)).send({ dietary: { tags: [], allergenNotes: '' } });
		const again = await http().get(`/api/vendor/listings/${listing.body.data.id}`).set(bearer(vendor.token));
		expect(again.body.data.dietary.tags).toEqual(['vegetarian', 'dairy_free']);
	});

	test('a listing can state its own details instead, and one-off listings take them directly', async () => {
		const { vendor } = await setup();
		const item = (await post('/api/vendor/menu-items', vendor.token, { name: 'Soup', defaultPrice: 4, dietary: { tags: ['vegan'] } })).body.data;
		const own = await post('/api/vendor/listings', vendor.token, { source: 'menu_item', menuItemId: item.id, dietary: { tags: [], allergenNotes: 'Today with cream' }, ...window() });
		expect(own.body.data.dietary).toEqual({ tags: [], allergenNotes: 'Today with cream' });
		const single = await oneOff(vendor, 'Salad', { dietary: { tags: ['halal'] } });
		expect(single.dietary).toEqual({ tags: ['halal'], allergenNotes: '' });
	});

	test('nothing stated is shown as empty (unknown), and bad input is refused with field messages', async () => {
		const { vendor, customer } = await setup();
		const plain = await oneOff(vendor, 'Plain bun');
		expect(plain.dietary).toEqual({ tags: [], allergenNotes: '' });
		const offer = await http().get(`/api/listings/${plain.id}`).set(bearer(customer.token));
		expect(offer.body.data.dietary).toEqual({ tags: [], allergenNotes: '' });

		const bad = await post('/api/vendor/listings', vendor.token, { source: 'one_off', title: 'X Y', price: 5, dietary: { tags: ['paleo'], allergenNotes: 'x'.repeat(301) }, ...window() });
		expect(bad.status).toBe(400);
		expect(bad.body.error.details.map((d) => d.field).join(' ')).toMatch(/dietary/);
	});

	test('editing the food information is saved and recorded in the history', async () => {
		const { vendor } = await setup();
		const listing = await oneOff(vendor, 'Curry', { dietary: { tags: ['vegetarian'] } });
		const edited = await http().patch(`/api/vendor/listings/${listing.id}`).set(bearer(vendor.token)).send({ dietary: { tags: ['vegetarian', 'nut_free'], allergenNotes: 'May contain traces of peanuts' } });
		expect(edited.status).toBe(200);
		expect(edited.body.data.dietary.tags).toEqual(['vegetarian', 'nut_free']);
		const history = await http().get(`/api/vendor/listings/${listing.id}/history`).set(bearer(vendor.token));
		expect(history.body.data[0].changes).toEqual({
			dietaryTags: { from: ['vegetarian'], to: ['nut_free', 'vegetarian'] },
			allergenNotes: { from: '', to: 'May contain traces of peanuts' },
		});
	});
});

describe('customers filtering by dietary tags', () => {
	test('only offers that state every chosen tag appear; unknown is never a match', async () => {
		const { vendor, customer } = await setup();
		await oneOff(vendor, 'Vegan bowl', { dietary: { tags: ['vegan', 'vegetarian', 'gluten_free'] } });
		await oneOff(vendor, 'Veggie wrap', { dietary: { tags: ['vegetarian'] } });
		await oneOff(vendor, 'Mystery pie'); // nothing stated
		expect(titles(await search(customer, '?dietary=vegetarian'))).toEqual(['Vegan bowl', 'Veggie wrap']);
		expect(titles(await search(customer, '?dietary=vegetarian,gluten_free'))).toEqual(['Vegan bowl']);
		expect(titles(await search(customer, '?dietary=halal'))).toEqual([]);
		expect(titles(await search(customer))).toEqual(['Mystery pie', 'Vegan bowl', 'Veggie wrap']); // no filter: everything, including unknown
	});

	test('it combines with price, store and pickup time', async () => {
		const { admin, vendor, customer } = await setup();
		const other = await provisionVendor(admin);
		await oneOff(vendor, 'Cheap halal', { price: 3, dietary: { tags: ['halal'] } });
		await oneOff(vendor, 'Dear halal', { price: 9, dietary: { tags: ['halal'] } });
		await oneOff(other, 'Other halal', { price: 3, dietary: { tags: ['halal'] } });
		await oneOff(vendor, 'Late halal', { price: 3, pickupStart: hours(6), pickupEnd: hours(8), dietary: { tags: ['halal'] } });
		expect(titles(await search(customer, '?dietary=halal&maxPrice=5'))).toEqual(['Cheap halal', 'Late halal', 'Other halal']);
		expect(titles(await search(customer, `?dietary=halal&maxPrice=5&vendorId=${vendor.vendorId}`))).toEqual(['Cheap halal', 'Late halal']);
		expect(titles(await search(customer, `?dietary=halal&maxPrice=5&vendorId=${vendor.vendorId}&pickupTo=${encodeURIComponent(hours(4))}`))).toEqual(['Cheap halal']);
	});

	test('an unknown tag is refused', async () => {
		const { customer } = await setup();
		const res = await search(customer, '?dietary=vegan,paleo');
		expect(res.status).toBe(400);
		expect(res.body.error.code).toBe('VALIDATION_ERROR');
	});

	test('the options endpoint lists the tags with their labels', async () => {
		const res = await http().get('/api/meta/options');
		expect(res.body.data.dietaryTags).toContainEqual({ value: 'gluten_free', label: 'Gluten-free' });
	});
});
