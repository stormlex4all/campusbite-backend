'use strict';

const { Router } = require('express');
const validate = require('../../middleware/validate');
const controller = require('./summary.controller');
const { summaryQuery } = require('./summary.validators');

/** Vendors only, their own store only: GET /api/vendor/summary?from=YYYY-MM-DD&to=YYYY-MM-DD */
const router = Router();
router.get('/', validate({ query: summaryQuery }), controller.get);

module.exports = router;
