require('dotenv').config();
const express = require ('express');
const cors = require ('cors');
const path = require ('path');
const app = express ();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// ==========================================================
// MIDDLEWARE
// ==========================================================

const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:3000',
  'https://hazelcart.com',
  'https://www.hazelcart.com'
];

app.use (
  cors ({
    origin: function (origin, callback) {
      if (!origin) return callback(null, true);
      if (allowedOrigins.indexOf(origin) === -1) {
        return callback(new Error('CORS policy violation: Origin not allowed by backend.'), false);
      }
      return callback(null, true);
    },
    credentials: true,
  })
);

// API response time monitoring
app.use((req, res, next) => {
  const start = process.hrtime.bigint();

  res.on("finish", () => {
    const end = process.hrtime.bigint();

    const duration = Number(end - start) / 1_000_000;

    console.log(
      `[API] ${req.method} ${req.path} | ${res.statusCode} | ${duration.toFixed(2)} ms`
    );
  });

  next();
});

app.use (
  '/api/payments/webhook',
  express.raw ({
    type: 'application/json',
  })
);


app.use("/uploads", express.static(path.join(process.cwd(), "uploads")));
// app.use("/uploads", express.static(path.join(__dirname, "uploads")));
// ==========================================================
// ROOT API
// ==========================================================

app.get ('/', (req, res) => {
  res.json ({
    success: true,
    message: 'Hazel Ecommerce API is running',
  });
});

// ==========================================================
// AUTH
// ==========================================================

app.use ('/api/auth', require ('./src/routes/authRoutes'));

// ==========================================================
// MASTER DATA
// ==========================================================

app.use ('/api/categories', require ('./src/routes/categoryRoutes'));

app.use ('/api/subcategories', require ('./src/routes/subCategoryRoutes'));

app.use ('/api/brands', require ('./src/routes/brandRoutes'));

app.use ('/api/lengths', require ('./src/routes/lengthRoutes'));

app.use ('/api/neck-patterns', require ('./src/routes/neckPatternRoutes'));

app.use ('/api/size', require ('./src/routes/sizeRoutes'));

app.use ('/api/size-charts', require ('./src/routes/sizeChartRoutes'));

app.use ('/api/colors', require ('./src/routes/colorRoutes'));

// ==========================================================
// PRODUCTS
// ==========================================================

app.use ('/api/products', require ('./src/routes/productRoutes'));

// Product variants currently disabled
// app.use(
//   "/api/product-variants",
//   require("./src/routes/productVariantRoutes")
// );

// ==========================================================
// CUSTOMER
// ==========================================================

app.use ('/api/cart', require ('./src/routes/cartRoutes'));

app.use ('/api/wishlist', require ('./src/routes/wishlistRoutes'));

app.use ('/api/locations', require ('./src/routes/locationRoutes'));

app.use ('/api/addresses', require ('./src/routes/addressRoutes'));

// ==========================================================
// ORDERS & PAYMENTS
// ==========================================================

app.use ('/api/orders', require ('./src/routes/orderRoutes'));

app.use ('/api/payments', require ('./src/routes/paymentRoutes'));

app.use ('/api/coupons', require ('./src/routes/couponRoutes'));

// ==========================================================
// REVIEWS
// ==========================================================

app.use ('/api/reviews', require ('./src/routes/reviewRoutes'));

// ==========================================================
// MERCHANDISING
// ==========================================================

app.use ('/api/banners', require ('./src/routes/bannerRoutes'));

app.use ('/api/banner-products', require ('./src/routes/bannerProductRoutes'));

app.use ('/api/newArrivals', require ('./src/routes/newArrivalRoutes'));

app.use (
  '/api/trending-products',
  require ('./src/routes/trendingProductRoutes')
);

app.use ('/api/hero', require('./src/routes/heroRoutes'));

// ==========================================================
// NOTIFICATIONS
// ==========================================================

app.use ('/api/notifications', require ('./src/routes/notificationRoutes'));

// ==========================================================
// DASHBOARD
// ==========================================================

app.use ('/api/dashboard', require ('./src/routes/dashboardRoutes'));
app.use (
  '/api/similar-products',
  require ('./src/routes/similarProductRoutes')
);
app.use ('/api/inventory', require ('./src/routes/inventoryRoutes'));
app.use ('/api/stock-history', require ('./src/routes/stockHistoryRoutes'));
app.use ('/api/customers', require ('./src/routes/customerRoutes'));
app.use ('/api/videos', require ('./src/routes/videoRoutes'));
app.use("/api/reports",require("./src/routes/reportRoutes"));
app.use("/api/users",require("./src/routes/userRoutes"));
app.use("/api/velocity",require("./src/routes/velocityRoutes"));
app.use("/api/visitors",require("./src/routes/visitorsRoutes"));
// ==========================================================
// 404 HANDLER
// ==========================================================

app.use ((req, res) => {
  res.status (404).json ({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
  });
});

// ==========================================================
// GLOBAL ERROR HANDLER
// ==========================================================

app.use ((err, req, res, next) => {
  console.error ('Global Error:', err);

  res.status (err.status || 500).json ({
    success: false,
    message: err.message || 'Internal Server Error',
  });
});

module.exports = app;