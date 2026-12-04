'use strict';

const mongoose = require('mongoose');
const { DIETARY_TAGS } = require('../../constants');

/**
 * Food information a store states about an item. It is the store's own statement, not a certification.
 * Nothing stated (no tags, empty notes) means "unknown": it is never read as "suitable" or "safe".
 * Used inside menu items (the usual details) and listings (a copy for that offer).
 */
const dietarySchema = new mongoose.Schema(
	{
		tags: { type: [{ type: String, enum: Object.values(DIETARY_TAGS) }], default: [] },
		allergenNotes: { type: String, trim: true, maxlength: 300, default: '' },
	},
	{ _id: false },
);

module.exports = { dietarySchema };
