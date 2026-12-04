'use strict';

const { Router } = require('express');
const validate = require('../../middleware/validate');
const { idParams } = require('../../schemas');
const controller = require('./reservation.controller');
const v = require('./reservation.validators');

/** Customers only: POST /api/reservations, GET /api/reservations (My Reservations), GET /api/reservations/:id, POST /api/reservations/:id/cancel. */
const router = Router();
router.post('/', validate({ body: v.createBody }), controller.create);
router.get('/', validate({ query: v.listQuery }), controller.listMine);
router.get('/:id', validate({ params: idParams }), controller.getMine);
router.post('/:id/cancel', validate({ params: idParams }), controller.cancel);

module.exports = router;
