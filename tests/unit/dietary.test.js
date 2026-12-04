'use strict';

jest.mock('../../src/modules/listings/listing.model', () => ({ findOne: jest.fn(), findOneAndUpdate: jest.fn(), create: jest.fn(), find: jest.fn(), countDocuments: jest.fn() }));
jest.mock('../../src/modules/menu/menuItem.model', () => ({ findOne: jest.fn() }));
jest.mock('../../src/modules/vendors/vendor.model', () => ({ find: jest.fn(), findOne: jest.fn() }));
jest.mock('../../src/modules/admin/auditLog.model', () => ({ create: jest.fn(), find: jest.fn(), countDocuments: jest.fn() }));

const EventBus = require('../../src/core/EventBus');
const Listing = require('../../src/modules/listings/listing.model');
const MenuItem = require('../../src/modules/menu/menuItem.model');
const Vendor = require('../../src/modules/vendors/vendor.model');
const listingService = require('../../src/modules/listings/listing.service');
const offerService = require('../../src/modules/offers/offer.service');
const { dietary } = require('../../src/modules/dietary/dietary.validators');
const { presentDietary } = require('../../src/modules/dietary/dietary.presenter');
const { dietarySchema } = require('../../src/modules/dietary/dietary.schema');
const { searchQuery } = require('../../src/modules/offers/offer.validators');
const { createBody: listingCreate, updateBody: listingUpdate } = require('../../src/modules/listings/listing.validators');
const { createBody: menuCreate } = require('../../src/modules/menu/menu.validators');
const { presentOffer } = require('../../src/modules/offers/offer.presenter');
const { presentListing } = require('../../src/modules/listings/listing.presenter');
const { diffListings } = require('../../src/modules/listings/listing.audit');
const { DIETARY_TAGS, DIETARY_TAG_LABELS } = require('../../src/constants');

const at = (h) => new Date(Date.now() + h * 3600 * 1000);
const vendor = { _id: '64b000000000000000000002' };
const actor = { _id: '64b000000000000000000001', name: 'Val Vendor', email: 'val@campusbite.test', role: 'vendor' };
const listing = (over = {}) => ({
	_id: '64b0000000000000000000a1',
	vendor: vendor._id,
	title: 'Veggie Wrap',
	description: '',
	priceCents: 450,
	quantityTotal: 10,
	quantityAvailable: 10,
	pickupStart: at(1),
	pickupEnd: at(3),
	status: 'active',
	images: [],
	dietary: { tags: [], allergenNotes: '' },
	...over,
});

let published;
beforeEach(() => {
	jest.clearAllMocks();
	published = [];
	jest.spyOn(EventBus.getInstance(), 'publish').mockImplementation(async (name, payload) => {
		published.push({ name, payload });
	});
});

describe('dietary details: validation', () => {
	test('tags and notes are optional; empty means unknown', () => {
		expect(dietary.parse({})).toEqual({ tags: [], allergenNotes: '' });
		expect(dietary.parse({ tags: ['vegan', 'halal', 'vegan'], allergenNotes: '  Contains soy  ' })).toEqual({ tags: ['vegan', 'halal'], allergenNotes: 'Contains soy' });
	});

	test('only the listed tags are accepted, and notes have a length limit', () => {
		expect(dietary.safeParse({ tags: ['paleo'] }).error.issues[0].message).toBe('Choose from the listed dietary tags');
		expect(dietary.safeParse({ allergenNotes: 'x'.repeat(301) }).error.issues[0].message).toBe('Allergen notes must be 300 characters or fewer');
		expect(dietary.safeParse({ tags: 'vegan' }).success).toBe(false);
	});

	test('menu items, listings and edits all accept the same details', () => {
		const window = { quantityTotal: 5, pickupStart: at(1).toISOString(), pickupEnd: at(2).toISOString() };
		const d = { tags: ['vegetarian'], allergenNotes: 'Contains milk' };
		expect(menuCreate.parse({ name: 'Wrap', defaultPrice: 5, dietary: d }).dietary).toEqual(d);
		expect(listingCreate.parse({ source: 'one_off', title: 'Soup', price: 3, dietary: d, ...window }).dietary).toEqual(d);
		expect(listingCreate.parse({ source: 'menu_item', menuItemId: '64b0000000000000000000a1', dietary: d, ...window }).dietary).toEqual(d);
		expect(listingUpdate.parse({ dietary: d }).dietary).toEqual(d); // changing only the food information is a valid edit
		expect(listingCreate.parse({ source: 'one_off', title: 'Soup', price: 3, ...window }).dietary).toBeUndefined();
	});

	test('the stored shape rejects tags that are not on the list', () => {
		const { Schema, model } = require('mongoose');
		const Model = model('DietaryProbe', new Schema({ dietary: { type: dietarySchema, default: () => ({}) } })); // same shape as menu items and listings
		expect(new Model({ dietary: { tags: ['vegan'], allergenNotes: 'ok' } }).validateSync()).toBeUndefined();
		expect(new Model({ dietary: { tags: ['paleo'] } }).validateSync().errors['dietary.tags.0']).toBeDefined();
		expect(new Model({}).dietary.tags).toEqual([]); // nothing stated by default
	});

	test('every tag has a label for people', () => {
		for (const value of Object.values(DIETARY_TAGS)) expect(DIETARY_TAG_LABELS[value]).toBeTruthy();
	});
});

