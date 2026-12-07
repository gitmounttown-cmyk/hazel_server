const mongoose = require("mongoose");
const velocityService = require("../services/velocityService");
const VelocityShipment = require("../models/velocityShipmentModel");
const Order = require("../models/orderModel");

/**
 * 1. CHECK SERVICEABILITY
 * POST /api/velocity/check-serviceability
 */
exports.checkServiceability = async (req, res) => {
  try {
    const { fromPincode, toPincode, paymentMode = "cod", shipmentType = "forward" } = req.body;

    if (!toPincode) {
      return res.status(400).json({
        success: false,
        message: "Destination (to) pincode is required",
      });
    }

    const data = await velocityService.checkServiceability({
      fromPincode,
      toPincode,
      paymentMode,
      shipmentType,
    });

    return res.json({
      success: true,
      data,
    });
  } catch (error) {
    console.error("Velocity Serviceability Error:", error.response?.data || error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to check serviceability",
      error: error.response?.data || error.message,
    });
  }
};

/**
 * 2. MANIFEST FORWARD ORDER DIRECTLY
 * POST /api/velocity/manifest-order
 */
exports.manifestForwardOrder = async (req, res) => {
  try {
    const { orderNumber, orderId } = req.body;
    const targetRef = orderId || orderNumber || req.body;

    const result = await velocityService.manifestOrder(targetRef);

    if (result.success) {
      return res.status(200).json({
        success: true,
        message: "Shipment manifested successfully with Velocity Shipping",
        data: result,
      });
    }

    return res.status(400).json({
      success: false,
      message: result.error || "Failed to manifest shipment",
      error: result.error,
    });
  } catch (error) {
    console.error("Velocity Manifest Forward Order Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to manifest shipment with Velocity",
      error: error.message,
    });
  }
};

/**
 * 2b. MANIFEST EXISTING ORDER BY ID OR ORDER NUMBER
 * POST /api/velocity/manifest/:orderId
 * POST /api/velocity/manifest-order/:orderId
 */
exports.manifestOrderByOrderId = async (req, res) => {
  try {
    const { orderId } = req.params;
    if (!orderId) {
      return res.status(400).json({
        success: false,
        message: "Order ID or order number is required",
      });
    }

    const result = await velocityService.manifestOrder(orderId);

    if (result.success) {
      return res.status(200).json({
        success: true,
        message: "Order successfully manifested with Velocity Shipping",
        data: {
          orderNumber: result.shipment?.orderNumber || orderId,
          awbCode: result.awbCode,
          courierName: result.courierName,
          labelUrl: result.labelUrl,
          shipment: result.shipment,
        },
      });
    }

    return res.status(400).json({
      success: false,
      message: result.error || "Failed to manifest order with Velocity",
      error: result.error,
    });
  } catch (error) {
    console.error("Velocity Manifest Order By ID Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to manifest order with Velocity",
      error: error.message,
    });
  }
};

/**
 * 3. TRACK SHIPMENT BY AWB CODE OR ORDER NUMBER
 * GET /api/velocity/track/:awbCode
 */
exports.trackShipment = async (req, res) => {
  try {
    const { awbCode } = req.params;
    if (!awbCode) {
      return res.status(400).json({ success: false, message: "AWB code is required" });
    }

    const trackResult = await velocityService.trackShipment(awbCode);
    return res.json({
      success: true,
      data: trackResult,
      trackingData: trackResult.trackingData,
    });
  } catch (error) {
    console.error("Velocity Track Shipment Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to track shipment",
      error: error.message,
    });
  }
};

/**
 * 4. CANCEL SHIPMENT
 * POST /api/velocity/cancel
 */
exports.cancelShipment = async (req, res) => {
  try {
    const { awbCode } = req.body;
    if (!awbCode) {
      return res.status(400).json({ success: false, message: "AWB code is required" });
    }

    const result = await velocityService.cancelShipment(awbCode);
    return res.json({
      success: true,
      message: result?.message || "Shipment cancelled successfully",
      data: result,
    });
  } catch (error) {
    console.error("Velocity Cancel Shipment Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to cancel Velocity shipment",
      error: error.message,
    });
  }
};

/**
 * 5. TRACK GUEST ORDER (Order ID + Registered Mobile Number)
 * POST /api/velocity/track-order
 */
