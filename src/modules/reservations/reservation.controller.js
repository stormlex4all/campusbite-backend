'use strict';

const asyncHandler = require('../../core/http/asyncHandler');
const { ok, created } = require('../../core/http/respond');
const reservationService = require('./reservation.service');
const { presentReservation } = require('./reservation.presenter');

module.exports = {
	create: asyncHandler(async (req, res) => {
		created(res, presentReservation(await reservationService.reserve(req.user, req.valid.body)));
	}),

	listMine: asyncHandler(async (req, res) => {
		const { items, meta } = await reservationService.listMine(req.user, req.valid.query);
		ok(res, items.map((r) => presentReservation(r)), meta);
	}),

	cancel: asyncHandler(async (req, res) => {
		ok(res, presentReservation(await reservationService.cancel(req.user, req.valid.params.id)));
	}),

	getMine: asyncHandler(async (req, res) => {
		ok(res, presentReservation(await reservationService.getMine(req.user, req.valid.params.id)));
	}),
};
