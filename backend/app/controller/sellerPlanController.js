import mongoose from "mongoose";
import Seller from "../models/seller.js";
import SellerPlan, { SELLER_PLAN_NAMES, SELLER_PLAN_DURATIONS } from "../models/sellerPlan.js";
import SellerPlanPurchase from "../models/sellerPlanPurchase.js";
import { getRazorpay, verifyRazorpayPayment } from "./productVideoController.js";
import handleResponse from "../utils/helper.js";

const DURATION_KEYS = Object.keys(SELLER_PLAN_DURATIONS);
const sortPlans = (plans) => plans.sort((a, b) => (SELLER_PLAN_NAMES.indexOf(a.name) - SELLER_PLAN_NAMES.indexOf(b.name))
    || (DURATION_KEYS.indexOf(a.duration) - DURATION_KEYS.indexOf(b.duration)));

// ─── ADMIN (Settings > Subscriptions) ─────────────────────────────────────────
const readPlanBody = (body) => {
    const name = String(body?.name || "");
    const duration = String(body?.duration || "");
    const price = Math.round(Number(body?.price) * 100) / 100;
    if (!SELLER_PLAN_NAMES.includes(name)) return { error: "Please select a plan name" };
    if (!DURATION_KEYS.includes(duration)) return { error: "Please select a duration" };
    if (!Number.isFinite(price) || price < 1) return { error: "Please enter a valid plan price" };
    return { name, duration, price };
};

export const getSellerPlans = async (req, res) => {
    try {
        return handleResponse(res, 200, "Plans fetched", { plans: sortPlans(await SellerPlan.find().lean()) });
    } catch (error) {
        console.error("Get seller plans error:", error);
        return handleResponse(res, 500, "Failed to fetch plans");
    }
};

// POST = add, PUT /:id = edit
export const saveSellerPlan = async (req, res) => {
    try {
        const { error, ...data } = readPlanBody(req.body);
        if (error) return handleResponse(res, 400, error);
        const { id } = req.params;
        if (id && !mongoose.Types.ObjectId.isValid(id)) return handleResponse(res, 404, "Plan not found");
        const same = await SellerPlan.findOne({ name: data.name, duration: data.duration }).lean();
        if (same && String(same._id) !== String(id || "")) return handleResponse(res, 409, "This plan and duration is already added. Please edit it.");
        const plan = id
            ? await SellerPlan.findByIdAndUpdate(id, data, { new: true, runValidators: true })
            : await SellerPlan.create(data);
        if (!plan) return handleResponse(res, 404, "Plan not found");
        return handleResponse(res, id ? 200 : 201, id ? "Plan updated" : "Plan added", plan);
    } catch (error) {
        if (error?.code === 11000) return handleResponse(res, 409, "This plan and duration is already added. Please edit it.");
        console.error("Save seller plan error:", error);
        return handleResponse(res, 500, "Failed to save the plan");
    }
};

export const deleteSellerPlan = async (req, res) => {
    try {
        const plan = mongoose.Types.ObjectId.isValid(req.params.id) ? await SellerPlan.findByIdAndDelete(req.params.id) : null;
        if (!plan) return handleResponse(res, 404, "Plan not found");
        return handleResponse(res, 200, "Plan deleted");
    } catch (error) {
        console.error("Delete seller plan error:", error);
        return handleResponse(res, 500, "Failed to delete the plan");
    }
};

// ─── SELLER ───────────────────────────────────────────────────────────────────
const addMonths = (date, months) => {
    const d = new Date(date);
    const day = d.getDate();
    d.setMonth(d.getMonth() + months);
    if (d.getDate() !== day) d.setDate(0); // 31 Jan + 1 month = last day of Feb
    return d;
};

// Payment checked -> the plan starts now; if the same plan is still running it starts after that, so no days are lost.
const activatePurchase = async (purchase, paymentId) => {
    const now = new Date();
    const running = await SellerPlanPurchase.findOne({ sellerId: purchase.sellerId, name: purchase.name, status: "paid", expiryDate: { $gt: now } })
        .sort({ expiryDate: -1 }).lean();
    const startDate = running ? running.expiryDate : now;
    const saved = await SellerPlanPurchase.findOneAndUpdate(
        { _id: purchase._id, status: "pending" },
        { $set: { status: "paid", razorpayPaymentId: paymentId, startDate, expiryDate: addMonths(startDate, SELLER_PLAN_DURATIONS[purchase.duration]) } },
        { new: true }
    ).lean();
    return saved || SellerPlanPurchase.findById(purchase._id).lean(); // already activated by another request
};

