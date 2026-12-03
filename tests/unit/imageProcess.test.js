'use strict';

const sharp = require('sharp');
const { processImage } = require('../../src/utils/imageProcess');
const { detectImageType } = require('../../src/utils/imageType');

const make = (w, h, fmt = 'jpeg', meta) => {
  let img = sharp({ create: { width: w, height: h, channels: 3, background: '#369' } });
  if (meta) img = img.withMetadata(meta);
  return img[fmt]().toBuffer();
};

describe('processImage', () => {
  test('shrinks large photos to fit inside IMAGE_MAX_SIDE and keeps the format', async () => {
    const input = await make(3000, 2000, 'jpeg');
    const out = await processImage(input, detectImageType(input));
    const info = await sharp(out).metadata();
    expect(info.format).toBe('jpeg');
    expect(Math.max(info.width, info.height)).toBe(1200);
    expect(info.width / info.height).toBeCloseTo(1.5, 1);
  });

  test('never enlarges small photos; png and webp keep their format', async () => {
    for (const fmt of ['png', 'webp']) {
      const input = await make(100, 50, fmt);
      const out = await processImage(input, detectImageType(input));
      const info = await sharp(out).metadata();
      expect(info.format).toBe(fmt);
      expect([info.width, info.height]).toEqual([100, 50]);
    }
  });

  test('applies camera rotation and strips metadata such as EXIF', async () => {
    const input = await make(40, 20, 'jpeg', { orientation: 6, exif: { IFD0: { Copyright: 'someone' } } });
    expect((await sharp(input).metadata()).exif).toBeDefined();
    const out = await processImage(input, detectImageType(input));
    const info = await sharp(out).metadata();
    expect([info.width, info.height]).toEqual([20, 40]); // turned upright
    expect(info.exif).toBeUndefined();
    expect(info.orientation).toBeUndefined();
  });

  test('rejects a file that only starts like an image', async () => {
    const junk = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
    await expect(processImage(junk, detectImageType(junk))).rejects.toThrow();
  });
});
