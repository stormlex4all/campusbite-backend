'use strict';

const asyncHandler = require('../../core/http/asyncHandler');
const { ok } = require('../../core/http/respond');
const offerService = require('./offer.service');
const { presentOffer } = require('./offer.presenter');

module.exports = {
	search: asyncHandler(async (req, res) => {
		const { items, stores, meta } = await offerService.search(req.valid.query);
		ok(res, items.map((l) => presentOffer(l, stores.get(String(l.vendor)))), meta);
	}),

	get: asyncHandler(async (req, res) => {
		const { listing, store } = await offerService.getOne(req.valid.params.id);
		ok(res, presentOffer(listing, store));
	}),
};
