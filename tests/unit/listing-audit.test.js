'use strict';

jest.mock('../../src/modules/listings/listing.model', () => ({ findOne: jest.fn(), findOneAndUpdate: jest.fn(), create: jest.fn() }));
jest.mock('../../src/modules/admin/auditLog.model', () => ({ create: jest.fn(), find: jest.fn(), countDocuments: jest.fn() }));

const EventBus = require('../../src/core/EventBus');
const Subject = require('../../src/core/Subject');
const Listing = require('../../src/modules/listings/listing.model');
const AuditLog = require('../../src/modules/admin/auditLog.model');
const AuditObserver = require('../../src/observers/AuditObserver');
const { diffListings } = require('../../src/modules/listings/listing.audit');
const { presentHistoryEntry } = require('../../src/modules/listings/listing.presenter');
const listingService = require('../../src/modules/listings/listing.service');

const at = (h) => new Date(Date.now() + h * 3600 * 1000);
const actor = { _id: '64b000000000000000000001', name: 'Val Vendor', email: 'val@campusbite.test', role: 'vendor' };
const vendor = { _id: '64b000000000000000000002' };

const make = (over = {}) => ({
	_id: '64b000000000000000000003',
	vendor: vendor._id,
	title: 'Veggie Wrap',
	description: 'Fresh',
	priceCents: 500,
	quantityTotal: 10,
	quantityAvailable: 10,
	pickupStart: at(1),
	pickupEnd: at(3),
	status: 'active',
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

describe('diffListings', () => {
	test('lists only the fields that changed, in the form a person reads them', () => {
		const before = make();
		const after = make({ priceCents: 425, pickupEnd: at(4) });
		expect(Object.keys(diffListings(before, after)).sort()).toEqual(['pickupEnd', 'price']);
		expect(diffListings(before, after).price).toEqual({ from: 5, to: 4.25 });
		expect(diffListings(before, before)).toEqual({});
	});
});

describe('AuditObserver', () => {
	test('records admin and listing events, with the entity and the actor role', async () => {
		const subject = new Subject();
		new AuditObserver().subscribeTo(subject);
		await subject.notify({ name: 'listing.updated', payload: { actor: { id: 'a', name: 'Val', email: 'v@x', role: 'vendor' }, entity: { type: 'listing', id: 'l1', label: 'Wrap' }, details: { changes: { price: { from: 5, to: 4 } } } } });
		await subject.notify({ name: 'admin.user.approved', payload: { actor: { id: 'a', name: 'Ada', email: 'a@x', role: 'admin' }, target: { id: 'u', name: 'U', email: 'u@x', role: 'customer' }, details: {} } });
		await subject.notify({ name: 'reservation.created', payload: {} });
		expect(AuditLog.create).toHaveBeenCalledTimes(2);
		expect(AuditLog.create.mock.calls[0][0]).toMatchObject({ action: 'listing.updated', actor: { role: 'vendor' }, entity: { type: 'listing', id: 'l1', label: 'Wrap' }, target: undefined });
		expect(AuditLog.create.mock.calls[1][0]).toMatchObject({ action: 'admin.user.approved', target: { role: 'customer' }, entity: undefined });
	});
});

describe('audit log schema', () => {
	test('keeps entity.type as a real field', () => {
		jest.isolateModules(() => {
			const mongoose = jest.requireActual('mongoose');
			const model = jest.requireActual('../../src/modules/admin/auditLog.model');
			expect(model.schema.path('entity.type').instance).toBe('String');
			expect(model.schema.path('entity.id').instance).toBe('ObjectId');
			expect(model.schema.path('actor.role').instance).toBe('String');
			const doc = new model({ action: 'listing.updated', actor: { id: new mongoose.Types.ObjectId() }, entity: { type: 'listing', id: new mongoose.Types.ObjectId(), label: 'Wrap' } });
			expect(doc.validateSync()).toBeUndefined();
			expect(doc.toJSON().entity.type).toBe('listing');
		});
	});
});

describe('presentHistoryEntry', () => {
	test('shows the action, time, who and what changed, and nothing else', () => {
		const row = { _id: 'r1', action: 'listing.updated', createdAt: at(0), actor: { name: 'Val', email: 'secret@x', role: 'vendor' }, details: { changes: { title: { from: 'A', to: 'B' } } } };
		expect(presentHistoryEntry(row)).toEqual({ id: 'r1', action: 'listing.updated', at: row.createdAt, by: 'Val', changes: { title: { from: 'A', to: 'B' } } });
		expect(presentHistoryEntry({ ...row, details: {} }).changes).toBeNull();
	});
});

describe('editing the pickup window', () => {
	const setup = (listing) => {
		Listing.findOne.mockResolvedValue(listing);
		Listing.findOneAndUpdate.mockImplementation(async (filter, update) => ({ ...listing, ...update.$set }));
	};

	test('extending the end is allowed even when portions are reserved, and is recorded with from and to', async () => {
		const listing = make({ quantityAvailable: 6 });
		setup(listing);
		const newEnd = at(5);
		await listingService.update(vendor, listing._id, { pickupStart: listing.pickupStart, pickupEnd: newEnd }, actor);
		expect(Listing.findOneAndUpdate.mock.calls[0][0].$expr).toBeUndefined();
		expect(published).toHaveLength(1);
		expect(published[0].name).toBe('listing.updated');
		expect(published[0].payload.entity).toEqual({ type: 'listing', id: listing._id, label: 'Veggie Wrap' });
		expect(published[0].payload.actor).toMatchObject({ name: 'Val Vendor', role: 'vendor' });
		expect(published[0].payload.details.changes).toEqual({ pickupEnd: { from: listing.pickupEnd.toISOString(), to: newEnd.toISOString() } });
	});

	test('with reserved portions, an earlier end or a later start is refused and nothing is saved or recorded', async () => {
		const listing = make({ quantityAvailable: 7 }); // 3 reserved
		setup(listing);
		for (const body of [
			{ pickupStart: listing.pickupStart, pickupEnd: at(2) },
			{ pickupStart: at(2), pickupEnd: listing.pickupEnd },
		]) {
			await expect(listingService.update(vendor, listing._id, body, actor)).rejects.toMatchObject({ code: 'WINDOW_SHORTENING_BLOCKED', statusCode: 409 });
		}
		expect(Listing.findOneAndUpdate).not.toHaveBeenCalled();
		expect(published).toHaveLength(0);
	});

	test('with nothing reserved, shortening is allowed but only while nothing is reserved at that moment', async () => {
		const listing = make();
		setup(listing);
		await listingService.update(vendor, listing._id, { pickupStart: listing.pickupStart, pickupEnd: at(2) }, actor);
		expect(Listing.findOneAndUpdate.mock.calls[0][0].$expr).toEqual({ $eq: ['$quantityAvailable', '$quantityTotal'] });
		expect(published).toHaveLength(1);
	});

	test('a reservation that lands between the check and the save blocks the shortening instead', async () => {
		const listing = make();
		Listing.findOne.mockResolvedValueOnce(listing).mockResolvedValueOnce(make({ quantityAvailable: 9 }));
		Listing.findOneAndUpdate.mockResolvedValue(null);
		await expect(listingService.update(vendor, listing._id, { pickupStart: listing.pickupStart, pickupEnd: at(2) }, actor)).rejects.toMatchObject({ code: 'WINDOW_SHORTENING_BLOCKED', statusCode: 409 });
		expect(published).toHaveLength(0);
	});

	test('saving without a real change records nothing', async () => {
		const listing = make();
		setup(listing);
		await listingService.update(vendor, listing._id, { title: 'Veggie Wrap' }, actor);
		expect(published).toHaveLength(0);
	});
});
