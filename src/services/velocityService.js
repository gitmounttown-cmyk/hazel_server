const axios = require("axios");
const mongoose = require("mongoose");
const VelocityShipment = require("../models/velocityShipmentModel");

const VELOCITY_BASE_URL =
  process.env.VELOCITY_BASE_URL || "https://shazam.velocity.in";

// In-memory token cache for lifetime management
let cachedToken = null;
let tokenExpiryTime = 0; // timestamp in ms

/**
 * Clean and format Velocity Token
 */
const cleanToken = (token) => {
  if (!token) return "";
  let t = String(token).trim();
  if (t.toLowerCase().startsWith("bearer ")) {
    t = t.slice(7).trim();
  }
  return t;
};

/**
 * 1. LIFETIME AUTHENTICATION: Get or Refresh Velocity API Token
 * - Checks in-memory cache
 * - Auto-authenticates using VELOCITY_USERNAME and VELOCITY_PASSWORD if available
 * - Falls back to VELOCITY_AUTH_TOKEN in environment
 */
const getAuthToken = async (forceRefresh = false) => {
  const now = Date.now();

  // If cached and still valid (at least 15 minutes before 24-hr expiration)
  if (!forceRefresh && cachedToken && tokenExpiryTime > now + 15 * 60 * 1000) {
    return cachedToken;
  }

  const username = process.env.VELOCITY_USERNAME;
  const password = process.env.VELOCITY_PASSWORD;

  // If username and password are provided in .env, dynamically authenticate for lifetime validity
  if (username && password) {
    try {
      console.log("🔄 [VELOCITY AUTH] Authenticating with Velocity API credentials...");
      const authRes = await axios.post(
        `${VELOCITY_BASE_URL}/custom/api/v1/auth-token`,
        {
          username: String(username).trim(),
          password: String(password).trim(),
        },
        {
          headers: { "Content-Type": "application/json" },
          timeout: 15000,
        }
      );

      if (authRes.data && authRes.data.token) {
        cachedToken = cleanToken(authRes.data.token);
        if (authRes.data.expires_at) {
          tokenExpiryTime = new Date(authRes.data.expires_at).getTime();
        } else {
          // Default 24 hours validity
          tokenExpiryTime = now + 23 * 60 * 60 * 1000;
        }
        console.log("✅ [VELOCITY AUTH] New Velocity token generated successfully. Valid until:", new Date(tokenExpiryTime).toISOString());
        return cachedToken;
      }
    } catch (authErr) {
      console.error(
        "❌ [VELOCITY AUTH ERROR] Failed to authenticate with credentials:",
        authErr.response?.data || authErr.message
      );
      // Fall through to try VELOCITY_AUTH_TOKEN
    }
  }

  // Fallback to static VELOCITY_AUTH_TOKEN from environment
  if (process.env.VELOCITY_AUTH_TOKEN) {
    cachedToken = cleanToken(process.env.VELOCITY_AUTH_TOKEN);
    // Treat static token as valid for 12 hours from boot if unknown
    tokenExpiryTime = now + 12 * 60 * 60 * 1000;
    return cachedToken;
  }

  throw new Error(
    "Velocity credentials missing. Please set VELOCITY_USERNAME and VELOCITY_PASSWORD, or VELOCITY_AUTH_TOKEN in .env"
  );
};

/**
 * Execute HTTP request with automatic token retry on 401 Unauthorized
 */
const executeWithAuthRetry = async (requestFn) => {
  try {
    const token = await getAuthToken(false);
    return await requestFn(token);
  } catch (err) {
    const isAuthError =
      err.response?.status === 401 ||
      err.response?.data?.meta?.status === 401 ||
      err.response?.data?.meta?.message === "CREDENTIALS_EXPIRED" ||
      err.response?.data?.message === "CREDENTIALS_EXPIRED";

    if (isAuthError) {
      console.warn("⚠️ [VELOCITY AUTH EXPIRED] Token expired or invalid. Refreshing token and retrying request...");
      try {
        const freshToken = await getAuthToken(true);
        return await requestFn(freshToken);
      } catch (retryErr) {
        throw retryErr;
      }
    }
    throw err;
  }
};

