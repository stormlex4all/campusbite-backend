'use strict';

const { z, optionalQuery, pagination } = require('../../schemas');
const { RESERVATION_STATUSES } = require('../../constants');

/** The vendor's pickup queue: active reservations by default, soonest pickup first. */
const queueQuery = z.object({
	status: optionalQuery(z.enum([...Object.values(RESERVATION_STATUSES), 'all'])),
	...pagination,
});

/** Look a reservation up by the pickup code typed in or scanned from the QR code. */
const lookupQuery = z.object({
	code: z.string({ required_error: 'Enter the pickup code' }).trim().min(1, 'Enter the pickup code').max(30, 'That is too long to be a pickup code'),
});

/** Marking collected needs the vendor to confirm they were paid at the counter. */
const collectBody = z.object({
	paymentConfirmed: z.literal(true, { errorMap: () => ({ message: 'Confirm that you received payment at the counter' }) }),
});

module.exports = { queueQuery, lookupQuery, collectBody };
