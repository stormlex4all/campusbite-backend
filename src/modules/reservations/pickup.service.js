'use strict';

const ErrorFactory = require('../../core/errors/ErrorFactory');
const EventBus = require('../../core/EventBus');
const EVENTS = require('../../core/events');
const { toPageWindow, pageMeta } = require('../../utils/pagination');
const { normalizePickupCode } = require('../../utils/pickupCode');
const { RESERVATION_STATUSES } = require('../../constants');
const Reservation = require('./reservation.model');
const { markMissed } = require('./missed');

const notFound = () => ErrorFactory.notFound('Reservation', { code: 'RESERVATION_NOT_FOUND' });

/**
 * Why a reservation cannot be handed over right now, or null when it can. Written for the person at the counter:
 * each case says what to do next.
 */
function collectProblem(r, now) {
	switch (r.status) {
		case RESERVATION_STATUSES.COLLECTED:
			return ErrorFactory.conflict('This reservation has already been collected. Do not hand over the food again.', { code: 'ALREADY_COLLECTED', details: [{ field: 'status', message: 'Already collected.', collectedAt: r.collectedAt }] });
		case RESERVATION_STATUSES.CANCELLED:
			return ErrorFactory.conflict('This reservation was cancelled by the customer, so there is nothing to hand over.', { code: 'RESERVATION_CANCELLED', details: [{ field: 'status', message: 'Cancelled.' }] });
		case RESERVATION_STATUSES.MISSED:
			return ErrorFactory.conflict('This reservation was missed, so it can no longer be collected.', { code: 'RESERVATION_MISSED', details: [{ field: 'status', message: 'Missed.' }] });
		default:
	}
	if (now < r.pickupStart) {
		return ErrorFactory.conflict('The pickup window for this reservation has not started yet. It can be collected from its start time.', {
			code: 'PICKUP_NOT_STARTED',
			details: [{ field: 'pickupStart', message: 'Too early.', pickupStart: r.pickupStart }],
		});
	}
	if (now >= r.pickupEnd) {
		return ErrorFactory.conflict('The pickup window for this reservation has ended, so it can no longer be collected.', {
			code: 'PICKUP_WINDOW_ENDED',
			details: [{ field: 'pickupEnd', message: 'Too late.', pickupEnd: r.pickupEnd }],
		});
	}
	return null;
}

const ownReservation = (vendor, filter) => Reservation.findOne({ ...filter, vendor: vendor._id }).populate('customer', 'name');

const pickupService = {
	/** The vendor's own queue: by default the active reservations, soonest pickup first. */
	async queue(vendor, { status = RESERVATION_STATUSES.ACTIVE, page, limit }, now = new Date()) {
		await markMissed({ vendor: vendor._id }, now);
		const window = toPageWindow({ page, limit });
		const filter = { vendor: vendor._id };
		if (status !== 'all') filter.status = status;
		const [items, total] = await Promise.all([
			Reservation.find(filter).sort({ pickupStart: 1, _id: 1 }).skip(window.skip).limit(window.limit).populate('customer', 'name'),
			Reservation.countDocuments(filter),
		]);
		return { items, meta: pageMeta(total, window) };
	},

	/**
	 * Find a reservation in THIS vendor's queue by its pickup code (typed, or scanned from the QR code).
	 * A code that belongs to another store looks exactly like one that does not exist.
	 */
	async lookup(vendor, rawCode, now = new Date()) {
		const code = normalizePickupCode(rawCode);
		if (!code) {
			throw ErrorFactory.unprocessable('That does not look like a pickup code. Codes have 8 letters and numbers, like K7M2-9QXP.', { code: 'INVALID_PICKUP_CODE' });
		}
		await markMissed({ vendor: vendor._id }, now);
		const reservation = await ownReservation(vendor, { pickupCode: code });
		if (!reservation) throw notFound();
		return reservation;
	},

	async getOne(vendor, id, now = new Date()) {
		await markMissed({ vendor: vendor._id }, now);
		const reservation = await ownReservation(vendor, { _id: id });
		if (!reservation) throw notFound();
		return reservation;
	},

	/**
	 * Hand the food over: mark the reservation collected. The vendor must own it, it must still be active and "now"
	 * must be inside its pickup window. The checks are repeated inside one conditional update, so two counters (or
	 * two taps) cannot both collect it and a reservation cancelled a moment ago cannot be collected.
	 */
	async collect(vendor, id, actor, now = new Date()) {
		const reservation = await pickupService.getOne(vendor, id, now);
		const problem = collectProblem(reservation, now);
		if (problem) throw problem;

		const collected = await Reservation.findOneAndUpdate(
			{ _id: reservation._id, vendor: vendor._id, status: RESERVATION_STATUSES.ACTIVE, pickupStart: { $lte: now }, pickupEnd: { $gt: now } },
			{ $set: { status: RESERVATION_STATUSES.COLLECTED, collectedAt: now, collectedBy: actor._id } },
			{ new: true },
		).populate('customer', 'name');
		if (!collected) {
			// It changed between the check and the update: say what it is now.
			const fresh = await pickupService.getOne(vendor, id, now);
			throw collectProblem(fresh, now) || ErrorFactory.conflict('This reservation was just changed. Look it up again.', { code: 'RESERVATION_CHANGED' });
		}

		await EventBus.getInstance().publish(EVENTS.RESERVATION_COLLECTED, {
			actor: { id: String(actor._id), name: actor.name, email: actor.email, role: actor.role },
			entity: { type: 'reservation', id: String(collected._id), label: collected.title },
			details: { quantity: collected.quantity, total: collected.totalCents / 100, listingId: String(collected.listing), vendorId: String(vendor._id), customerId: String(collected.customer?._id || collected.customer) },
		});
		return collected;
	},
};

module.exports = pickupService;
