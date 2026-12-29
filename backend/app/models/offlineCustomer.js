import mongoose from "mongoose";

// Seller panel "Offline Booking": walk-in customers saved per seller, so the same
// customer can be picked again by mobile number next time.
const offlineCustomerSchema = new mongoose.Schema(
  {
    seller: { type: mongoose.Schema.Types.ObjectId, ref: "Seller", required: true, index: true },
    name: { type: String, trim: true, required: true },
    mobile: { type: String, trim: true, required: true },
    address: { type: String, trim: true, default: "" },
    // Udhar (Credit Ledger): credit limit the seller gives this customer (0 = not set).
    creditLimit: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true }
);

offlineCustomerSchema.index({ seller: 1, mobile: 1 }, { unique: true });

export default mongoose.models.OfflineCustomer || mongoose.model("OfflineCustomer", offlineCustomerSchema);
