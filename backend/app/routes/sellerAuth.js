import express from "express";
import {
    signupSeller,
    loginSeller,
    sendSellerSignupOtp,
    verifySellerSignupOtp,
    forgotPassword,
    resetPassword,
    reuploadSellerDocuments,
} from "../controller/sellerAuthController.js";
import { getSellerProfile, updateSellerProfile, requestWithdrawal, getNearbySellers, acceptSellerTerms, searchOfflineCustomers, saveOfflineCustomer, listOfflineQuotations, getOfflineQuotation, saveOfflineQuotation, getUdharLedger, getUdharCustomer, saveUdharCreditLimit, addBillToUdhar, receiveUdharPayment } from "../controller/sellerController.js";
import { getSellerStats, getSellerEarnings } from "../controller/sellerStatsController.js";
import { sellerUpdateOnlineEventBooking, createOfflineEventBooking, createOfflineRazorpayOrder, cancelOfflineEventBooking, getOfflineBookingPayment, getOfflineBookingBill, updateOfflineBookingQuantities, createOfflinePaymentLink, getOfflinePaymentLinkStatus, cancelOfflinePaymentLink } from "../controller/eventBookingController.js";
import { getMySellerPlans, createSellerPlanOrder, verifySellerPlanPayment } from "../controller/sellerPlanController.js";
import { getSellerWalletSummaryController } from "../controller/adminFinanceController.js";
import { saveFcmToken } from "../modules/notifications/notification.controller.js";
import { verifyToken, allowRoles } from "../middleware/authMiddleware.js";
import {
    authRouteRateLimiter,
    createContentLengthGuard,
    otpRouteRateLimiter,
} from "../middleware/securityMiddlewares.js";
import multer from "multer";

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage() });
const sellerOtpPayloadGuard = createContentLengthGuard(
    parseInt(process.env.AUTH_MAX_PAYLOAD_BYTES || "16384", 10),
    "Verification payload too large",
);

router.post(
    "/verification/send-otp",
    authRouteRateLimiter,
    otpRouteRateLimiter,
    sellerOtpPayloadGuard,
    sendSellerSignupOtp
);
router.post(
    "/verification/verify-otp",
    authRouteRateLimiter,
    otpRouteRateLimiter,
    sellerOtpPayloadGuard,
    verifySellerSignupOtp
);

router.post(
    "/signup",
    upload.any(),
    signupSeller
);
router.post("/login", loginSeller);
router.post("/forgot-password", authRouteRateLimiter, forgotPassword);
router.post("/reset-password", authRouteRateLimiter, resetPassword);
router.post("/save-fcm-token", verifyToken, saveFcmToken);
router.post("/accept-terms", verifyToken, allowRoles("seller"), acceptSellerTerms);
router.get("/nearby", getNearbySellers);

// Profile routes
router.put(
    "/documents/reupload",
    verifyToken,
    allowRoles("seller"),
    upload.any(),
    reuploadSellerDocuments
);

// Subscription plans turned ON by the admin for this seller.
router.get("/subscription-plans", verifyToken, allowRoles("seller"), getMySellerPlans);
router.post("/subscription-plans/order", verifyToken, allowRoles("seller"), createSellerPlanOrder);
router.post("/subscription-plans/verify", verifyToken, allowRoles("seller"), verifySellerPlanPayment);
// Offline Booking: walk-in customers of this seller (search by mobile, save on View Details).
router.get("/offline-customers", verifyToken, allowRoles("seller"), searchOfflineCustomers);
router.post("/offline-customers", verifyToken, allowRoles("seller"), saveOfflineCustomer);
router.get("/offline-quotations", verifyToken, allowRoles("seller"), listOfflineQuotations);
router.get("/offline-quotations/:id", verifyToken, allowRoles("seller"), getOfflineQuotation);
router.post("/offline-quotations", verifyToken, allowRoles("seller"), saveOfflineQuotation);
// Udhar (Credit Ledger): from the seller's offline bookings (read only) + credit limit per customer.
router.get("/udhar-ledger", verifyToken, allowRoles("seller"), getUdharLedger);
router.get("/udhar-ledger/:mobile", verifyToken, allowRoles("seller"), getUdharCustomer);
router.put("/udhar-ledger/:mobile/limit", verifyToken, allowRoles("seller"), saveUdharCreditLimit);
router.post("/udhar-ledger/bills/:id", verifyToken, allowRoles("seller"), addBillToUdhar);
router.post("/udhar-ledger/:mobile/receive", verifyToken, allowRoles("seller"), receiveUdharPayment);
// Offline Booking: Razorpay for the online part, then the booking is saved (bookingSource OFFLINE).
router.post("/offline-bookings/razorpay/create", verifyToken, allowRoles("seller"), createOfflineRazorpayOrder);
router.post("/offline-bookings/razorpay/link", verifyToken, allowRoles("seller"), createOfflinePaymentLink);
router.get("/offline-bookings/razorpay/link/:linkId", verifyToken, allowRoles("seller"), getOfflinePaymentLinkStatus);
router.post("/offline-bookings/razorpay/link/:linkId/cancel", verifyToken, allowRoles("seller"), cancelOfflinePaymentLink);
router.post("/offline-bookings", verifyToken, allowRoles("seller"), createOfflineEventBooking);
// Reservations "Update Bill" on an online booking (same update as the customer's Orders "Edit").
router.put("/event-bookings/:id/online-update", verifyToken, allowRoles("seller"), sellerUpdateOnlineEventBooking);
router.get("/offline-bookings/:id/bill", verifyToken, allowRoles("seller"), getOfflineBookingBill);
router.get("/offline-bookings/:id/payment", verifyToken, allowRoles("seller"), getOfflineBookingPayment);
router.post("/offline-bookings/:id/cancel", verifyToken, allowRoles("seller"), cancelOfflineEventBooking);
router.put("/offline-bookings/:id/quantities", verifyToken, allowRoles("seller"), updateOfflineBookingQuantities);

router.get(
    "/profile",
    verifyToken,
    allowRoles("seller"),
    getSellerProfile
);

router.put(
    "/profile",
    upload.any(),
    verifyToken,
    allowRoles("seller"),
    updateSellerProfile
);

// Analytics & Financials
router.get("/stats", verifyToken, allowRoles("seller"), getSellerStats);
router.get("/earnings", verifyToken, allowRoles("seller"), getSellerEarnings);
router.get("/wallet/summary", verifyToken, allowRoles("seller"), getSellerWalletSummaryController);
router.post("/request-withdrawal", verifyToken, allowRoles("seller"), requestWithdrawal);

export default router;
