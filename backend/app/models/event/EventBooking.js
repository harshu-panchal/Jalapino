import mongoose from 'mongoose';

const preferenceValueSchema = new mongoose.Schema({
    fieldName: { type: String, required: true },
    value: { type: mongoose.Schema.Types.Mixed }, // String, Number, Array of strings
    fileUrls: [{ type: String }] // For uploaded images/files
});

const eventServiceAssignmentSchema = new mongoose.Schema({
    seller: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Seller'
    },
    category: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'EventCategory'
    },
    amount: {
        type: Number
    },
    status: {
        type: String,
        enum: ['PENDING_APPROVAL', 'ACCEPTED', 'REJECTED', 'CLARIFICATION_REQUESTED', 'COMPLETED'],
        default: 'PENDING_APPROVAL'
    },
    rating: { type: Number, min: 1, max: 5 },
    review: { type: String, trim: true },
    preferences: [preferenceValueSchema],
    specialInstructions: { type: String },
    sellerNotes: { type: String },
    quotePermissions: {
        sellerQuotation: { type: Boolean, default: false },
        revision: { type: Boolean, default: false },
        customerApproval: { type: Boolean, default: false }
    },
    quotation: {
        amount: { type: Number },
        note: { type: String, trim: true },
        status: { type: String, enum: ['NOT_SENT', 'PENDING_CUSTOMER', 'REVISION_REQUESTED', 'APPROVED'], default: 'NOT_SENT' },
        revisionNote: { type: String, trim: true },
        sentAt: { type: Date },
        approvedAt: { type: Date },
        revisionRequestedAt: { type: Date }
    }
});