/**
 * Standard HTTP headers for Velocity API
 */
const buildHeaders = (token) => ({
  "Content-Type": "application/json",
  Authorization: token,
});

/**
 * 2. CHECK SERVICEABILITY
 */
const checkServiceability = async ({ fromPincode, toPincode, paymentMode = "cod", shipmentType = "forward" }) => {
  const from = String(fromPincode || process.env.VELOCITY_PICKUP_PINCODE || "641301").trim();
  const to = String(toPincode).trim();

  return await executeWithAuthRetry(async (token) => {
    const response = await axios.post(
      `${VELOCITY_BASE_URL}/custom/api/v1/serviceability`,
      {
        from,
        to,
        payment_mode: paymentMode.toLowerCase(),
        shipment_type: shipmentType.toLowerCase(),
      },
      {
        headers: buildHeaders(token),
        timeout: 15000,
      }
    );
    return response.data;
  });
};

/**
 * 3. FORWARD SHIPMENT MANIFESTATION (CORE ENGINE)
 * Manifests an order directly to Velocity Shipping
 */
const manifestOrder = async (orderIdOrDoc) => {
  const Order = require("../models/orderModel");
  require("../models/orderItemModel");
  require("../models/userModel");

  let order = null;

  if (typeof orderIdOrDoc === "string" || mongoose.Types.ObjectId.isValid(orderIdOrDoc)) {
    const isObjectId = mongoose.Types.ObjectId.isValid(orderIdOrDoc);
    order = await Order.findOne(isObjectId ? { _id: orderIdOrDoc } : { orderNumber: orderIdOrDoc })
      .populate("items")
      .populate("user");
  } else if (orderIdOrDoc && orderIdOrDoc._id) {
    order = orderIdOrDoc;
    // Ensure items are populated if array contains ObjectIds
    if (order.items && order.items.length > 0 && !(order.items[0].productName || order.items[0].name)) {
      await order.populate("items");
    }
    if (order.user && !order.user.name && mongoose.Types.ObjectId.isValid(order.user)) {
      await order.populate("user");
    }
  }

  if (!order) {
    throw new Error(`Order not found for manifest reference: ${orderIdOrDoc}`);
  }

  const shippingAddr = order.shippingAddress || order.deliveryAddress || {};
  const customerUser = order.user || {};

  // Extract and sanitize customer phone
  const rawPhone = String(
    shippingAddr.mobileNumber || shippingAddr.phone || customerUser.mobileNumber || "9999999999"
  );
  const customerPhone = rawPhone.replace(/\D/g, "").slice(-10) || "9999999999";

  // Extract and sanitize customer pincode
  const rawPincode = String(shippingAddr.pincode || "641301");
  const customerPincode = rawPincode.replace(/\D/g, "").slice(0, 6) || "641301";

  // Extract customer name
  const rawName = String(
    shippingAddr.name || shippingAddr.fullName || customerUser.name || "Valued Customer"
  ).trim();
  const nameParts = rawName.split(" ");
  const firstName = nameParts[0] || "Valued";
  const lastName = nameParts.slice(1).join(" ") || "";

  // Extract address lines
  const addressLine = [
    shippingAddr.addressLine1 || shippingAddr.houseNo || shippingAddr.address,
    shippingAddr.addressLine2 || shippingAddr.street || shippingAddr.area,
  ]
    .filter(Boolean)
    .join(", ")
    .trim() || "Address Line 1";

  const customerCity = shippingAddr.city || "Coimbatore";
  const customerState = shippingAddr.state || "Tamil Nadu";
  const customerCountry = shippingAddr.country || "India";
  const customerEmail =
    order.customerEmail || shippingAddr.email || customerUser.email || "customer@example.com";

  // Format order items with guaranteed non-empty SKU and positive selling price
  const rawItems = order.items && order.items.length > 0 ? order.items : [];
  const totalAmt = Number(order.totalAmount || order.subtotal || 1);

  const formattedItems = rawItems.map((item, idx) => {
    const pName = String(item.productName || item.name || `Product Item ${idx + 1}`).trim();
    const cleanSku =
      item.sku && String(item.sku).trim() !== ""
        ? String(item.sku).trim()
        : `SKU-${pName.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 8)}-${item.size || "STD"}`;

    const units = Math.max(1, Number(item.quantity || item.units || 1));
    const price = Number(item.sellingPrice || item.price || item.mrp || Math.round(totalAmt / Math.max(1, rawItems.length)));

    return {
      name: pName,
      sku: cleanSku,
      units: units,
      selling_price: price > 0 ? price : 1,
      discount: Number(item.discount || 0),
      tax: Number(item.tax || 0),
    };
  });

  // If no items existed on order, provide at least one valid fallback item
  if (formattedItems.length === 0) {
    formattedItems.push({
      name: "Hazel Fashion Apparel",
      sku: `SKU-HZL-${order.orderNumber ? order.orderNumber.slice(-6) : "STD"}`,
      units: 1,
      selling_price: totalAmt > 0 ? totalAmt : 1,
      discount: 0,
      tax: 0,
    });
  }

  const isCOD = String(order.paymentMethod).toUpperCase() === "COD";
  const paymentMethod = isCOD ? "COD" : "PREPAID";
  const codCollectible = isCOD ? totalAmt : 0;
  const subTotal = Number(order.subtotal || totalAmt || 1);

  const warehouseId = process.env.VELOCITY_WAREHOUSE_ID || "WHZUCD";
  const pickupLocation = process.env.VELOCITY_PICKUP_LOCATION || "SBS TEXTILES";

  const payload = {
    order_id: String(order.orderNumber || order._id),
    order_date: new Date(order.createdAt || Date.now()).toISOString().slice(0, 16).replace("T", " "),
    carrier_id: "", // Auto-courier allocation
    billing_customer_name: firstName,
    billing_last_name: lastName,
    billing_address: addressLine,
    billing_city: customerCity,
    billing_pincode: customerPincode,
    billing_state: customerState,
    billing_country: customerCountry,
    billing_email: customerEmail,
    billing_phone: customerPhone,
    shipping_is_billing: true,
    print_label: true,
    order_items: formattedItems,
    payment_method: paymentMethod,
    sub_total: subTotal,
    cod_collectible: codCollectible,
    length: 10,
    breadth: 10,
    height: 10,
    weight: 0.5,
    pickup_location: pickupLocation,
    warehouse_id: warehouseId,
  };

  console.log(`🚀 [VELOCITY MANIFEST REQUEST] Order: ${payload.order_id} | Payment: ${paymentMethod} | Pincode: ${customerPincode}`);

  try {
    const response = await executeWithAuthRetry(async (token) => {
      return await axios.post(
        `${VELOCITY_BASE_URL}/custom/api/v1/forward-order-orchestration`,
        payload,
        {
          headers: buildHeaders(token),
          timeout: 25000,
        }
      );
    });

    const result = response.data;
    console.log(`✅ [VELOCITY MANIFEST RESPONSE] Status: ${result.status} | AWB: ${result.payload?.awb_code || "N/A"}`);

    if (result.status === 1 && result.payload) {
      const p = result.payload;

      // Update or create VelocityShipment in database
      const shipment = await VelocityShipment.findOneAndUpdate(
        { orderNumber: String(order.orderNumber || order._id) },
        {
          orderNumber: String(order.orderNumber || order._id),
          velocityOrderId: p.order_id,
          shipmentId: p.shipment_id,
          awbCode: p.awb_code || "",
          courierCompanyId: p.courier_company_id || "",
          courierName: p.courier_name || "",
          labelUrl: p.label_url || "",
          manifestUrl: p.manifest_url || "",
          shipmentType: "FORWARD",
          status: "MANIFESTED",
          shippingAddress: {
            name: rawName,
            phone: customerPhone,
            address: addressLine,
            city: customerCity,
            state: customerState,
            pincode: customerPincode,
            country: customerCountry,
          },
          packageDetails: { length: 10, breadth: 10, height: 10, weight: 0.5 },
          charges: {
            shippingCharges: Number(p.charges?.frwd_charges?.shipping_charges || 0),
            codCharges: Number(p.charges?.frwd_charges?.cod_charges || 0),
            rtoCharges: Number(p.charges?.rto_charges?.rto_charges || 0),
          },
        },
        { upsert: true, new: true }
      );

      // Update Order document directly
      order.trackingNumber = p.awb_code || "";
      order.courierName = p.courier_name || "";
      order.trackingUrl = p.label_url || "";
      order.velocityError = "";
      await order.save();

      return {
        success: true,
        awbCode: p.awb_code,
        courierName: p.courier_name,
        labelUrl: p.label_url,
        shipment,
      };
    }

    const rejectionMsg =
      result.message ||
      result.details ||
      result.error ||
      "Velocity manifestation rejected";

    order.velocityError = String(rejectionMsg);
    await order.save();

    return {
      success: false,
      error: rejectionMsg,
      data: result,
    };
  } catch (error) {
    const errorData = error.response?.data;
    const cleanError =
      errorData?.meta?.message ||
      errorData?.details ||
      errorData?.message ||
      error.message ||
      "Failed to manifest shipment with Velocity";

    console.error("❌ [VELOCITY MANIFEST ERROR]:", cleanError);

    try {
      order.velocityError = typeof cleanError === "object" ? JSON.stringify(cleanError) : String(cleanError);
      await order.save();
    } catch (saveErr) {}

    return {
      success: false,
      error: cleanError,
    };
  }
};

