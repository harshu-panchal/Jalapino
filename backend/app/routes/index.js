import customerRoute from "./customerAuth.js";
import deliveryRoute from "./deliveryAuth.js";
import adminRoute from "./adminAuth.js";
import sellerRoute from "./sellerAuth.js";
import categoryRoute from "./categoryRoutes.js";
import productRoute from "./productRoutes.js";
import productVideoRoute from "./productVideoRoutes.js";
import serviceRoute from "./serviceRoutes.js";
import cartRoute from "./cartRoutes.js";
import wishlistRoute from "./wishlistRoutes.js";
import orderRoute from "./orderRoutes.js";
import paymentRoute from "./paymentRoutes.js";
import notificationRoute from "./notificationRoutes.js";
import pushRoute from "./pushRoutes.js";
import ticketRoute from "./ticketRoutes.js";
import reviewRoute from "./reviewRoutes.js";
import faqRoute from "./faqRoutes.js";
import experienceRoute from "./experienceRoutes.js";
import offerRoute from "./offerRoutes.js";
import couponRoute from "./couponRoutes.js";
import settingsRoute from "./settingsRoutes.js";
import mapsRoute from "./mapsRoutes.js";
import mediaRoute from "./mediaRoutes.js";
import healthRoute from "./healthRoutes.js";
import metricsRoute from "./metricsRoutes.js";
import authOtpRoute from "../modules/otp/otp.routes.js";
import gamificationRoute from "./gamificationRoutes.js";
import referralRoute from "./referralRoutes.js";
import hsnRoute from "./hsnRoutes.js";
import cateringRoute from "./cateringRoutes.js";
import eventBookingRoute from "./eventBookingRoutes.js";
import eventConfigRoute from "./eventConfigRoutes.js";
import adminEventConfigRoute from "./adminEventConfigRoutes.js";
import eventSellerRoute from "./eventSellerRoutes.js";
import sellerEventRoute from "./sellerEventRoutes.js";
import sellerPackageRoute from "./sellerPackageRoutes.js";
import sellerApprovalRoute from "./sellerApprovalRoutes.js";

import eventPayoutRoute from "./eventPayoutRoutes.js";
import appConfigRoute from "./appConfigRoutes.js";
import sellerCalendarRoute from "./sellerCalendarRoutes.js";
import liveKitchenRoute from "./liveKitchenRoutes.js";
import videoSubscriptionRoute from "./videoSubscriptionRoutes.js";
import liveStreamingRoute from "./liveStreamingRoutes.js";
import express from "express";
import { checkMaintenanceMode } from "../middleware/maintenanceMiddleware.js";

import operationsRoute from "./operationsRoutes.js";
import supportTicketRoute from "./supportTicketRoutes.js";
import homeVideoRoute from "./homeVideoRoutes.js";
import sellerSignupBannerRoute from "./sellerSignupBannerRoutes.js";
import footerBannerRoute from "./footerBannerRoutes.js";
import eventBannerRoute from "./eventBannerRoutes.js";
import customerImageRoute from "./customerImageRoutes.js";
import sellerBookingRoute from "./sellerBookingRoutes.js";
import bookingManagementRoute from "./bookingManagementRoutes.js";
import venueVisitRoute from "./venueVisitRoutes.js";
import generalBookingRoute from "./generalBookingRoutes.js";
import chatRoute from "./chatRoutes.js";
import customizationRoute from "./customizationRoutes.js";

const setupRoutes = (app) => {
    const router = express.Router();
    
    // Apply maintenance mode globally to the API
    router.use(checkMaintenanceMode);

    // Health and metrics endpoints (no /api prefix for standard paths)
    app.use("/health", healthRoute);
    app.use("/metrics", metricsRoute);

    router.use("/admin/operations", operationsRoute);
    router.use("/support-tickets", supportTicketRoute);

    router.use("/customer", customerRoute);
    router.use("/customer-images", customerImageRoute);
    router.use("/delivery", deliveryRoute);
    // categoryRoute is mounted twice on purpose:
    //   /admin/categories → admin category management (auth enforced inside the router)
    //   /categories       → public category browsing (read-only handlers)
    // Same router, two URL surfaces. Do not deduplicate without coordinated frontend changes.
    router.use("/admin/categories", categoryRoute);
    router.use("/admin/event-config", adminEventConfigRoute);
    router.use("/admin", adminRoute);
    router.use("/seller", sellerRoute);
    router.use("/seller", sellerBookingRoute);
    router.use("/seller", bookingManagementRoute);
    router.use("/settings", settingsRoute);
    router.use("/categories", categoryRoute);
    router.use("/products", productRoute);
    router.use("/product-videos", productVideoRoute);
    router.use("/services", serviceRoute);
    router.use("/cart", cartRoute);
    router.use("/wishlist", wishlistRoute);
    router.use("/orders", orderRoute);
    router.use("/payments", paymentRoute);
    router.use("/maps", mapsRoute);
    router.use("/media", mediaRoute);
    // experienceRoute, offerRoute, couponRoute are mounted at "/" intentionally:
    // each of these routers declares ABSOLUTE paths internally (e.g.
    //   router.get("/experience", ...), router.get("/offers", ...),
    //   router.get("/admin-offers", ...), router.get("/admin/coupons", ...))
    // Mounting them under an explicit prefix would double the path
    // ("/offers/offers", etc.) and break every existing frontend caller.
    // The right cleanup is to rewrite each router to use a relative prefix
    // and update the frontend in the same PR. Until then, keep the "/" mount.
    router.use("/", experienceRoute);
    router.use("/", offerRoute);
    router.use("/", couponRoute);
    router.use("/", homeVideoRoute);
    router.use("/footer-banners", footerBannerRoute);
    router.use("/event-banners", eventBannerRoute);
    router.use("/notifications", notificationRoute);
    router.use("/auth/otp", authOtpRoute);
    router.use("/push", pushRoute);
    router.use("/tickets", ticketRoute);
    router.use("/gamification", gamificationRoute);
    router.use("/referral", referralRoute);
    router.use("/reviews", reviewRoute);
    router.use("/admin/faqs", faqRoute);
    router.use("/public/faqs", faqRoute); // For public access without admin prefix
    router.use("/hsn", hsnRoute);
    router.use("/catering", cateringRoute);
    router.use("/events", eventBookingRoute);
    router.use("/events/sellers", eventSellerRoute);
    router.use("/event-config", eventConfigRoute);
    router.use("/admin/event-payouts", eventPayoutRoute);
    router.use("/admin/app-config", appConfigRoute);
    router.use("/seller/events", sellerEventRoute);
    router.use("/seller/calendar", sellerCalendarRoute);
    router.use("/seller/packages", sellerPackageRoute);
    router.use("/seller", sellerApprovalRoute);
    router.use("/kitchen", liveKitchenRoute);
    router.use("/admin/video-subscriptions", videoSubscriptionRoute);
    router.use("/", sellerSignupBannerRoute);
    router.use("/", venueVisitRoute);
    router.use("/", generalBookingRoute);
    router.use("/chats", chatRoute);
    router.use("/customizations", customizationRoute);
    
    // Add live streaming routes
    router.use("/live", liveStreamingRoute);

    app.use("/api", router);
}
export default setupRoutes;
