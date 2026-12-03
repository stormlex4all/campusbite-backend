'use strict';

/**
 * One-time helper: copy photos that are files under UPLOAD_DIR into MongoDB, keeping the same keys so
 * existing menu items and listings keep working. Safe to run twice (photos already copied are skipped).
 *   node scripts/migrate-images-to-mongo.js
 * Uses MONGODB_URI and UPLOAD_DIR from your .env.
 */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Config = require('../src/config');
const Photo = require('../src/modules/photos/photo.model');
const { KEY_PATTERN } = require('../src/storage/MongoImageStorage');

const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

async function main() {
  const { db, uploads } = Config.get();
  if (!fs.existsSync(uploads.dir)) return console.log(`Nothing to copy: ${uploads.dir} does not exist.`);
  await mongoose.connect(db.uri);
  let copied = 0;
  let skipped = 0;
  for (const name of fs.readdirSync(uploads.dir)) {
    if (!KEY_PATTERN.test(name)) continue;
    if (await Photo.exists({ key: name })) {
      skipped += 1;
      continue;
    }
    const data = fs.readFileSync(path.join(uploads.dir, name));
    await Photo.create({ key: name, contentType: MIME[name.split('.').pop()], size: data.length, data });
    copied += 1;
  }
  console.log(`Copied ${copied} photo(s), skipped ${skipped} already in MongoDB.`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
