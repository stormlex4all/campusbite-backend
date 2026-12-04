'use strict';

const rateLimit = require('express-rate-limit');
const Config = require('../config');
const ErrorFactory = require('../core/errors/ErrorFactory');

/** Brute-force protection for sign-in / register / refresh. */
const authLimiter = () =>
	rateLimit({
		windowMs: 15 * 60 * 1000,
		limit: Config.get().auth.rateLimitMax,
		standardHeaders: 'draft-7',
		legacyHeaders: false,
		handler: (req, res, next) =>
			next(ErrorFactory.tooManyRequests('Too many attempts. Please wait a few minutes and try again.')),
	});

/** Pickup code look-ups at the counter: generous for real use, far too slow to guess codes. Per signed-in user. */
const lookupLimiter = () =>
	rateLimit({
		windowMs: 60 * 1000,
		limit: 60,
		standardHeaders: 'draft-7',
		legacyHeaders: false,
		skip: () => Config.get().isTest,
		keyGenerator: (req) => String(req.user?._id || 'anonymous'),
		validate: { keyGeneratorIpFallback: false },
		handler: (req, res, next) => next(ErrorFactory.tooManyRequests('Too many look-ups. Please wait a moment and try again.')),
	});

module.exports = { authLimiter, lookupLimiter };
