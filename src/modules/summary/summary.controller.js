'use strict';

const asyncHandler = require('../../core/http/asyncHandler');
const { ok } = require('../../core/http/respond');
const summaryService = require('./summary.service');

module.exports = {
	get: asyncHandler(async (req, res) => {
		ok(res, await summaryService.summarize(req.vendor, req.valid.query));
	}),
};
