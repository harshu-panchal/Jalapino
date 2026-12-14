import React from 'react';
import axiosInstance from '@core/api/axios';

// Add / Edit Product: "Customization Product" toggle.
// ON -> seller picks a customer's APPROVED Customization & Quotation request; the product
// is then shown ONLY to that customer (on this seller's Plan My Event page) and is booked
// with the normal booking flow. OFF -> normal product.
const rs = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

const CustomizationProductToggle = ({ value = '', onChange, disabled = false }) => {
    const [requests, setRequests] = React.useState([]);
    const [loading, setLoading] = React.useState(true);
    const [isOn, setIsOn] = React.useState(Boolean(value));

    React.useEffect(() => { if (value) setIsOn(true); }, [value]);

    React.useEffect(() => {
        let alive = true;
        axiosInstance.get('/customizations/seller/list')
            .then((res) => {
                const list = res.data?.results || res.data?.result || [];
                if (alive) setRequests(Array.isArray(list) ? list : []);
            })
            .catch(() => { if (alive) setRequests([]); })
            .finally(() => { if (alive) setLoading(false); });
        return () => { alive = false; };
    }, []);

    // Approved quotations (and the one already linked to this product, when editing).
    const options = requests.filter((r) => ['APPROVED', 'CONFIRMED'].includes(r.status) || String(r._id) === String(value));

    // Shown ONLY to a seller who has a customer's approved request (or a product already linked).
    if (loading || (options.length === 0 && !value)) return null;

    const toggle = () => {
        if (disabled) return;
        const next = !isOn;
        setIsOn(next);
        if (!next) onChange('');
    };

    return (
        <div className="rounded-2xl border border-purple-100 bg-purple-50/40 p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
                <div>
                    <p className="text-xs font-black uppercase tracking-widest text-purple-800">Customization Product</p>
                    <p className="text-[11px] text-slate-500">For one customer's approved quotation. Only that customer will see this product.</p>
                </div>
                <button
                    type="button"
                    onClick={toggle}
                    disabled={disabled}
                    aria-pressed={isOn}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50 ${isOn ? 'bg-purple-600' : 'bg-slate-300'}`}
                >
                    <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${isOn ? 'left-[22px]' : 'left-0.5'}`} />
                </button>
            </div>
            {isOn && (
                loading ? (
                    <p className="text-xs text-slate-500">Loading approved customization requests…</p>
                ) : options.length === 0 ? (
                    <p className="text-xs font-semibold text-amber-700">No approved customization request yet. Send a quotation in Customizations; once the customer approves it, choose it here.</p>
                ) : (
                    <select
                        value={value}
                        onChange={(e) => onChange(e.target.value)}
                        disabled={disabled}
                        className="w-full rounded-lg border border-purple-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700 outline-none focus:border-purple-500"
                    >
                        <option value="">Select the customer's approved request</option>
                        {options.map((r) => (
                            <option key={r._id} value={r._id}>
                                #{r.requestId} · {r.customer?.name || 'Customer'}{r.quotation?.amount ? ` · Quotation ${rs(r.quotation.amount)}` : ''}
                            </option>
                        ))}
                    </select>
                )
            )}
        </div>
    );
};

export default CustomizationProductToggle;
