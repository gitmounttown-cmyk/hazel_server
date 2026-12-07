const express = require("express");
const router = express.Router();

const {
  checkServiceability,
  manifestForwardOrder,
  manifestOrderByOrderId,
  trackShipment,
  cancelShipment,
  trackGuestOrder,
  trackUserOrder,
} = require("../controllers/velocityController");

const { verifyToken, optionalAuth } = require("../middleware/authMiddleware");

// ==========================================================
// VELOCITY SHIPPING ROUTES
// ==========================================================

// Check serviceability by pincodes
router.post("/check-serviceability", optionalAuth, checkServiceability);

// Guest Order Tracking Route (OrderId + Mobile number)
router.post("/track-order", optionalAuth, trackGuestOrder);

// Logged-in User Order Tracking by Order Number
router.get("/track-by-order/:orderNumber", optionalAuth, trackUserOrder);

// Track shipment by AWB code (accessible by both logged-in and guest users)
router.get("/track/:awbCode", optionalAuth, trackShipment);

// Manifest forward shipment with payload directly
router.post("/manifest-order", optionalAuth, manifestForwardOrder);

// Manifest existing order by Order ID or Order Number
router.post("/manifest-order/:orderId", optionalAuth, manifestOrderByOrderId);
router.post("/manifest/:orderId", optionalAuth, manifestOrderByOrderId);

// Cancel shipment via AWB code (Admin / Authorized only)
router.post("/cancel", verifyToken, cancelShipment);

module.exports = router;
