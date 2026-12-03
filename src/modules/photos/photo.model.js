'use strict';

const mongoose = require('mongoose');

/**
 * One stored image (used when IMAGE_STORAGE=mongo). The bytes live in the document itself, which is
 * fine for our limits (resized to at most IMAGE_MAX_SIDE px and MAX_IMAGE_MB upload size, far below
 * MongoDB's 16 MB document limit). `key` is the same random name the local driver uses, so menu items
 * and listings keep pointing at photos the same way whichever driver is active.
 */
const photoSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, match: /^[a-f0-9]{32}\.(jpg|png|webp)$/ },
    contentType: { type: String, required: true, enum: ['image/jpeg', 'image/png', 'image/webp'] },
    size: { type: Number, required: true },
    data: { type: Buffer, required: true },
  },
  { collection: 'photos', timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

module.exports = mongoose.models.Photo || mongoose.model('Photo', photoSchema);
