import express from "express";
import { verifyToken, allowRoles } from "../middleware/authMiddleware.js";
import {
    createPlan,
    getPlans,
    updatePlan,
    deletePlan,
    getSubscriptions,
    confirmCODSubscription,
} from "../controller/admin/videoSubscriptionController.js";

import { getSellerPlans, saveSellerPlan, deleteSellerPlan } from "../controller/sellerPlanController.js";

const router = express.Router();

// All routes here should be protected by admin role
router.use(verifyToken, allowRoles("admin"));

router.post("/", createPlan);
router.get("/", getPlans);
router.get("/subscriptions", getSubscriptions);
router.patch("/subscriptions/:id/confirm-cod", confirmCODSubscription);
// Seller subscription plans (Settings > Subscriptions)
router.get("/seller-plans", getSellerPlans);
router.post("/seller-plans", saveSellerPlan);
router.put("/seller-plans/:id", saveSellerPlan);
router.delete("/seller-plans/:id", deleteSellerPlan);
router.put("/:id", updatePlan);
router.delete("/:id", deletePlan);

export default router;

