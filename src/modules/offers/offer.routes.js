'use strict';

const { Router } = require('express');
const validate = require('../../middleware/validate');
const { idParams } = require('../../schemas');
const controller = require('./offer.controller');
const v = require('./offer.validators');

/** What students browse: GET /api/listings (search and filter) and GET /api/listings/:id (details). Any signed-in user. */
const router = Router();
router.get('/', validate({ query: v.searchQuery }), controller.search);
router.get('/:id', validate({ params: idParams }), controller.get);

module.exports = router;
