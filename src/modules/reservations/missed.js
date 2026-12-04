'use strict';

const { RESERVATION_STATUSES } = require('../../constants');
const Reservation = require('./reservation.model');

/**
 * A reservation nobody collected by the end of its pickup window is "missed". There is no background job: whenever
 * reservations are read (My Reservations, the vendor's pickup queue) the ones that have run out are saved as missed
 * first, in one conditional update. It only touches reservations that are still active, so a collected or cancelled
 * one is never changed, and running it again changes nothing.
 *
 * The food is NOT put back on offer: the pickup window is over, so expired food is not relisted automatically.
 *
 * `scope` limits the sweep to what the caller may see, for example { customer: id } or { vendor: id }.
 */
async function markMissed(scope, now = new Date()) {
	const result = await Reservation.updateMany(
		{ ...scope, status: RESERVATION_STATUSES.ACTIVE, pickupEnd: { $lte: now } },
		{ $set: { status: RESERVATION_STATUSES.MISSED, missedAt: now } },
	);
	return result.modifiedCount ?? 0;
}

module.exports = { markMissed };
