import mongoose from "mongoose";

// Seller subscription plans (admin Settings > Subscriptions): fixed names and durations, price set by the admin.
export const SELLER_PLAN_NAMES = ["Bronze", "Silver", "Gold", "Platinum", "Diamond"];
// duration key -> months
export const SELLER_PLAN_DURATIONS = { monthly: 1, quarterly: 3, half_yearly: 6, yearly: 12, five_year: 60 };

const sellerPlanSchema = new mongoose.Schema(
    {
        name: { type: String, enum: SELLER_PLAN_NAMES, required: true },
        duration: { type: String, enum: Object.keys(SELLER_PLAN_DURATIONS), required: true },
        price: { type: Number, required: true, min: 1 },
    },
    { timestamps: true }
);

// One price for a plan + duration.
sellerPlanSchema.index({ name: 1, duration: 1 }, { unique: true });

export default mongoose.model("SellerPlan", sellerPlanSchema);
