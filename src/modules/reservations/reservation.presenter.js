'use strict';

const { fromCents } = require('../../utils/money');
const { RESERVATION_STATUSES } = require('../../constants');

/** What a customer sees for their reservation: what they agreed to, where to collect it, and the pickup code. */
function presentReservation(r, now = new Date()) {
	return {
		id: String(r._id),
		listingId: String(r.listing),
		title: r.title,
		quantity: r.quantity,
		unitPrice: fromCents(r.unitPriceCents),
		total: fromCents(r.totalCents),
		pickupStart: r.pickupStart,
		pickupEnd: r.pickupEnd,
		pickup: {
			storeName: r.pickup.storeName,
			building: r.pickup.building,
			counterLocation: r.pickup.counterLocation || '',
			instructions: r.pickup.instructions || '',
		},
		pickupCode: r.pickupCode,
		status: r.status,
		canCancel: r.status === RESERVATION_STATUSES.ACTIVE && r.pickupEnd > now, // a customer can cancel until the pickup window ends
		cancelUntil: r.pickupEnd,
		cancelledAt: r.cancelledAt || null,
		collectedAt: r.collectedAt || null,
		missedAt: r.missedAt || null,
		payment: 'at_pickup', // the customer pays at the counter
		createdAt: r.createdAt,
	};
}

/** Where "now" is in a reservation's pickup window. */
const windowOf = (r, now) => (now < r.pickupStart ? 'upcoming' : now < r.pickupEnd ? 'open' : 'ended');

/**
 * What a vendor sees in their pickup queue: who it is for (the name, to hand the food to the right person),
 * how many portions, what to collect at the counter, and whether it can be collected right now.
 */
function presentVendorReservation(r, now = new Date()) {
	return {
		id: String(r._id),
		listingId: String(r.listing),
		title: r.title,
		quantity: r.quantity,
		unitPrice: fromCents(r.unitPriceCents),
		total: fromCents(r.totalCents), // paid by the customer at the counter
		customerName: r.customer?.name || '',
		pickupStart: r.pickupStart,
		pickupEnd: r.pickupEnd,
		pickupCode: r.pickupCode,
		status: r.status,
		window: windowOf(r, now),
		canCollect: r.status === RESERVATION_STATUSES.ACTIVE && windowOf(r, now) === 'open',
		collectedAt: r.collectedAt || null,
		cancelledAt: r.cancelledAt || null,
		missedAt: r.missedAt || null,
		createdAt: r.createdAt,
	};
}

module.exports = { presentReservation, presentVendorReservation };
