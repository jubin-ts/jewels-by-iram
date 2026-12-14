const express = require('express');
const cookieSession = require('cookie-session');
const crypto = require('crypto');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const { initDatabase } = require('./database/db');
const { UPLOADS_DIR } = require('./utils/uploadsPath');

// Load environment variables from .env file
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  for (const line of envContent.split('\n')) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) {
      const eqIndex = trimmed.indexOf('=');
      if (eqIndex > 0) {
        const key = trimmed.slice(0, eqIndex).trim();
        const value = trimmed.slice(eqIndex + 1).trim();
        if (!process.env[key]) {
          process.env[key] = value;
        }
      }
    }
  }
}

const app = express();
const PORT = process.env.PORT || 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Kicked off immediately; requests wait for it via the middleware below
// instead of blocking module load (Postgres connection setup is async).
const dbReady = initDatabase();

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
if (isProduction) {
  app.set('trust proxy', 1);
}

// Rate limiting
const generalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 200,
  standardHeaders: true,
  legacyHeaders: false,
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many login attempts, please try again later.',
});

// Serve static assets before the rate limiter: a single page view pulls in
// many CSS/JS/image requests, and counting each of those against the limit
// let normal browsing exhaust it and start returning 429s for images.
app.use(express.static(path.join(__dirname, 'public')));
if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}
app.use('/uploads', express.static(UPLOADS_DIR));

// Product image variants (thumbnails / shrunk old uploads). Mounted before the
// rate limiter for the same reason as static files: one shop page view can
// request 100+ images.
app.use('/img', (req, res, next) => dbReady.then(() => next(), next), require('./routes/images'));

app.use(generalLimiter);

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Hold requests until the database pool/schema is ready. Resolves instantly
// on every request after the first one on a given instance.
app.use((req, res, next) => {
  dbReady.then(() => next(), next);
});

// A random per-process fallback is fine for local dev, but on Vercel every
// serverless instance would mint its own secret and invalidate every other
// instance's cookies - session/CSRF/login would fail unpredictably. Require
// a real SESSION_SECRET there instead of silently generating one.
if (isProduction && !process.env.SESSION_SECRET) {
  throw new Error('SESSION_SECRET environment variable must be set in production.');
}
const sessionSecret = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

// Sessions are stored entirely in a signed cookie (not server memory), so
// they work correctly no matter which serverless instance handles a given
// request - a plain express-session MemoryStore would not survive that.
app.use(cookieSession({
  name: 'session',
  keys: [sessionSecret],
  secure: isProduction,
  httpOnly: true,
  sameSite: 'lax',
  maxAge: 24 * 60 * 60 * 1000 // 24 hours
}));

// CSRF protection: generate token per session and validate on state-changing requests
function generateCsrfToken(req) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  return req.session.csrfToken;
}

function validateCsrf(req, res, next) {
  // Skip for GET, HEAD, OPTIONS
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }
  const token = req.body._csrf || req.headers['x-csrf-token'];
  if (!token || token !== req.session.csrfToken) {
    if (req.xhr || req.headers.accept?.includes('application/json')) {
      return res.status(403).json({ error: 'Invalid CSRF token' });
    }
    return res.status(403).render('error', { title: 'Error', message: 'Invalid request. Please try again.' });
  }
  next();
}

// Make session data and CSRF token available to all views
app.use((req, res, next) => {
  res.locals.cart = req.session.cart || [];
  res.locals.cartCount = (req.session.cart || []).reduce((sum, item) => sum + item.quantity, 0);
  res.locals.isAdmin = req.session.isAdmin || false;
  res.locals.csrfToken = generateCsrfToken(req);
  next();
});

// Routes
const publicRoutes = require('./routes/public');
const productRoutes = require('./routes/products');
const cartRoutes = require('./routes/cart');
const adminRoutes = require('./routes/admin');
const paymentRoutes = require('./routes/payment');

app.use('/', publicRoutes);
app.use('/api/products', productRoutes);
app.use('/api/cart', validateCsrf, cartRoutes);
app.use('/payment', validateCsrf, paymentRoutes);
app.post('/admin/login', authLimiter);
app.use('/admin', adminRoutes);

// 404 handler
app.use((req, res) => {
  res.status(404).render('404', { title: 'Page Not Found' });
});

// Error handler
app.use((err, req, res, _next) => {
  console.error(err.stack);
  res.status(500).render('error', { title: 'Error', message: 'Something went wrong!' });
});

// Vercel imports this module and calls the exported handler directly rather
// than running a long-lived process, so only listen when run directly.
if (require.main === module) {
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Jewels by Iram server running on port ${PORT}`);
  });
}

module.exports = app;