/**
 * 4. ORDER TRACKING VIA VELOCITY API
 * Tracks by AWB code, or resolves AWB from orderNumber / orderId
 */
const trackShipment = async (awbOrOrderNumber) => {
  if (!awbOrOrderNumber) {
    throw new Error("AWB code or Order number is required");
  }

  const cleanQuery = String(awbOrOrderNumber).trim().replace(/^#/, "");

  let awbCode = cleanQuery;
  let orderDoc = null;
  let shipmentDoc = null;

  // Check if query is an Order Number or ObjectId instead of AWB
  const Order = require("../models/orderModel");
  const isObjectId = mongoose.Types.ObjectId.isValid(cleanQuery);

  orderDoc = await Order.findOne(
    isObjectId ? { $or: [{ _id: cleanQuery }, { orderNumber: cleanQuery }] } : { orderNumber: { $regex: new RegExp(`^#?${cleanQuery}$`, "i") } }
  );

  shipmentDoc = await VelocityShipment.findOne(
    isObjectId ? { $or: [{ _id: cleanQuery }, { orderNumber: cleanQuery }] } : { orderNumber: { $regex: new RegExp(`^#?${cleanQuery}$`, "i") } }
  );

  if (shipmentDoc?.awbCode) {
    awbCode = shipmentDoc.awbCode;
  } else if (orderDoc?.trackingNumber) {
    awbCode = orderDoc.trackingNumber;
  }

  // If order exists but has no AWB yet, attempt on-demand manifestation
  if (!awbCode && orderDoc) {
    console.log(`ℹ️ [VELOCITY TRACK] Order ${orderDoc.orderNumber} has no AWB. Triggering auto-manifestation...`);
    const manifestRes = await manifestOrder(orderDoc);
    if (manifestRes.success && manifestRes.awbCode) {
      awbCode = manifestRes.awbCode;
      shipmentDoc = manifestRes.shipment;
    }
  }

  let trackingData = null;
  let activities = shipmentDoc?.trackingHistory || [];
  let currentStatus = shipmentDoc?.status || orderDoc?.orderStatus || "CONFIRMED";

  if (awbCode && awbCode !== cleanQuery) {
    // We have a confirmed AWB code, query Velocity Tracking API
    try {
      const response = await executeWithAuthRetry(async (token) => {
        return await axios.post(
          `${VELOCITY_BASE_URL}/custom/api/v1/order-tracking`,
          { awbs: [awbCode] },
          { headers: buildHeaders(token), timeout: 15000 }
        );
      });

      const trackingResult = response.data?.result?.[awbCode];
      if (trackingResult) {
        trackingData = trackingResult;
        activities = trackingResult.shipment_track_activities || [];
        const liveStatus = trackingResult.tracking_data?.shipment_status;
        if (liveStatus) {
          currentStatus = liveStatus.toUpperCase();
        }

        // Persist update in VelocityShipment
        await VelocityShipment.findOneAndUpdate(
          { awbCode },
          {
            status: currentStatus,
            trackingHistory: activities,
          }
        );

        // Synchronize Order status if delivered or out for delivery
        if (orderDoc) {
          if (currentStatus === "DELIVERED" && orderDoc.orderStatus !== "DELIVERED") {
            orderDoc.orderStatus = "DELIVERED";
            orderDoc.deliveredAt = new Date();
            await orderDoc.save();
          } else if (currentStatus === "OUT_FOR_DELIVERY" && orderDoc.orderStatus !== "OUT_FOR_DELIVERY") {
            orderDoc.orderStatus = "OUT_FOR_DELIVERY";
            await orderDoc.save();
          } else if (currentStatus === "CANCELLED" && orderDoc.orderStatus !== "CANCELLED") {
            orderDoc.orderStatus = "CANCELLED";
            orderDoc.cancelledAt = new Date();
            await orderDoc.save();
          }
        }
      }
    } catch (trackErr) {
      console.warn("Live Velocity tracking fetch warning:", trackErr.response?.data || trackErr.message);
    }
  }

  // Fallback activities if none exist from courier
  if (activities.length === 0 && orderDoc) {
    activities.push({
      date: orderDoc.createdAt ? new Date(orderDoc.createdAt).toLocaleString() : new Date().toLocaleString(),
      activity: "Order Placed & Confirmed",
      location: "Warehouse",
    });
    if (awbCode) {
      activities.push({
        date: orderDoc.updatedAt ? new Date(orderDoc.updatedAt).toLocaleString() : new Date().toLocaleString(),
        activity: `Manifested with Velocity (${orderDoc.courierName || "Courier Assigned"})`,
        location: "Warehouse",
      });
    }
  }

  return {
    success: true,
    orderNumber: orderDoc?.orderNumber || cleanQuery,
    awbCode: awbCode || "",
    status: currentStatus.toUpperCase(),
    courierName: shipmentDoc?.courierName || orderDoc?.courierName || "Velocity Express",
    trackingUrl: shipmentDoc?.labelUrl || orderDoc?.trackingUrl || "",
    activities,
    trackingData,
    order: orderDoc,
    shipment: shipmentDoc,
  };
};

/**
 * 5. CANCEL SHIPMENT VIA VELOCITY API
 */
const cancelShipment = async (awbCode) => {
  if (!awbCode) throw new Error("AWB code is required for cancellation");

  return await executeWithAuthRetry(async (token) => {
    const response = await axios.post(
      `${VELOCITY_BASE_URL}/custom/api/v1/cancel-order`,
      { awbs: [String(awbCode).trim()] },
      { headers: buildHeaders(token), timeout: 15000 }
    );

    await VelocityShipment.findOneAndUpdate({ awbCode }, { status: "CANCELLED" });

    const Order = require("../models/orderModel");
    await Order.findOneAndUpdate({ trackingNumber: awbCode }, { orderStatus: "CANCELLED", cancelledAt: new Date() });

    return response.data;
  });
};

module.exports = {
  getAuthToken,
  checkServiceability,
  manifestOrder,
  trackShipment,
  cancelShipment,
};
