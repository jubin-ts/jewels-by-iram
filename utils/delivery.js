// Delivery charge rule, used for every order.
// Orders whose items total less than AED 150 pay AED 14 delivery;
// AED 150 and above deliver free. Keep in step with public/js/main.js.
const FREE_DELIVERY_THRESHOLD = 150;
const DELIVERY_FEE = 14;

function deliveryFeeFor(subtotal) {
  return subtotal > 0 && subtotal < FREE_DELIVERY_THRESHOLD ? DELIVERY_FEE : 0;
}

module.exports = { FREE_DELIVERY_THRESHOLD, DELIVERY_FEE, deliveryFeeFor };
