'use strict';

const { z, objectId, optionalQuery, pagination, csvOf } = require('../../schemas');
const { tag } = require('../dietary/dietary.validators');

/**
 * Search and filter offers. Every filter is optional and they combine (all must match):
 *  - q:          part of the food name or the store name
 *  - vendorId:   one store
 *  - maxPrice:   the most the customer wants to pay for one portion, in dollars
 *  - dietary:    tags the store has stated, comma separated (`vegan,halal`): the offer must have all of them.
 *                Offers with nothing stated (unknown) never match a dietary filter.
 *  - pickupFrom / pickupTo: "I can collect between these times": offers whose pickup window overlaps
 */
const searchQuery = z
	.object({
		q: optionalQuery(z.string().trim().max(80, 'Search text must be 80 characters or fewer')),
		vendorId: optionalQuery(objectId),
		dietary: optionalQuery(csvOf(tag, 7).transform((list) => [...new Set(list)])),
		maxPrice: optionalQuery(z.coerce.number({ invalid_type_error: 'Maximum price must be a number' }).positive('Maximum price must be greater than 0').max(1000, 'Maximum price must be 1000 or less')),
		pickupFrom: optionalQuery(z.coerce.date({ invalid_type_error: 'Pickup from must be a valid date and time' })),
		pickupTo: optionalQuery(z.coerce.date({ invalid_type_error: 'Pickup until must be a valid date and time' })),
		...pagination,
	})
	.superRefine((v, ctx) => {
		if (v.pickupFrom && v.pickupTo && v.pickupTo <= v.pickupFrom) {
			ctx.addIssue({ code: 'custom', path: ['pickupTo'], message: 'Pickup until must be after pickup from' });
		}
	});

module.exports = { searchQuery };
