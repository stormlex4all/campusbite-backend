'use strict';

// Photos stored in MongoDB: upload, serve, listing copy, delete. Needs a MongoDB server like the other integration tests.
process.env.IMAGE_STORAGE = 'mongo';
const fs = require('fs');
const sharp = require('sharp');
const { startDb, stopDb, clearDb } = require('../helpers/db');
const { http, bearer, createAdmin, provisionVendor } = require('../helpers/api');
const Photo = require('../../src/modules/photos/photo.model');

let PNG;
beforeAll(async () => {
  await startDb();
  PNG = await sharp({ create: { width: 2400, height: 1200, channels: 3, background: '#c33' } }).png().toBuffer();
});
afterAll(stopDb);
beforeEach(clearDb);

const hours = (h) => new Date(Date.now() + h * 3600 * 1000).toISOString();

test('photo is stored in the database (resized), served from /uploads, kept for listings, then removed', async () => {
  const admin = await createAdmin();
  const vendor = await provisionVendor(admin);
  const item = (await http().post('/api/vendor/menu-items').set(bearer(vendor.token)).send({ name: 'Wrap', defaultPrice: 6 })).body.data;

  const up = await http().post(`/api/vendor/menu-items/${item.id}/images`).set(bearer(vendor.token)).field('alt', 'A wrap').attach('image', PNG, 'a.png');
  expect(up.status).toBe(201);
  const image = up.body.data.images[0];
  expect(image.url).toMatch(/^\/uploads\/[a-f0-9]{32}\.png$/);

  // stored in MongoDB, resized, and not on disk
  expect(await Photo.countDocuments()).toBe(1);
  const stored = await Photo.findOne();
  expect(stored.contentType).toBe('image/png');
  expect((await sharp(stored.data).metadata()).width).toBe(1200);
  expect(fs.existsSync(process.env.UPLOAD_DIR)).toBe(false);

  // served to anyone with the link
  const got = await http().get(image.url);
  expect(got.status).toBe(200);
  expect(got.headers['content-type']).toBe('image/png');
  expect(Buffer.compare(got.body, stored.data)).toBe(0);

  // a listing made from the item shows the photo, and keeps it after the menu item drops it
  const listing = await http().post('/api/vendor/listings').set(bearer(vendor.token))
    .send({ source: 'menu_item', menuItemId: item.id, quantityTotal: 3, pickupStart: hours(1), pickupEnd: hours(2) });
  expect(listing.status).toBe(201);
  expect(listing.body.data.images[0].id).toBe(image.url.split('/').pop()); // listing photos use their key as id
  await http().delete(`/api/vendor/menu-items/${item.id}/images/${image.id}`).set(bearer(vendor.token));
  expect(await Photo.countDocuments()).toBe(1);
  expect((await http().get(image.url)).status).toBe(200);
});

test('removing the only user of a photo deletes it from the database', async () => {
  const admin = await createAdmin();
  const vendor = await provisionVendor(admin);
  const item = (await http().post('/api/vendor/menu-items').set(bearer(vendor.token)).send({ name: 'Soup', defaultPrice: 4 })).body.data;
  const up = await http().post(`/api/vendor/menu-items/${item.id}/images`).set(bearer(vendor.token)).attach('image', PNG, 'a.png');
  const image = up.body.data.images[0];
  expect((await http().delete(`/api/vendor/menu-items/${item.id}/images/${image.id}`).set(bearer(vendor.token))).status).toBe(200);
  expect(await Photo.countDocuments()).toBe(0);
  expect((await http().get(image.url)).status).toBe(404);
});
