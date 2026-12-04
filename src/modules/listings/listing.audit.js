'use strict';

const EventBus = require('../../core/EventBus');
const { fromCents } = require('../../utils/money');
const { DEFAULT_MAX_PER_RESERVATION } = require('../../constants');

/** The fields that are recorded, in the form a person reads them (dollars, ISO dates, sorted tags). */
const FIELDS = {
	title: (l) => l.title,
	description: (l) => l.description,
	price: (l) => fromCents(l.priceCents),
	quantityTotal: (l) => l.quantityTotal,
	maxPerReservation: (l) => l.maxPerReservation ?? DEFAULT_MAX_PER_RESERVATION,
	dietaryTags: (l) => [...(l.dietary?.tags || [])].sort(), // food information is recorded too: it is what customers rely on
	allergenNotes: (l) => l.dietary?.allergenNotes || '',
	pickupStart: (l) => new Date(l.pickupStart).toISOString(),
	pickupEnd: (l) => new Date(l.pickupEnd).toISOString(),
};

const snapshotOf = (listing) => Object.fromEntries(Object.entries(FIELDS).map(([key, read]) => [key, read(listing)]));

/** Only the fields that really changed: { price: { from: 5, to: 4.25 } }. */
function diffListings(before, after) {
	const a = snapshotOf(before);
	const b = snapshotOf(after);
	const changes = {};
	for (const key of Object.keys(FIELDS)) {
		if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) changes[key] = { from: a[key], to: b[key] };
	}
	return changes;
}

const snapshotActor = (user) => ({ id: String(user._id), name: user.name, email: user.email, role: user.role });

/** Publish a listing event: who did it, which listing (with its title now) and the details. */
const publishListingEvent = (name, actor, listing, details) =>
	EventBus.getInstance().publish(name, {
		actor: snapshotActor(actor),
		entity: { type: 'listing', id: String(listing._id), label: listing.title },
		details,
	});

module.exports = { diffListings, snapshotOf, publishListingEvent };
