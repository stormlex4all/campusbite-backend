"use strict";

const { Router } = require("express");
const authenticate = require("../middleware/authenticate");
const authorize = require("../middleware/authorize");
const requireVendor = require("../modules/vendors/requireVendor");

const authRoutes = require("../modules/auth/auth.routes");
const metaRoutes = require("../modules/meta/meta.routes");
const vendorRoutes = require("../modules/vendors/vendor.routes");
const adminRoutes = require("../modules/admin/admin.routes");
const menuRoutes = require("../modules/menu/menu.routes");
const listingRoutes = require("../modules/listings/listing.routes");
const offerRoutes = require("../modules/offers/offer.routes");
const reservationRoutes = require("../modules/reservations/reservation.routes");
const pickupRoutes = require("../modules/reservations/pickup.routes");
const summaryRoutes = require("../modules/summary/summary.routes");

/**
 * All API routes, mounted under /api by app.js.
 *
 *   Public     /auth/*, /meta/options
 *   Customer   /vendors, /vendors/:id/listings           (browse stores and what they currently offer)
 *              /listings, /listings/:id                  (search and filter offers, offer details)
 *              /reservations                             (reserve portions, My Reservations, pickup code)
 *   Vendor     /vendor/profile, /vendor/menu-items, /vendor/listings
 *              /vendor/reservations                      (pickup queue, find by code, mark collected)
 *              /vendor/summary                           (activity summary for a date range)
 *   Admin      /admin/*
 */
function buildApiRouter() {
	const router = Router();

	router.use("/auth", authRoutes);
	router.use("/meta", metaRoutes);

	// Everything below needs a valid access token
	router.use(authenticate);

	// What customers browse. Vendors and admins have their own areas below and are refused here.
	const customers = authorize("customer");
	router.use("/listings", customers, offerRoutes);
	router.use("/reservations", customers, reservationRoutes);
	router.use("/vendors/:id/listings", customers, listingRoutes.storeRouter);
	router.use("/vendors", customers, vendorRoutes.publicRouter);

	const vendorPortal = Router();
	vendorPortal.use(authorize("vendor"), requireVendor);
	vendorPortal.use("/profile", vendorRoutes.profileRouter);
	vendorPortal.use("/menu-items", menuRoutes);
	vendorPortal.use("/listings", listingRoutes.vendorRouter);
	vendorPortal.use("/reservations", pickupRoutes);
	vendorPortal.use("/summary", summaryRoutes);

	router.use("/vendor", vendorPortal);

	router.use("/admin", adminRoutes);

	return router;
}

module.exports = buildApiRouter;
