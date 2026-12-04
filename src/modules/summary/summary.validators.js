'use strict';

const { z, optionalQuery } = require('../../schemas');
const { isDay, daysBetween } = require('../../utils/dateRange');

const MAX_DAYS = 366;
const day = (label) => optionalQuery(z.string().refine(isDay, `${label} must be a date like 2026-12-31`));

/** The vendor's date range, as whole days in the school's time zone. Both ends are included. */
const summaryQuery = z
	.object({ from: day('Start date'), to: day('End date') })
	.superRefine((q, ctx) => {
		if (!q.from || !q.to) return;
		if (q.from > q.to) ctx.addIssue({ code: 'custom', path: ['to'], message: 'The end date must be the same as or after the start date' });
		else if (daysBetween(q.from, q.to) + 1 > MAX_DAYS) ctx.addIssue({ code: 'custom', path: ['to'], message: `Choose a range of at most ${MAX_DAYS} days` });
	});

module.exports = { summaryQuery, MAX_DAYS };
