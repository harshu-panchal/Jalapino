import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import axiosInstance from '@core/api/axios';
import { eventConfigApi } from '../../services/eventConfigApi';

// Offline booking: the quotation being edited (from the Offline Quotation list) -> same number is updated.
export const OFFLINE_QUOTATION_REF_KEY = 'jalapino_offline_quotation_ref';
export const readQuotationRef = () => {
    try { return JSON.parse(sessionStorage.getItem(OFFLINE_QUOTATION_REF_KEY) || 'null'); } catch { return null; }
};
// Offline booking being edited from its invoice -> the same booking is updated ({ _id, bookingId, online, razorpayRefs }).
export const OFFLINE_BOOKING_EDIT_KEY = 'jalapino_offline_booking_edit';
export const readBookingEdit = () => {
    try { return JSON.parse(sessionStorage.getItem(OFFLINE_BOOKING_EDIT_KEY) || 'null'); } catch { return null; }
};
// Selected products in the format the offline booking page restores (productId, qty, variant, add-ons...).
export const toProductsDraft = (products) => (Array.isArray(products) ? products : [])
    .filter(p => p?._id)
    .map(({ _id, quantity, selectedColors = [], selectedVariant, price, salePrice, selectedAddOns = [] }) => ({
        productId: _id, quantity: Number(quantity) || 1, selectedColors, selectedVariant, price, salePrice, selectedAddOns,
    }));