// Paid on Razorpay but the page was closed / network lost before it was saved: checked again when the seller opens the page.
const syncPendingPurchases = async (sellerId) => {
    const pending = await SellerPlanPurchase.find({ sellerId, status: "pending", createdAt: { $gt: new Date(Date.now() - 3 * 24 * 60 * 60 * 1000) } })
        .sort({ createdAt: -1 }).limit(3).lean();
    for (const purchase of pending) {
        try {
            const payments = await getRazorpay().orders.fetchPayments(purchase.razorpayOrderId);
            const paid = (payments?.items || []).find(p => p.status === "captured" && Number(p.amount) >= Math.round(purchase.price * 100));
            if (paid) await activatePurchase(purchase, paid.id);
        } catch (error) {
            console.error("Seller plan payment check error:", error?.error?.description || error?.message);
        }
    }
};

// GET /seller/subscription-plans - plans the admin turned ON for this seller + what the seller has purchased
export const getMySellerPlans = async (req, res) => {
    try {
        const sellerId = req.user.id;
        await syncPendingPurchases(sellerId);
        const seller = await Seller.findById(sellerId).select("subscriptionPlans").lean();
        const [plans, purchases] = await Promise.all([
            SellerPlan.find({ name: { $in: seller?.subscriptionPlans || [] } }).lean(),
            SellerPlanPurchase.find({ sellerId, status: "paid" }).sort({ expiryDate: -1 }).lean(),
        ]);
        return handleResponse(res, 200, "Plans fetched", { plans: sortPlans(plans), purchases });
    } catch (error) {
        console.error("Get my seller plans error:", error);
        return handleResponse(res, 500, "Failed to fetch plans");
    }
};

// POST /seller/subscription-plans/order { planId }
export const createSellerPlanOrder = async (req, res) => {
    try {
        const sellerId = req.user.id;
        const { planId } = req.body || {};
        const [seller, plan] = await Promise.all([
            Seller.findById(sellerId).select("subscriptionPlans").lean(),
            mongoose.Types.ObjectId.isValid(planId) ? SellerPlan.findById(planId).lean() : null,
        ]);
        if (!plan || !(seller?.subscriptionPlans || []).includes(plan.name)) return handleResponse(res, 404, "This plan is not available for you");
        if (await SellerPlanPurchase.exists({ sellerId, name: plan.name, duration: plan.duration, status: "paid", expiryDate: { $gt: new Date() } })) {
            return handleResponse(res, 400, "This plan is already active");
        }
        const order = await getRazorpay().orders.create({
            amount: Math.round(plan.price * 100),
            currency: "INR",
            receipt: `splan_${String(sellerId).slice(-6)}_${Date.now()}`,
            notes: { sellerPlanSellerId: String(sellerId), plan: plan.name, duration: plan.duration },
        });
        await SellerPlanPurchase.create({ sellerId, name: plan.name, duration: plan.duration, price: plan.price, razorpayOrderId: order.id });
        return handleResponse(res, 200, "Order created", { id: order.id, amount: order.amount, currency: order.currency });
    } catch (error) {
        console.error("Create seller plan order error:", error?.error || error);
        return handleResponse(res, 500, "Could not start the payment. Please try again.");
    }
};

// POST /seller/subscription-plans/verify { razorpay_order_id, razorpay_payment_id, razorpay_signature }
export const verifySellerPlanPayment = async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
        const purchase = await SellerPlanPurchase.findOne({ razorpayOrderId: String(razorpay_order_id || ""), sellerId: req.user.id }).lean();
        if (!purchase) return handleResponse(res, 404, "Payment order not found");
        if (purchase.status === "paid") return handleResponse(res, 200, "Plan activated", purchase);
        const payError = await verifyRazorpayPayment({ razorpay_order_id, razorpay_payment_id, razorpay_signature, expectedAmountPaise: Math.round(purchase.price * 100) });
        if (payError) return handleResponse(res, 400, payError);
        return handleResponse(res, 200, "Plan activated", await activatePurchase(purchase, razorpay_payment_id));
    } catch (error) {
        console.error("Verify seller plan payment error:", error?.error || error);
        return handleResponse(res, 500, "Payment is being checked. Please refresh this page in a minute.");
    }
};
