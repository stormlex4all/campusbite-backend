'use strict';

jest.mock('../../src/modules/listings/listing.model', () => ({ find: jest.fn(), countDocuments: jest.fn(), findOne: jest.fn() }));
jest.mock('../../src/modules/vendors/vendor.model', () => ({ find: jest.fn(), findOne: jest.fn() }));

const Listing = require('../../src/modules/listings/listing.model');
const Vendor = require('../../src/modules/vendors/vendor.model');
const offerService = require('../../src/modules/offers/offer.service');
const { searchQuery } = require('../../src/modules/offers/offer.validators');
const { presentOffer } = require('../../src/modules/offers/offer.presenter');

const at = (h) => new Date(Date.now() + h * 3600 * 1000);
const store = (id, name) => ({ _id: id, storeName: name, building: 'Main', counterLocation: 'Counter 2', pickupInstructions: 'Ask for Sam' });
const cafe = store('64b000000000000000000001', 'Campus Cafe');
const deli = store('64b000000000000000000002', 'North Deli');
const listing = (over = {}) => ({ _id: '64b0000000000000000000a1', vendor: cafe._id, title: 'Veggie Wrap', description: 'Fresh', priceCents: 450, quantityTotal: 10, quantityAvailable: 4, pickupStart: at(1), pickupEnd: at(3), status: 'active', images: [], ...over });

let found;
beforeEach(() => {
	jest.clearAllMocks();
	Vendor.find.mockReturnValue({ select: () => ({ lean: async () => [cafe, deli] }) });
	found = [listing()];
	Listing.find.mockImplementation(() => ({ sort: () => ({ skip: () => ({ limit: async () => found }) }) }));
	Listing.countDocuments.mockResolvedValue(1);
});
const filterUsed = () => Listing.find.mock.calls[0][0];

describe('offerService.search', () => {
	test('by default only open offers that are not over and still have portions, from active stores', async () => {
		const now = new Date();
		await offerService.search({}, now);
		expect(Vendor.find).toHaveBeenCalledWith({ isActive: true });
		expect(filterUsed()).toEqual({
			vendor: { $in: [cafe._id, deli._id] },
			status: 'active',
			pickupEnd: { $gt: now },
			quantityAvailable: { $gt: 0 },
		});
	});

	test('search text matches the food name or the store name, ignoring case and regex characters', async () => {
		await offerService.search({ q: 'cafe.' });
		const [byTitle, byStore] = filterUsed().$or;
		expect(byTitle.title.test('Cafe. Latte')).toBe(true);
		expect(byTitle.title.test('cafeX latte')).toBe(false); // the dot is not a wildcard
		expect(byStore.vendor.$in).toEqual([]); // "Campus Cafe" does not contain "cafe."

		Listing.find.mockClear();
		await offerService.search({ q: 'CAMPUS' });
		expect(filterUsed().$or[1].vendor.$in).toEqual([cafe._id]);
	});

	test('maximum price is compared in cents', async () => {
		await offerService.search({ maxPrice: 4.5 });
		expect(filterUsed().priceCents).toEqual({ $lte: 450 });
	});

	test('pickup time keeps offers whose window overlaps what the customer asked for', async () => {
		const now = new Date();
		const from = at(2);
		const to = at(5);
		await offerService.search({ pickupFrom: from, pickupTo: to }, now);
		expect(filterUsed().pickupEnd).toEqual({ $gt: from }); // ends after the customer can start
		expect(filterUsed().pickupStart).toEqual({ $lt: to }); // starts before the customer must leave

		Listing.find.mockClear();
		await offerService.search({ pickupFrom: at(-5) }, now);
		expect(filterUsed().pickupEnd).toEqual({ $gt: now }); // a time in the past never reaches back to ended offers
		expect(filterUsed().pickupStart).toBeUndefined();
	});

	test('a store filter narrows to that store; an inactive or unknown store gives an empty result without querying listings', async () => {
		await offerService.search({ vendorId: deli._id });
		expect(filterUsed().vendor).toEqual({ $in: [deli._id] });

		Listing.find.mockClear();
		const none = await offerService.search({ vendorId: '64b0000000000000000000ff' });
		expect(none.items).toEqual([]);
		expect(none.meta).toMatchObject({ total: 0, page: 1 });
		expect(Listing.find).not.toHaveBeenCalled();
	});

	test('results are soonest pickup first, paged, and carry the store lookup', async () => {
		let sort;
		let skip;
		let limit;
		Listing.find.mockImplementation(() => ({ sort: (s) => ((sort = s), { skip: (k) => ((skip = k), { limit: async (l) => ((limit = l), found) }) }) }));
		const res = await offerService.search({ page: 3, limit: 5 });
		expect(sort).toEqual({ pickupStart: 1, _id: 1 });
		expect([skip, limit]).toEqual([10, 5]);
		expect(res.meta).toMatchObject({ total: 1, page: 3, limit: 5 });
		expect(res.stores.get(String(cafe._id)).storeName).toBe('Campus Cafe');
	});
});