// "Update Bill" (Event Reservations): a saved offline booking from the DB in the same format the offline checkout keeps.
export const getBookingUpdateDraft = (booking, seller, eventTypes = []) => {
    const bill = booking.offlineBill || {};
    const productsById = new Map((booking.editProducts || []).map(p => [String(p._id), p]));
    const itemRates = {};
    const selectedProducts = (booking.selectedProducts || []).map((line) => {
        const product = productsById.get(String(line.productId)) || { _id: String(line.productId), name: line.productName, price: line.price, gstType: line.gstType };
        const variant = line.selectedVariant || undefined;
        const liveVariant = variant ? (product.variants || []).find(v => (v.sku || v.name) === (variant.sku || variant.name)) : product.variants?.[0];
        // Price changed after the booking: the booked rate stays on the bill.
        const rate = Number(line.price) || 0;
        const rateOf = (v) => {
            const price = Number(v?.price ?? product.price) || 0;
            const sale = Number(v?.salePrice ?? product.salePrice) || 0;
            return sale > 0 && sale < price ? sale : price;
        };
        if (rateOf(variant || liveVariant) !== rate || rateOf(liveVariant) !== rate) itemRates[`${product._id}|${variant?.sku || variant?.name || ''}`] = { rate };
        return {
            ...product,
            quantity: Number(line.quantity) || 1,
            selectedColors: line.selectedColors || [],
            ...(variant ? { selectedVariant: variant } : {}),
            selectedAddOns: (line.selectedAddOns || []).map(({ name, price, isFixed }) => ({ name, price, ...(isFixed ? { isFixed } : {}) })),
        };
    });
    const detailsOff = booking.eventType === 'Offline Booking'; // saved with Booking Mode OFF
    const eventInfo = booking.eventInfo || {};
    const multipleEvents = detailsOff ? [] : (booking.multipleEvents || []).map(({ id, typeId, typeName, date, time, remarks }) => ({ id, typeId, typeName, date, time, remarks }));
    const date = detailsOff || !booking.eventDate ? '' : new Date(booking.eventDate).toISOString().slice(0, 10);
    const time = detailsOff ? '' : (booking.eventTime || '');
    const eventType = detailsOff ? '' : (booking.eventType || '');
    const type = eventTypes.find(t => t.name === eventType);
    const remarks = detailsOff ? '' : (booking.remarks || '');
    const location = (eventInfo.serviceLocationType === 'seller' ? eventInfo.sellerLocation : eventInfo.functionLocation) || eventInfo.functionLocation || eventInfo.sellerLocation || '';
    const category = booking.services?.[0]?.category;
    const roundOff = Number(bill.roundOff) || 0;
    const customer = bill.customer || {};
    return {
        checkout: {
            eventData: { eventType, date, time, remarks, multipleEvents, guestCount: booking.guestCount || 1, location, lat: eventInfo.lat, lng: eventInfo.lng, eventInfo },
            preferences: {},
            selectedCategories: [category ? String(category._id || category) : ''],
            selectedSeller: seller,
            selectedShop: booking.selectedShop?.uniqueCode || booking.selectedShop?.shopNo ? booking.selectedShop : null,
            selectedProducts,
            offlineMode: true,
            offlineEventDetailsOff: detailsOff,
            offlineCustomer: { name: customer.name || '', mobile: customer.mobile || '', address: customer.address || '' },
            offlineEditView: {
                selectedType: type ? (type.value || type._id) : eventType,
                filterDate: multipleEvents.length > 0 ? '' : date, filterEndDate: '', filterTime: multipleEvents.length > 0 ? '' : time,
                filterMultipleDates: multipleEvents, filterRemarks: remarks, eventInfo,
            },
        },
        bill: {
            charges: (bill.charges || []).map((c, i) => ({ id: i + 1, name: c.name, amount: String(c.amount), gst: Number(c.gst) || 0 })),
            discount: { type: bill.discount?.type === 'amount' ? 'amount' : 'percent', value: Number(bill.discount?.value) > 0 ? String(bill.discount.value) : '' },
            roundOff: { sign: roundOff < 0 ? -1 : 1, value: roundOff ? String(Math.abs(roundOff)) : '' },
            tcs: { on: Number(bill.tcs?.percent) > 0, percent: Number(bill.tcs?.percent) > 0 ? String(bill.tcs.percent) : '' },
            remarks: bill.remarks || '',
            itemRates,
        },
        edit: {
            _id: booking._id, bookingId: booking.bookingId, createdAt: booking.createdAt,
            total: Number(booking.totalAmount) || 0,
            balance: Math.max(0, Math.round(((Number(booking.totalAmount) || 0) - (Number(booking.amountPaid) || 0)) * 100) / 100),
            paid: booking.editPaid,
            razorpayRefs: (booking.razorpayPayments || []).map(p => p.paymentId).filter(Boolean),
        },
    };
};
// Keeps the booking for the offline checkout / offline booking page; returns the checkout state to open.
export const openBookingForUpdate = async (bookingId, sellerProfile) => {
    const [billRes, types, sellersRes] = await Promise.all([
        axiosInstance.get(`/seller/offline-bookings/${bookingId}/bill`, { params: { edit: '1' } }),
        eventConfigApi.getEventTypes().catch(() => []),
        // Same seller record as the offline booking page.
        axiosInstance.get('/events/sellers/search', { params: { q: sellerProfile?.shopName || sellerProfile?.name || '', offline: '1' } }).catch(() => null),
    ]);
    const booking = billRes?.data?.result;
    if (!booking?._id || !booking.editPaid) throw new Error('Could not open the booking');
    const sellerId = String(sellerProfile?._id || sellerProfile?.id || '');
    const sellers = Array.isArray(sellersRes?.data?.result) ? sellersRes.data.result : [];
    const seller = sellers.find(s => String(s._id) === sellerId) || { ...sellerProfile, _id: sellerId };
    const draft = getBookingUpdateDraft(booking, seller, Array.isArray(types) ? types : []);
    sessionStorage.setItem('jalapino_offline_event_checkout', JSON.stringify(draft.checkout));
    sessionStorage.setItem('jalapino_offline_quotation_bill', JSON.stringify(draft.bill));
    sessionStorage.setItem(`jalapino_offline_event_products_${sellerId}`, JSON.stringify(toProductsDraft(draft.checkout.selectedProducts)));
    sessionStorage.setItem(OFFLINE_BOOKING_EDIT_KEY, JSON.stringify(draft.edit));
    sessionStorage.removeItem(OFFLINE_QUOTATION_REF_KEY); // a saved booking is opened, not a quotation
    return draft.checkout;
};

