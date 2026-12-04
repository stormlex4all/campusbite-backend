'use strict';

const { fromCents } = require('../../utils/money');
const { presentImage } = require('../menu/menu.presenter');
const { DEFAULT_MAX_PER_RESERVATION } = require('../../constants');
const { presentDietary } = require('../dietary/dietary.presenter');

/** What a viewer should understand about a listing right now. */
function stateOf(listing, now = new Date()) {
	if (listing.status === 'archived') return 'archived';
	// A pickup window that has passed wins over "closed": the listing is over either way and cannot be reopened or edited.
	if (listing.pickupEnd <= now) return 'ended';
	if (listing.status === 'closed') return 'closed';
	if (listing.quantityAvailable <= 0) return 'sold_out';
	return 'live';
}

function presentListing(listing, now = new Date()) {
	return {
		id: String(listing._id),
		source: listing.source,
		menuItemId: listing.menuItem ? String(listing.menuItem) : null,
		title: listing.title,
		description: listing.description,
		price: fromCents(listing.priceCents),
		quantityTotal: listing.quantityTotal,
		quantityAvailable: listing.quantityAvailable,
		maxPerReservation: listing.maxPerReservation ?? DEFAULT_MAX_PER_RESERVATION,
		quantityReserved: listing.quantityTotal - listing.quantityAvailable,
		pickupStart: listing.pickupStart,
		pickupEnd: listing.pickupEnd,
		status: listing.status,
		state: stateOf(listing, now),
		images: listing.images.map((img) => presentImage(img, listing.title)),
		dietary: presentDietary(listing.dietary),
		createdAt: listing.createdAt,
	};
}

/** One line of a listing's history, for its owner: what happened, when, who, and what changed (from and to). */
function presentHistoryEntry(row) {
	return {
		id: String(row._id),
		action: row.action,
		at: row.createdAt,
		by: row.actor?.name || '',
		changes: row.details?.changes || null,
	};
}

module.exports = { presentListing, stateOf, presentHistoryEntry };