const eventBookingSchema = new mongoose.Schema({
    bookingId: {
        type: String,
        required: true,
        unique: true
    },
    customer: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    eventType: { type: String, required: true },
    guestCount: { type: Number, required: true },
    budget: { type: Number },
    eventDate: { type: Date },
    eventTime: { type: String },
    remarks: { type: String },
    multipleEvents: [{
        id: String,
        typeId: String,
        typeName: String,
        date: String,
        time: String,
        remarks: String
    }],
    eventInfo: { type: mongoose.Schema.Types.Mixed },
    selectedProducts: [{
        productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
        productName: String,
        quantity: Number,
        price: Number,
        unitPrice: Number,
        // GST snapshot at booking time (product HSN). gstAmount > 0 only when gstType is "exclusive" (added on top).
        gstType: { type: String, default: 'inclusive' },
        gstPercentage: { type: Number, default: 0 },
        gstAmount: { type: Number, default: 0 },
        selectedColors: [String],
        selectedVariant: { type: mongoose.Schema.Types.Mixed },
        uniqueCode: { type: String, trim: true, default: '' },
        shopNo: { type: String, trim: true, default: '' },
        // Snapshot of the seller's cancellation & refund policy at booking time,
        // so later edits by the seller don't change what the customer agreed to.
        cancellationPolicy: { type: String, trim: true, default: '' },
        // Snapshot of the product's refund slabs at booking time.
        cancellationRules: [{
            _id: false,
            hoursBefore: Number,
            refundPercent: Number
        }],
        selectedAddOns: [{
            name: String,
            price: Number,
            isFixed: Boolean
        }]
    }],
    selectedShop: {
        uniqueCode: { type: String, trim: true, default: '' },
        shopNo: { type: String, trim: true, default: '' },
        bookingType: { type: String, trim: true, default: '' },
        capacityType: { type: String, trim: true, default: '' },
        minimum: { type: Number, default: 0 },
        maximum: { type: Number, default: 0 },
        totalCapacity: { type: Number, default: 0 }
    },
    advancePaymentAmount: { type: Number },
    advancePaymentPercentage: { type: Number },
    location: {
        address: String,
        coordinates: {
            lat: Number,
            lng: Number
        }
    },
    services: [eventServiceAssignmentSchema],
    totalAmount: { type: Number, required: true },
    paymentStatus: {
        type: String,
        enum: ['PENDING', 'ADVANCE_PAID', 'PAID', 'FAILED', 'REFUNDED'],
        default: 'PENDING'
    },
    paymentMode: {
        type: String,
        // PHYSICAL = customer paid the seller's QR (UTR below); seller verifies it.
        enum: ['ONLINE', 'COD', 'PHYSICAL']
    },
    physicalPaymentRef: { type: String, trim: true },
    // ONLINE = customer booked in the app (all old bookings); OFFLINE = seller panel "Offline Booking".
    bookingSource: { type: String, enum: ['ONLINE', 'OFFLINE'], default: 'ONLINE', index: true },
    // Offline booking only: the bill as the seller made it (charges, discount, TCS, round off, notes, payment split).
    offlineBill: { type: mongoose.Schema.Types.Mixed },
    // Offline booking only: the seller clicked "Udhar" on this bill -> it is shown in the Credit Ledger.
    inUdharLedger: { type: Boolean, default: false },
    overallStatus: {
        type: String,
        enum: ['PENDING', 'PAYMENT_PENDING', 'CONFIRMED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'],
        default: 'PENDING'
    },
    completedAt: { type: Date },
    // Money actually received: Razorpay-verified online payments + COD cash
    // confirmed by the seller.
    amountPaid: { type: Number, default: 0 },
    // Part of amountPaid that the seller collected in cash (COD).
    codAmountCollected: { type: Number, default: 0 },
    razorpayPayments: [{
        _id: false,
        paymentId: { type: String, trim: true },
        orderId: { type: String, trim: true },
        amount: Number,
        paidAt: Date
    }],
    // Online booking: each Cash (COD) / QR amount the seller saved as received (payment history on the bill).
    cashPayments: [{
        _id: false,
        mode: { type: String, trim: true }, // 'Cash' | 'UPI' (QR / Physical Payment)
        amount: Number,
        at: Date
    }],
    // Online booking: amount the seller asked the customer to pay now (Reservations popup).
    // The customer pays it online from My Orders; cleared after an online payment.
    balanceRequest: {
        amount: { type: Number },
        requestedAt: { type: Date },
        // Customer chose Cash (COD) / QR (PHYSICAL) for it, or the cash part of a Mix payment:
        // cashAmount waits for the seller to save it as received (utr = QR transaction id).
        mode: { type: String },
        cashAmount: { type: Number },
        utr: { type: String }
    },
    // Event date/time at the time of first payment. Refund slabs are counted
    // from this, so moving the date later can't be used to get a bigger refund.
    refundBaseEventDate: { type: Date },
    refundBaseEventTime: { type: String },
    // While the customer is on the payment screen the slot is held for them
    // (BookMyShow-style), so nobody else can pay for it until this time.
    paymentHoldUntil: { type: Date },
    // Filled when the customer cancels: refund worked out from the product
    // refund slabs (RedBus-style) and credited to the customer's wallet.
    cancellationRefund: {
        cancelledAt: { type: Date },
        hoursBeforeEvent: { type: Number },
        paidAmount: { type: Number, default: 0 },
        refundAmount: { type: Number, default: 0 },
        // PENDING_REVIEW: old bookings whose payment was never verified with Razorpay.
        refundStatus: { type: String, enum: ['NONE', 'CREDITED_TO_WALLET', 'PENDING_REVIEW', 'PROCESSING', 'REFUNDED_TO_ACCOUNT', 'ACCOUNT_AND_WALLET'], default: 'NONE' },
        // WALLET (default) or ACCOUNT (back to the original online payment via Razorpay).
        refundMethod: { type: String, enum: ['WALLET', 'ACCOUNT'], default: 'WALLET' },
        walletRefundAmount: { type: Number, default: 0 },
        accountRefundAmount: { type: Number, default: 0 },
        razorpayRefunds: [{
            _id: false,
            paymentId: String,
            refundId: String,
            amount: Number,
            status: String
        }],
        // COD refund recovery from the seller (who holds the cash):
        // taken from seller earnings, and any shortfall recorded as seller due.
        codRefundFromSellerEarnings: { type: Number, default: 0 },
        codRefundSellerDue: { type: Number, default: 0 },
        lines: [{
            _id: false,
            productName: String,
            refundPercent: Number,
            refundAmount: Number,
            hasRules: Boolean
        }]
    },
    reviewNotificationSent: { type: Boolean, default: false },
    reviewNotificationSentAt: { type: Date },
    sellerRating: { type: Number, min: 1, max: 5 },
    sellerReview: { type: String, trim: true },
    sellerReviewedAt: { type: Date },
    customerRatingBySeller: { type: Number, min: 1, max: 5 },
    customerReviewBySeller: { type: String, trim: true },
    customerReviewedAt: { type: Date }
}, {
    timestamps: true
});

const EventBooking = mongoose.model('EventBooking', eventBookingSchema);
export default EventBooking;
