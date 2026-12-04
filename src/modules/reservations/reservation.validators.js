'use strict';

const { z, objectId, optionalQuery, pagination, price, isoDate } = require('../../schemas');
const { RESERVATION_STATUSES } = require('../../constants');

/**
 * Reserve portions. `expected` is the price and pickup window the customer saw on screen; the server only
 * reserves when they are still the current terms of the offer (otherwise 409 LISTING_TERMS_CHANGED).
 */
const createBody = z.object({
	listingId: objectId,
	quantity: z
		.number({ required_error: 'Choose how many portions', invalid_type_error: 'Portions must be a number' })
		.int('Portions must be a whole number')
		.min(1, 'Choose at least 1 portion')
		.max(200, 'Choose 200 portions or fewer'), // the vendor's own limit for the offer is checked by the service
	expected: z.object(
		{ price, pickupStart: isoDate, pickupEnd: isoDate },
		{ required_error: 'The price and pickup window you saw are required' },
	),
});

const listQuery = z.object({
	status: optionalQuery(z.enum(Object.values(RESERVATION_STATUSES))),
	...pagination,
});

module.exports = { createBody, listQuery };
