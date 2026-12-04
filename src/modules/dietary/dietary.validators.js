'use strict';

const { z } = require('../../schemas');
const { DIETARY_TAGS } = require('../../constants');

const TAG_VALUES = Object.values(DIETARY_TAGS);
const tag = z.enum(TAG_VALUES, { errorMap: () => ({ message: 'Choose from the listed dietary tags' }) });

/** A list of tags without repeats, in the order the store chose them. */
const tags = z
	.array(tag, { invalid_type_error: 'Dietary tags must be a list' })
	.max(TAG_VALUES.length, 'Too many dietary tags')
	.transform((list) => [...new Set(list)]);

const allergenNotes = z.string({ invalid_type_error: 'Allergen notes must be text' }).trim().max(300, 'Allergen notes must be 300 characters or fewer');

/** What a vendor form sends: both parts, replacing what was there. Empty means "unknown" to customers. */
const dietary = z.object({
	tags: tags.optional().default([]),
	allergenNotes: allergenNotes.optional().default(''),
});

module.exports = { dietary, tag, tags, TAG_VALUES };