exports.trackGuestOrder = async (req, res) => {
  try {
    const { orderId, mobileNumber } = req.body;

    if (!orderId || !mobileNumber) {
      return res.status(400).json({
        success: false,
        message: "Order ID and Mobile Number are required",
      });
    }

    const cleanOrderId = String(orderId).trim().replace(/^#/, "");
    const cleanPhone = String(mobileNumber).replace(/\D/g, "").slice(-10);

    const isObjectId = mongoose.Types.ObjectId.isValid(cleanOrderId);
    const queryFilter = {
      $or: [
        { orderNumber: { $regex: new RegExp(`^#?${cleanOrderId}$`, "i") } },
      ],
    };
    if (isObjectId) {
      queryFilter.$or.push({ _id: cleanOrderId });
    }

    const orderDoc = await Order.findOne(queryFilter)
      .populate("items")
      .populate("user");

    if (!orderDoc) {
      // Also check VelocityShipment collection as a fallback
      const shipment = await VelocityShipment.findOne({
        orderNumber: { $regex: new RegExp(`^#?${cleanOrderId}$`, "i") },
      });

      if (shipment) {
        const rawShipPhone = String(
          shipment.shippingAddress?.phone || shipment.shippingAddress?.mobileNumber || ""
        ).replace(/\D/g, "").slice(-10);

        if (rawShipPhone && rawShipPhone !== cleanPhone) {
          return res.status(400).json({
            success: false,
            message: "Mobile number does not match this order.",
          });
        }

        return res.json({
          success: true,
          data: {
            orderNumber: shipment.orderNumber,
            status: String(shipment.status || "CONFIRMED").toUpperCase(),
            createdAt: shipment.createdAt,
            shippingAddress: shipment.shippingAddress,
            awbCode: shipment.awbCode || "",
            courierName: shipment.courierName || "Velocity Partner",
            trackingUrl: shipment.labelUrl || "",
            trackingHistory: shipment.trackingHistory || [],
          },
        });
      }

      return res.status(404).json({
        success: false,
        message: "Order not found with the provided Order ID.",
      });
    }

    // Verify phone against all possible fields on the order
    const candidatePhones = [
      orderDoc.shippingAddress?.mobileNumber,
      orderDoc.shippingAddress?.phone,
      orderDoc.billingAddress?.mobileNumber,
      orderDoc.billingAddress?.phone,
      orderDoc.user?.mobileNumber,
      orderDoc.customerMobile,
    ]
      .filter(Boolean)
      .map((p) => String(p).replace(/\D/g, "").slice(-10));

    const phoneMatched = candidatePhones.some((p) => p === cleanPhone);

    if (candidatePhones.length > 0 && !phoneMatched) {
      return res.status(400).json({
        success: false,
        message: "Mobile number does not match this order.",
      });
    }

    // Fetch tracking details using velocityService
    const trackDetails = await velocityService.trackShipment(orderDoc.orderNumber);

    return res.json({
      success: true,
      data: {
        orderNumber: orderDoc.orderNumber || orderDoc._id,
        status: String(trackDetails.status || orderDoc.orderStatus || "CONFIRMED").toUpperCase(),
        createdAt: orderDoc.createdAt,
        shippingAddress: orderDoc.shippingAddress,
        awbCode: trackDetails.awbCode || orderDoc.trackingNumber || "",
        courierName: trackDetails.courierName || orderDoc.courierName || "Velocity Partner",
        trackingUrl: trackDetails.trackingUrl || orderDoc.trackingUrl || "",
        trackingHistory: trackDetails.activities || [],
      },
    });
  } catch (error) {
    console.error("Track Guest Order Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to track guest order",
      error: error.message,
    });
  }
};

/**
 * 6. TRACK LOGGED-IN USER ORDER
 * GET /api/velocity/track-by-order/:orderNumber
 */
exports.trackUserOrder = async (req, res) => {
  try {
    const { orderNumber } = req.params;
    if (!orderNumber) {
      return res.status(400).json({
        success: false,
        message: "Order number is required",
      });
    }

    const cleanOrderId = String(orderNumber).trim().replace(/^#/, "");
    const trackDetails = await velocityService.trackShipment(cleanOrderId);

    return res.json({
      success: true,
      orderNumber: trackDetails.orderNumber,
      awbCode: trackDetails.awbCode,
      status: trackDetails.status,
      courierName: trackDetails.courierName,
      trackingUrl: trackDetails.trackingUrl,
      activities: trackDetails.activities,
    });
  } catch (error) {
    console.error("Track User Order Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Failed to fetch tracking details",
      error: error.message,
    });
  }
};
