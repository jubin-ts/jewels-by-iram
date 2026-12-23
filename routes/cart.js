const express = require('express');
const router = express.Router();
const { getPool } = require('../database/db');
const { deliveryFeeFor } = require('../utils/delivery');
const { v4: uuidv4 } = require('uuid');

// Get cart
router.get('/', (req, res) => {
  res.json(req.session.cart || []);
});

// Add to cart
router.post('/add', async (req, res, next) => {
  try {
    const pool = getPool();
    const { productId, quantity = 1 } = req.body;

    const product = (await pool.query(`
      SELECT p.*,
      (SELECT image_path FROM product_images WHERE product_id = p.id AND is_primary = 1 LIMIT 1) as primary_image,
      (SELECT CASE WHEN thumb_path IS NOT NULL AND thumb_version >= 2 THEN thumb_path ELSE '/img/thumb/' || id || '?v=2' END FROM product_images WHERE product_id = p.id AND is_primary = 1 LIMIT 1) as primary_thumb
      FROM products p WHERE p.id = $1
    `, [productId])).rows[0];

    if (!product) {
      return res.status(404).json({ error: 'Product not found' });
    }

    if (!req.session.cart) {
      req.session.cart = [];
    }

    const existingItem = req.session.cart.find(item => item.productId === product.id);
    if (existingItem) {
      existingItem.quantity += parseInt(quantity, 10);
    } else {
      req.session.cart.push({
        productId: product.id,
        name: product.name,
        price: product.price,
        image: product.primary_thumb || product.primary_image,
        slug: product.slug,
        quantity: parseInt(quantity, 10)
      });
    }

    const cartCount = req.session.cart.reduce((sum, item) => sum + item.quantity, 0);
    res.json({ success: true, cart: req.session.cart, cartCount });
  } catch (err) {
    next(err);
  }
});

// Update cart item quantity
router.put('/update', (req, res) => {
  const { productId, quantity } = req.body;

  if (!req.session.cart) {
    return res.status(400).json({ error: 'Cart is empty' });
  }

  const item = req.session.cart.find(item => item.productId === parseInt(productId, 10));
  if (item) {
    if (parseInt(quantity, 10) <= 0) {
      req.session.cart = req.session.cart.filter(i => i.productId !== parseInt(productId, 10));
    } else {
      item.quantity = parseInt(quantity, 10);
    }
  }

  const cartCount = req.session.cart.reduce((sum, item) => sum + item.quantity, 0);
  res.json({ success: true, cart: req.session.cart, cartCount });
});

// Remove from cart
router.delete('/remove/:productId', (req, res) => {
  if (!req.session.cart) {
    return res.status(400).json({ error: 'Cart is empty' });
  }

  req.session.cart = req.session.cart.filter(item => item.productId !== parseInt(req.params.productId, 10));
  const cartCount = req.session.cart.reduce((sum, item) => sum + item.quantity, 0);
  res.json({ success: true, cart: req.session.cart, cartCount });
});

// Clear cart
router.delete('/clear', (req, res) => {
  req.session.cart = [];
  res.json({ success: true, cart: [], cartCount: 0 });
});

// Place order
router.post('/checkout', async (req, res, next) => {
  try {
    const pool = getPool();
    const { name, phone, email, address, city, orderType, notes } = req.body;

    if (!req.session.cart || req.session.cart.length === 0) {
      return res.status(400).json({ error: 'Cart is empty' });
    }

    if (!name || !phone || !address || !city) {
      return res.status(400).json({ error: 'Please fill in all required fields' });
    }

    const orderNumber = 'JBI-' + Date.now().toString(36).toUpperCase() + '-' + uuidv4().slice(0, 4).toUpperCase();
    const subtotal = req.session.cart.reduce((sum, item) => sum + (item.price * item.quantity), 0);
    const deliveryFee = deliveryFeeFor(subtotal);
    const totalAmount = subtotal + deliveryFee;

    const client = await pool.connect();
    let orderId;
    try {
      await client.query('BEGIN');

      const orderResult = await client.query(`
        INSERT INTO orders (order_number, customer_name, customer_phone, customer_email, customer_address, city, order_type, total_amount, notes, delivery_fee)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        RETURNING id
      `, [orderNumber, name, phone, email || '', address, city, orderType || 'retail', totalAmount, notes || '', deliveryFee]);
      orderId = orderResult.rows[0].id;

      for (const item of req.session.cart) {
        // Keep a photo with the order line so the item can be recognised in
        // the admin panel even if the product's photos change later.
        const photo = (await client.query(
          `SELECT CASE WHEN thumb_path IS NOT NULL AND thumb_version >= 2 THEN thumb_path ELSE '/img/thumb/' || id || '?v=2' END AS photo
             FROM product_images WHERE product_id = $1 ORDER BY is_primary DESC, display_order LIMIT 1`,
          [item.productId]
        )).rows[0];
        await client.query(`
          INSERT INTO order_items (order_id, product_id, product_name, quantity, price, image_path)
          VALUES ($1, $2, $3, $4, $5, $6)
        `, [orderId, item.productId, item.name, item.quantity, item.price, (photo && photo.photo) || item.image || null]);
      }

      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }

    // Build WhatsApp message
    let whatsappMsg = `🛍️ *New Order - ${orderNumber}*\n\n`;
    whatsappMsg += `*Customer:* ${name}\n`;
    whatsappMsg += `*Phone:* ${phone}\n`;
    if (email) whatsappMsg += `*Email:* ${email}\n`;
    whatsappMsg += `*Address:* ${address}, ${city}\n`;
    whatsappMsg += `*Order Type:* ${orderType || 'Retail'}\n\n`;
    whatsappMsg += `*Items:*\n`;
    // A product link under each item: WhatsApp shows its photo as a preview,
    // so the piece can be recognised straight from the chat.
    const slugRows = (await pool.query('SELECT id, slug FROM products WHERE id = ANY($1::int[])',
      [req.session.cart.map(i => i.productId)])).rows;
    const slugById = {};
    for (const r of slugRows) slugById[r.id] = r.slug;
    for (const item of req.session.cart) {
      whatsappMsg += `• ${item.name} x${item.quantity} - AED ${(item.price * item.quantity).toFixed(2)}\n`;
      if (slugById[item.productId]) whatsappMsg += `  https://jewelsbyiram.ae/product/${slugById[item.productId]}\n`;
    }
    whatsappMsg += `\nSubtotal: AED ${subtotal.toFixed(2)}\n`;
    whatsappMsg += `Delivery: ${deliveryFee > 0 ? 'AED ' + deliveryFee.toFixed(2) : 'FREE'}\n`;
    whatsappMsg += `*Total: AED ${totalAmount.toFixed(2)}*`;
    if (notes) whatsappMsg += `\n\n*Notes:* ${notes}`;

    const whatsappUrl = `https://wa.me/971569713569?text=${encodeURIComponent(whatsappMsg)}`;

    // Clear cart
    req.session.cart = [];

    res.json({
      success: true,
      orderId,
      orderNumber,
      whatsappUrl,
      subtotal,
      deliveryFee,
      total: totalAmount
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
