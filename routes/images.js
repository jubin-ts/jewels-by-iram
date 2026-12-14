const express = require('express');
const router = express.Router();
const { getPool } = require('../database/db');
const { THUMB_VERSION, createThumbnailFor, createOptimizedFor } = require('../utils/imageStore');

// Self-healing image variants for photos uploaded before thumbnails and
// compression existed (many are 2-3MB PNGs).
//
//   /img/thumb/:id  small WebP for product cards / grids
//   /img/full/:id   1600px JPEG for the product page
//
// The first request for an image generates the variant, saves it to storage
// and records it in the database, so every page rendered afterwards links
// straight to the small file and this route is never hit again for it.

const ONE_YEAR = 60 * 60 * 24 * 365;
const inFlight = new Map();

function once(key, fn) {
  if (!inFlight.has(key)) {
    inFlight.set(key, fn().finally(() => inFlight.delete(key)));
  }
  return inFlight.get(key);
}

function sendRedirect(res, url) {
  res.set('Cache-Control', 'public, max-age=86400, s-maxage=86400');
  return res.redirect(302, url);
}

function sendImage(res, result) {
  res.set('Content-Type', result.contentType);
  res.set('Cache-Control', `public, max-age=${ONE_YEAR}, s-maxage=${ONE_YEAR}, immutable`);
  return res.send(result.buffer);
}

router.get('/thumb/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(404).end();
    const pool = getPool();
    const row = (await pool.query('SELECT id, image_path, thumb_path, thumb_version FROM product_images WHERE id = $1', [id])).rows[0];
    if (!row) return res.status(404).end();
    if (row.thumb_path && row.thumb_version >= THUMB_VERSION) return sendRedirect(res, row.thumb_path);

    const result = await once('thumb-' + id, async () => {
      const r = await createThumbnailFor(id, row.image_path);
      await pool.query('UPDATE product_images SET thumb_path = $1, thumb_version = $2 WHERE id = $3', [r.path, THUMB_VERSION, id]);
      return r;
    });
    return sendImage(res, result);
  } catch (err) {
    console.error('Thumbnail generation failed', req.params.id, err);
    next(err);
  }
});

router.get('/full/:id', async (req, res, next) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (!Number.isInteger(id)) return res.status(404).end();
    const pool = getPool();
    const row = (await pool.query('SELECT id, image_path, optimized FROM product_images WHERE id = $1', [id])).rows[0];
    if (!row) return res.status(404).end();
    if (row.optimized) return sendRedirect(res, row.image_path);

    const result = await once('full-' + id, async () => {
      const r = await createOptimizedFor(id, row.image_path);
      await pool.query('UPDATE product_images SET image_path = $1, optimized = 1 WHERE id = $2', [r.path, id]);
      return r;
    });
    return sendImage(res, result);
  } catch (err) {
    console.error('Image optimization failed', req.params.id, err);
    next(err);
  }
});

module.exports = router;
