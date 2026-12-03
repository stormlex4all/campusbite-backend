'use strict';

/**
 * Copy photos stored in MongoDB into files under UPLOAD_DIR, keeping the same names,
 * so you can switch to IMAGE_STORAGE=local. Safe to run twice (existing files are skipped).
 *   node scripts/export-images-from-mongo.js
 * Uses MONGODB_URI and UPLOAD_DIR from your .env.
 */
require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const Config = require('../src/config');
const Photo = require('../src/modules/photos/photo.model');

async function main() {
  const { db, uploads } = Config.get();
  fs.mkdirSync(uploads.dir, { recursive: true });
  await mongoose.connect(db.uri);
  let written = 0;
  let skipped = 0;
  for await (const photo of Photo.find().cursor()) {
    const file = path.join(uploads.dir, photo.key);
    if (fs.existsSync(file)) {
      skipped += 1;
      continue;
    }
    fs.writeFileSync(file, photo.data);
    written += 1;
  }
  console.log(`Wrote ${written} file(s) to ${uploads.dir}, skipped ${skipped} that already existed.`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
