'use strict';

const { Router } = require('express');
const validate = require('../../middleware/validate');
const { lookupLimiter } = require('../../middleware/rateLimiters');
const { idParams } = require('../../schemas');
const controller = require('./pickup.controller');
const v = require('./pickup.validators');

/**
 * The vendor's pickup queue, mounted under /api/vendor/reservations (vendors only, their own store only):
 *   GET  /                   the queue (active by default, soonest pickup first)
 *   GET  /lookup?code=       find a reservation by the pickup code, typed or scanned from the QR code
 *   GET  /:id                one reservation
 *   POST /:id/collect        mark it collected (payment received at the counter)
 */
const router = Router();
router.get('/', validate({ query: v.queueQuery }), controller.queue);
router.get('/lookup', lookupLimiter(), validate({ query: v.lookupQuery }), controller.lookup);
router.get('/:id', validate({ params: idParams }), controller.getOne);
router.post('/:id/collect', validate({ params: idParams, body: v.collectBody }), controller.collect);

module.exports = router;
