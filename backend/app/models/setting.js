import mongoose from "mongoose";
import {
    ALL_DELIVERY_PRICING_MODES,
    ALL_HANDLING_FEE_STRATEGIES,
} from "../constants/finance.js";

const settingSchema = new mongoose.Schema(
    {
        // General
        appName: {
            type: String,
            default: "Appzeto Quick Commerce",
        },
        supportEmail: {
            type: String,
            default: "support@appzeto.com",
        },
        supportPhone: {
            type: String,
            default: "",
        },
        currencySymbol: {
            type: String,
            default: "₹",
        },
        currencyCode: {
            type: String,
            default: "INR",
        },
        timezone: {
            type: String,
            default: "Asia/Kolkata",
        },

        // Branding
        logoUrl: String,
        faviconUrl: String,
        primaryColor: {
            type: String,
            default: "#0ea5e9",
        },
        secondaryColor: {
            type: String,
            default: "#64748b",
        },

        // Legal
        companyName: String,
        taxId: String,
        address: String,

        // Social
        facebook: String,
        twitter: String,
        instagram: String,
        linkedin: String,
        youtube: String,

        // Apps
        playStoreLink: String,
        appStoreLink: String,

        // SEO
        metaTitle: String,
        metaDescription: String,
        metaKeywords: String,
        keywords: [{ type: String }], // Array for structured SEO keywords

        // Optional: multi-tenant (null = default tenant)
        tenantId: {
            type: mongoose.Schema.Types.ObjectId,
            default: null,
            index: true,
        },

        // Tax
        gstPercentage: {
            type: Number,
            default: 0,
            min: 0,
        },

        // Event Platform Fee
        eventPlatformFee: {
            type: Number,
            default: 10,
            min: 0,
        },

        // Returns / logistics configuration
        returnDeliveryCommission: {
            // Flat amount per return pickup, paid by seller
            type: Number,
            default: 0,
        },

        /**
         * Finance / delivery pricing rules (single source of truth).
         * Existing keys are kept for backward compatibility.
         */
        deliveryPricingMode: {
            type: String,
            enum: ALL_DELIVERY_PRICING_MODES,
            default: "distance_based",
        },
        pricingMode: {
            type: String,
            enum: ALL_DELIVERY_PRICING_MODES,
            default: "distance_based",
        },
        customerBaseDeliveryFee: {
            type: Number,
            default: 30,
            min: 0,
        },
        riderBasePayout: {
            type: Number,
            default: 30,
            min: 0,
        },
        baseDeliveryCharge: {
            type: Number,
            default: 30,
            min: 0,
        },
        baseDistanceCapacityKm: {
            type: Number,
            default: 0.5,
            min: 0,
        },
        incrementalKmSurcharge: {
            type: Number,
            default: 10,
            min: 0,
        },
        deliveryPartnerRatePerKm: {
            type: Number,
            default: 5,
            min: 0,
        },
        fleetCommissionRatePerKm: {
            type: Number,
            default: 5,
            min: 0,
        },
        fixedDeliveryFee: {
            type: Number,
            default: 30,
            min: 0,
        },
        handlingFeeStrategy: {
            type: String,
            enum: ALL_HANDLING_FEE_STRATEGIES,
            default: "highest_category_fee",
        },
        codEnabled: {
            type: Boolean,
            default: true,
        },
        onlineEnabled: {
            type: Boolean,
            default: true,
        },
        lowStockAlertsEnabled: {
            type: Boolean,
            default: true,
        },
        productApproval: {
            sellerCreateRequiresApproval: {
                type: Boolean,
                default: false,
            },
            sellerEditRequiresApproval: {
                type: Boolean,
                default: false,
            },
        },
        referralProgram: {
            isEnabled: {
                type: Boolean,
                default: false,
            },
            rewardType: {
                type: String,
                enum: ["cashback", "coupon"],
                default: "cashback",
            },
            referrerReward: {
                type: Number,
                default: 50,
            },
            refereeReward: {
                type: Number,
                default: 20,
            },
            eligibilityCondition: {
                type: String,
                enum: ["signup", "first_order_delivered"],
                default: "first_order_delivered",
            },
            minOrderValue: {
                type: Number,
                default: 100,
            },
        },

        // Operations & Maintenance
        maintenanceMode: {
            type: Boolean,
            default: false
        },
        maintenanceMessage: {
            type: String,
            default: "We are currently undergoing scheduled maintenance. Please check back later."
        },
        maintenanceExpectedCompletion: {
            type: Date
        },
        
        // GASP Platform Control Engine
        platformControl: {
            retailEnabled: { type: Boolean, default: true },
            wholesaleEnabled: { type: Boolean, default: false },
            planMyEventEnabled: { type: Boolean, default: true },
            customerRegistration: { type: Boolean, default: true },
            sellerRegistration: { type: Boolean, default: true },
            sellerApprovalRequirement: { type: Boolean, default: true },
            categoryApprovalRequirement: { type: Boolean, default: true },
        },

        // GASP Pricing Configuration Engine
        pricingControl: {
            commissionPercentage: { type: Number, default: 5 },
            platformFee: { type: Number, default: 0 },
            convenienceFee: { type: Number, default: 0 },
            cancellationCharges: { type: Number, default: 0 },
            refundCharges: { type: Number, default: 0 },
            bookingCharges: { type: Number, default: 0 },
            walletRulesEnabled: { type: Boolean, default: true },
        },

        // GASP Payment Configuration Engine
        paymentControl: {
            paymentGateway: { type: String, enum: ["razorpay", "stripe", "cashfree", "none"], default: "razorpay" },
            escrowEnabled: { type: Boolean, default: false },
            settlementCycleDays: { type: Number, default: 2 },
            autoSettlementEnabled: { type: Boolean, default: false },
            walletUsageEnabled: { type: Boolean, default: true },
            refundTimelineDays: { type: Number, default: 5 },
            splitPaymentEnabled: { type: Boolean, default: false },
        },

        // GASP Booking Configuration Engine
        bookingControl: {
            bookingWindowDays: { type: Number, default: 365 },
            advanceBookingLimitPercent: { type: Number, default: 20 },
            slotBufferMinutes: { type: Number, default: 30 },
            customerConfirmationRequired: { type: Boolean, default: true },
            sellerConfirmationRequired: { type: Boolean, default: true },
            autoExpiryHours: { type: Number, default: 24 },
        },

        // GASP AI Configuration Engine
        aiControl: {
            aiEnabled: { type: Boolean, default: true },
            aiGreeting: { type: String, default: "Hi there! How can I help you plan your event today?" },
            aiTone: { type: String, enum: ["Professional", "Friendly", "Enthusiastic"], default: "Friendly" },
            copilotVisibility: { type: Boolean, default: true },
        },

        // GASP Notification Configuration Engine
        notificationControl: {
            smsEnabled: { type: Boolean, default: true },
            whatsappEnabled: { type: Boolean, default: false },
            pushEnabled: { type: Boolean, default: true },
            emailEnabled: { type: Boolean, default: true },
            reminderFrequencyHours: { type: Number, default: 24 },
        },

        // GASP Subscription Configuration Engine
        subscriptionControl: {
            freePlanEnabled: { type: Boolean, default: true },
            trialPeriodDays: { type: Number, default: 14 },
            basicPlanPrice: { type: Number, default: 999 },
            premiumPlanPrice: { type: Number, default: 2999 },
        },

        // GASP Analytics Configuration Engine
        analyticsControl: {
            revenueDashboardVisible: { type: Boolean, default: true },
            bookingDashboardVisible: { type: Boolean, default: true },
            sellerDashboardVisible: { type: Boolean, default: true },
            customerDashboardVisible: { type: Boolean, default: true },
        },

        // GASP Security Configuration Engine
        securityControl: {
            otpExpiryMinutes: { type: Number, default: 5 },
            sessionTimeoutHours: { type: Number, default: 24 },
            loginAttemptLimit: { type: Number, default: 5 },
        },

        // GASP Knowledge Base Engine
        knowledgeBaseControl: {
            faqEnabled: { type: Boolean, default: true },
            sopVisibility: { type: String, enum: ["Public", "SellersOnly", "Hidden"], default: "Public" },
        }
    },
    {
        timestamps: true,
    }
);

