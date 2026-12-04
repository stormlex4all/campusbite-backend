'use strict';

const ErrorFactory = require('../../core/errors/ErrorFactory');
const Database = require('../../core/Database');
const EventBus = require('../../core/EventBus');
const EVENTS = require('../../core/events');
const { toCents } = require('../../utils/money');
const { toPageWindow, pageMeta } = require('../../utils/pagination');
const { generatePickupCode } = require('../../utils/pickupCode');
const { LISTING_STATUSES, RESERVATION_STATUSES, DEFAULT_MAX_PER_RESERVATION } = require('../../constants');
const Listing = require('../listings/listing.model');
const Vendor = require('../vendors/vendor.model');
const Reservation = require('./reservation.model');
const { markMissed } = require('./missed');
const { presentOffer } = require('../offers/offer.presenter');

const STORE_FIELDS = 'storeName building counterLocation pickupInstructions';
const sameTime = (a, b) => new Date(a).getTime() === new Date(b).getTime();

/** One of the customer's own reservations; someone else's looks the same as one that does not exist. */
async function findOwn(customer, id) {
	const reservation = await Reservation.findOne({ _id: id, customer: customer._id });
	if (!reservation) throw ErrorFactory.notFound('Reservation', { code: 'RESERVATION_NOT_FOUND' });
	return reservation;
}

const unavailable = () => ErrorFactory.conflict('This offer is no longer available. See what else is on offer.', { code: 'OFFER_UNAVAILABLE' });

/** 409: the price or pickup window changed after the customer saw it. Carries the current offer to review. */
const termsChanged = (listing, store) =>
	ErrorFactory.conflict('The price or pickup time of this offer has changed. Please review the new details and confirm again.', {
		code: 'LISTING_TERMS_CHANGED',
		details: [{ field: 'offer', message: 'The offer has changed.', current: presentOffer(listing, store) }],
	});

const overLimit = (max) =>
	ErrorFactory.unprocessable(`The store allows at most ${max} ${max === 1 ? 'portion' : 'portions'} per reservation of this offer. Choose ${max === 1 ? '1' : `${max} or fewer`}.`, {
		code: 'QUANTITY_LIMIT_EXCEEDED',
		details: [{ field: 'quantity', message: `At most ${max} per reservation.`, max }],
	});

const notEnough = (available) =>
	available <= 0
		? ErrorFactory.conflict('Sorry, this offer has just sold out. See what else is on offer.', { code: 'SOLD_OUT', details: [{ field: 'quantity', message: 'No portions left.', available: 0 }] })
		: ErrorFactory.conflict(`Only ${available} ${available === 1 ? 'portion is' : 'portions are'} left. Choose ${available === 1 ? '1' : `up to ${available}`} instead.`, {
				code: 'NOT_ENOUGH_PORTIONS',
				details: [{ field: 'quantity', message: `Only ${available} left.`, available }],
			});

async function take(filter, listing, store, customer, quantity, unitPriceCents, session) {
	const opts = session ? { session } : {};
	const updated = await Listing.findOneAndUpdate(filter, { $inc: { quantityAvailable: -quantity } }, { new: true, ...opts });
	if (!updated) return null;
	try {
		const [doc] = await Reservation.create(
			[
				{
					customer: customer._id,
					listing: listing._id,
					vendor: listing.vendor,
					title: listing.title,
					quantity,
					unitPriceCents,
					totalCents: unitPriceCents * quantity,
					pickupStart: listing.pickupStart,
					pickupEnd: listing.pickupEnd,
					pickup: { storeName: store.storeName, building: store.building, counterLocation: store.counterLocation || '', instructions: store.pickupInstructions || '' },
					pickupCode: generatePickupCode(),
				},
			],
			opts,
		);
		return doc;
	} catch (err) {
		// Without a transaction nothing rolls the stock back, so give the portions back ourselves.
		if (!session) await Listing.updateOne({ _id: listing._id }, { $inc: { quantityAvailable: quantity } });
		throw err;
	}
}

