import mongoose from "mongoose";
import { SELLER_PLAN_NAMES, SELLER_PLAN_DURATIONS } from "./sellerPlan.js";

// A plan bought by a seller. Name, duration and price are kept here, so a later edit / delete of the plan by the admin does not change it.
const sellerPlanPurchaseSchema = new mongoose.Schema(
    {
        sellerId: { type: mongoose.Schema.Types.ObjectId, ref: "Seller", required: true },
        name: { type: String, enum: SELLER_PLAN_NAMES, required: true },
        duration: { type: String, enum: Object.keys(SELLER_PLAN_DURATIONS), required: true },
        price: { type: Number, required: true },
        razorpayOrderId: { type: String, required: true, unique: true },
        razorpayPaymentId: { type: String },
        // pending = Razorpay order made, not paid yet.
        status: { type: String, enum: ["pending", "paid"], default: "pending" },
        startDate: { type: Date },
        expiryDate: { type: Date },
    },
    { timestamps: true }
);

sellerPlanPurchaseSchema.index({ sellerId: 1, status: 1 });

export default mongoose.model("SellerPlanPurchase", sellerPlanPurchaseSchema);
