import React, { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { CreditCard } from 'lucide-react';
import { sellerApi } from '../services/sellerApi';
import { useAuth } from '@core/context/AuthContext';
import { useSettings } from '@core/context/SettingsContext';
import { SELLER_PLAN_NAMES, getPlanDurationLabel } from '@/shared/utils/sellerPlans';

const money = (v) => `₹${(Number(v) || 0).toLocaleString('en-IN')}`;
const formatDate = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');

// Subscription plans the admin turned ON for this seller (DB). Purchase only with Razorpay; purchased plans are shown below.
const SubscriptionPlans = () => {
    const { user } = useAuth();
    const { settings } = useSettings();
    const [plans, setPlans] = useState([]);
    const [purchases, setPurchases] = useState([]);
    const [loading, setLoading] = useState(true);
    const [payingId, setPayingId] = useState(null);

    const fetchPlans = async () => {
        try {
            const res = await sellerApi.getSubscriptionPlans();
            setPlans(res.data?.result?.plans || []);
            setPurchases(res.data?.result?.purchases || []);
        } catch (error) {
            toast.error(error.response?.data?.message || 'Failed to load subscription plans');
        } finally {
            setLoading(false);
        }
    };
    useEffect(() => { fetchPlans(); }, []);

    const now = Date.now();
    const isRunning = (p) => new Date(p.expiryDate).getTime() > now;
    const isActivePlan = (plan) => purchases.some(p => p.name === plan.name && p.duration === plan.duration && isRunning(p));

    const handlePurchase = async (plan) => {
        if (payingId) return;
        if (!window.Razorpay) { toast.error('Online payment is not available right now. Please try again later.'); return; }
        setPayingId(plan._id);
        try {
            const res = await sellerApi.createSubscriptionPlanOrder({ planId: plan._id });
            const order = res.data?.result;
            if (!order?.id) throw new Error('Could not start the payment');
            const rzp = new window.Razorpay({
                key: import.meta.env.VITE_RAZORPAY_KEY_ID || "rzp_test_S3IcSS1NbymL6D",
                amount: order.amount,
                currency: order.currency,
                order_id: order.id,
                name: settings?.appName || 'Jalpaino',
                description: `${plan.name} - ${getPlanDurationLabel(plan.duration)}`,
                prefill: { name: user?.name || '', email: user?.email || '', contact: user?.phone || '' },
                theme: { color: '#4338ca' },
                handler: async (response) => {
                    try {
                        await sellerApi.verifySubscriptionPlanPayment({
                            razorpay_order_id: response.razorpay_order_id,
                            razorpay_payment_id: response.razorpay_payment_id,
                            razorpay_signature: response.razorpay_signature,
                        });
                        toast.success('Payment successful! Plan activated.');
                    } catch (error) {
                        toast.error(error.response?.data?.message || 'Payment is being checked. Please refresh this page in a minute.');
                    } finally {
                        setPayingId(null);
                        fetchPlans();
                    }
                },
                modal: { ondismiss: () => { setPayingId(null); toast.info('Payment cancelled. Plan not activated.'); } },
            });
            rzp.on('payment.failed', (r) => toast.error(r?.error?.description || 'Payment failed. Plan not activated.'));
            rzp.open();
        } catch (error) {
            setPayingId(null);
            toast.error(error.response?.data?.message || error.message || 'Could not start the payment');
        }
    };

    if (loading) return <div className="p-8 text-slate-500">Loading subscription plans...</div>;

    const planNames = SELLER_PLAN_NAMES.filter(name => plans.some(p => p.name === name));

    return (
        <div className="p-4 md:p-8 max-w-6xl mx-auto space-y-8">
            <h1 className="text-xl md:text-2xl font-bold text-slate-800 flex items-center gap-2"><CreditCard className="text-brand-600 shrink-0" /> Subscription Plans</h1>

            {planNames.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 md:gap-6">
                    {planNames.map(name => (
                        <div key={name} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 md:p-5">
                            <h2 className="text-lg font-black text-slate-800 border-b border-slate-100 pb-3">{name}</h2>
                            {plans.filter(p => p.name === name).map(plan => (
                                <div key={plan._id} className="flex items-center justify-between gap-3 border-b border-slate-100 py-3 last:border-b-0 last:pb-0">
                                    <div className="min-w-0">
                                        <p className="text-xs font-semibold text-slate-500">{getPlanDurationLabel(plan.duration)}</p>
                                        <p className="text-lg font-black text-slate-900 break-words">{money(plan.price)}</p>
                                    </div>
                                    <button type="button" onClick={() => handlePurchase(plan)} disabled={Boolean(payingId) || isActivePlan(plan)} className={`shrink-0 rounded-xl px-4 py-2.5 text-sm font-bold ${isActivePlan(plan) ? 'bg-emerald-100 text-emerald-700' : 'bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-60'}`}>
                                        {isActivePlan(plan) ? 'Active' : payingId === plan._id ? 'Please wait…' : 'Purchase'}
                                    </button>
                                </div>
                            ))}
                        </div>
                    ))}
                </div>
            ) : (
                <p className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm font-semibold text-slate-500">No subscription plans available.</p>
            )}

            {purchases.length > 0 && (
                <div className="space-y-3">
                    <h2 className="text-base font-bold text-slate-800">Purchased Plans</h2>
                    {purchases.map(p => (
                        <div key={p._id} className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:flex-row sm:items-center sm:justify-between">
                            <div className="min-w-0">
                                <p className="font-bold text-slate-800">{p.name} <span className="font-semibold text-slate-500">({getPlanDurationLabel(p.duration)})</span></p>
                                <p className="text-xs text-slate-500">Valid: {formatDate(p.startDate)} - {formatDate(p.expiryDate)}</p>
                                <p className="text-[11px] text-slate-400 break-all">Razorpay Ref: {p.razorpayPaymentId}</p>
                            </div>
                            <div className="flex shrink-0 items-center justify-between gap-3">
                                <span className="font-black text-slate-900">{money(p.price)}</span>
                                <span className={`rounded-full px-3 py-1 text-xs font-bold ${isRunning(p) ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{!isRunning(p) ? 'Expired' : new Date(p.startDate).getTime() > now ? 'Upcoming' : 'Active'}</span>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

export default SubscriptionPlans;