settingSchema.pre("save", function syncFinanceAliases(next) {
    if (!this.pricingMode && this.deliveryPricingMode) {
        this.pricingMode = this.deliveryPricingMode;
    }
    if (!this.deliveryPricingMode && this.pricingMode) {
        this.deliveryPricingMode = this.pricingMode;
    }

    if (this.baseDeliveryCharge == null) {
        this.baseDeliveryCharge = this.customerBaseDeliveryFee ?? 30;
    }
    if (this.customerBaseDeliveryFee == null) {
        this.customerBaseDeliveryFee = this.baseDeliveryCharge ?? 30;
    }

    if (this.riderBasePayout == null) {
        this.riderBasePayout = this.baseDeliveryCharge ?? this.customerBaseDeliveryFee ?? 30;
    }

    if (this.fleetCommissionRatePerKm == null && this.deliveryPartnerRatePerKm != null) {
        this.fleetCommissionRatePerKm = this.deliveryPartnerRatePerKm;
    }
    if (this.deliveryPartnerRatePerKm == null && this.fleetCommissionRatePerKm != null) {
        this.deliveryPartnerRatePerKm = this.fleetCommissionRatePerKm;
    }

    if (this.fixedDeliveryFee == null) {
        this.fixedDeliveryFee = this.baseDeliveryCharge ?? this.customerBaseDeliveryFee ?? 30;
    }

    next();
});

export default mongoose.model("Setting", settingSchema);
