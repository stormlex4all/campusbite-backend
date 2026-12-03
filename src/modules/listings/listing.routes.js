'use strict';

const { Router } = require('express');
const validate = require('../../middleware/validate');
const { idParams } = require('../../schemas');
const controller = require('./listing.controller');
const v = require('./listing.validators');

/** Vendor's own listings: mounted under /api/vendor/listings. */
const vendorRouter = Router();
vendorRouter.get('/', validate({ query: v.listQuery }), controller.listMine);
vendorRouter.post('/', validate({ body: v.createBody }), controller.create);
vendorRouter.get('/:id', validate({ params: idParams }), controller.getMine);
vendorRouter.get('/:id/history', validate({ params: idParams, query: v.historyQuery }), controller.history);
vendorRouter.patch('/:id', validate({ params: idParams, body: v.updateBody }), controller.update);
vendorRouter.post('/:id/close', validate({ params: idParams }), controller.close);
vendorRouter.post('/:id/reopen', validate({ params: idParams }), controller.reopen);
vendorRouter.post('/:id/archive', validate({ params: idParams }), controller.archive);
vendorRouter.post('/:id/restore', validate({ params: idParams }), controller.restore);

/** What students see on a store page: GET /api/vendors/:id/listings (any signed-in user). */
const storeRouter = Router({ mergeParams: true });
storeRouter.get('/', validate({ params: idParams, query: v.storeListingsQuery }), controller.listForStore);

module.exports = { vendorRouter, storeRouter };
