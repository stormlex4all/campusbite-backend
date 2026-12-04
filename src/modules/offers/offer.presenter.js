'use strict';

const { fromCents } = require('../../utils/money');
const { presentImage } = require('../menu/menu.presenter');
const { stateOf } = require('../listings/listing.presenter');
const { DEFAULT_MAX_PER_RESERVATION } = require('../../constants');
const { presentDietary } = require('../dietary/dietary.presenter');

/** What a customer needs to decide: the food, price, portions left, pickup window and where to collect it. */
function presentOffer(listing, store, now = new Date()) {
	return {
		id: String(listing._id),
		title: listing.title,
		description: listing.description,
		price: fromCents(listing.priceCents),
		quantityAvailable: listing.quantityAvailable,
		maxPerReservation: listing.maxPerReservation ?? DEFAULT_MAX_PER_RESERVATION, // the most one customer can reserve at once
		pickupStart: listing.pickupStart,
		pickupEnd: listing.pickupEnd,
		state: stateOf(listing, now), // 'live' or 'sold_out' (the only states a customer can see)
		images: listing.images.map((img) => presentImage(img, listing.title)),
		dietary: presentDietary(listing.dietary), // empty tags / empty notes = the store has not said (unknown)
		store: {
			id: String(store._id),
			name: store.storeName,
			building: store.building,
			counterLocation: store.counterLocation || '',
			pickupInstructions: store.pickupInstructions || '',
		},
	};
}

module.exports = { presentOffer };
