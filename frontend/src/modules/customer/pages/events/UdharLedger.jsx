import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import axiosInstance from '@core/api/axios';
import { useAuth } from '@core/context/AuthContext';
import { downloadEventBill } from '@/shared/utils/eventBillPdf';
import { openBookingForUpdate } from './OfflineQuotationList';

// Udhar (Credit Ledger / उधार खाता) of the seller, from the seller's offline bookings in the DB.
// Opened from the offline checkout ("Udhar" button, that customer), the sidebar (web) and the dashboard (app).
const fmt2 = (v) => (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dayText = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: '2-digit' }) : '-');
const dateTimeText = (v) => (v ? new Date(v).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '-');
const modeText = (m) => ({ Cash: 'Cash', UPI: 'Physical Payment UPI', Online: 'Online (Razorpay)' }[m] || m || '-');
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const PERIODS = [['', 'All'], ['1', 'Last Month'], ['3', 'Last 3 Month'], ['6', 'Last 6 Month'], ['12', 'Last 1 Year'], ['range', 'Date Range']];
const periodDates = (period, range) => {
    if (period === 'range') return { from: range.from || undefined, to: range.to || undefined };
    if (!period) return {};
    const from = new Date();
    from.setMonth(from.getMonth() - Number(period));
    return { from: isoDay(from), to: isoDay(new Date()) };
};

