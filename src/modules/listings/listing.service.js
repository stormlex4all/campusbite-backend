'use strict';

const ErrorFactory = require('../../core/errors/ErrorFactory');
const { toPageWindow, pageMeta } = require('../../utils/pagination');
const { toCents } = require('../../utils/money');
const { LISTING_SOURCES, LISTING_STATUSES, MENU_ITEM_STATUSES } = require('../../constants');
const Vendor = require('../vendors/vendor.model');
const MenuItem = require('../menu/menuItem.model');
const Listing = require('./listing.model');

const archivedError = () => ErrorFactory.conflict('This listing is archived. Restore it first.', { code: 'LISTING_ARCHIVED' });
const endedError = () => ErrorFactory.conflict('This pickup window has ended, so the listing cannot be changed. Create a new listing instead.', { code: 'LISTING_ENDED' });
const pastWindowError = () => ErrorFactory.unprocessable('The pickup window has already ended. Choose a time in the future.', { code: 'PICKUP_WINDOW_IN_PAST' });

const listingService = {
	/** Create a listing from a saved menu item, or as a one-off item. */
	async create(vendor, body, now = new Date()) {
		if (body.pickupEnd <= now) throw pastWindowError();

		const base = {
			vendor: vendor._id,
			quantityTotal: body.quantityTotal,
			quantityAvailable: body.quantityTotal,
			pickupStart: body.pickupStart,
			pickupEnd: body.pickupEnd,
		};

		if (body.source === LISTING_SOURCES.MENU_ITEM) {
			const item = await MenuItem.findOne({ _id: body.menuItemId, vendor: vendor._id });
			if (!item) throw ErrorFactory.notFound('Menu item');
			if (item.status === MENU_ITEM_STATUSES.ARCHIVED) {
				throw ErrorFactory.conflict('This menu item is archived. Restore it before creating a listing from it.', { code: 'MENU_ITEM_ARCHIVED' });
			}
			return Listing.create({
				...base,
				source: LISTING_SOURCES.MENU_ITEM,
				menuItem: item._id,
				title: item.name, // copied: later edits to the menu item do not change this listing
				description: item.description,
				priceCents: body.price !== undefined ? toCents(body.price) : item.defaultPriceCents,
				images: item.images.map(({ key, alt }) => ({ key, alt })),
			});
		}

		return Listing.create({
			...base,
			source: LISTING_SOURCES.ONE_OFF,
			title: body.title,
			description: body.description,
			priceCents: toCents(body.price),
		});
	},

	async listForVendor(vendor, { status = 'active', page, limit }) {
		const window = toPageWindow({ page, limit });
		const filter = { vendor: vendor._id };
		if (status !== 'all') filter.status = status;
		const [items, total] = await Promise.all([
			Listing.find(filter).sort({ pickupStart: -1 }).skip(window.skip).limit(window.limit),
			Listing.countDocuments(filter),
		]);
		return { items, meta: pageMeta(total, window) };
	},

	async getOwned(vendor, id) {
		const listing = await Listing.findOne({ _id: id, vendor: vendor._id });
		if (!listing) throw ErrorFactory.notFound('Listing');
		return listing;
	},

	/**
	 * Edit name, description, price, number of portions and pickup window.
	 *  - Archived and ended listings cannot be edited (restore it / create a new one).
	 *  - A closed listing can be edited and stays closed.
	 *  - The number of portions can never drop below what is already reserved. The change to the total and to
	 *    the portions still available is one atomic update, so a reservation made at the same moment cannot
	 *    be lost (see Feature 6).
	 *  - Reservations keep the price and pickup details they were made with (they store their own copy), so
	 *    editing a listing never changes an existing reservation.
	 */
	async update(vendor, id, body, now = new Date()) {
		const listing = await listingService.getOwned(vendor, id);
		if (listing.status === LISTING_STATUSES.ARCHIVED) throw archivedError();
		if (listing.pickupEnd <= now) throw endedError();
		if (body.pickupEnd !== undefined && body.pickupEnd <= now) throw pastWindowError();

		const set = {};
		if (body.title !== undefined) set.title = body.title;
		if (body.description !== undefined) set.description = body.description;
		if (body.price !== undefined) set.priceCents = toCents(body.price);
		if (body.pickupStart !== undefined) {
			set.pickupStart = body.pickupStart;
			set.pickupEnd = body.pickupEnd;
		}

		const delta = body.quantityTotal === undefined ? 0 : body.quantityTotal - listing.quantityTotal;
		const filter = { _id: listing._id, vendor: vendor._id, status: { $ne: LISTING_STATUSES.ARCHIVED }, quantityTotal: listing.quantityTotal };
		const update = { $set: set };
		if (delta !== 0) {
			set.quantityTotal = body.quantityTotal;
			update.$inc = { quantityAvailable: delta };
			if (delta < 0) filter.quantityAvailable = { $gte: -delta }; // cannot go below what is reserved
		}

		const updated = await Listing.findOneAndUpdate(filter, update, { new: true, runValidators: true });
		if (updated) return updated;

		// Nothing matched: work out why, so the message helps.
		const fresh = await listingService.getOwned(vendor, id);
		if (fresh.status === LISTING_STATUSES.ARCHIVED) throw archivedError();
		const reserved = fresh.quantityTotal - fresh.quantityAvailable;
		if (body.quantityTotal !== undefined && body.quantityTotal < reserved) {
			throw ErrorFactory.conflict(
				`${reserved} ${reserved === 1 ? 'portion is' : 'portions are'} already reserved, so the number of portions cannot go below ${reserved}.`,
				{ code: 'QUANTITY_BELOW_RESERVED' },
			);
		}
		throw ErrorFactory.conflict('This listing was just changed by someone else. Reload it and try again.', { code: 'LISTING_CHANGED' });
	},

	/** Close early (stops showing to students). Idempotent. */
	async close(vendor, id) {
		const listing = await listingService.getOwned(vendor, id);
		if (listing.status === LISTING_STATUSES.ARCHIVED) throw archivedError();
		if (listing.status !== LISTING_STATUSES.CLOSED) {
			listing.status = LISTING_STATUSES.CLOSED;
			await listing.save();
		}
		return listing;
	},

	/** Show a closed listing again, as long as its pickup window has not ended. Idempotent. */
	async reopen(vendor, id, now = new Date()) {
		const listing = await listingService.getOwned(vendor, id);
		if (listing.status === LISTING_STATUSES.ARCHIVED) throw archivedError();
		if (listing.status === LISTING_STATUSES.ACTIVE) return listing;
		if (listing.pickupEnd <= now) {
			throw ErrorFactory.conflict('This pickup window has ended, so the listing cannot be reopened. Create a new listing instead.', { code: 'LISTING_ENDED' });
		}
		listing.status = LISTING_STATUSES.ACTIVE;
		await listing.save();
		return listing;
	},

	/**
	 * Move a listing out of the way: hidden from students and from the vendor's default list, but kept for
	 * history (reservations on it keep their price and pickup details). Idempotent.
	 */
	async archive(vendor, id) {
		const listing = await listingService.getOwned(vendor, id);
		if (listing.status !== LISTING_STATUSES.ARCHIVED) {
			listing.status = LISTING_STATUSES.ARCHIVED;
			await listing.save();
		}
		return listing;
	},

	/** Bring an archived listing back as a closed listing; the vendor reopens it deliberately. Idempotent. */
	async restore(vendor, id) {
		const listing = await listingService.getOwned(vendor, id);
		if (listing.status === LISTING_STATUSES.ARCHIVED) {
			listing.status = LISTING_STATUSES.CLOSED;
			await listing.save();
		}
		return listing;
	},

	/** What students can see for a store: live listings only, soonest pickup first. */
	async listLiveForStore(storeId, { page, limit }, now = new Date()) {
		const store = await Vendor.findOne({ _id: storeId, isActive: true });
		if (!store) throw ErrorFactory.notFound('Store');
		const window = toPageWindow({ page, limit });
		const filter = { vendor: store._id, status: LISTING_STATUSES.ACTIVE, pickupEnd: { $gt: now }, quantityAvailable: { $gt: 0 } };
		const [items, total] = await Promise.all([
			Listing.find(filter).sort({ pickupStart: 1 }).skip(window.skip).limit(window.limit),
			Listing.countDocuments(filter),
		]);
		return { items, meta: pageMeta(total, window) };
	},
};

module.exports = listingService;
