const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { UPLOADS_DIR } = require('./uploadsPath');

// On Vercel, product photos can't live on local disk (see uploadsPath.js) -
// store them in Vercel Blob instead when it's configured (BLOB_READ_WRITE_TOKEN
// is set automatically once a Blob store is linked to the project). Falls
// back to writing local files for local development.
const useBlob = !!process.env.BLOB_READ_WRITE_TOKEN;

// Phone camera uploads routinely land in the 2-8MB range at 3000px+ wide,
// which is far more than a product photo ever needs and makes shop/product
// pages painfully slow to load. Downscale and recompress everything to a
// size that still looks sharp at full-bleed on a product page. GIFs are
// left alone so animation isn't destroyed.
// Product photos are jewellery close-ups where fine detail (stones, chains,
// engraving) sells the piece, so quality is kept high. WebP keeps the files
// about the size a lower-quality JPEG would be.
const MAX_DIMENSION = 2000;
const FULL_QUALITY = 90;

// Shop grids, home page cards, related products, cart and admin tables show
// photos at roughly 150-350px wide. Serving the 1600px file there means a
// page of 100+ products pulls down tens of megabytes. Each image therefore
// also gets a small WebP thumbnail (typically 20-50KB) used everywhere a
// product is shown as a card.
// Cards are ~280px wide on desktop and ~170px on phones, i.e. 550-600 real
// pixels on retina screens and cropped to a square, so the thumbnail needs
// ~720px across to stay crisp. Version 1 thumbnails were 600px and looked soft.
const THUMB_WIDTH = 720;
const THUMB_HEIGHT = 960;
const THUMB_QUALITY = 85;
const THUMB_VERSION = 2;

async function processImage(buffer, mimetype) {
  if (mimetype === 'image/gif') {
    return { buffer, contentType: 'image/gif', extension: '.gif' };
  }

  const optimized = await sharp(buffer)
    .rotate() // apply EXIF orientation before stripping metadata
    .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .webp({ quality: FULL_QUALITY, effort: 5, smartSubsample: true })
    .toBuffer();

  return { buffer: optimized, contentType: 'image/webp', extension: '.webp' };
}

async function makeThumbnail(buffer) {
  return sharp(buffer)
    .rotate()
    .resize({ width: THUMB_WIDTH, height: THUMB_HEIGHT, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: '#ffffff' })
    .sharpen({ sigma: 0.5 })
    .webp({ quality: THUMB_QUALITY, effort: 5, smartSubsample: true })
    .toBuffer();
}

function randomFilename(extension) {
  const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
  return uniqueSuffix + extension;
}

// `fixedName` is used for variants generated on demand (see routes/images.js)
// so that two visitors hitting the same un-processed image at once overwrite
// a single file instead of leaving duplicates behind.
async function persistBuffer(buffer, contentType, extension, fixedName) {
  const filename = fixedName || randomFilename(extension);

  if (useBlob) {
    const { put } = require('@vercel/blob');
    const blob = await put(filename, buffer, {
      access: 'public',
      contentType,
      addRandomSuffix: false,
      allowOverwrite: !!fixedName,
      cacheControlMaxAge: 60 * 60 * 24 * 365
    });
    return blob.url;
  }

  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  fs.writeFileSync(path.join(UPLOADS_DIR, filename), buffer);
  return '/uploads/' + filename;
}

// Returns { imagePath, thumbPath } - the full-size (max 1600px) photo for the
// product page, and a small WebP for cards/grids.
async function saveImage(file) {
  const { buffer, contentType, extension } = await processImage(file.buffer, file.mimetype);
  const imagePath = await persistBuffer(buffer, contentType, extension);
  let thumbPath = null;
  if (contentType !== 'image/gif') {
    thumbPath = await persistBuffer(await makeThumbnail(buffer), 'image/webp', '.webp');
  }
  return { imagePath, thumbPath };
}

async function readImage(imagePath) {
  if (/^https?:\/\//.test(imagePath)) {
    const response = await fetch(imagePath);
    if (!response.ok) {
      throw new Error('Failed to fetch existing image (' + response.status + '): ' + imagePath);
    }
    return Buffer.from(await response.arrayBuffer());
  }
  return fs.readFileSync(path.join(UPLOADS_DIR, path.basename(imagePath)));
}

// On-demand thumbnail for an existing product_images row (uploaded before
// thumbnails existed). Returns { path, buffer, contentType }.
async function createThumbnailFor(imageId, imagePath) {
  const source = await readImage(imagePath);
  const buffer = await makeThumbnail(source);
  // The file name carries the version so browsers/CDN that cached an older
  // thumbnail for a year never get served it under the new address.
  const thumbPath = await persistBuffer(buffer, 'image/webp', '.webp', 'thumb-v' + THUMB_VERSION + '-' + imageId + '.webp');
  return { path: thumbPath, buffer, contentType: 'image/webp' };
}

// On-demand downsizing of an old full-size upload (often a 2-3MB PNG) to the
// same 1600px JPEG new uploads get. The original file is left in place.
async function createOptimizedFor(imageId, imagePath) {
  const source = await readImage(imagePath);
  const metadata = await sharp(source).metadata();
  if (metadata.format === 'gif') {
    return { path: imagePath, buffer: source, contentType: 'image/gif' };
  }
  const { buffer, contentType, extension } = await processImage(source, 'image/' + metadata.format);
  const newPath = await persistBuffer(buffer, contentType, extension, 'full-' + imageId + extension);
  return { path: newPath, buffer, contentType };
}

async function deleteImage(imagePath) {
  if (/^https?:\/\//.test(imagePath)) {
    if (useBlob) {
      const { del } = require('@vercel/blob');
      await del(imagePath).catch(() => {});
    }
    return;
  }

  const filePath = path.join(UPLOADS_DIR, path.basename(imagePath));
  if (fs.existsSync(filePath)) {
    fs.unlinkSync(filePath);
  }
}

// One-time cleanup for images uploaded before saveImage() started resizing:
// re-fetches the current file, runs it through the same pipeline, stores the
// result under a new name, and removes the oversized original.
async function reoptimizeExistingImage(imagePath) {
  let sourceBuffer;
  if (/^https?:\/\//.test(imagePath)) {
    const response = await fetch(imagePath);
    if (!response.ok) {
      throw new Error('Failed to fetch existing image (' + response.status + '): ' + imagePath);
    }
    sourceBuffer = Buffer.from(await response.arrayBuffer());
  } else {
    sourceBuffer = fs.readFileSync(path.join(UPLOADS_DIR, path.basename(imagePath)));
  }

  const metadata = await sharp(sourceBuffer).metadata();
  if (metadata.format === 'gif') {
    return imagePath;
  }

  const { buffer, contentType, extension } = await processImage(sourceBuffer, 'image/' + metadata.format);
  const newPath = await persistBuffer(buffer, contentType, extension);

  if (newPath !== imagePath) {
    await deleteImage(imagePath).catch(() => {});
  }
  return newPath;
}

module.exports = { THUMB_VERSION, saveImage, deleteImage, reoptimizeExistingImage, createThumbnailFor, createOptimizedFor };