/** The atomic update matched nothing: say why, in words the customer can act on. */
async function explainFailure(listingId, quantity, termsMatch, now) {
	const fresh = await Listing.findById(listingId);
	const store = fresh && (await Vendor.findOne({ _id: fresh.vendor, isActive: true }).select(STORE_FIELDS).lean());
	if (!fresh || !store || fresh.status !== LISTING_STATUSES.ACTIVE || fresh.pickupEnd <= now) return unavailable();
	if (!termsMatch(fresh)) return termsChanged(fresh, store);
	if (fresh.quantityAvailable < quantity) return notEnough(fresh.quantityAvailable);
	return ErrorFactory.conflict('This offer was just changed. Please try again.', { code: 'LISTING_CHANGED' });
}

const cutoffPassed = (pickupEnd) =>
	ErrorFactory.conflict('This reservation can no longer be cancelled, because its pickup window has ended.', {
		code: 'CANCELLATION_CUTOFF_PASSED',
		details: [{ field: 'pickupEnd', message: 'The pickup window has ended.', pickupEnd }],
	});

const notCancellable = (status) =>
	ErrorFactory.conflict(`This reservation is ${status}, so it cannot be cancelled.`, { code: 'RESERVATION_NOT_CANCELLABLE', details: [{ field: 'status', message: `It is ${status}.`, status }] });

/** Flip the reservation to cancelled and give its portions back, both or neither (see cancel). */
async function release(reservation, now, session) {
	const opts = session ? { session } : {};
	const cancelled = await Reservation.findOneAndUpdate(
		{ _id: reservation._id, customer: reservation.customer, status: RESERVATION_STATUSES.ACTIVE, pickupEnd: { $gt: now } },
		{ $set: { status: RESERVATION_STATUSES.CANCELLED, cancelledAt: now } },
		{ new: true, ...opts },
	);
	if (!cancelled) return null; // someone else got there first, or the cutoff passed: the caller explains
	try {
		// Only the portions come back. The listing's status is left alone, so a closed listing stays closed.
		await Listing.updateOne({ _id: reservation.listing }, { $inc: { quantityAvailable: reservation.quantity } }, opts);
	} catch (err) {
		// Without a transaction nothing rolls the status back, so undo it ourselves.
		if (!session) await Reservation.updateOne({ _id: reservation._id }, { $set: { status: RESERVATION_STATUSES.ACTIVE, cancelledAt: null } });
		throw err;
	}
	return cancelled;
}

