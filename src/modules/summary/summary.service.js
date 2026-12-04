'use strict';

const Config = require('../../config');
const { fromCents } = require('../../utils/money');
const { addDays, dayOf, rangeBounds } = require('../../utils/dateRange');
const { LISTING_STATUSES, RESERVATION_STATUSES } = require('../../constants');
const Listing = require('../listings/listing.model');
const Reservation = require('../reservations/reservation.model');
const { markMissed } = require('../reservations/missed');
const { presentVendorReservation } = require('../reservations/reservation.presenter');

const DEFAULT_DAYS = 7;
const LIST_LIMIT = 10;

/** One row per status: portions, number of reservations and the agreed money (from each reservation's own price). */
const byStatus = (rows) => {
	const get = (status) => rows.find((r) => r._id === status) || { portions: 0, reservations: 0, valueCents: 0 };
	return {
		collected: get(RESERVATION_STATUSES.COLLECTED),
		cancelled: get(RESERVATION_STATUSES.CANCELLED),
		missed: get(RESERVATION_STATUSES.MISSED),
		active: get(RESERVATION_STATUSES.ACTIVE),
	};
};

const presentActiveListing = (l) => ({
	id: String(l._id),
	title: l.title,
	price: fromCents(l.priceCents),
	quantityTotal: l.quantityTotal,
	quantityAvailable: l.quantityAvailable,
	pickupStart: l.pickupStart,
	pickupEnd: l.pickupEnd,
	soldOut: l.quantityAvailable <= 0,
});

const summaryService = {
	/**
	 * The vendor's activity for the food whose pickup window STARTS on a chosen day (both ends included, days in the
	 * school's time zone; the last 7 days when none are chosen), plus what is on offer and waiting for pickup now.
	 *
	 * Every query starts from this vendor's own listings and reservations. Portions listed are the quantities first
	 * listed (later edits are "adjustments", also recorded in each listing's history); collected sales value adds up
	 * the price each reservation agreed, and only for collected reservations, so uncollected and cancelled orders add
	 * nothing. These are operational counts, not a measure of environmental impact.
	 */
	async summarize(vendor, { from, to } = {}, now = new Date()) {
		const timeZone = Config.get().timezone;
		const today = dayOf(now, timeZone);
		const range = { from: from || addDays(to || today, -(DEFAULT_DAYS - 1)), to: to || today };
		const { start, end } = rangeBounds(range.from, range.to, timeZone);

		// A reservation nobody collected by the end of its window is saved as missed first, so the counts are current.
		await markMissed({ vendor: vendor._id }, now);

		const inRange = { vendor: vendor._id, pickupStart: { $gte: start, $lt: end } };
		const live = { vendor: vendor._id, status: LISTING_STATUSES.ACTIVE, pickupEnd: { $gt: now } };
		const waiting = { vendor: vendor._id, status: RESERVATION_STATUSES.ACTIVE, pickupEnd: { $gt: now } };

		const [listed, reservations, liveItems, liveTotal, pickupItems, pickupTotal] = await Promise.all([
			Listing.aggregate([
				{ $match: inRange },
				{
					$group: {
						_id: null,
						listings: { $sum: 1 },
						initial: { $sum: { $ifNull: ['$quantityInitial', '$quantityTotal'] } },
						current: { $sum: '$quantityTotal' },
					},
				},
			]),
			Reservation.aggregate([
				{ $match: inRange },
				{ $group: { _id: '$status', portions: { $sum: '$quantity' }, reservations: { $sum: 1 }, valueCents: { $sum: '$totalCents' } } },
			]),
			Listing.find(live).sort({ pickupStart: 1, _id: 1 }).limit(LIST_LIMIT),
			Listing.countDocuments(live),
			Reservation.find(waiting).sort({ pickupStart: 1, _id: 1 }).limit(LIST_LIMIT).populate('customer', 'name'),
			Reservation.countDocuments(waiting),
		]);

		const l = listed[0] || { listings: 0, initial: 0, current: 0 };
		const s = byStatus(reservations);
		return {
			range: { from: range.from, to: range.to, timezone: timeZone },
			listings: l.listings,
			portions: {
				listed: l.initial,
				adjusted: l.current - l.initial, // net portions added (+) or removed (-) by edits after listing
				collected: s.collected.portions,
				cancelled: s.cancelled.portions,
				missed: s.missed.portions,
				reserved: s.active.portions, // reserved and still waiting for pickup
			},
			collectedValue: fromCents(s.collected.valueCents),
			collectedReservations: s.collected.reservations,
			activeListings: { total: liveTotal, items: liveItems.map(presentActiveListing) },
			upcomingPickups: { total: pickupTotal, items: pickupItems.map((r) => presentVendorReservation(r, now)) },
		};
	},
};

module.exports = summaryService;
