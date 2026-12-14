import React from 'react';
import { toast } from 'sonner';
import { getColorName } from '@/shared/utils/colorName';
import axiosInstance from '@core/api/axios';
import { resolveImageUrl } from '@/core/utils/imageUtils';
import { getStoredAuthToken } from '@core/utils/authStorage';
import { onNotificationNew } from '@core/services/orderSocket';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@core/context/AuthContext';
import { useSettings } from '@core/context/SettingsContext';

// Seller: Customization & Quotation requests (separate from event bookings).
// Send the final quotation -> customer approves -> customer pays like a booking
// (advance / full online, or COD; the seller saves the cash here).
const STATUS = {
    REQUESTED: ['New Request', 'bg-amber-100 text-amber-800 border-amber-200'],
    QUOTED: ['Quotation Sent', 'bg-indigo-100 text-indigo-800 border-indigo-200'],
    REVISION_REQUESTED: ['Revision Requested', 'bg-amber-100 text-amber-800 border-amber-200'],
    APPROVED: ['Approved', 'bg-purple-100 text-purple-800 border-purple-200'],
    CONFIRMED: ['Confirmed', 'bg-emerald-100 text-emerald-800 border-emerald-200'],
    COMPLETED: ['Completed', 'bg-blue-100 text-blue-800 border-blue-200'],
    REJECTED: ['Rejected', 'bg-rose-100 text-rose-800 border-rose-200'],
    CANCELLED: ['Cancelled', 'bg-slate-100 text-slate-600 border-slate-200'],
};
const rs = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
// When the booked slot starts (date + start of "10:30 AM - 4:00 PM" / "16:30"), India time.
const slotStartOf = (r) => {
    if (!r?.eventDate) return null;
    const dateStr = new Date(r.eventDate).toISOString().slice(0, 10);
    const first = String(r.eventTime || '').split('-')[0].trim();
    const m = first.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
    let h = 0; let min = 0;
    if (m) {
        h = parseInt(m[1], 10); min = parseInt(m[2] || '0', 10);
        const ap = (m[3] || '').toUpperCase();
        if (ap === 'PM' && h < 12) h += 12;
        if (ap === 'AM' && h === 12) h = 0;
    }
    const d = new Date(`${dateStr}T${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:00+05:30`);
    return Number.isNaN(d.getTime()) ? null : d;
};