describe('dietary details: what the API shows', () => {
	test('a listing without any details shows empty tags and notes (unknown), never undefined', () => {
		expect(presentDietary(undefined)).toEqual({ tags: [], allergenNotes: '' });
		expect(presentDietary({ tags: ['vegan'], allergenNotes: 'Contains soy' })).toEqual({ tags: ['vegan'], allergenNotes: 'Contains soy' });
		const store = { _id: 's1', storeName: 'Cafe', building: 'Main' };
		expect(presentOffer(listing({ dietary: undefined }), store).dietary).toEqual({ tags: [], allergenNotes: '' });
		expect(presentListing(listing({ dietary: { tags: ['halal'], allergenNotes: '' } })).dietary).toEqual({ tags: ['halal'], allergenNotes: '' });
	});
});

describe('filtering offers by dietary tags', () => {
	beforeEach(() => {
		Vendor.find.mockReturnValue({ select: () => ({ lean: async () => [{ _id: vendor._id, storeName: 'Cafe', building: 'Main' }] }) });
		Listing.find.mockImplementation(() => ({ sort: () => ({ skip: () => ({ limit: async () => [] }) }) }));
		Listing.countDocuments.mockResolvedValue(0);
	});

	test('an offer must have every chosen tag; unknown (nothing stated) can never match', async () => {
		await offerService.search({ dietary: ['vegan', 'gluten_free'] });
		const filter = Listing.find.mock.calls[0][0];
		expect(filter['dietary.tags']).toEqual({ $all: ['vegan', 'gluten_free'] });
	});

	test('it combines with price, store and pickup time, and is absent when no tag is chosen', async () => {
		await offerService.search({ dietary: ['halal'], maxPrice: 5, pickupTo: at(4) });
		const f = Listing.find.mock.calls[0][0];
		expect(f).toMatchObject({ 'dietary.tags': { $all: ['halal'] }, priceCents: { $lte: 500 }, pickupStart: { $lt: expect.any(Date) } });
		Listing.find.mockClear();
		await offerService.search({ dietary: [] });
		expect(Listing.find.mock.calls[0][0]['dietary.tags']).toBeUndefined();
	});

	test('the query string is read as a comma separated list and bad tags are refused', () => {
		expect(searchQuery.parse({ dietary: 'vegan, halal,vegan' }).dietary).toEqual(['vegan', 'halal']);
		expect(searchQuery.parse({ dietary: '' }).dietary).toBeUndefined();
		expect(searchQuery.safeParse({ dietary: 'vegan,paleo' }).error.issues[0].path[0]).toBe('dietary');
	});
});

describe('creating and editing listings with dietary details', () => {
	test('a listing from a menu item copies the item\'s details, unless it states its own', async () => {
		MenuItem.findOne.mockResolvedValue({ _id: 'm1', name: 'Wrap', description: '', status: 'active', defaultPriceCents: 500, images: [], dietary: { tags: ['vegetarian'], allergenNotes: 'Contains milk' } });
		Listing.create.mockImplementation(async (doc) => ({ _id: 'l1', ...doc }));
		const body = { source: 'menu_item', menuItemId: 'm1', quantityTotal: 5, pickupStart: at(1), pickupEnd: at(2) };
		await listingService.build(vendor, body);
		expect(Listing.create.mock.calls[0][0].dietary).toEqual({ tags: ['vegetarian'], allergenNotes: 'Contains milk' });
		await listingService.build(vendor, { ...body, dietary: { tags: [], allergenNotes: 'Today with sesame' } });
		expect(Listing.create.mock.calls[1][0].dietary).toEqual({ tags: [], allergenNotes: 'Today with sesame' });
	});

	test('a menu item without details gives a listing with nothing stated (unknown)', async () => {
		MenuItem.findOne.mockResolvedValue({ _id: 'm1', name: 'Wrap', description: '', status: 'active', defaultPriceCents: 500, images: [] });
		Listing.create.mockImplementation(async (doc) => ({ _id: 'l1', ...doc }));
		await listingService.build(vendor, { source: 'menu_item', menuItemId: 'm1', quantityTotal: 5, pickupStart: at(1), pickupEnd: at(2) });
		expect(Listing.create.mock.calls[0][0].dietary).toEqual({ tags: [], allergenNotes: '' });
	});

	test('editing the food information saves it and records what changed, from and to', async () => {
		const before = listing({ dietary: { tags: ['vegetarian'], allergenNotes: '' } });
		Listing.findOne.mockResolvedValue(before);
		const next = { tags: ['vegetarian', 'nut_free'], allergenNotes: 'Made in a kitchen that handles peanuts' };
		Listing.findOneAndUpdate.mockImplementation(async (filter, update) => ({ ...before, ...update.$set }));
		await listingService.update(vendor, before._id, { dietary: next }, actor);
		expect(Listing.findOneAndUpdate.mock.calls[0][1].$set.dietary).toEqual(next);
		expect(published).toHaveLength(1);
		expect(published[0].payload.details.changes).toEqual({
			dietaryTags: { from: ['vegetarian'], to: ['nut_free', 'vegetarian'] },
			allergenNotes: { from: '', to: 'Made in a kitchen that handles peanuts' },
		});
	});

	test('saving the same details again records nothing, whatever order the tags are in', () => {
		const a = listing({ dietary: { tags: ['vegan', 'halal'], allergenNotes: 'x' } });
		const b = listing({ dietary: { tags: ['halal', 'vegan'], allergenNotes: 'x' } });
		expect(diffListings(a, b)).toEqual({});
	});
});