describe('offerService.getOne', () => {
	test('returns an open offer with its store, even when sold out', async () => {
		Listing.findOne.mockResolvedValue(listing({ quantityAvailable: 0 }));
		Vendor.findOne.mockReturnValue({ select: () => ({ lean: async () => cafe }) });
		const { listing: l, store: s } = await offerService.getOne('64b0000000000000000000a1');
		expect(Listing.findOne.mock.calls[0][0]).toMatchObject({ status: 'active' });
		expect(l.quantityAvailable).toBe(0);
		expect(s.storeName).toBe('Campus Cafe');
	});

	test('is not found when the offer is closed, over or archived, or its store is inactive', async () => {
		Listing.findOne.mockResolvedValue(null);
		await expect(offerService.getOne('64b0000000000000000000a1')).rejects.toMatchObject({ statusCode: 404, code: 'OFFER_NOT_FOUND' });

		Listing.findOne.mockResolvedValue(listing());
		Vendor.findOne.mockReturnValue({ select: () => ({ lean: async () => null }) });
		await expect(offerService.getOne('64b0000000000000000000a1')).rejects.toMatchObject({ statusCode: 404 });
	});
});

describe('search query validation', () => {
	test('empty filters are ignored and numbers and dates are read from the query string', () => {
		const v = searchQuery.parse({ q: '  wrap ', vendorId: '', maxPrice: '5.50', pickupFrom: '2030-01-01T10:00:00Z', pickupTo: '2030-01-01T12:00:00Z', page: '2' });
		expect(v).toMatchObject({ q: 'wrap', maxPrice: 5.5, page: 2 });
		expect(v.vendorId).toBeUndefined();
		expect(v.pickupFrom).toBeInstanceOf(Date);
		expect(searchQuery.parse({ q: '', maxPrice: '' })).toEqual({});
	});

	test('rejects bad prices, ids, dates and a pickup window that runs backwards', () => {
		const problem = (q) => searchQuery.safeParse(q).error.issues[0];
		expect(problem({ maxPrice: 'cheap' }).message).toBe('Maximum price must be a number');
		expect(problem({ maxPrice: '0' }).message).toBe('Maximum price must be greater than 0');
		expect(problem({ vendorId: 'abc' }).path).toEqual(['vendorId']);
		expect(problem({ pickupFrom: 'soon' }).path).toEqual(['pickupFrom']);
		expect(problem({ pickupFrom: '2030-01-01T12:00:00Z', pickupTo: '2030-01-01T10:00:00Z' }).path).toEqual(['pickupTo']);
	});
});

describe('presentOffer', () => {
	test('shows what a customer needs and nothing a vendor keeps to themselves', () => {
		const o = presentOffer(listing(), cafe);
		expect(o).toMatchObject({ id: '64b0000000000000000000a1', title: 'Veggie Wrap', price: 4.5, quantityAvailable: 4, state: 'live', store: { id: cafe._id, name: 'Campus Cafe', building: 'Main', counterLocation: 'Counter 2', pickupInstructions: 'Ask for Sam' } });
		for (const hidden of ['status', 'quantityTotal', 'quantityReserved', 'source', 'menuItemId']) expect(o).not.toHaveProperty(hidden);
		expect(presentOffer(listing({ quantityAvailable: 0 }), cafe).state).toBe('sold_out');
	});
});
