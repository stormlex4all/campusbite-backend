'use strict';

const asyncHandler = require('../../core/http/asyncHandler');
const { ok } = require('../../core/http/respond');
const pickupService = require('./pickup.service');
const { presentVendorReservation } = require('./reservation.presenter');

module.exports = {
	queue: asyncHandler(async (req, res) => {
		const { items, meta } = await pickupService.queue(req.vendor, req.valid.query);
		ok(res, items.map((r) => presentVendorReservation(r)), meta);
	}),

	lookup: asyncHandler(async (req, res) => {
		ok(res, presentVendorReservation(await pickupService.lookup(req.vendor, req.valid.query.code)));
	}),

	getOne: asyncHandler(async (req, res) => {
		ok(res, presentVendorReservation(await pickupService.getOne(req.vendor, req.valid.params.id)));
	}),

	collect: asyncHandler(async (req, res) => {
		ok(res, presentVendorReservation(await pickupService.collect(req.vendor, req.valid.params.id, req.user)));
	}),
};