const SellerCustomizations = () => {
    const navigate = useNavigate();
    const { user } = useAuth();
    const { settings } = useSettings();
    const focusId = new URLSearchParams(window.location.search).get('id');
    const [items, setItems] = React.useState([]);
    const [loading, setLoading] = React.useState(true);
    const [busyId, setBusyId] = React.useState(null);
    const [quoteForm, setQuoteForm] = React.useState({});

    const load = React.useCallback(async () => {
        try {
            const res = await axiosInstance.get('/customizations/seller/list');
            // Backend sends lists as "results" (single items as "result").
            const list = res.data?.results || res.data?.result;
            setItems(Array.isArray(list) ? list : []);
        } catch (e) {
            toast.error('Could not load customization requests');
        } finally { setLoading(false); }
    }, []);
    React.useEffect(() => { load(); }, [load]);
    // Live: new request / customer approved / paid -> reload from DB.
    React.useEffect(() => {
        const getToken = () => getStoredAuthToken('auth_seller');
        if (!getToken()) return undefined;
        const off = onNotificationNew(getToken, (payload) => {
            if (String(payload?.eventType || '').startsWith('EVENT_CUSTOMIZATION')) load();
        });
        return () => { if (typeof off === 'function') off(); };
    }, [load]);

    const replace = (updated) => {
        if (!updated?._id) return;
        setItems(prev => prev.map(r => String(r._id) === String(updated._id) ? { ...r, ...updated, customer: r.customer, seller: r.seller } : r));
    };

    const run = async (r, fn, okMsg) => {
        setBusyId(r._id);
        try {
            const res = await fn();
            replace(res.data?.result);
            toast.success(okMsg);
        } catch (e) {
            toast.error(e?.response?.data?.message || 'Action failed');
        } finally { setBusyId(null); }
    };

    const sendQuote = (r) => {
        const f = quoteForm[r._id] || {};
        if (!(Number(f.amount) > 0)) { toast.error('Enter the quotation amount'); return; }
        run(r, () => axiosInstance.put(`/customizations/seller/${r._id}/quotation`, { amount: Number(f.amount), note: f.note || '' }), 'Quotation sent to the customer');
    };
    const reject = (r) => {
        const note = window.prompt('Reason for rejecting (optional):');
        if (note === null) return;
        run(r, () => axiosInstance.put(`/customizations/seller/${r._id}/reject`, { note }), 'Request rejected');
    };
    const saveCash = (r, part) => run(r, () => axiosInstance.put(`/customizations/seller/${r._id}/cod-paid`, part ? { part } : {}), 'Cash payment saved');
    const markCompleted = (r) => run(r, () => axiosInstance.put(`/customizations/seller/${r._id}/complete`), 'Marked as completed');

    // Quotation PDF (download / print) for one customization request, from the same DB data shown on the card.
    const handleQuotation = async (r, mode = 'download') => {
        try {
            const { jsPDF } = await import('jspdf');
            const doc = new jsPDF('p', 'mm', 'a4');
            const W = doc.internal.pageSize.getWidth();
            const H = doc.internal.pageSize.getHeight();
            const M = 14;
            let y = 16;
            const money = (v) => `Rs. ${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
            const ensure = (h) => { if (y + h > H - 16) { doc.addPage(); y = 16; } };
            const line = () => { doc.setDrawColor(226, 232, 240); doc.line(M, y, W - M, y); y += 5; };
            const heading = (t) => { ensure(10); doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(88, 28, 135); doc.text(t.toUpperCase(), M, y); y += 6; doc.setTextColor(30, 41, 59); };
            const row = (label, value) => {
                if (!String(value ?? '').trim()) return;
                const text = doc.splitTextToSize(String(value), W - M * 2 - 45);
                ensure(text.length * 4.5 + 1);
                doc.setFont('helvetica', 'bold'); doc.setFontSize(9); doc.text(`${label}:`, M, y);
                doc.setFont('helvetica', 'normal'); doc.text(text, M + 45, y);
                y += text.length * 4.5 + 0.5;
            };
            const d = r.details || {};
            const total = Number(r.quotation?.amount) || 0;
            const pct = Number(r.advancePaymentPercentage) || 0;
            const [statusLabel] = STATUS[r.status] || [r.status];

            // Header
            doc.setFont('helvetica', 'bold'); doc.setFontSize(18); doc.setTextColor(185, 28, 28);
            doc.text(settings?.appName || 'Jalpaino', M, y);
            doc.setFontSize(12); doc.setTextColor(30, 41, 59);
            doc.text('QUOTATION', W - M, y, { align: 'right' });
            y += 6;
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(100, 116, 139);
            doc.text(`Request ID: #${r.requestId || r._id}`, W - M, y, { align: 'right' });
            y += 4.5;
            const quotedAt = r.quotation?.sentAt || r.updatedAt || r.createdAt;
            if (quotedAt) doc.text(`Quotation Date: ${new Date(quotedAt).toLocaleString('en-IN')}`, W - M, y, { align: 'right' });
            y += 4.5;
            if (statusLabel) doc.text(`Status: ${statusLabel}`, W - M, y, { align: 'right' });
            y += 6; doc.setTextColor(30, 41, 59); line();

            heading('Seller');
            row('Name', user?.name);
            row('Company Name', user?.shopName);
            row('Mobile', user?.phone);
            row('Address', user?.address);
            row('GST Number', String(user?.gstNumber || '').trim());
            y += 2; line();

            heading('Customer');
            row('Name', r.customer?.name);
            row('Mobile', r.customer?.phone);
            y += 2; line();

            heading('Event & Customization Details');
            if (r.eventDate) row('Booking Date', new Date(r.eventDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }));
            row('Booking Time Slot', r.eventTime);
            row('Decoration', d.decorationType);
            row('Theme', d.theme);
            if (d.colors?.length) row('Colors', d.colors.map(c => (getColorName(c) === c ? c : `${getColorName(c)} (${c})`)).join(', '));
            if (Number(d.budget) > 0) row('Customer Budget', money(d.budget));
            row('Customer Notes', d.notes);
            y += 2; line();

            heading('Quotation');
            row('Quotation Note', r.quotation?.note);
            ensure(16);
            doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
            doc.text('Quotation Amount', M, y); doc.text(money(total), W - M, y, { align: 'right' });
            y += 6;
            if (pct > 0) {
                doc.setFontSize(10);
                doc.text(`Advance (${pct}% required to confirm)`, M, y);
                doc.text(money(Math.round((total * pct) / 100)), W - M, y, { align: 'right' });
                y += 6;
            }
            y += 4;
            ensure(10);
            doc.setFont('helvetica', 'italic'); doc.setFontSize(8); doc.setTextColor(100, 116, 139);
            doc.text('This is a quotation for the customization request above.', M, y);

            const fileName = `Quotation_${r.requestId || r._id}.pdf`;
            if (mode === 'print') {
                doc.autoPrint();
                const win = window.open(doc.output('bloburl'), '_blank');
                if (!win) doc.save(fileName); // popup blocked (e.g. mobile app) -> download instead
            } else {
                doc.save(fileName);
            }
        } catch (e) {
            console.error('Quotation PDF failed:', e);
            toast.error('Could not create the quotation. Please try again.');
        }
    };

    if (loading) return <div className="p-10 text-center text-slate-500 font-semibold">Loading…</div>;

    return (
        <div className="max-w-6xl mx-auto space-y-5">
            <div>
                <h1 className="text-2xl font-bold text-slate-800">Customizations</h1>
                <p className="text-sm text-slate-500 mt-1">Customer customization requests and your quotations (separate from bookings).</p>
            </div>

            {items.length === 0 ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center text-sm text-slate-500">No customization requests yet.</div>
            ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {items.map((r) => {
                        // COD: stays "Requested" until the seller saves the cash (same as bookings).
                        const codWaiting = r.status === 'CONFIRMED' && r.paymentMode === 'COD' && !((Number(r.amountPaid) || 0) > 0);
                        const [label, color] = codWaiting ? ['Requested', 'bg-amber-50 text-amber-700 border-amber-200'] : (STATUS[r.status] || [r.status, 'bg-slate-100 text-slate-600 border-slate-200']);
                        const d = r.details || {};
                        const total = Number(r.quotation?.amount) || 0;
                        const pct = Number(r.advancePaymentPercentage) || 0;
                        const advance = pct > 0 ? Math.round((total * pct) / 100) : total;
                        const cod = Number(r.codAmountCollected) || 0;
                        const online = Math.max(0, (Number(r.amountPaid) || 0) - cod);
                        const paid = Math.min(total, cod + online);
                        const balance = Math.max(0, total - paid);
                        const isCod = r.paymentMode === 'COD';
                        const busy = busyId === r._id;
                        const canQuote = ['REQUESTED', 'REVISION_REQUESTED', 'QUOTED'].includes(r.status);
                        const f = quoteForm[r._id] || {};
                        const rows = [
                            online > 0 && ['Paid Online', online, 'text-purple-700'],
                            cod > 0 && ['Paid in Cash (COD)', cod, 'text-emerald-700'],
                            ['Total Paid', paid, 'text-slate-900'],
                            balance > 0 && [isCod ? 'Balance Due (Cash)' : 'Balance Due', balance, 'text-amber-700'],
                        ].filter(Boolean);
                        return (
                            <div key={r._id} className={`bg-white rounded-2xl border p-4 sm:p-5 shadow-sm space-y-3 ${String(focusId) === String(r._id) ? 'border-purple-400 ring-2 ring-purple-200' : 'border-slate-200'}`}>
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <p className="text-[10px] font-bold text-purple-700">#{r.requestId}</p>
                                        <p className="text-base font-black text-slate-900 truncate">{r.customer?.name || 'Customer'}</p>
                                        <p className="text-xs text-slate-500">{r.customer?.phone || ''} · {new Date(r.createdAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
                                        {r.eventDate && (
                                            <p className="text-xs text-slate-600 mt-1">
                                                <span className="font-bold text-slate-500">Booking Date:</span> {new Date(r.eventDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                                                {r.eventTime ? <><br /><span className="font-bold text-slate-500">Booking Time Slot:</span> {r.eventTime}</> : null}
                                            </p>
                                        )}
                                    </div>
                                    <span className={`text-[10px] font-bold px-2 py-1 rounded-md border uppercase shrink-0 ${color}`}>{label}</span>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs text-slate-600">
                                    {d.decorationType && <p><span className="font-bold text-slate-500">Decoration:</span> {d.decorationType}</p>}
                                    {d.theme && <p><span className="font-bold text-slate-500">Theme:</span> {d.theme}</p>}
                                    {Number(d.budget) > 0 && <p><span className="font-bold text-slate-500">Budget:</span> {rs(d.budget)}</p>}
                                    {d.colors?.length > 0 && (
                                        <p className="flex flex-wrap items-center gap-1"><span className="font-bold text-slate-500">Colors:</span>
                                            {d.colors.map((c, i) => (
                                                <span key={i} className="inline-flex items-center gap-1 border border-slate-200 rounded px-1.5 py-0.5">
                                                    <span className="w-3 h-3 rounded-full border border-slate-300" style={{ backgroundColor: c }} />{getColorName(c) === c ? c : `${getColorName(c)} (${c})`}
                                                </span>
                                            ))}
                                        </p>
                                    )}
                                    {d.notes && <p className="sm:col-span-2"><span className="font-bold text-slate-500">Notes:</span> {d.notes}</p>}
                                </div>
                                {d.referencePhotoUrl && (
                                    <a href={resolveImageUrl(d.referencePhotoUrl)} target="_blank" rel="noreferrer" className="inline-block">
                                        <img src={resolveImageUrl(d.referencePhotoUrl)} alt="Reference" className="h-32 rounded-lg border border-slate-200 object-cover" />
                                    </a>
                                )}

                                {total > 0 && (
                                    <div className="rounded-xl border border-indigo-100 bg-indigo-50 p-3">
                                        <p className="text-xs font-black text-indigo-900">Your Quotation: {rs(total)}{pct > 0 && r.paymentMode ? ` · Advance ${pct}% = ${rs(advance)}` : ''}</p>
                                        {r.quotation?.note && <p className="text-xs text-slate-600 mt-1 whitespace-pre-line">{r.quotation.note}</p>}
                                        {r.status === 'REVISION_REQUESTED' && <p className="text-xs text-amber-700 mt-1">Customer revision request: {r.quotation?.revisionNote || 'No note provided'}</p>}
                                        <div className="mt-2 grid grid-cols-2 gap-2">
                                            <button type="button" onClick={() => handleQuotation(r, 'download')} className="rounded-lg bg-indigo-600 py-2 text-xs font-bold text-white active:scale-95 transition-transform">Download Quotation</button>
                                            <button type="button" onClick={() => handleQuotation(r, 'print')} className="rounded-lg border border-indigo-200 bg-white py-2 text-xs font-bold text-indigo-700 active:scale-95 transition-transform">Print Quotation</button>
                                        </div>
                                    </div>
                                )}

                                {/* Admin "Seller Quotation" OFF -> no quotation form, only Reject */}
                                {canQuote && !r.seller?.quoteSellerQuotation && (
                                    <div className="rounded-xl border border-slate-200 p-3 flex items-center justify-between gap-2">
                                        <p className="text-xs font-semibold text-slate-500">Seller Quotation is not enabled for your account by admin.</p>
                                        <button disabled={busy} onClick={() => reject(r)} className="px-4 py-2 rounded-lg border border-rose-200 text-rose-700 text-xs font-bold disabled:opacity-50 shrink-0">Reject</button>
                                    </div>
                                )}
                                {canQuote && r.seller?.quoteSellerQuotation && (
                                    <div className="rounded-xl border border-slate-200 p-3 space-y-2">
                                        <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">{total > 0 ? 'Update final quotation' : 'Send final quotation'}</p>
                                        <input
                                            type="number" min="1" placeholder="Quotation amount (₹)"
                                            value={f.amount ?? ''}
                                            onChange={(e) => setQuoteForm(p => ({ ...p, [r._id]: { ...f, amount: e.target.value } }))}
                                            className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-purple-500"
                                        />
                                        <textarea
                                            rows={2} placeholder="Note for the customer (what is included)"
                                            value={f.note ?? ''}
                                            onChange={(e) => setQuoteForm(p => ({ ...p, [r._id]: { ...f, note: e.target.value } }))}
                                            className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm outline-none focus:border-purple-500"
                                        />
                                        <div className="flex gap-2">
                                            <button disabled={busy} onClick={() => sendQuote(r)} className="flex-1 py-2 rounded-lg bg-purple-600 text-white text-xs font-bold disabled:opacity-50">Send Quotation</button>
                                            <button disabled={busy} onClick={() => reject(r)} className="px-4 py-2 rounded-lg border border-rose-200 text-rose-700 text-xs font-bold disabled:opacity-50">Reject</button>
                                        </div>
                                    </div>
                                )}

                                {/* Approved -> seller adds the customization product (shown only to this customer,
                                    then booked with the normal booking flow). */}
                                {['APPROVED', 'COMPLETED'].includes(r.status) && (
                                    <div className="rounded-xl border border-purple-100 bg-purple-50/40 p-3 space-y-2">
                                        {r.status === 'APPROVED' && (
                                            <p className="text-xs font-semibold text-purple-700">
                                                {r.seller?.quoteCustomerApproval ? 'Customer approved your quotation. ' : 'Quotation sent. '}
                                                {(r.customizationProducts || []).length ? 'Customization product added. The customer can book it now.' : 'Now add the customization product for this customer.'}
                                            </p>
                                        )}
                                        {(r.customizationProducts || []).map((p) => (
                                            <div key={p._id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                                                <div className="min-w-0">
                                                    <p className="truncate text-xs font-bold text-slate-800">{p.name}</p>
                                                    <p className="text-[11px] text-slate-500">
                                                        {rs(Number(p.salePrice) > 0 ? p.salePrice : p.price)}
                                                        {p.eventCompleted ? ' · Event completed' : (p.status === 'active' ? ' · Visible to the customer' : ' · Draft (hidden)')}
                                                    </p>
                                                </div>
                                                {!p.eventCompleted && (
                                                    <button onClick={() => navigate(`/seller/products/edit/${p._id}`)} className="shrink-0 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-bold text-slate-700">Edit</button>
                                                )}
                                            </div>
                                        ))}
                                        {r.status === 'APPROVED' && (
                                            <button onClick={() => navigate(`/seller/products/add?customization=${r._id}`)} className="w-full rounded-lg bg-purple-600 py-2 text-xs font-bold text-white">
                                                + Add Customization Product
                                            </button>
                                        )}
                                    </div>
                                )}

                                {['CONFIRMED', 'COMPLETED'].includes(r.status) && r.paymentMode && (
                                    <div className="space-y-2">
                                        <p className="text-[11px] font-bold text-slate-500">Payment: {isCod ? 'Cash on Delivery' : 'Online'}{isCod && paid <= 0 && pct > 0 && advance < total ? ` · Advance to collect in cash: ${rs(advance)}` : ''}</p>
                                        <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 space-y-1 text-xs">
                                            {rows.map(([l, v, c]) => (
                                                <div key={l} className="flex items-center justify-between gap-3">
                                                    <span className="font-semibold text-slate-500">{l}</span>
                                                    <span className={`font-extrabold ${c}`}>{rs(v)}/-</span>
                                                </div>
                                            ))}
                                        </div>
                                        {isCod && balance > 0 && (
                                            <div className="flex flex-wrap gap-2">
                                                {paid <= 0 && pct > 0 && advance < total && (
                                                    <button disabled={busy} onClick={() => saveCash(r, 'advance')} className="px-3 py-1.5 rounded-lg bg-purple-600 text-white text-xs font-bold disabled:opacity-50">Save Advance Paid ({rs(advance)} Cash)</button>
                                                )}
                                                {/* Same as bookings: with an advance, "Save COD Paid" (balance) comes after "Mark as Completed" */}
                                                {(r.status === 'COMPLETED' || !(pct > 0 && advance < total)) && (
                                                    <button disabled={busy} onClick={() => saveCash(r)} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold disabled:opacity-50">Save COD Paid ({rs(balance)})</button>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )}
                                {/* Mark as Completed: after payment received and the booked time has started (same as bookings) */}
                                {r.status === 'CONFIRMED' && paid > 0 && (() => {
                                    const start = slotStartOf(r);
                                    const early = start && Date.now() < start.getTime();
                                    return (
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <button disabled={busy || early} onClick={() => markCompleted(r)} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold disabled:opacity-50">Mark as Completed</button>
                                            {early && <span className="text-[11px] text-slate-500">Available after {start.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>}
                                        </div>
                                    );
                                })()}
                                {r.status === 'REJECTED' && r.sellerNote && <p className="text-xs text-rose-700">Reason: {r.sellerNote}</p>}
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

export default SellerCustomizations;
