'use strict';

const sharp = require('sharp');
const Config = require('../config');

/**
 * Prepare an uploaded photo for storage: apply the camera's rotation, shrink it to fit inside
 * IMAGE_MAX_SIDE pixels (never enlarge), and re-encode in the same format. Re-encoding drops all
 * metadata (GPS location, camera details) and keeps the stored size small. Throws for files that
 * only look like images. `type` is the result of detectImageType.
 */
async function processImage(buffer, type) {
  const { maxSide } = Config.get().uploads;
  const pipeline = sharp(buffer, { limitInputPixels: 40_000_000 }) // refuses "decompression bomb" images
    .rotate()
    .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true });
  switch (type.ext) {
    case 'jpg':
      return pipeline.jpeg({ quality: 82, mozjpeg: true }).toBuffer();
    case 'png':
      return pipeline.png({ compressionLevel: 9 }).toBuffer();
    case 'webp':
      return pipeline.webp({ quality: 82 }).toBuffer();
    default:
      throw new Error(`Unsupported image type ${type.ext}`);
  }
}

module.exports = { processImage };
