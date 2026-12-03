'use strict';

// Serving of database-stored photos, with the storage stubbed out so no database is needed.
process.env.IMAGE_STORAGE = 'mongo';
const StorageFactory = require('../../src/storage/StorageFactory');
const { http } = require('../helpers/api');

const KEY = `${'ab12'.repeat(8)}.png`;
const BYTES = Buffer.from([1, 2, 3, 4, 5]);

describe('GET /uploads/:key (database storage)', () => {
  let read;
  beforeEach(() => {
    read = jest.fn(async (key) => (key === KEY ? { data: BYTES, contentType: 'image/png' } : null));
    jest.spyOn(StorageFactory, 'imageStorage').mockReturnValue({ read });
  });
  afterEach(() => jest.restoreAllMocks());

  test('returns the bytes with type, long cache and cross-origin headers', async () => {
    const res = await http().get(`/uploads/${KEY}`);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['cache-control']).toContain('immutable');
    expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    expect(res.headers.etag).toBe(`"${KEY}"`);
    expect(Buffer.compare(res.body, BYTES)).toBe(0);
  });

  test('answers a repeat request with 304 without reading the database', async () => {
    const res = await http().get(`/uploads/${KEY}`).set('If-None-Match', `"${KEY}"`);
    expect(res.status).toBe(304);
    expect(read).not.toHaveBeenCalled();
  });

  test('unknown or malformed keys are a JSON 404', async () => {
    for (const key of [`${'cd34'.repeat(8)}.png`, 'abc.png', 'passwd', `${KEY}.exe`]) {
      const res = await http().get(`/uploads/${key}`);
      expect(res.status).toBe(404);
      expect(res.body.success).toBe(false);
    }
  });
});
