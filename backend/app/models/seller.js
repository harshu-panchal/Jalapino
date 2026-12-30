import mongoose from "mongoose";
import bcrypt from "bcrypt";

const sellerSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },

    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
    },

    phone: {
      type: String,
      required: true,
      unique: true,
    },

    password: {
      type: String,
      required: true,
      select: false,
    },

    resetPasswordToken: {
      type: String,
    },

    resetPasswordExpires: {
      type: Date,
    },

    shopName: {
      type: String,
      required: true,
      trim: true,
    },

    category: {
      type: String,
      trim: true,
    },

    mainProducts: {
      type: String,
      trim: true,
    },

    description: {
      type: String,
      trim: true,
    },

    address: {
      type: String,
      trim: true,
    },
    locality: {
      type: String,
      trim: true,
    },
    pincode: {
      type: String,
      trim: true,
    },
    city: {
      type: String,
      trim: true,
    },
    state: {
      type: String,
      trim: true,
    },

    documents: {
      tradeLicense: { type: String, trim: true },
      gstCertificate: { type: String, trim: true },
      idProof: { type: String, trim: true }, // Retained for backwards compatibility
      aadharCardFront: { type: String, trim: true },
      aadharCardBack: { type: String, trim: true },
      panCard: { type: String, trim: true },
      businessRegistration: { type: String, trim: true },
      fssaiLicense: { type: String, trim: true },
      other: { type: String, trim: true },
    },

    documentStatuses: {
      type: Map,
      of: String,
      default: {},
    },

    documentExpiries: {
      type: Map,
      of: Date,
      default: {},
    },

    banners: [{
      type: String,
      trim: true,
    }],

    role: {
      type: String,
      default: "seller",
    },

    fcmTokens: [{
      type: String,
    }],
    
    fcmtoken: { type: String },
    fcmtokenMobile: { type: String },

    isVerified: {
      type: Boolean,
      default: false,
    },

    emailVerified: {
      type: Boolean,
      default: false,
    },

    phoneVerified: {
      type: Boolean,
      default: false,
    },

    applicationStatus: {
      type: String,
      enum: ["pending", "approved", "rejected", "bounced_back"],
      default: "pending",
    },

    reviewedAt: {
      type: Date,
    },

    reviewedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Admin",
    },

    rejectionReason: {
      type: String,
      trim: true,
    },

    adminRemark: {
      type: String,
      trim: true,
    },

    adminTerms: {
      type: String,
      trim: true,
    },

    isActive: {
      type: Boolean,
      default: false,
    },
    isPickupPointEligible: {
      type: Boolean,
      default: false,
    },
    location: {
      type: {
        type: String,
        enum: ["Point"],
        default: "Point",
      },
      coordinates: {
        type: [Number],
        default: [0, 0],
      },
    },
    serviceRadius: {
      type: Number,
      default: 5, // Default 5km
    },
    serviceCoverage: {
      type: [String],
      enum: ["hyperlocal", "pan_india", "zone_wise", "none", "self_delivery", "jalapino_rider"],
      default: ["hyperlocal"],
    },
    customZones: [
      {
        name: { type: String, trim: true },
        city: { type: String, trim: true },
        areas: [{ type: String, trim: true }],
      },
    ],
    // Event Seller Specific Fields
    isEventSeller: {
      type: Boolean,
      default: false
    },
    planMyEventEnabled: { type: Boolean, default: false },
    // Admin "Booking Access": online (customer app), offline (seller panel Offline Booking) or both.
    bookingMode: { type: String, enum: ['online', 'offline', 'both'], default: 'online' },
    // Admin: Udhar (credit) payment option - shown only in the seller's offline booking checkout.
    udharPaymentEnabled: { type: Boolean, default: false },
    // Admin: Mix payment (part cash + part online) - offline booking checkout, and online bookings only after COMPLETED.
    mixPaymentEnabled: { type: Boolean, default: false },
    // Admin: "To be Received Amount" (Send to Customer) in Reservations - online booking only.
    balanceRequestEnabled: { type: Boolean, default: false },
    // Admin: Credit Ledger (Udhar khata) - offline booking only; shown only to the sellers the admin turned it ON for.
    creditLedgerEnabled: { type: Boolean, default: false },
    // Admin: subscription plans (names) this seller can see and purchase in the seller panel.
    subscriptionPlans: [{ type: String, enum: ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'] }],
    // Seller GST number, entered by the seller in Profile.
    gstNumber: { type: String, trim: true, default: '' },
    retailEnabled: { type: Boolean, default: false },
    wholesaleEnabled: { type: Boolean, default: false },
    productsEnabled: { type: Boolean, default: true },
    ordersEnabled: { type: Boolean, default: true },
    stockEnabled: { type: Boolean, default: true },
    walletEnabled: { type: Boolean, default: true },
    analyticsEnabled: { type: Boolean, default: true },
    allowedEventCategories: [{ type: String }],
    allowedRetailCategories: [{ type: String }],
    allowedWholesaleCategories: [{ type: String }],
    // Contact Options
    primaryContactEnabled: { type: Boolean, default: false },
    coupleContactEnabled: { type: Boolean, default: false },
    corporateContactEnabled: { type: Boolean, default: false },
    noOfGuestsEnabled: { type: Boolean, default: false },
    // Date & Time Slot Settings
    standardDateEnabled: { type: Boolean, default: false },
    standardDateTimeSlotEnabled: { type: Boolean, default: false },
    advancedDateEnabled: { type: Boolean, default: false },
    advancedDateTimeSlotEnabled: { type: Boolean, default: false },
    multipleDateRemarksEnabled: { type: Boolean, default: false },
    // Location Options
    functionLocationEnabled: { type: Boolean, default: false },
    sellerLocationEnabled: { type: Boolean, default: false },
    // Customization
    eventDetailsEnabled: { type: Boolean, default: false },
    hasProductAccess: {
      type: Boolean,
      default: true
    },
    serviceCategories: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'EventCategory'
    }],
    maxEventsPerDay: {
      type: Number,
      default: 2
    },
    capacityEnabled: {
      type: Boolean,
      default: false
    },
    totalCapacity: {
      type: Number,
      default: 100
    },
    bookingType: {
      type: String,
      enum: ['one_time', 'multiple_time'],
      default: 'multiple_time'
    },
    minGuestCapacity: {
      type: Number,
      default: 1
    },
    maxGuestCapacity: {
      type: Number,
      default: 500
    },
    numberOfShops: {
      type: Number,
      default: 1
    },
    shopsAtLocation: [{
      uniqueCode: { type: String, trim: true, default: '' },
      shopNo: { type: String, trim: true, default: '' },
      minimum: { type: Number, default: 0 },
      maximum: { type: Number, default: 0 },
      capacityType: { type: String, default: 'SHOP CAPECITY' },
      totalCapacity: { type: Number, default: 0 },
      bookingType: { type: String, enum: ['SINGLE', 'MULTIPLE'], default: 'MULTIPLE' }
    }],
    businessTimings: {
      start: { type: String, default: "09:00" },
      end: { type: String, default: "22:00" }
    },
    isShopActive: {
      type: Boolean,
      default: true
    },
    shopTimingsEnabled: {
      type: Boolean,
      default: false
    },
    shopOpeningTime: {
      type: String,
      default: "09:00 AM"
    },
    shopClosingTime: {
      type: String,
      default: "09:00 PM"
    },
    addonDecorationEnabled: { type: Boolean, default: false },
    addonDecorationPrice: { type: Number, default: 0 },
    addonBridalEnabled: { type: Boolean, default: false },
    addonBridalPrice: { type: Number, default: 0 },
    addonCateringEnabled: { type: Boolean, default: false },
    addonCateringPrice: { type: Number, default: 0 },
    physicalPaymentEnabled: { type: Boolean, default: false },
    paymentQrCode: { type: String, trim: true },
    emergencyBookingAvailable: {
      type: Boolean,
      default: false
    },
    autoAcceptBookings: {
      type: Boolean,
      default: false
    },
    sellerStatus: {
      type: String,
      enum: ['active', 'inactive', 'on_leave'],
      default: 'active'
    },
    sellerVerificationStatus: {
      type: String,
      enum: ['pending', 'verified', 'rejected'],
      default: 'pending'
    },
    commissionRate: {
      type: Number,
      default: 10
    },
    // --- RELIABILITY ENGINE FIELDS ---
    totalRequests: {
      type: Number,
      default: 0
    },
    acceptedRequests: {
      type: Number,
      default: 0
    },
    rejectedRequests: {
      type: Number,
      default: 0
    },
    avgResponseTimeMins: {
      type: Number,
      default: 0
    },
    reliabilityScore: {
      type: Number,
      default: 100 // Out of 100
    },
    // ---------------------------------
    // Module Permissions
    retailEnabled: {
      type: Boolean,
      default: true
    },
    wholesaleEnabled: { type: Boolean, default: false },
    productsEnabled: { type: Boolean, default: true },
    stockEnabled: { type: Boolean, default: true },
    ordersEnabled: { type: Boolean, default: true },
    walletEnabled: { type: Boolean, default: true },
    analyticsEnabled: { type: Boolean, default: true },
    planMyEventEnabled: {
      type: Boolean,
      default: false
    },
    venueVisitsEnabled: {
      type: Boolean,
      default: true // Default true to match current behavior, but can be toggled off
    },
    eventDetailsEnabled: {
      type: Boolean,
      default: false
    },
    primaryContactEnabled: {
      type: Boolean,
      default: true
    },
    coupleContactEnabled: {
      type: Boolean,
      default: true
    },
    corporateContactEnabled: {
      type: Boolean,
      default: true
    },
    noOfGuestsEnabled: {
      type: Boolean,
      default: false
    },
    showStandardDateTime: {
      type: Boolean,
      default: false
    },
    showStandardDateTimeSlot: {
      type: Boolean,
      default: false
    },
    customTimeSlots: {
      type: [String],
      default: []
    },
    showAdvancedDateTime: {
      type: Boolean,
      default: false
    },
    showAdvancedDateTimeSlot: {
      type: Boolean,
      default: false
    },
    showMultipleDateTime: {
      type: Boolean,
      default: false
    },
    allowCustomProductEntry: {
      type: Boolean,
      default: false
    },
    liveKitchenEnabled: {
      type: Boolean,
      default: false
    },
    liveAddToCartEnabled: {
      type: Boolean,
      default: false
    },
    liveServicesEnabled: {
      type: Boolean,
      default: false
    },
    liveEnabled: {
      type: Boolean,
      default: false
    },
    videoUploadEnabled: {
      type: Boolean,
      default: false
    },
    activeVideoSubscription: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'SellerSubscription'
    },
    // Active (paid) video subscription — used by productVideoController & admin confirm.
    activeVideoSubscriptionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'SellerSubscription',
      default: null
    },
    usedVideoStorageMB: {
      type: Number,
      default: 0
    },
    // Razorpay payment ids already used for extra video storage (stops reuse of one payment).
    usedVideoStoragePaymentIds: {
      type: [String],
      default: []
    },
    customizationEngineEnabled: {
      type: Boolean,
      default: false
    },
    availableColors: {
      type: [String],
      default: []
    },
    advanceBookingEnabled: {
      type: Boolean,
      default: false
    },
    advanceBookingBufferEnabled: {
      type: Boolean,
      default: false
    },
    advanceBookingBuffer: {
      type: Number,
      default: 0
    },
    advanceBookingBufferUnit: {
      type: String,
      default: "days"
    },
    advanceBookingBufferTime: {
      type: String,
      default: "12"
    },
    advanceBookingBufferAfter: {
      type: Number,
      default: 0
    },
    addonDecorationEnabled: {
      type: Boolean,
      default: false
    },
    addonDecorationPrice: {
      type: Number,
      default: 0
    },
    addonBridalEnabled: {
      type: Boolean,
      default: false
    },
    addonBridalPrice: {
      type: Number,
      default: 0
    },
    addonCateringEnabled: {
      type: Boolean,
      default: false
    },
    addonCateringPrice: {
      type: Number,
      default: 0
    },
    physicalPaymentEnabled: {
      type: Boolean,
      default: false
    },
    // Physical Payment (seller's QR / UPI ID) in the seller panel Offline Booking (admin toggle).
    // physicalPaymentEnabled = user app (online).
    physicalPaymentOfflineEnabled: {
      type: Boolean,
      default: false
    },
    paymentQrCode: {
      type: String,
      default: ""
    },
    // Offline booking bill (PDF invoice): shop logo on top and the seller's signature at the bottom (uploaded from Profile).
    shopLogo: { type: String, default: "" },
    signatureImage: { type: String, default: "" },
    // Seller's notes (Profile), shown on the offline booking bill (PDF invoice).
    billNotes: { type: String, default: "", maxlength: 1000 },
    // Seller's UPI ID (e.g. shop@okaxis) for Physical / QR payment: on mobile the customer gets
    // a "Pay with UPI App" button that opens PhonePe / GPay / Paytm with the amount filled.
    paymentUpiId: {
      type: String,
      trim: true,
      default: ""
    },
    customerImageReviewEnabled: {
      type: Boolean,
      default: false
    },
    quoteReferencePhotoUpload: {
      type: Boolean,
      default: false
    },
    quoteThemeSelection: {
      type: Boolean,
      default: false
    },
    quoteColorCombination: {
      type: Boolean,
      default: false
    },
    quoteBudgetSelection: {
      type: Boolean,
      default: false
    },
    quoteCustomerNotes: {
      type: Boolean,
      default: false
    },
    quoteSellerQuotation: {
      type: Boolean,
      default: false
    },
    quoteQuoteRevision: {
      type: Boolean,
      default: false
    },
    acceptsCOD: {
      type: Boolean,
      default: true
    },
    acceptsRazorpay: {
      type: Boolean,
      default: true
    },
    // Razorpay in the seller panel Offline Booking (admin toggle). acceptsRazorpay = user app (online).
    // Not set yet = same as acceptsRazorpay (as before).
    razorpayOfflineEnabled: {
      type: Boolean
    },
    quoteCustomerApproval: {
      type: Boolean,
      default: false
    },
    quoteAdvancePayment: {
      type: Boolean,
      default: false
    },
    quoteFinalPayment: {
      type: Boolean,
      default: false
    },
    categoriesEnabled: {
      type: Boolean,
      default: true
    },
    bookingSlotsEnabled: {
      type: Boolean,
      default: false
    },
    productsEnabled: {
      type: Boolean,
      default: true
    },
    stockEnabled: {
      type: Boolean,
      default: true
    },
    ordersEnabled: {
      type: Boolean,
      default: true
    },
    walletEnabled: {
      type: Boolean,
      default: true
    },
    analyticsEnabled: {
      type: Boolean,
      default: true
    },
    wholesaleEnabled: {
      type: Boolean,
      default: false
    },
    allowedRetailCategories: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Category'
    }],
    allowedWholesaleCategories: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Category'
    }],
    allowedEventCategories: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Category'
    }],
    reviewCategoriesEnabled: [{
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Category'
    }],
    isShopActive: {
      type: Boolean,
      default: true
    },

    functionLocationEnabled: {
      type: Boolean,
      default: false
    },
    sellerLocationEnabled: {
      type: Boolean,
      default: false
    },
    shopTimingsEnabled: {
      type: Boolean,
      default: false
    },
    shopOpeningTime: {
      type: String,
      default: "10:30 AM"
    },
    shopClosingTime: {
      type: String,
      default: "10:40 PM"
    },
    advanceBookingBuffer: {
      type: Number,
      default: 0
    },
    advanceBookingBufferUnit: {
      type: String,
      enum: ['hours', 'days'],
      default: 'days'
    },
    advanceBookingBufferTime: {
      type: String,
      default: "12:00 PM"
    },
    advanceBookingBufferAfter: {
      type: Number,
      default: 0
    },
    demoTrialEnabled: {
      type: Boolean,
      default: false
    },
    shopHolidaysEnabled: {
      type: Boolean,
      default: false
    },
    // Admin toggle: when ON, this seller can write a shop description in their
    // profile, and it is shown to customers in Plan My Event.
    sellerDescriptionEnabled: {
      type: Boolean,
      default: false
    },
    // Admin toggle: when ON, customers of this seller can choose to get a
    // cancellation refund back to their original payment method (Razorpay)
    // instead of the wallet.
    accountRefundEnabled: {
      type: Boolean,
      default: false
    },
    shopClosedDates: [{
      type: String // YYYY-MM-DD format
    }],
    childTicketPolicyEnabled: {
      type: Boolean,
      default: false
    },
    childFreeAgeLimit: {
      type: Number,
      default: 5 // Children aged <= this number are FREE (no ticket required / 0 price)
    },
    childMaxAgeLimit: {
      type: Number,
      default: 12 // Upper age limit to be categorized as a Child
    },
    childTicketPrice: {
      type: Number,
      default: 0 // Optional custom price for children above free limit. If 0, venue default or free logic applies
    },
    ticketCancellationBufferEnabled: {
      type: Boolean,
      default: false
    },
    ticketCancellationBuffer: {
      type: Number,
      default: 1 // Number of days or hours before event customer can cancel
    },
    ticketCancellationBufferUnit: {
      type: String,
      enum: ['hours', 'days'],
      default: 'days'
    },
    demoTrialDays: {
      type: Number,
      default: 15
    },
    demoStartDate: {
      type: Date
    },
    cancellationPolicies: [{
      categoryId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Category'
      },
      rules: [{
        hoursBefore: { type: Number, required: true },
        refundPercentage: { type: Number, required: true }
      }]
    }],
    // Admin Review Remark (shown to seller after review)
    adminRemark: {
      type: String,
      trim: true,
      default: ''
    },
    // Admin Terms & Conditions (shown to seller)
    adminTerms: {
      type: String,
      trim: true,
      default: ''
    },
    termsAccepted: {
      type: Boolean,
      default: false
    },
    termsAcceptedAt: {
      type: Date
    },
    termsAcceptedVersionText: {
      type: String,
      trim: true,
      default: ''
    },
    advancePaymentPercentage: {
      type: Number,
      default: 0
    },
    ticketSystemEnabled: {
      type: Boolean,
      default: true
    },
    // ---------------------------------
    bankDetails: {
      bankName: { type: String, trim: true },
      accountNo: { type: String, trim: true },
      ifscCode: { type: String, trim: true }
    },
    
    otherDocumentExpiryDate: {
      type: Date,
    },
    lastExpiryNotificationSentAt: {
      type: Date,
    },

    fcmtoken: {
      type: String,
      trim: true,
      default: "",
    },
    fcmtokenMobile: {
      type: String,
      trim: true,
      default: "",
    },
    liveStreaming: {
      isLive: { type: Boolean, default: false },
      roomId: { type: String, default: null },
      title: { type: String, default: null },
      pinnedProduct: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null }
    },
    lastLogin: Date,
  },
  { timestamps: true },
);

sellerSchema.index({ location: "2dsphere" });
sellerSchema.index({ isActive: 1, isVerified: 1 });

// Hash password before saving
sellerSchema.pre("save", async function (next) {
  if (!this.isModified("password")) return next();
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

// Compare password
sellerSchema.methods.comparePassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

export default mongoose.model("Seller", sellerSchema);
