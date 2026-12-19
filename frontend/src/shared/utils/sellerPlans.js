// Seller subscription plans: fixed names and durations (same as backend/app/models/sellerPlan.js). Prices come from the DB.
export const SELLER_PLAN_NAMES = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond'];
export const SELLER_PLAN_DURATIONS = [['monthly', 'Monthly'], ['quarterly', 'Quarterly'], ['half_yearly', 'Half Yearly'], ['yearly', 'Yearly'], ['five_year', '5 Years']];
export const getPlanDurationLabel = (key) => SELLER_PLAN_DURATIONS.find(([k]) => k === key)?.[1] || key;
