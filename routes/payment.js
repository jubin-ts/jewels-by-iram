const express = require('express');
const router = express.Router();
const { getPool } = require('../database/db');
const { generateOrderPDF } = require('../utils/pdf');

// Online payment with Ziina has been switched off; orders are placed via
// WhatsApp. The pages below stay so links from earlier Ziina payments work.

// Payment success callback
router.get('/success', async (req, res, next) => {
  try {
    const pool = getPool();
    const { order: orderNumber } = req.query;

    if (orderNumber) {
      await pool.query('UPDATE orders SET status = $1 WHERE order_number = $2', ['paid', orderNumber]);
    }

    res.render('payment/success', {
      title: 'Payment Successful',
      orderNumber
    });
  } catch (err) {
    next(err);
  }
});

// Download invoice PDF (for customer after payment)
router.get('/invoice/:orderNumber', async (req, res, next) => {
  try {
    const pool = getPool();
    const order = (await pool.query('SELECT * FROM orders WHERE order_number = $1', [req.params.orderNumber])).rows[0];
    if (!order) {
      return res.status(404).render('error', { title: 'Error', message: 'Order not found' });
    }
    const items = (await pool.query('SELECT * FROM order_items WHERE order_id = $1', [order.id])).rows;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename=Invoice-${order.order_number}.pdf`);
    generateOrderPDF(order, items, res);
  } catch (err) {
    next(err);
  }
});

// Payment cancel callback
router.get('/cancel', (req, res) => {
  const { order: orderNumber } = req.query;

  res.render('payment/cancel', {
    title: 'Payment Cancelled',
    orderNumber
  });
});

// Payment failure callback
router.get('/failure', async (req, res, next) => {
  try {
    const pool = getPool();
    const { order: orderNumber } = req.query;

    if (orderNumber) {
      await pool.query('UPDATE orders SET status = $1 WHERE order_number = $2', ['payment_failed', orderNumber]);
    }

    res.render('payment/failure', {
      title: 'Payment Failed',
      orderNumber
    });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
