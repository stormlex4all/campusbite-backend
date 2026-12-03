'use strict';

const { Router } = require('express');
const asyncHandler = require('../../core/http/asyncHandler');
const ErrorFactory = require('../../core/errors/ErrorFactory');
const StorageFactory = require('../../storage/StorageFactory');
const { KEY_PATTERN } = require('../../storage/MongoImageStorage');

/**
 * GET /uploads/:key for database-stored photos (the local driver uses express.static instead).
 * Keys are random and never reused, so a photo never changes: cache it for a long time and answer
 * conditional requests with 304.
 */
const router = Router();

router.get(
  '/:key',
  asyncHandler(async (req, res) => {
    const { key } = req.params;
    if (!KEY_PATTERN.test(key)) throw ErrorFactory.notFound('Photo');
    const etag = `"${key}"`;
    res.set({ ETag: etag, 'Cache-Control': 'public, max-age=604800, immutable', 'Cross-Origin-Resource-Policy': 'cross-origin' });
    if (req.get('If-None-Match') === etag) return res.status(304).end();

    const photo = await StorageFactory.imageStorage().read(key);
    if (!photo) throw ErrorFactory.notFound('Photo');
    res.set({ 'Content-Type': photo.contentType, 'Content-Length': photo.data.length });
    return res.end(photo.data);
  }),
);

module.exports = router;