const reservationService = {
	/**
	 * Reserve `quantity` portions for the customer. The stock update is ONE atomic conditional update that also
	 * re-checks the terms the customer saw (price and pickup window), the listing state and the portions left, so
	 * only one request can take the last portion and a vendor edit made a moment earlier cannot be missed.
	 * The reservation is inserted in the same transaction when the database supports one; otherwise the stock is
	 * put back if the insert fails.
	 */
	async reserve(customer, { listingId, quantity, expected }, now = new Date()) {
		const listing = await Listing.findById(listingId);
		const store = listing && (await Vendor.findOne({ _id: listing.vendor, isActive: true }).select(STORE_FIELDS).lean());
		if (!listing) throw ErrorFactory.notFound('Offer', { code: 'OFFER_NOT_FOUND' });
		if (!store || listing.status !== LISTING_STATUSES.ACTIVE || listing.pickupEnd <= now) throw unavailable();

		const expectedCents = toCents(expected.price);
		const termsMatch = (l) => l.priceCents === expectedCents && sameTime(l.pickupStart, expected.pickupStart) && sameTime(l.pickupEnd, expected.pickupEnd);
		if (!termsMatch(listing)) throw termsChanged(listing, store);

		const limit = listing.maxPerReservation ?? DEFAULT_MAX_PER_RESERVATION;
		if (quantity > limit) throw overLimit(limit);

		const filter = {
			_id: listing._id,
			status: LISTING_STATUSES.ACTIVE,
			pickupEnd: { $gt: now, $eq: new Date(expected.pickupEnd) },
			pickupStart: new Date(expected.pickupStart),
			priceCents: expectedCents,
			quantityAvailable: { $gte: quantity },
		};

		let reservation;
		for (let attempt = 1; ; attempt += 1) {
			try {
				reservation = await Database.getInstance().withTransaction((session) => take(filter, listing, store, customer, quantity, expectedCents, session));
				break; // reserved, or nothing matched (reservation stays null and is explained below)
			} catch (err) {
				const clash = err?.code === 11000 && err.keyPattern?.pickupCode; // two codes the same: extremely rare, try a new one
				if (!clash || attempt >= 3) throw err;
			}
		}
		if (!reservation) throw await explainFailure(listing._id, quantity, termsMatch, now);

		await EventBus.getInstance().publish(EVENTS.RESERVATION_CREATED, {
			actor: { id: String(customer._id), name: customer.name, email: customer.email, role: customer.role },
			entity: { type: 'reservation', id: String(reservation._id), label: reservation.title },
			details: { quantity, total: reservation.totalCents / 100, listingId: String(listing._id), vendorId: String(listing.vendor) },
		});
		return reservation;
	},

	/**
	 * Cancel the customer's own active reservation any time before its pickup window ends (before and during the
	 * window), so food nobody will collect goes back on offer instead of going to waste.
	 * The status change is an atomic conditional update (active -> cancelled), and the portions are put back in the
	 * same transaction, so they are restored exactly once: a repeated or simultaneous request finds the reservation
	 * already cancelled, changes nothing and returns it as it is. The listing's own status is never touched, so a
	 * closed listing stays closed.
	 */
	async cancel(customer, id, now = new Date()) {
		const reservation = await findOwn(customer, id); // no missed-sweep here: a window that just ended says CANCELLATION_CUTOFF_PASSED
		if (reservation.status === RESERVATION_STATUSES.CANCELLED) return reservation; // repeating the request is harmless
		if (reservation.status !== RESERVATION_STATUSES.ACTIVE) throw notCancellable(reservation.status);
		if (reservation.pickupEnd <= now) throw cutoffPassed(reservation.pickupEnd);

		const cancelled = await Database.getInstance().withTransaction((session) => release(reservation, now, session));
		if (!cancelled) {
			const fresh = await findOwn(customer, id);
			if (fresh.status === RESERVATION_STATUSES.CANCELLED) return fresh; // a simultaneous request won; nothing more to do
			if (fresh.status !== RESERVATION_STATUSES.ACTIVE) throw notCancellable(fresh.status);
			throw cutoffPassed(fresh.pickupEnd);
		}

		await EventBus.getInstance().publish(EVENTS.RESERVATION_CANCELLED, {
			actor: { id: String(customer._id), name: customer.name, email: customer.email, role: customer.role },
			entity: { type: 'reservation', id: String(cancelled._id), label: cancelled.title },
			details: { quantity: cancelled.quantity, listingId: String(cancelled.listing), vendorId: String(cancelled.vendor), customerId: String(customer._id) },
		});
		return cancelled;
	},

	/**
	 * The customer's own reservations (their history), newest first, optionally one status. Reservations nobody
	 * collected by the end of their pickup window are first saved as missed, so the list is always up to date.
	 */
	async listMine(customer, { status, page, limit }, now = new Date()) {
		await markMissed({ customer: customer._id }, now);
		const window = toPageWindow({ page, limit });
		const filter = { customer: customer._id };
		if (status) filter.status = status;
		const [items, total] = await Promise.all([
			Reservation.find(filter).sort({ createdAt: -1, _id: -1 }).skip(window.skip).limit(window.limit),
			Reservation.countDocuments(filter),
		]);
		return { items, meta: pageMeta(total, window) };
	},

	/** One of the customer's own reservations; someone else's looks the same as one that does not exist. */
	async getMine(customer, id, now = new Date()) {
		await markMissed({ customer: customer._id }, now);
		return findOwn(customer, id);
	},
};

module.exports = reservationService;
