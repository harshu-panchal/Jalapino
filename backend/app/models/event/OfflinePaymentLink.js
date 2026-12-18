import mongoose from 'mongoose';

// Offline booking payment link: the bill is kept with the link, so the Razorpay webhook
// can save the booking when the customer pays and the seller's page is closed.
const offlinePaymentLinkSchema = new mongoose.Schema({
    linkId: { type: String, required: true, unique: true, trim: true },
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'Seller', required: true },
    amount: { type: Number, required: true },
    bookingBody: { type: String, required: true }, // same data the checkout page sends to save the booking (JSON)
    claimedAt: { type: Date, default: null }, // being saved now (page or webhook), so only one booking is made
    booking: { type: mongoose.Schema.Types.ObjectId, ref: 'EventBooking', default: null },
    bookingId: { type: String, default: '' },
    paymentId: { type: String, default: '' }, // paid (set by the webhook), also when the booking could not be saved
    lastError: { type: String, default: '' },
}, { timestamps: true });

export default mongoose.model('OfflinePaymentLink', offlinePaymentLinkSchema);
