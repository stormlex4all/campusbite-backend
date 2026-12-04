'use strict';

const { fromCents } = require('../../utils/money');

/** What a customer sees for their reservation: what they agreed to, where to collect it, and the pickup code. */
function presentReservation(r) {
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
		payment: 'at_pickup', // the customer pays at the counter
		createdAt: r.createdAt,
	};
}

module.exports = { presentReservation };