// Files: CSV (opens in Excel) and a simple PDF table.
const saveBlob = (blob, name) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const csvBlob = (rows) => {
    const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    return new Blob([`\uFEFF${rows.map(r => r.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
};
// sections: [{ title?, head, body }] (PDF text in English: the PDF font has no Hindi letters)
const pdfBlob = async (title, lines, sections) => {
    const { jsPDF } = await import('jspdf');
    const doc = new jsPDF(sections.some(s => s.head.length > 6) ? 'l' : 'p', 'mm', 'a4');
    const W = doc.internal.pageSize.getWidth();
    const H = doc.internal.pageSize.getHeight();
    const M = 10;
    let y = 14;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(14);
    doc.text(title, W / 2, y, { align: 'center' }); y += 7;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    lines.forEach((l) => { doc.text(String(l), M, y); y += 5; });
    let colW = 0;
    const row = (cells, bold) => {
        const wrapped = cells.map(c => doc.splitTextToSize(String(c ?? ''), colW - 2));
        const h = Math.max(...wrapped.map(w => w.length)) * 4 + 3;
        if (y + h > H - 10) { doc.addPage(); y = 12; }
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        if (bold) { doc.setFillColor(224, 242, 254); doc.rect(M, y, W - M * 2, h, 'F'); }
        wrapped.forEach((w, i) => doc.text(w, M + i * colW + 1, y + 4));
        doc.setDrawColor(203, 213, 225); doc.line(M, y + h, W - M, y + h);
        y += h;
    };
    sections.forEach((s) => {
        y += 3;
        if (s.title) {
            if (y + 12 > H - 10) { doc.addPage(); y = 12; }
            doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
            doc.text(s.title, M, y + 4); y += 7;
            doc.setFontSize(9);
        }
        colW = (W - M * 2) / s.head.length;
        row(s.head, true);
        s.body.forEach(r => row(r, false));
    });
    return doc.output('blob');
};
// WhatsApp / Mail: the file is shared where the phone allows it; otherwise the text summary is sent.
const shareFile = async (blob, name, text, how, mobile) => {
    const file = typeof File !== 'undefined' ? new File([blob], name, { type: blob.type }) : null;
    if (how === 'whatsapp' && file && navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: name, text }); return; } catch (e) { if (e?.name === 'AbortError') return; }
    }
    if (how === 'mail') {
        window.location.href = `mailto:?subject=${encodeURIComponent(name.replace(/\.\w+$/, '').replace(/_/g, ' '))}&body=${encodeURIComponent(text)}`;
        return;
    }
    window.open(`https://wa.me/${mobile ? `91${mobile}` : ''}?text=${encodeURIComponent(text)}`, '_blank');
};

const UdharLedger = ({ open, onClose, mobile: openMobile = '' }) => {
    const navigate = useNavigate();
    const { user } = useAuth();
    const [period, setPeriod] = useState('');
    const [range, setRange] = useState({ from: '', to: '' });
    const [q, setQ] = useState('');
    const [ledger, setLedger] = useState({ totalSales: 0, totalReceived: 0, totalOutstanding: 0, totalExcess: 0, customers: [] });
    const [loading, setLoading] = useState(false);
    const [mobile, setMobile] = useState(openMobile); // Manage: this customer's full account
    const [account, setAccount] = useState(null);
    const [accountLoading, setAccountLoading] = useState(false);
    const [limitInput, setLimitInput] = useState('');
    const [busy, setBusy] = useState('');
    const [listKey, setListKey] = useState(0); // list loaded again (e.g. after the credit limit is saved)
    const mobileRef = useRef(openMobile);
    mobileRef.current = mobile;

    useEffect(() => { if (open) setMobile(openMobile); }, [open, openMobile]);
    // Another customer opened with Manage: the old customer's account is not shown while the new one loads.
    useEffect(() => { setAccount(null); }, [mobile]);

    // All customers (search + period from the DB)
    useEffect(() => {
        if (!open) return undefined;
        const timer = setTimeout(async () => {
            setLoading(true);
            try {
                const res = await axiosInstance.get('/seller/udhar-ledger', { params: { q: q.trim() || undefined, ...periodDates(period, range) } });
                setLedger(res?.data?.result || { totalSales: 0, totalReceived: 0, totalOutstanding: 0, totalExcess: 0, customers: [] });
            } catch (error) {
                toast.error(error?.response?.data?.message || 'Could not load Udhar');
            } finally {
                setLoading(false);
            }
        }, 350);
        return () => clearTimeout(timer);
    }, [open, q, period, range, listKey]);

    // One customer (Manage)
    const loadAccount = useCallback(async () => {
        if (!mobile) return;
        setAccountLoading(true);
        try {
            const res = await axiosInstance.get(`/seller/udhar-ledger/${mobile}`, { params: periodDates(period, range) });
            if (mobileRef.current !== mobile) return; // another customer was opened meanwhile
            const data = res?.data?.result || null;
            setAccount(data);
            setLimitInput(data?.creditLimit > 0 ? String(data.creditLimit) : '');
        } catch (error) {
            if (mobileRef.current !== mobile) return;
            toast.error(error?.response?.data?.message || 'Could not load the account');
            setAccount(null);
        } finally {
            if (mobileRef.current === mobile) setAccountLoading(false);
        }
    }, [mobile, period, range]);
    useEffect(() => { if (open && mobile) loadAccount(); else setAccount(null); }, [open, mobile, loadAccount]);
    // Manage: the account opens below the list -> scrolled into view.
    const accountRef = useRef(null);
    const shownMobileRef = useRef('');
    useEffect(() => {
        if (account?.mobile && shownMobileRef.current !== account.mobile) {
            shownMobileRef.current = account.mobile;
            setTimeout(() => accountRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80);
        }
        if (!mobile) shownMobileRef.current = '';
    }, [account, mobile]);
    const toggleManage = (m) => setMobile(prev => (prev === m ? '' : m));

    // Only the ledger scrolls while it is open.
    useEffect(() => {
        if (!open) return undefined;
        const html = document.documentElement;
        const prev = [document.body.style.overflow, html.style.overflow];
        document.body.style.overflow = 'hidden';
        html.style.overflow = 'hidden';
        return () => { document.body.style.overflow = prev[0]; html.style.overflow = prev[1]; };
    }, [open]);

    const saveLimit = async () => {
        const value = Number(limitInput || 0);
        if (!Number.isFinite(value) || value < 0) { toast.error('Please enter a valid credit limit'); return; }
        setBusy('limit');
        try {
            await axiosInstance.put(`/seller/udhar-ledger/${mobile}/limit`, { creditLimit: value });
            toast.success('Credit limit saved');
            await loadAccount();
            setListKey(k => k + 1); // list's Credit Balance too
        } catch (error) {
            toast.error(error?.response?.data?.message || 'Could not save the credit limit');
        } finally {
            setBusy('');
        }
    };

    const handleBill = async (bill, print) => {
        if (busy) return;
        setBusy(`${print ? 'print' : 'pdf'}-${bill._id}`);
        try {
            const res = await axiosInstance.get(`/seller/offline-bookings/${bill._id}/bill`);
            const booking = res?.data?.result;
            if (!booking?._id) throw new Error('Booking not found');
            await downloadEventBill(booking, { sellerCopy: true, print });
        } catch (error) {
            toast.error(error?.response?.data?.message || error.message || 'Could not open the bill');
        } finally {
            setBusy('');
        }
    };

    // Payment Receive: the same "Update Bill" of the offline checkout (balance collected there, as now).
    const receivePayment = async (bill) => {
        if (busy) return;
        setBusy(`pay-${bill._id}`);
        try {
            const checkout = await openBookingForUpdate(bill._id, user);
            onClose();
            navigate('/seller/offline-booking/checkout', { state: checkout });
        } catch (error) {
            toast.error(error?.response?.data?.message || error.message || 'Could not open the booking');
            setBusy('');
        }
    };

    // Payment Receive (whole account): payment modes the admin allowed for this seller (same as the offline checkout).
    const [payInput, setPayInput] = useState('');
    const [payMode, setPayMode] = useState('Cash');
    useEffect(() => { setPayInput(''); }, [mobile]);
    const payModes = [
        ['Cash', 'Cash (COD)'],
        user?.physicalPaymentOfflineEnabled && ['UPI', 'Physical Payment UPI'],
        (user?.razorpayOfflineEnabled ?? user?.acceptsRazorpay) !== false && ['Online', 'Online (Razorpay)'],
    ].filter(Boolean);
    const payModeShown = payModes.some(([m]) => m === payMode) ? payMode : 'Cash';
    const saveAccountPayment = async (amount, razorpay) => {
        const res = await axiosInstance.post(`/seller/udhar-ledger/${mobile}/receive`, { amount, mode: payModeShown, ...(razorpay ? { razorpay } : {}) });
        toast.success(`₹${fmt2(amount)} received · Transaction ID ${res?.data?.result?.txnId || '-'}`);
        setPayInput('');
        await loadAccount();
        setListKey(k => k + 1); // list's Outstanding too
    };
    const receiveAccountPayment = async (amount) => {
        if (busy || !(amount > 0) || !mobile) return;
        setBusy('receive');
        try {
            if (payModeShown !== 'Online') { await saveAccountPayment(amount); return; }
            if (!window.Razorpay) throw new Error('Razorpay could not load. Please check the internet and refresh.');
            const order = (await axiosInstance.post('/seller/offline-bookings/razorpay/create', { amount }))?.data?.result;
            if (!order?.id) throw new Error('Could not start Razorpay payment');
            await new Promise((resolve) => {
                const rzp = new window.Razorpay({
                    key: import.meta.env.VITE_RAZORPAY_KEY_ID || "rzp_test_S3IcSS1NbymL6D",
                    amount: order.amount,
                    currency: order.currency,
                    order_id: order.id,
                    name: user?.shopName || 'Jalapino',
                    description: `Credit Ledger - ${account?.name || mobile}`,
                    prefill: { name: account?.name || '', contact: mobile },
                    theme: { color: '#4338ca' },
                    handler: async (response) => {
                        try { await saveAccountPayment(amount, response); } catch (error) { toast.error(error?.response?.data?.message || error.message || 'Could not save the payment'); }
                        resolve();
                    },
                    modal: { ondismiss: () => { toast.info('Razorpay payment cancelled'); resolve(); } },
                });
                rzp.on('payment.failed', (r) => toast.error(r?.error?.description || 'Razorpay payment failed'));
                rzp.open();
            });
        } catch (error) {
            toast.error(error?.response?.data?.message || error.message || 'Could not save the payment');
        } finally {
            setBusy('');
        }
    };

    // Payment Statement only: PDF / Excel / Mail.
    const statementRows = () => (account?.payments || []).map((p, i) => [i + 1, dateTimeText(p.at), p.bookingId, modeText(p.mode), p.txnId || '-', fmt2(p.amount)]);
    const statementHead = ['Sr No.', 'Date & Time', 'Bill No.', 'Payment Mode', 'Transaction ID', 'Amount'];
    const handleStatement = async (kind) => {
        if (!account || busy) return;
        const rows = statementRows();
        if (rows.length === 0) { toast.error('No payments to share'); return; }
        const name = `Payment_Statement_${account.name || account.mobile}`.replace(/[^\w-]+/g, '_');
        const lines = [`Customer: ${account.name} | Mobile: ${account.mobile}`, `Period: ${periodLabel}`, `Total Payment Received: Rs. ${fmt2(account.totalReceived)}`];
        setBusy(`statement-${kind}`);
        try {
            if (kind === 'excel') { saveBlob(csvBlob([['Payment Statement'], ...lines.map(l => [l]), [], statementHead, ...rows]), `${name}.csv`); return; }
            const blob = await pdfBlob('Payment Statement', lines, [{ title: '', head: statementHead, body: rows }]);
            if (kind === 'pdf') { saveBlob(blob, `${name}.pdf`); return; }
            await shareFile(blob, `${name}.pdf`, `Payment Statement - ${account.name} (${account.mobile})\n\n${rows.map(r => `${r[0]}. ${r[1]} · ${r[2]} · ${r[3]} · ${r[4]} · Rs. ${r[5]}`).join('\n')}`, 'mail', account.mobile);
        } catch (error) {
            toast.error(error?.message || 'Could not share');
        } finally {
            setBusy('');
        }
    };

    // Share / download: all customers or this customer's full account.
    const periodLabel = period === 'range' ? `${range.from || '...'} to ${range.to || '...'}` : (PERIODS.find(([v]) => v === period)?.[1] || 'All');
    const listFile = () => ({
        name: 'Udhar_Credit_Ledger',
        lines: [`Period: ${periodLabel}`, `Total Credit Sales: Rs. ${fmt2(ledger.totalSales)} | Total Payment Received: Rs. ${fmt2(ledger.totalReceived)} | Total Outstanding Amount: Rs. ${fmt2(ledger.totalOutstanding)}`],
        head: ['Sr No.', 'Start Date', 'Customer Name', 'Mobile No.', 'Address', 'Outstanding Amount', 'Excess Payment', 'Credit Balance'],
        body: ledger.customers.map((c, i) => [i + 1, dayText(c.startDate), c.name, c.mobile, c.address, fmt2(c.outstanding), fmt2(c.excess), c.creditBalance === null ? '-' : fmt2(c.creditBalance)]),
        text: `Udhar (Credit Ledger) - ${periodLabel}\nTotal Credit Sales: Rs. ${fmt2(ledger.totalSales)}\nTotal Payment Received: Rs. ${fmt2(ledger.totalReceived)}\nTotal Outstanding: Rs. ${fmt2(ledger.totalOutstanding)}\n\n${ledger.customers.map((c, i) => `${i + 1}. ${c.name} (${c.mobile}) - Outstanding Rs. ${fmt2(c.outstanding)}`).join('\n')}`,
    });
    const accountFile = () => ({
        name: `Udhar_${account.name || account.mobile}`.replace(/[^\w-]+/g, '_'),
        lines: [`Customer: ${account.name} | Mobile: ${account.mobile}${account.address ? ` | ${account.address}` : ''}`, `Period: ${periodLabel}`,
            `Credit Limit: ${account.creditLimit > 0 ? `Rs. ${fmt2(account.creditLimit)}` : '-'} | Credit Balance: ${account.creditBalance === null ? '-' : `Rs. ${fmt2(account.creditBalance)}`}`,
            `Total Credit Sales: Rs. ${fmt2(account.totalSales)} | Total Payment Received: Rs. ${fmt2(account.totalReceived)} | Total Outstanding: Rs. ${fmt2(account.outstanding)} | Excess Payment: Rs. ${fmt2(account.excess)}`],
        head: ['Sr No.', 'Bill No.', 'Bill Date', 'Total Amount', 'Paid Amount', 'Balance Due', 'Status'],
        body: account.bills.map((b, i) => [i + 1, b.bookingId, dayText(b.createdAt), fmt2(b.total), fmt2(b.paid), fmt2(b.balance), b.balance > 0 ? 'DUE' : 'FULL PAID']),
        statement: account.payments.map((p, i) => [i + 1, dateTimeText(p.at), p.bookingId, modeText(p.mode), p.txnId || '-', fmt2(p.amount)]),
        text: `Udhar Account - ${account.name} (${account.mobile})\nTotal Outstanding: Rs. ${fmt2(account.outstanding)}\n\n${account.bills.map((b, i) => `${i + 1}. ${b.bookingId} (${dayText(b.createdAt)}): Rs. ${fmt2(b.total)} - Rs. ${fmt2(b.paid)} = ${b.balance > 0 ? `Rs. ${fmt2(b.balance)} DUE` : 'FULL PAID'}`).join('\n')}`,
    });
    // Complete sheet: the customer list, and the account opened with Manage (if any) below it.
    const handleShare = async (kind) => {
        const f = listFile();
        const a = mobile && account ? accountFile() : null;
        if (f.body.length === 0 && !a) { toast.error('No data to share'); return; }
        setBusy(`share-${kind}`);
        try {
            if (kind === 'excel') {
                const rows = [['Credit Ledger (Udhar)'], ...f.lines.map(l => [l]), [], f.head, ...f.body,
                    ...(a ? [[], ['Manage - Account'], ...a.lines.map(l => [l]), [], a.head, ...a.body,
                        ...(a.statement.length ? [[], ['Payment Statement'], statementHead, ...a.statement] : [])] : [])];
                saveBlob(csvBlob(rows), `${a ? a.name : f.name}.csv`);
                return;
            }
            const blob = await pdfBlob('Credit Ledger (Udhar)', f.lines, [
                { title: '', head: f.head, body: f.body },
                ...(a ? [{ title: `Account: ${a.lines[0]}`, head: ['Credit Limit', 'Credit Balance', 'Total Credit Sales', 'Total Payment Received', 'Total Outstanding', 'Excess Payment'], body: [[account.creditLimit > 0 ? fmt2(account.creditLimit) : '-', account.creditBalance === null ? '-' : fmt2(account.creditBalance), fmt2(account.totalSales), fmt2(account.totalReceived), fmt2(account.outstanding), fmt2(account.excess)]] },
                    { title: 'Bills', head: a.head, body: a.body },
                    ...(a.statement.length ? [{ title: 'Payment Statement', head: statementHead, body: a.statement }] : [])] : []),
            ]);
            if (kind === 'pdf') { saveBlob(blob, `${a ? a.name : f.name}.pdf`); return; }
            await shareFile(blob, `${a ? a.name : f.name}.pdf`, a ? a.text : f.text, kind, a ? account.mobile : '');
        } catch (error) {
            toast.error(error?.message || 'Could not share');
        } finally {
            setBusy('');
        }
    };

    if (!open) return null;
    const box = 'rounded-xl border border-slate-200 bg-white p-3 text-center';
    const label = 'text-[11px] font-bold text-slate-500 leading-tight';
    const shareBar = (
        <div className="space-y-2 rounded-xl border border-slate-300 p-3">
            <p className="text-center text-sm font-bold text-slate-800">Complete Sheet Share Option / In PDF / Excel / Download<span className="block text-xs font-semibold text-slate-600">On WhatsApp / Mail and Other</span></p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <button type="button" disabled={Boolean(busy)} onClick={() => handleShare('pdf')} className="rounded-lg bg-purple-600 px-2 py-2 text-xs font-bold text-white disabled:opacity-60">PDF Download</button>
                <button type="button" disabled={Boolean(busy)} onClick={() => handleShare('excel')} className="rounded-lg bg-emerald-600 px-2 py-2 text-xs font-bold text-white disabled:opacity-60">Excel Download</button>
                <button type="button" disabled={Boolean(busy)} onClick={() => handleShare('whatsapp')} className="rounded-lg border border-emerald-300 bg-white px-2 py-2 text-xs font-bold text-emerald-700 disabled:opacity-60">WhatsApp</button>
                <button type="button" disabled={Boolean(busy)} onClick={() => handleShare('mail')} className="rounded-lg border border-sky-300 bg-white px-2 py-2 text-xs font-bold text-sky-700 disabled:opacity-60">Mail / Other</button>
            </div>
        </div>
    );
    // Sheet: "Last Month / 3 Month / 6 Month / 1 Year / Date Range Filter - In drop down"
    const filters = (
        <div className="flex flex-col gap-2">
            <label className="block text-center text-xs font-bold text-slate-700">Filter by Period
                <select value={period} onChange={(e) => setPeriod(e.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm text-slate-800 outline-none focus:border-purple-400">
                    {PERIODS.map(([v, l]) => <option key={v || 'all'} value={v}>{l}</option>)}
                </select>
            </label>
            {period === 'range' && (
                <div className="flex gap-2">
                    <label className="flex-1 text-[11px] font-semibold text-slate-500">From
                        <input type="date" value={range.from} onChange={(e) => setRange(prev => ({ ...prev, from: e.target.value }))} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-2 text-sm text-slate-800 outline-none focus:border-purple-400" />
                    </label>
                    <label className="flex-1 text-[11px] font-semibold text-slate-500">To
                        <input type="date" value={range.to} min={range.from || undefined} onChange={(e) => setRange(prev => ({ ...prev, to: e.target.value }))} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-2 text-sm text-slate-800 outline-none focus:border-purple-400" />
                    </label>
                </div>
            )}
        </div>
    );

    return createPortal(
        <div className="fixed inset-0 z-[9999] flex items-stretch justify-center bg-black/50 sm:items-center sm:p-4 md:left-72" data-lenis-prevent data-lenis-prevent-touch onClick={() => onClose()}>
            <div className="flex h-full w-full max-w-[96rem] flex-col overflow-hidden bg-white shadow-xl sm:h-[88vh] sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
                    <div className="flex min-w-0 items-center gap-2">
                        <h3 className="min-w-0 text-base font-bold leading-tight text-slate-800">Credit Ledger <span className="block text-sm font-bold text-slate-600">उधार खाता</span></h3>
                    </div>
                    <button type="button" onClick={() => onClose()} className="h-8 w-8 shrink-0 rounded-full bg-slate-100 text-slate-600 font-bold">✕</button>
                </div>

                <div className="flex-1 space-y-4 overflow-auto overscroll-contain p-3 sm:p-4">
                        <>
                            {/* Sheet header: Total Credit Sales | Total Payment Received | Total Outstanding Amount | Filter (drop down), then Search */}
                            <div className="overflow-hidden rounded-xl border border-slate-300">
                                <div className="grid grid-cols-2 gap-px bg-slate-300 md:grid-cols-[1fr_1fr_1.2fr_1.6fr]">
                                    <div className="bg-sky-200 p-3 text-center">
                                        <p className="text-xs font-bold text-slate-700">Total Credit Sales <span className="block text-sm">कुल उधार बिक्री</span></p>
                                        <p className="mt-1 text-lg font-black text-slate-800 sm:text-xl">₹{fmt2(ledger.totalSales)}</p>
                                    </div>
                                    <div className="bg-orange-200 p-3 text-center">
                                        <p className="text-xs font-bold text-slate-700">Total Payment Received <span className="block text-sm">कुल प्राप्त राशि</span></p>
                                        <p className="mt-1 text-lg font-black text-emerald-700 sm:text-xl">₹{fmt2(ledger.totalReceived)}</p>
                                    </div>
                                    <div className="col-span-2 bg-amber-50 p-3 text-center md:col-span-1">
                                        <p className="text-xs font-bold text-slate-700">Total Outstanding Amount <span className="block text-sm">कुल बकाया</span></p>
                                        <p className="mt-1 text-2xl font-black text-amber-700">₹{fmt2(ledger.totalOutstanding)}</p>
                                    </div>
                                    <div className="col-span-2 bg-white p-3 md:col-span-1">{filters}</div>
                                </div>
                                <label className="block border-t border-slate-300 p-3 text-center text-xs font-bold text-slate-700">
                                    <input type="text" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name / Mobile No." className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-left text-sm font-normal text-slate-800 outline-none focus:border-purple-400" />
                                </label>
                            </div>

                            {/* Mobile / app: one card per customer */}
                            <div className="space-y-3 md:hidden">
                                {loading ? <p className="py-6 text-center text-sm text-slate-500">Loading…</p>
                                    : ledger.customers.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">No Udhar found</p>
                                    : ledger.customers.map((c, i) => (
                                        <div key={c.mobile} className={`rounded-xl border p-3 shadow-sm ${mobile === c.mobile ? 'border-indigo-300 bg-indigo-50' : 'border-slate-200'}`}>
                                            <div className="flex items-start justify-between gap-2">
                                                <div className="min-w-0">
                                                    <p className="break-words text-sm font-bold text-slate-800">{i + 1}. {c.name || '-'}</p>
                                                    <p className="text-xs text-slate-600">{c.mobile} · {dayText(c.startDate)}</p>
                                                    {c.address && <p className="break-words text-xs text-slate-500">{c.address}</p>}
                                                </div>
                                                <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-black ${c.outstanding > 0 ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-700'}`}>{c.outstanding > 0 ? 'DUE' : 'FULL PAID'}</span>
                                            </div>
                                            <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
                                                <div><p className="text-[10px] text-slate-500">Outstanding<span className="block">कुल बकाया</span></p><p className="font-bold text-amber-700">₹{fmt2(c.outstanding)}</p></div>
                                                <div><p className="text-[10px] text-slate-500">Excess Payment<span className="block">अतिरिक्त जमा</span></p><p className="font-bold text-rose-600">₹{fmt2(c.excess)}</p></div>
                                                <div><p className="text-[10px] text-slate-500">Credit Balance<span className="block">उधार शेष</span></p><p className="font-bold text-slate-800">{c.creditBalance === null ? '-' : `₹${fmt2(c.creditBalance)}`}</p></div>
                                            </div>
                                            <button type="button" onClick={() => toggleManage(c.mobile)} className="mt-3 w-full rounded-lg bg-indigo-700 py-2 text-xs font-bold text-white">{mobile === c.mobile ? 'Close' : 'Manage'}</button>
                                        </div>
                                    ))}
                            </div>
                            {/* Web: table (Excel layout) */}
                            <div className="hidden overflow-x-auto rounded-xl border border-slate-200 md:block">
                                <table className="w-full text-left text-sm">
                                    <thead className="bg-sky-100 text-xs font-bold text-slate-700">
                                        <tr>
                                            {[['Sr No.'], ['Start Date'], ['Customer Name'], ['Mobile No.'], ['Address'], ['Outstanding Amount', 'कुल बकाया'], ['Excess Payment', 'अतिरिक्त जमा राशि'], ['Credit Balance', 'उधार शेष राशि'], ['']].map(([h, hi], i) => (
                                                <th key={i} className="whitespace-nowrap border-b px-3 py-2">{h}{hi && <span className="block font-semibold">{hi}</span>}</th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {loading ? <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-500">Loading…</td></tr>
                                            : ledger.customers.length === 0 ? <tr><td colSpan={9} className="px-3 py-6 text-center text-slate-500">No Udhar found</td></tr>
                                            : ledger.customers.map((c, i) => (
                                                <tr key={c.mobile} className={`border-b border-slate-100 align-top ${mobile === c.mobile ? 'bg-indigo-50' : ''}`}>
                                                    <td className="px-3 py-2">{i + 1}</td>
                                                    <td className="whitespace-nowrap px-3 py-2">{dayText(c.startDate)}</td>
                                                    <td className="px-3 py-2 font-semibold text-slate-800">{c.name || '-'}</td>
                                                    <td className="whitespace-nowrap px-3 py-2">{c.mobile}</td>
                                                    <td className="max-w-[220px] break-words px-3 py-2">{c.address || '-'}</td>
                                                    <td className={`whitespace-nowrap px-3 py-2 font-bold ${c.outstanding > 0 ? 'text-amber-700' : 'text-emerald-600'}`}>₹{fmt2(c.outstanding)}</td>
                                                    <td className="whitespace-nowrap px-3 py-2 font-semibold text-rose-600">₹{fmt2(c.excess)}</td>
                                                    <td className="whitespace-nowrap px-3 py-2 font-semibold">{c.creditBalance === null ? '-' : `₹${fmt2(c.creditBalance)}`}</td>
                                                    <td className="px-3 py-2"><button type="button" onClick={() => toggleManage(c.mobile)} className="whitespace-nowrap rounded-lg bg-indigo-700 px-3 py-1.5 text-xs font-bold text-white">{mobile === c.mobile ? 'Close' : 'Manage'}</button></td>
                                                </tr>
                                            ))}
                                    </tbody>
                                </table>
                            </div>
                            {/* Manage: this customer's full account opens here, below the list (same sheet) */}
                            {mobile && (accountLoading && !account ? (
                                <p className="py-6 text-center text-sm text-slate-500">Loading…</p>
                            ) : !account ? (
                                <p className="py-6 text-center text-sm text-slate-500">No Udhar found for this customer</p>
                            ) : (
                        <div ref={accountRef} className="scroll-mt-2 space-y-4 rounded-2xl border-2 border-indigo-200 p-2 sm:p-3">
                            <div className="flex items-start justify-between gap-2 rounded-xl bg-indigo-50 px-3 py-2">
                                <p className="min-w-0 break-words text-sm font-bold text-slate-800">{account.name || '-'} <span className="font-semibold text-slate-600">· {account.mobile}</span>{account.address && <span className="block text-xs font-medium text-slate-500">{account.address}</span>}</p>
                                <button type="button" onClick={() => setMobile('')} className="shrink-0 rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-bold text-slate-600">Close</button>
                            </div>

                            <div className="grid grid-cols-2 gap-2 md:w-1/2">
                                <div className={box}>
                                    <p className={label}>Credit Limit <span className="block">उधार सीमा</span></p>
                                    <div className="mt-1 flex items-center gap-1">
                                        <input type="number" min="0" step="0.01" inputMode="decimal" value={limitInput} onChange={(e) => setLimitInput(e.target.value)} placeholder="0" className="w-full min-w-0 rounded-lg border border-slate-200 px-2 py-1 text-center text-sm font-bold text-slate-800 outline-none focus:border-purple-400" />
                                        <button type="button" disabled={busy === 'limit'} onClick={saveLimit} className="shrink-0 rounded-lg bg-indigo-700 px-2 py-1 text-[11px] font-bold text-white disabled:opacity-60">Save</button>
                                    </div>
                                </div>
                                <div className={box}>
                                    <p className={label}>Credit Balance <span className="block">उधार शेष राशि</span></p>
                                    <p className={`mt-1 text-lg font-black ${account.creditBalance !== null && account.creditBalance < 0 ? 'text-rose-600' : 'text-slate-800'}`}>{account.creditBalance === null ? '-' : `₹${fmt2(account.creditBalance)}`}</p>
                                </div>
                            </div>
                            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
                                <div className="rounded-xl border border-slate-200 bg-sky-200 p-3 text-center">
                                    <p className="text-[11px] font-bold leading-tight text-slate-700">Total Credit Sales <span className="block">कुल उधार बिक्री</span></p>
                                    <p className="mt-1 text-lg font-black text-slate-800">₹{fmt2(account.totalSales)}</p>
                                </div>
                                <div className="rounded-xl border border-slate-200 bg-orange-200 p-3 text-center">
                                    <p className="text-[11px] font-bold leading-tight text-slate-700">Total Payment Received <span className="block">कुल प्राप्त राशि</span></p>
                                    <p className="mt-1 text-lg font-black text-emerald-700">₹{fmt2(account.totalReceived)}</p>
                                </div>
                                <div className={box}>
                                    <p className={label}>Total Outstanding Amount <span className="block">कुल बकाया</span></p>
                                    <p className={`mt-1 text-lg font-black ${account.outstanding > 0 ? 'text-amber-700' : 'text-emerald-600'}`}>₹{fmt2(account.outstanding)}</p>
                                </div>
                                <div className={box}>
                                    <p className={label}>Excess Payment <span className="block">अतिरिक्त जमा राशि</span></p>
                                    <p className="mt-1 text-lg font-black text-rose-600">₹{fmt2(account.excess)}</p>
                                </div>
                            </div>
                            {account.creditBalance !== null && account.creditBalance < 0 && (
                                <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">Outstanding is more than the credit limit by ₹{fmt2(-account.creditBalance)}.</p>
                            )}

                            {/* Bills: Total - Paid = Balance Due / Full Paid (stamp) */}
                            {(() => {
                                const formula = (b) => (
                                    <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                                        <span className="font-semibold text-slate-700">₹{fmt2(b.total)}</span>
                                        <span className="text-slate-400">−</span>
                                        <span className="font-semibold text-emerald-700">₹{fmt2(b.paid)}</span>
                                        <span className="text-slate-400">=</span>
                                        {b.balance > 0 ? (
                                            <span className="rounded-md border-2 border-amber-500 px-2 py-0.5 text-xs font-black uppercase tracking-wide text-amber-700">₹{fmt2(b.balance)} Due</span>
                                        ) : (
                                            <span className="-rotate-6 rounded-md border-2 border-emerald-600 px-2 py-0.5 text-xs font-black uppercase tracking-wider text-emerald-700">Full Paid</span>
                                        )}
                                    </span>
                                );
                                const viewBtn = (b) => <button type="button" disabled={Boolean(busy)} onClick={() => handleBill(b, true)} className="whitespace-nowrap rounded-lg border border-purple-200 px-3 py-1.5 text-xs font-bold text-purple-700 disabled:opacity-60">{busy === `print-${b._id}` ? 'Opening…' : 'View Or Print Bill'}</button>;
                                const downloadBtn = (b) => <button type="button" disabled={Boolean(busy)} onClick={() => handleBill(b, false)} className="whitespace-nowrap rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-60">{busy === `pdf-${b._id}` ? 'Downloading…' : 'Bill Download'}</button>;
                                const dueBills = account.bills.filter(b => b.balance > 0);
                                // Status (sheet: "2000 PAID" / "5000 2000 DUE")
                                const status = (b) => (b.balance > 0
                                    ? <span className="whitespace-nowrap font-bold text-amber-700">₹{fmt2(b.total)} · ₹{fmt2(b.balance)} DUE</span>
                                    : <span className="whitespace-nowrap font-bold text-emerald-700">₹{fmt2(b.total)} PAID</span>);
                                return (
                                    <>
                                        {/* Bills: Sr No. | Bill / Date | Total Amount - Paid Amount = Balance Amount Due / Full Paid (Stamp) | View Or Print Bill | Bill Download */}
                                        <div className="overflow-hidden rounded-xl border border-slate-300">
                                            <p className="border-b border-slate-300 bg-sky-100 px-3 py-2 text-sm font-bold text-slate-800">Bills ({account.bills.length})</p>
                                            {account.bills.length === 0 ? <p className="py-4 text-center text-sm text-slate-500">No bills in this period</p> : (
                                                <>
                                                    {/* Mobile / app */}
                                                    <div className="divide-y divide-slate-200 md:hidden">
                                                        {account.bills.map((b, i) => (
                                                            <div key={b._id} className="space-y-2 p-3 text-sm">
                                                                <div className="flex items-start justify-between gap-2">
                                                                    <span className="text-xs font-semibold text-slate-500">Sr No. {i + 1}</span>
                                                                    <span className="text-right"><span className="block break-all text-xs font-bold text-indigo-700">{b.bookingId}</span><span className="text-[11px] text-slate-500">{dayText(b.createdAt)}</span></span>
                                                                </div>
                                                                {formula(b)}
                                                                <div className="grid grid-cols-2 gap-2">{viewBtn(b)}{downloadBtn(b)}</div>
                                                                <p className="text-right text-xs">{status(b)}</p>
                                                            </div>
                                                        ))}
                                                    </div>
                                                    {/* Web */}
                                                    <table className="hidden w-full text-left text-sm md:table">
                                                        <thead className="bg-slate-50 text-xs font-bold text-slate-700">
                                                            <tr>
                                                                {['Sr No.', 'Bill / Date', 'Total Amount - Paid Amount = Balance Amount Due / Full Paid', 'View Or Print Bill', 'Bill Download', 'Status'].map(h => <th key={h} className="border-b border-slate-200 px-3 py-2">{h}</th>)}
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            {account.bills.map((b, i) => (
                                                                <tr key={b._id} className="border-b border-slate-100 align-middle">
                                                                    <td className="whitespace-nowrap px-3 py-2">Sr No. {i + 1}</td>
                                                                    <td className="px-3 py-2"><span className="block break-all font-semibold text-indigo-700">{b.bookingId}</span><span className="text-xs text-slate-500">{dayText(b.createdAt)}</span></td>
                                                                    <td className="px-3 py-2">{formula(b)}</td>
                                                                    <td className="px-3 py-2">{viewBtn(b)}</td>
                                                                    <td className="px-3 py-2">{downloadBtn(b)}</td>
                                                                    <td className="px-3 py-2 text-xs">{status(b)}</td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </>
                                            )}
                                        </div>

                                        {/* Payment Receive Option: one amount for the whole account (not bill wise). It is adjusted on the
                                            due bills, oldest first; payment modes = what the admin allowed for this seller (DB). */}
                                        <div className="overflow-hidden rounded-xl border border-slate-300">
                                            <p className="border-b border-slate-300 bg-sky-100 px-3 py-2 text-sm font-bold text-slate-800">Payment Receive Option</p>
                                            {dueBills.length === 0 ? <p className="py-4 text-center text-sm font-semibold text-emerald-600">No balance due</p> : (() => {
                                                const totalDue = Math.round(dueBills.reduce((s, b) => s + b.balance, 0) * 100) / 100;
                                                const payAmount = Math.round((Number(payInput) || 0) * 100) / 100;
                                                return (
                                                    <div className="space-y-3 p-3">
                                                        <div className="flex items-center justify-between gap-3 text-sm"><span className="font-bold text-slate-700">Total Outstanding Amount <span className="block text-xs font-semibold text-slate-500">कुल बकाया</span></span><span className="shrink-0 text-lg font-black text-amber-700">₹{fmt2(totalDue)}</span></div>
                                                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]">
                                                            <div className="relative">
                                                                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-slate-500">₹</span>
                                                                <input type="number" min="0" step="0.01" inputMode="decimal" value={payInput} onChange={(e) => setPayInput(e.target.value)} placeholder="Amount received" className="w-full rounded-lg border border-slate-200 py-2 pl-7 pr-3 text-sm font-bold text-slate-800 outline-none focus:border-purple-400" />
                                                            </div>
                                                            <button type="button" onClick={() => setPayInput(String(totalDue))} className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-bold text-indigo-700">Full Amount ₹{fmt2(totalDue)}</button>
                                                        </div>
                                                        <div className={`grid grid-cols-1 gap-2 ${payModes.length > 2 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`}>
                                                            {payModes.map(([m, l]) => <button key={m} type="button" onClick={() => setPayMode(m)} className={`rounded-lg border px-2 py-2 text-xs font-bold ${payModeShown === m ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-emerald-300 bg-white text-emerald-700'}`}>{l}</button>)}
                                                        </div>
                                                        {payModeShown === 'UPI' && (
                                                            <div className="space-y-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-center">
                                                                {user?.paymentQrCode && <img src={user.paymentQrCode} alt="Seller Payment QR" className="mx-auto h-40 w-40 rounded-xl border border-slate-200 bg-white object-contain" />}
                                                                {user?.paymentUpiId && <p className="break-all text-xs text-slate-600">UPI ID: <b>{user.paymentUpiId}</b></p>}
                                                                <p className="text-[11px] text-slate-500">{user?.paymentQrCode || user?.paymentUpiId ? 'Check that the payment is received, then click the button below.' : 'Please add your QR code or UPI ID in Profile.'}</p>
                                                            </div>
                                                        )}
                                                        {payAmount > totalDue + 0.01 && <p className="text-xs font-bold text-rose-600">Amount is more than the total outstanding ₹{fmt2(totalDue)}</p>}
                                                        <div className="flex items-center justify-between text-sm"><span className="font-bold text-slate-700">Balance after this payment</span><span className={`font-black ${totalDue - payAmount > 0 ? 'text-amber-700' : 'text-emerald-600'}`}>₹{fmt2(Math.max(0, totalDue - payAmount))}</span></div>
                                                        <button type="button" disabled={Boolean(busy) || !(payAmount > 0) || payAmount > totalDue + 0.01} onClick={() => receiveAccountPayment(payAmount)} className="w-full rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white shadow-md disabled:opacity-60">
                                                            {busy === 'receive' ? 'Saving…' : payModeShown === 'Online' ? `Pay ₹${fmt2(payAmount)} with Razorpay` : `${payModeShown === 'UPI' ? 'Payment' : 'Cash'} Received ₹${fmt2(payAmount)} - Save`}
                                                        </button>
                                                    </div>
                                                );
                                            })()}
                                        </div>
                                    </>
                                );
                            })()}

                            {/* Payment Statement: every amount received (date & time, bill, mode) */}
                            <div className="overflow-hidden rounded-xl border border-slate-300">
                                <p className="border-b border-slate-300 bg-sky-100 px-3 py-2 text-sm font-bold text-slate-800">Payment Statement</p>
                                {account.payments.length === 0 ? <p className="py-3 text-center text-sm text-slate-500">No payments in this period</p> : (
                                    <div className="divide-y divide-slate-100">
                                        {account.payments.map((p, i) => (
                                            <div key={i} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                                                <div className="min-w-0">
                                                    <p className="font-semibold text-slate-700">{modeText(p.mode)} <span className="break-all text-xs font-medium text-indigo-700">· {p.bookingId}</span></p>
                                                    <p className="text-[11px] text-slate-500">{dateTimeText(p.at)}</p>
                                                    {p.txnId && <p className="break-all text-[11px] font-semibold text-slate-600">Transaction ID: {p.txnId}</p>}
                                                </div>
                                                <span className="shrink-0 font-extrabold text-emerald-700">₹{fmt2(p.amount)}</span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                {/* This Payment Statement only: PDF / Excel / Mail */}
                                {account.payments.length > 0 && (
                                    <div className="grid grid-cols-3 gap-2 border-t border-slate-200 p-3">
                                        <button type="button" disabled={Boolean(busy)} onClick={() => handleStatement('pdf')} className="rounded-lg bg-purple-600 px-2 py-2 text-xs font-bold text-white disabled:opacity-60">PDF Download</button>
                                        <button type="button" disabled={Boolean(busy)} onClick={() => handleStatement('excel')} className="rounded-lg bg-emerald-600 px-2 py-2 text-xs font-bold text-white disabled:opacity-60">Excel Download</button>
                                        <button type="button" disabled={Boolean(busy)} onClick={() => handleStatement('mail')} className="rounded-lg border border-sky-300 bg-white px-2 py-2 text-xs font-bold text-sky-700 disabled:opacity-60">Mail</button>
                                    </div>
                                )}
                            </div>
                        </div>
                            ))}
                            {shareBar}
                        </>
                </div>
            </div>
        </div>,
        document.body
    );
};

export default UdharLedger;
