'use strict';

const { updateBody, createBody, listQuery } = require('../../src/modules/listings/listing.validators');
const { stateOf, presentListing } = require('../../src/modules/listings/listing.presenter');

const iso = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();
const messages = (result) => result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);

describe('listing update rules', () => {
	test('accepts any single editable field', () => {
		for (const body of [{ title: 'Soup' }, { description: '' }, { price: 4.5 }, { quantityTotal: 6 }]) {
			expect(updateBody.safeParse(body).success).toBe(true);
		}
	});

	test('an empty change is rejected', () => {
		expect(messages(updateBody.safeParse({}))).toEqual([': Provide at least one field to update']);
	});

	test('pickup start and end must be changed together, end after start, at most 12 hours', () => {
		expect(messages(updateBody.safeParse({ pickupStart: iso(1) }))).toEqual(['pickupEnd: Change the pickup start and end together']);
		expect(messages(updateBody.safeParse({ pickupEnd: iso(2) }))).toEqual(['pickupStart: Change the pickup start and end together']);
		expect(messages(updateBody.safeParse({ pickupStart: iso(2), pickupEnd: iso(1) }))).toEqual(['pickupEnd: Pickup must end after it starts']);
		expect(messages(updateBody.safeParse({ pickupStart: iso(1), pickupEnd: iso(14) }))).toEqual(['pickupEnd: The pickup window can be at most 12 hours long']);
		expect(updateBody.safeParse({ pickupStart: iso(1), pickupEnd: iso(5) }).success).toBe(true);
	});

	test('field limits match creating a listing', () => {
		expect(updateBody.safeParse({ title: 'x' }).success).toBe(false);
		expect(updateBody.safeParse({ quantityTotal: 0 }).success).toBe(false);
		expect(updateBody.safeParse({ quantityTotal: 201 }).success).toBe(false);
		expect(updateBody.safeParse({ quantityTotal: 2.5 }).success).toBe(false);
		expect(updateBody.safeParse({ price: -1 }).success).toBe(false);
	});

	test('creating still applies the same window rule', () => {
		const body = { source: 'one_off', title: 'Soup', price: 3, quantityTotal: 2, pickupStart: iso(2), pickupEnd: iso(1) };
		expect(messages(createBody.safeParse(body))).toEqual(['pickupEnd: Pickup must end after it starts']);
	});

	test('vendors can list archived listings', () => {
		expect(listQuery.safeParse({ status: 'archived' }).success).toBe(true);
		expect(listQuery.safeParse({ status: 'deleted' }).success).toBe(false);
	});
});

describe('listing state shown to people', () => {
	const base = { _id: 'a'.repeat(24), source: 'one_off', title: 'Soup', description: '', priceCents: 450, quantityTotal: 10, quantityAvailable: 10, images: [] };
	const now = new Date();
	const later = new Date(now.getTime() + 3600 * 1000);
	const earlier = new Date(now.getTime() - 3600 * 1000);

	test('archived wins over every other state', () => {
		expect(stateOf({ ...base, status: 'archived', pickupEnd: earlier }, now)).toBe('archived');
		expect(stateOf({ ...base, status: 'archived', pickupEnd: later }, now)).toBe('archived');
	});

	test('closed, ended, sold out and live', () => {
		expect(stateOf({ ...base, status: 'closed', pickupEnd: later }, now)).toBe('closed');
		expect(stateOf({ ...base, status: 'active', pickupEnd: earlier }, now)).toBe('ended');
		expect(stateOf({ ...base, status: 'active', pickupEnd: later, quantityAvailable: 0 }, now)).toBe('sold_out');
		expect(stateOf({ ...base, status: 'active', pickupEnd: later }, now)).toBe('live');
	});

	test('shows how many portions are reserved', () => {
		const shown = presentListing({ ...base, status: 'active', pickupStart: now, pickupEnd: later, quantityAvailable: 7 }, now);
		expect(shown).toMatchObject({ quantityTotal: 10, quantityAvailable: 7, quantityReserved: 3 });
	});
});
