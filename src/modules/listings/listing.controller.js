'use strict';

const asyncHandler = require('../../core/http/asyncHandler');
const { ok, created } = require('../../core/http/respond');
const listingService = require('./listing.service');
const { presentListing, presentHistoryEntry } = require('./listing.presenter');

module.exports = {
	create: asyncHandler(async (req, res) => {
		created(res, presentListing(await listingService.create(req.vendor, req.valid.body, req.user)));
	}),

	listMine: asyncHandler(async (req, res) => {
		const { items, meta } = await listingService.listForVendor(req.vendor, req.valid.query);
		ok(res, items.map((l) => presentListing(l)), meta);
	}),

	getMine: asyncHandler(async (req, res) => {
		ok(res, presentListing(await listingService.getOwned(req.vendor, req.valid.params.id)));
	}),

	update: asyncHandler(async (req, res) => {
		ok(res, presentListing(await listingService.update(req.vendor, req.valid.params.id, req.valid.body, req.user)));
	}),

	close: asyncHandler(async (req, res) => {
		ok(res, presentListing(await listingService.close(req.vendor, req.valid.params.id, req.user)));
	}),

	reopen: asyncHandler(async (req, res) => {
		ok(res, presentListing(await listingService.reopen(req.vendor, req.valid.params.id, req.user)));
	}),

	archive: asyncHandler(async (req, res) => {
		ok(res, presentListing(await listingService.archive(req.vendor, req.valid.params.id, req.user)));
	}),

	restore: asyncHandler(async (req, res) => {
		ok(res, presentListing(await listingService.restore(req.vendor, req.valid.params.id, req.user)));
	}),

	history: asyncHandler(async (req, res) => {
		const { items, meta } = await listingService.history(req.vendor, req.valid.params.id, req.valid.query);
		ok(res, items.map(presentHistoryEntry), meta);
	}),

	listForStore: asyncHandler(async (req, res) => {
		const { items, meta } = await listingService.listLiveForStore(req.valid.params.id, req.valid.query);
		ok(res, items.map((l) => presentListing(l)), meta);
	}),
};
