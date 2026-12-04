'use strict';

const ErrorFactory = require('../../core/errors/ErrorFactory');
const Database = require('../../core/Database');
const EventBus = require('../../core/EventBus');
const EVENTS = require('../../core/events');
const { toCents } = require('../../utils/money');
const { toPageWindow, pageMeta } = require('../../utils/pagination');
const { generatePickupCode } = require('../../utils/pickupCode');
const { LISTING_STATUSES, DEFAULT_MAX_PER_RESERVATION } = require('../../constants');
const Listing = require('../listings/listing.model');
const Vendor = require('../vendors/vendor.model');
const Reservation = require('./reservation.model');
const { presentOffer } = require('../offers/offer.presenter');

const STORE_FIELDS = 'storeName building counterLocation pickupInstructions';
const sameTime = (a, b) => new Date(a).getTime() === new Date(b).getTime();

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

	/** The customer's own reservations, newest first. */
	async listMine(customer, { status, page, limit }) {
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
	async getMine(customer, id) {
		const reservation = await Reservation.findOne({ _id: id, customer: customer._id });
		if (!reservation) throw ErrorFactory.notFound('Reservation', { code: 'RESERVATION_NOT_FOUND' });
		return reservation;
	},
};

module.exports = reservationService;
