'use strict';

const ErrorFactory = require('../../core/errors/ErrorFactory');
const { escapeRegex } = require('../../utils/text');
const { toCents } = require('../../utils/money');
const { toPageWindow, pageMeta } = require('../../utils/pagination');
const { LISTING_STATUSES } = require('../../constants');
const Vendor = require('../vendors/vendor.model');
const Listing = require('../listings/listing.model');

const STORE_FIELDS = 'storeName building counterLocation pickupInstructions';

/**
 * Offers are listings a customer can still act on: open, pickup window not over, portions left,
 * and the store's account active. Closed, ended, sold out and archived listings never appear.
 */
const offerService = {
	async search({ q, vendorId, maxPrice, dietary, pickupFrom, pickupTo, page, limit }, now = new Date()) {
		const window = toPageWindow({ page, limit });
		const stores = await Vendor.find({ isActive: true }).select(STORE_FIELDS).lean();
		const storeById = new Map(stores.map((s) => [String(s._id), s]));
		const empty = { items: [], stores: storeById, meta: pageMeta(0, window) };

		let visible = stores;
		if (vendorId) visible = stores.filter((s) => String(s._id) === vendorId);
		if (visible.length === 0) return empty;

		const filter = {
			vendor: { $in: visible.map((s) => s._id) },
			status: LISTING_STATUSES.ACTIVE,
			pickupEnd: { $gt: pickupFrom && pickupFrom > now ? pickupFrom : now },
			quantityAvailable: { $gt: 0 },
		};
		if (pickupTo) filter.pickupStart = { $lt: pickupTo };
		if (maxPrice !== undefined) filter.priceCents = { $lte: toCents(maxPrice) };
		// Only offers whose store has stated every chosen tag. Nothing stated (unknown) is never a match.
		if (dietary?.length) filter['dietary.tags'] = { $all: dietary };
		if (q) {
			const pattern = new RegExp(escapeRegex(q), 'i');
			const matchingStores = visible.filter((s) => pattern.test(s.storeName)).map((s) => s._id);
			filter.$or = [{ title: pattern }, { vendor: { $in: matchingStores } }];
		}

		const [items, total] = await Promise.all([
			Listing.find(filter).sort({ pickupStart: 1, _id: 1 }).skip(window.skip).limit(window.limit),
			Listing.countDocuments(filter),
		]);
		return { items, stores: storeById, meta: pageMeta(total, window) };
	},

	/**
	 * One offer for its detail screen. It stays visible while it is open and not over, even if the last
	 * portion has just gone (the screen then says "sold out"). Anything else is "not found".
	 */
	async getOne(id, now = new Date()) {
		const listing = await Listing.findOne({ _id: id, status: LISTING_STATUSES.ACTIVE, pickupEnd: { $gt: now } });
		const store = listing && (await Vendor.findOne({ _id: listing.vendor, isActive: true }).select(STORE_FIELDS).lean());
		if (!listing || !store) throw ErrorFactory.notFound('Offer', { code: 'OFFER_NOT_FOUND' });
		return { listing, store };
	},
};

module.exports = offerService;