const fmt2 = (v) => (Math.round((Number(v) || 0) * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Offline Quotation list of the seller: opened from the offline checkout and from the seller app dashboard.
const OfflineQuotationList = ({ open, onClose }) => {
    const navigate = useNavigate();
    const [quotationList, setQuotationList] = useState([]);
    const [quotationLoading, setQuotationLoading] = useState(false);
    const [quotationFilter, setQuotationFilter] = useState({ q: '', from: '', to: '' });
    useEffect(() => {
        if (!open) return undefined;
        const timer = setTimeout(async () => {
            setQuotationLoading(true);
            try {
                const res = await axiosInstance.get('/seller/offline-quotations', { params: { q: quotationFilter.q.trim() || undefined, from: quotationFilter.from || undefined, to: quotationFilter.to || undefined } });
                setQuotationList(res?.data?.results || res?.data?.result || []);
            } catch (error) {
                toast.error(error?.response?.data?.message || 'Could not load quotations');
            } finally {
                setQuotationLoading(false);
            }
        }, 350);
        return () => clearTimeout(timer);
    }, [open, quotationFilter]);
    // While the Offline Quotation list is open only the list scrolls, not the checkout page behind it.
    useEffect(() => {
        if (!open) return undefined;
        const html = document.documentElement;
        const prev = [document.body.style.overflow, html.style.overflow];
        document.body.style.overflow = 'hidden';
        html.style.overflow = 'hidden';
        return () => { document.body.style.overflow = prev[0]; html.style.overflow = prev[1]; };
    }, [open]);
    const quoteDate = (v) => (v ? new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
    const quoteTime = (v) => (v ? new Date(v).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }) : '');
    // Download Data: only Customer Name, Mobile No., Address, Date, Time (Excel opens the CSV).
    const handleQuotationData = () => {
        if (quotationList.length === 0) { toast.error('No quotations to download'); return; }
        const cell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const rows = [['Customer Name', 'Mobile No.', 'Address', 'Date', 'Time'], ...quotationList.map(q => [q.customerName, q.mobile, q.address, quoteDate(q.createdAt), quoteTime(q.createdAt)])];
        const blob = new Blob([`﻿${rows.map(r => r.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = 'Offline_Quotations.csv';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
    const fetchQuotation = async (id) => {
        const res = await axiosInstance.get(`/seller/offline-quotations/${id}`);
        const q = res?.data?.result;
        if (!q?._id) throw new Error('Quotation not found');
        return q;
    };
    const quotationPdfUrl = (q) => {
        const bytes = Uint8Array.from(atob(q.pdfData || ''), c => c.charCodeAt(0));
        return URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    };
    const handleQuotationPdf = async (row, print = false) => {
        try {
            const q = await fetchQuotation(row._id);
            const url = quotationPdfUrl(q);
            const download = () => {
                const a = document.createElement('a');
                a.href = url; a.download = `Quotation_${q.quotationNo}.pdf`;
                document.body.appendChild(a); a.click(); a.remove();
            };
            if (!print) { download(); return; }
            // Print: browser print of the same PDF (popup blocked, e.g. mobile app -> download instead).
            const win = window.open(url, '_blank');
            if (!win) { download(); return; }
            try { win.addEventListener('load', () => { try { win.print(); } catch { /* viewer prints */ } }); } catch { /* viewer prints */ }
        } catch (error) {
            toast.error(error?.response?.data?.message || error.message || 'Could not open the quotation');
        }
    };
    // Edit: opens the offline booking page with this quotation's details (same as coming back from checkout).
    const handleQuotationEdit = async (row) => {
        try {
            const q = await fetchQuotation(row._id);
            const draft = JSON.parse(q.draft || '{}');
            if (!draft?.checkout?.selectedSeller) throw new Error('This quotation can not be edited');
            const sellerId = draft.checkout.selectedSeller._id || 'seller';
            sessionStorage.setItem('jalapino_offline_event_checkout', JSON.stringify(draft.checkout));
            if (draft.bill) sessionStorage.setItem('jalapino_offline_quotation_bill', JSON.stringify(draft.bill));
            else sessionStorage.removeItem('jalapino_offline_quotation_bill');
            const productsDraft = Array.isArray(draft.products) && draft.products.length > 0 ? draft.products : toProductsDraft(draft.checkout.selectedProducts);
            if (productsDraft.length > 0) sessionStorage.setItem(`jalapino_offline_event_products_${sellerId}`, JSON.stringify(productsDraft));
            sessionStorage.setItem(OFFLINE_QUOTATION_REF_KEY, JSON.stringify({ id: q._id, quotationNo: q.quotationNo }));
            sessionStorage.removeItem(OFFLINE_BOOKING_EDIT_KEY); // a quotation is opened, not a saved booking
            sessionStorage.setItem('jalapino_offline_quotation_edit', '1');
            onClose();
            navigate('/seller/offline-booking');
        } catch (error) {
            toast.error(error?.response?.data?.message || error.message || 'Could not open the quotation');
        }
    };

    if (!open) return null;
    // Portal to <body>: the seller panel layout would otherwise push it off-center.
    return createPortal(
        <div className="fixed inset-0 z-[9999] flex items-stretch justify-center bg-black/50 sm:items-center sm:p-4 md:left-72" data-lenis-prevent data-lenis-prevent-touch onClick={() => onClose()}>
            <div className="flex h-full w-full max-w-[96rem] flex-col overflow-hidden bg-white shadow-xl sm:h-[88vh] sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
                <div className="flex items-center justify-between border-b px-4 py-3">
                    <h3 className="text-base font-bold text-slate-800">Offline Quotation <span className="text-xs font-semibold text-slate-500">({quotationList.length})</span></h3>
                    <button type="button" onClick={() => onClose()} className="h-8 w-8 rounded-full bg-slate-100 text-slate-600 font-bold">✕</button>
                </div>
                <div className="flex flex-col gap-2 border-b px-4 py-3 md:flex-row md:items-end">
                    <label className="flex-1 text-[11px] font-semibold text-slate-500">Search By Mob. No. ya Q No.
                        <input type="text" value={quotationFilter.q} onChange={(e) => setQuotationFilter(prev => ({ ...prev, q: e.target.value }))} placeholder="Mobile No. / Quotation No." className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 outline-none focus:border-purple-400" />
                    </label>
                    <div className="flex gap-2">
                        <label className="flex-1 text-[11px] font-semibold text-slate-500">From
                            <input type="date" value={quotationFilter.from} onChange={(e) => setQuotationFilter(prev => ({ ...prev, from: e.target.value }))} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-2 text-sm text-slate-800 outline-none focus:border-purple-400" />
                        </label>
                        <label className="flex-1 text-[11px] font-semibold text-slate-500">To
                            <input type="date" value={quotationFilter.to} min={quotationFilter.from || undefined} onChange={(e) => setQuotationFilter(prev => ({ ...prev, to: e.target.value }))} className="mt-1 w-full rounded-lg border border-slate-200 px-2 py-2 text-sm text-slate-800 outline-none focus:border-purple-400" />
                        </label>
                    </div>
                    <button type="button" onClick={handleQuotationData} className="w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-bold text-white active:scale-95 transition-transform md:w-auto">Download Data</button>
                </div>
                <div className="flex-1 overflow-auto overscroll-contain">
                    {/* Mobile / app: one card per quotation */}
                    <div className="space-y-3 p-3 md:hidden">
                        {quotationLoading ? (
                            <p className="py-6 text-center text-sm text-slate-500">Loading…</p>
                        ) : quotationList.length === 0 ? (
                            <p className="py-6 text-center text-sm text-slate-500">No quotations found</p>
                        ) : quotationList.map((q) => (
                            <div key={q._id} className="rounded-xl border border-slate-200 p-3 shadow-sm">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="min-w-0">
                                        <p className="break-words text-sm font-bold text-slate-800">{q.customerName || '-'}</p>
                                        <p className="text-xs text-slate-600">{q.mobile || '-'}</p>
                                    </div>
                                    {!q.billGenerated && <p className="shrink-0 text-sm font-black text-slate-800">₹{fmt2(q.amount)}</p>}
                                </div>
                                {q.address && <p className="mt-1 break-words text-xs text-slate-500">{q.address}</p>}
                                <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
                                    {!q.billGenerated && <span className="font-semibold text-indigo-700 break-all">{q.quotationNo}</span>}
                                    <span className="text-slate-500">{quoteDate(q.createdAt)} · {quoteTime(q.createdAt)}</span>
                                </div>
                                {!q.billGenerated && (<>
                                <div className="mt-2 space-y-0.5 text-xs text-slate-700">
                                    <p className="break-words"><span className="text-slate-500">Event Type: </span>{q.eventType || ''}</p>
                                    <p className="break-words"><span className="text-slate-500">Booking Date: </span>{q.bookingDate || ''}</p>
                                    <p className="whitespace-pre-line break-words"><span className="text-slate-500">Notes: </span>{q.notes || ''}</p>
                                </div>
                                <div className="mt-3 grid grid-cols-3 gap-2">
                                    <button type="button" onClick={() => handleQuotationPdf(q)} className="rounded-lg bg-purple-600 px-2 py-2 text-xs font-bold text-white">Download PDF</button>
                                    <button type="button" onClick={() => handleQuotationPdf(q, true)} className="rounded-lg border border-purple-200 px-2 py-2 text-xs font-bold text-purple-700">Print</button>
                                    <button type="button" onClick={() => handleQuotationEdit(q)} className="rounded-lg border border-amber-300 bg-amber-50 px-2 py-2 text-xs font-bold text-amber-700">Edit</button>
                                </div>
                                </>)}
                            </div>
                        ))}
                    </div>
                    {/* Web: table (Excel layout) */}
                    <table className="hidden w-full text-left text-sm md:table">
                        <thead className="sticky top-0 bg-sky-100 text-xs font-bold text-slate-700">
                            <tr>
                                {['Customer Name', 'Mobile No.', 'Address', 'Date', 'Time', 'Quotation No.', 'Event Type', 'Booking Date', 'Notes', 'Amount', 'Download PDF', 'Print', 'Edit'].map(h => <th key={h} className="whitespace-nowrap border-b px-3 py-2">{h}</th>)}
                            </tr>
                        </thead>
                        <tbody>
                            {quotationLoading ? (
                                <tr><td colSpan={13} className="px-3 py-6 text-center text-slate-500">Loading…</td></tr>
                            ) : quotationList.length === 0 ? (
                                <tr><td colSpan={13} className="px-3 py-6 text-center text-slate-500">No quotations found</td></tr>
                            ) : quotationList.map((q) => (
                                <tr key={q._id} className="border-b border-slate-100 align-top">
                                    <td className="px-3 py-2 font-semibold text-slate-800">{q.customerName || '-'}</td>
                                    <td className="whitespace-nowrap px-3 py-2">{q.mobile || '-'}</td>
                                    <td className="max-w-[200px] break-words px-3 py-2">{q.address || '-'}</td>
                                    <td className="whitespace-nowrap px-3 py-2">{quoteDate(q.createdAt)}</td>
                                    <td className="whitespace-nowrap px-3 py-2">{quoteTime(q.createdAt)}</td>
                                    {/* Generate Bill done: Quotation No. to Edit stay blank */}
                                    {q.billGenerated ? <td colSpan={8} /> : (<>
                                    <td className="whitespace-nowrap px-3 py-2 font-semibold text-indigo-700">{q.quotationNo}</td>
                                    <td className="max-w-[160px] break-words px-3 py-2">{q.eventType || ''}</td>
                                    <td className="max-w-[120px] px-3 py-2">{q.bookingDate || ''}</td>
                                    <td className="min-w-[140px] max-w-[220px] whitespace-pre-line break-words px-3 py-2">{q.notes || ''}</td>
                                    <td className="whitespace-nowrap px-3 py-2 font-bold">₹{fmt2(q.amount)}</td>
                                    <td className="px-3 py-2"><button type="button" onClick={() => handleQuotationPdf(q)} className="whitespace-nowrap rounded-lg bg-purple-600 px-3 py-1.5 text-xs font-bold text-white">Download PDF</button></td>
                                    <td className="px-3 py-2"><button type="button" onClick={() => handleQuotationPdf(q, true)} className="rounded-lg border border-purple-200 px-3 py-1.5 text-xs font-bold text-purple-700">Print</button></td>
                                    <td className="px-3 py-2"><button type="button" onClick={() => handleQuotationEdit(q)} className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-700">Edit</button></td>
                                    </>)}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>,
        document.body
    );
};

export default OfflineQuotationList;
