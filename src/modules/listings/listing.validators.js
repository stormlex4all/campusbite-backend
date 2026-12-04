'use strict';

const { z, objectId, optionalQuery, pagination, price, isoDate } = require('../../schemas');
const { dietary } = require('../dietary/dietary.validators');

const MAX_WINDOW_HOURS = 12;

const quantityTotal = z
	.number({ required_error: 'Number of portions is required', invalid_type_error: 'Number of portions must be a number' })
	.int('Number of portions must be a whole number')
	.min(1, 'Number of portions must be at least 1')
	.max(200, 'Number of portions must be 200 or fewer');

const maxPerReservation = z
	.number({ invalid_type_error: 'The limit per reservation must be a number' })
	.int('The limit per reservation must be a whole number')
	.min(1, 'The limit per reservation must be at least 1')
	.max(200, 'The limit per reservation must be 200 or fewer');

const title = z.string({ required_error: 'Item name is required' }).trim().min(2, 'Item name must be at least 2 characters').max(80, 'Item name must be 80 characters or fewer');
const description = z.string().trim().max(500, 'Description must be 500 characters or fewer');

const window = {
	pickupStart: isoDate,
	pickupEnd: isoDate,
};

/** The pickup window must end after it starts and be at most MAX_WINDOW_HOURS long. */
function checkWindow(v, ctx) {
	if (!(v.pickupStart instanceof Date) || !(v.pickupEnd instanceof Date)) return;
	if (v.pickupEnd <= v.pickupStart) {
		ctx.addIssue({ code: 'custom', path: ['pickupEnd'], message: 'Pickup must end after it starts' });
	} else if (v.pickupEnd - v.pickupStart > MAX_WINDOW_HOURS * 3600 * 1000) {
		ctx.addIssue({ code: 'custom', path: ['pickupEnd'], message: `The pickup window can be at most ${MAX_WINDOW_HOURS} hours long` });
	}
}

const fromMenuItem = z.object({
	source: z.literal('menu_item'),
	menuItemId: objectId,
	price: price.optional(), // defaults to the menu item's usual price
	dietary: dietary.optional(), // defaults to the menu item's dietary details
	quantityTotal,
	maxPerReservation: maxPerReservation.optional(), // defaults to 10
	...window,
});

const oneOff = z.object({
	source: z.literal('one_off'),
	title,
	description: description.optional().default(''),
	price,
	dietary: dietary.optional(),
	quantityTotal,
	maxPerReservation: maxPerReservation.optional(), // defaults to 10
	...window,
});

const createBody = z
	.discriminatedUnion('source', [fromMenuItem, oneOff], {
		errorMap: () => ({ message: 'Choose whether this listing is from a menu item or a one-off item' }),
	})
	.superRefine(checkWindow);

/** Edit a listing: any of these fields. The pickup start and end are changed together. */
const updateBody = z
	.object({
		title: title.optional(),
		description: description.optional(),
		price: price.optional(),
		quantityTotal: quantityTotal.optional(),
		maxPerReservation: maxPerReservation.optional(),
		dietary: dietary.optional(),
		pickupStart: window.pickupStart.optional(),
		pickupEnd: window.pickupEnd.optional(),
	})
	.superRefine((v, ctx) => {
		if (Object.values(v).every((x) => x === undefined)) {
			ctx.addIssue({ code: 'custom', path: [], message: 'Provide at least one field to update' });
			return;
		}
		const hasStart = v.pickupStart !== undefined;
		const hasEnd = v.pickupEnd !== undefined;
		if (hasStart !== hasEnd) {
			ctx.addIssue({ code: 'custom', path: [hasStart ? 'pickupEnd' : 'pickupStart'], message: 'Change the pickup start and end together' });
			return;
		}
		checkWindow(v, ctx);
	});

const listQuery = z.object({
	status: optionalQuery(z.enum(['active', 'closed', 'archived', 'all'])),
	...pagination,
});

const historyQuery = z.object({ ...pagination });

const storeListingsQuery = z.object({ ...pagination });

module.exports = { createBody, updateBody, listQuery, historyQuery, storeListingsQuery, MAX_WINDOW_HOURS };
