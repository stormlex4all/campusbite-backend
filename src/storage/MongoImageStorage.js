'use strict';

const crypto = require('crypto');
const Photo = require('../modules/photos/photo.model');

const KEY_PATTERN = /^[a-f0-9]{32}\.(jpg|png|webp)$/;
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

/**
 * Stores images in MongoDB (collection "photos"). Survives restarts and redeploys on hosts with a
 * temporary disk (such as Render's free tier). Same interface as every storage driver:
 * save(buffer, ext) -> key, remove(key), publicUrl(key); plus read(key) for serving.
 */
class MongoImageStorage {
  constructor({ publicPath }) {
    this.publicPath = publicPath;
  }

  async save(buffer, ext) {
    const key = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
    await Photo.create({ key, contentType: MIME[ext], size: buffer.length, data: buffer });
    return key;
  }

  async remove(key) {
    if (!KEY_PATTERN.test(key)) return; // ignore anything that is not one of our keys
    await Photo.deleteOne({ key });
  }

  publicUrl(key) {
    return `${this.publicPath}/${key}`;
  }

  /** { data: Buffer, contentType } or null when there is no such photo. */
  async read(key) {
    if (!KEY_PATTERN.test(key)) return null;
    const doc = await Photo.findOne({ key }).select('data contentType');
    return doc ? { data: doc.data, contentType: doc.contentType } : null;
  }
}

module.exports = MongoImageStorage;
module.exports.KEY_PATTERN = KEY_PATTERN;
