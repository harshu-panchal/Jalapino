import React, { useState, useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CelebrationIcon from '@mui/icons-material/Celebration';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import { motion } from 'framer-motion';
import { toast } from 'sonner';
import { customerApi } from '../../services/customerApi';
import axiosInstance from '@core/api/axios';
import { useSettings } from '@core/context/SettingsContext';
import { useAuth } from '@core/context/AuthContext';
import { getColorName } from '@/shared/utils/colorName';

const CHECKOUT_STATE_KEY = 'jalapino_plan_event_checkout';

const getProductPricing = (product) => {
    let basePrice = product?.selectedVariant?.price ?? product?.price;
    let baseSalePrice = product?.selectedVariant?.salePrice ?? product?.salePrice;
    let originalPrice = Number(basePrice) || 0;
    let salePrice = Number(baseSalePrice) || 0;

    const activeVariant = product?.selectedVariant || product?.variants?.[0];
    const hasAddOn = Boolean(activeVariant?.hasAddOn || product?.hasAddOn);
    const addOnType = activeVariant?.addOnType || product?.addOnType || 'fixed';

    // 1. Fixed add-ons (TOGAL 1: Price fixed - automatically included if hasAddOn is true)
    let fixedList = [];
    if (activeVariant?.fixedAddOns && activeVariant.fixedAddOns.length > 0) {
        fixedList = activeVariant.fixedAddOns;
    } else if (product?.fixedAddOns && product.fixedAddOns.length > 0) {
        fixedList = product.fixedAddOns;
    } else if (addOnType === 'fixed' && (activeVariant?.addOns?.length > 0 || product?.addOns?.length > 0)) {
        fixedList = activeVariant?.addOns || product?.addOns || [];
    }
    const validFixedList = fixedList.filter(item => item && (item.name?.trim() || item.price > 0));

    let fixedExtra = 0;
    if (hasAddOn && validFixedList.length > 0) {
        fixedExtra = validFixedList.reduce((sum, item) => sum + (Number(item.price) || 0), 0);
    }

    // 2. Click-box add-ons (TOGAL 2: Price click on box - optional, included when selected)
    let selectedClickBoxExtra = 0;
    if (product?.selectedAddOns && Array.isArray(product.selectedAddOns)) {
        const fixedNames = new Set(validFixedList.map(f => f.name?.trim().toLowerCase()));
        selectedClickBoxExtra = product.selectedAddOns
            .filter(item => !fixedNames.has(item.name?.trim().toLowerCase()))
            .reduce((sum, item) => sum + (Number(item.price) || 0), 0);
    }

    const totalAddOnExtra = fixedExtra + selectedClickBoxExtra;

    const hasSalePrice = salePrice > 0 && salePrice < originalPrice;
    const baseUnitPrice = hasSalePrice ? salePrice : originalPrice;
    return { originalPrice, unitPrice: baseUnitPrice + totalAddOnExtra, baseUnitPrice, hasSalePrice, fixedExtra, selectedClickBoxExtra, totalAddOnExtra };
};

// Plan My Event GST (product HSN from DB): 'exclusive' adds the GST % on top of the line amount,
// 'inclusive' means GST is already inside the price. Same formula as the backend booking total.
const getProductGst = (product, lineBase = 0) => {
    const hsn = product?.hsnId;
    const gstPercentage = hsn && typeof hsn === 'object' && hsn.status === 'active' ? (Number(hsn.gstPercentage) || 0) : 0;
    const gstType = product?.gstType === 'exclusive' ? 'exclusive' : 'inclusive';
    const gstAmount = gstType === 'exclusive' ? Math.round((Number(lineBase) || 0) * gstPercentage) / 100 : 0;
    return { gstPercentage, gstType, gstAmount };
};

const readSavedCheckoutState = (key = CHECKOUT_STATE_KEY) => {
    try {
        return JSON.parse(sessionStorage.getItem(key) || 'null');
    } catch {
        return null;
    }
};

// "Your Event Details" as [label, value] rows, ONLY for fields the customer filled
// (same rows as the Plan Summary on the seller page).
const getEventDetailRows = (info = {}) => {
    const type = String(info?.bookingType || '').toLowerCase();
    const fmtDate = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || ''))
        ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN')
        : (v || ''));
    const cap = (v) => (v ? String(v).charAt(0).toUpperCase() + String(v).slice(1) : '');
    const isSellerLocation = info?.serviceLocationType === 'seller';
    const rows = [
        ['Booking Type', cap(type)],
        ...(type === 'corporate' ? [
            ['Company Name', info?.corporateCompanyName],
            ['Contact Person', info?.corporateContactPerson],
            ['Mobile', info?.corporateMobile],
            ['GST Number', info?.corporateGstNumber],
        ] : type === 'couple' ? [
            ['Couple Names', info?.coupleNames || info?.primaryContactName],
            ['Marriage Anniversary Date', fmtDate(info?.anniversaryDate)],
        ] : [
            ['Event Person Name', info?.primaryContactName || info?.name],
            ['Gender', cap(info?.gender)],
            ['Date of Birth', fmtDate(info?.dateOfBirth)],
        ]),
        ['Phone', type !== 'corporate' ? info?.primaryPhone : ''],
        ['No. of Guests', info?.noOfGuests],
        [isSellerLocation ? 'Seller Location' : 'Function Location', isSellerLocation ? (info?.sellerLocation || info?.functionLocation) : info?.functionLocation],
    ];
    return rows.filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '' && String(value).trim() !== '0');
};

const EventCheckoutPage = () => {
    const { state: routeState, pathname } = useLocation();
    // Seller panel "Offline Booking" opens this same checkout at /seller/offline-booking/checkout.
    const isOfflineBooking = String(pathname || '').startsWith('/seller/');
    const backPath = isOfflineBooking ? '/seller/offline-booking' : '/plan-my-event';
    const state = routeState || readSavedCheckoutState(isOfflineBooking ? 'jalapino_offline_event_checkout' : CHECKOUT_STATE_KEY);
    const offlineCustomer = isOfflineBooking ? (state?.offlineCustomer || {}) : null;
    const navigate = useNavigate();
    const { settings } = useSettings();
    const { user, isAuthenticated } = useAuth();
    const eventData = state?.eventData;
    const preferences = state?.preferences;
    const selectedCategories = state?.selectedCategories;
    const selectedSeller = state?.selectedSeller;
    const selectedPackage = state?.selectedPackage;
    const selectedShop = state?.selectedShop;
    const selectedProducts = Array.isArray(state?.selectedProducts) ? state.selectedProducts : [];

    useEffect(() => {
        if (!eventData || !selectedCategories || !selectedSeller) {
            navigate(backPath);
        }
    }, [eventData, selectedCategories, selectedSeller, navigate, backPath]);

    const [isSending, setIsSending] = useState(false);
    // Selected product whose Cancellation & Refund details are open (line index).
    const [openPolicyIndex, setOpenPolicyIndex] = useState(null);
    const [, setCustomerProfile] = useState(null);

    useEffect(() => {
        if (isOfflineBooking) return; // offline: the customer is the walk-in customer entered by the seller
        customerApi.getProfile()
            .then(res => setCustomerProfile(res?.data?.result || {}))
            .catch(console.error);
    }, [isOfflineBooking]);

    // Calculate existing package/budget amount plus the selected catalog items.
    const baseAmount = selectedPackage
        ? selectedPackage.pricing * (parseInt(eventData?.guestCount, 10) || 1)
        : parseInt(eventData?.budget, 10) || 0;
    const selectedProductsSubtotal = Math.round(selectedProducts.reduce((sum, product) => {
        const pr = getProductPricing(product);
        const quantity = Number(product.quantity || 1);
        const lineBase = (pr.baseUnitPrice * quantity) + pr.totalAddOnExtra;
        return sum + lineBase + getProductGst(product, lineBase).gstAmount; // + GST when 'exclusive'
    }, 0) * 100) / 100;
    const totalAmount = baseAmount + selectedProductsSubtotal;

    // ── Offline booking only: Bill / Invoice (additional charges, discount after tax, TCS, round off, remarks) ──
    // All money is rounded to 2 decimals (paise) at every step so the screen and the PDF always match.
    const round2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
    const toNum = (v) => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? n : 0; };
    const fmt2 = (v) => round2(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const [billCharges, setBillCharges] = useState([]); // [{ id, name, amount, gst }]
    const [billDiscount, setBillDiscount] = useState({ type: 'percent', value: '' }); // the field the seller typed in
    const [billRoundOff, setBillRoundOff] = useState({ sign: 1, value: '' });
    const [billTcs, setBillTcs] = useState({ on: false, percent: '' });
    const [billRemarks, setBillRemarks] = useState('');
    const billChargeRows = billCharges.map(c => {
        const amount = round2(toNum(c.amount));
        const gstAmount = round2((amount * (Number(c.gst) || 0)) / 100);
        return { ...c, amount, gstAmount, total: round2(amount + gstAmount) };
    });
    const billChargesTotal = round2(billChargeRows.reduce((s, c) => s + c.total, 0));
    const billSubTotal = round2(totalAmount + billChargesTotal); // items (incl. taxes) + charges incl. GST
    const billDiscountAmount = Math.min(billSubTotal, round2(billDiscount.type === 'percent'
        ? (billSubTotal * Math.min(100, toNum(billDiscount.value))) / 100
        : toNum(billDiscount.value)));
    const billDiscountPercent = billSubTotal > 0 ? round2((billDiscountAmount / billSubTotal) * 100) : 0;
    const billAfterDiscount = round2(billSubTotal - billDiscountAmount);
    const billTcsAmount = billTcs.on ? round2((billAfterDiscount * toNum(billTcs.percent)) / 100) : 0;
    const billRoundOffAmount = round2(billRoundOff.sign * toNum(billRoundOff.value));
    const billGrandTotal = Math.max(0, round2(billAfterDiscount + billTcsAmount + billRoundOffAmount));
    // Udhar (credit) payment: only when the admin turned it ON for this seller (DB). Received now + Udhar balance = total.
    const [billUdhar, setBillUdhar] = useState({ on: false, received: '' });
    // Offline: the logged-in seller's profile is loaded fresh from the DB on every page load,
    // so an admin ON/OFF shows after a refresh of this page (no need to start the booking again).
    const udharAllowed = isOfflineBooking && Boolean(user?.udharPaymentEnabled ?? selectedSeller?.udharPaymentEnabled);
    const billUdharOn = udharAllowed && billUdhar.on;
    const billReceived = billUdharOn ? Math.min(billGrandTotal, round2(toNum(billUdhar.received))) : billGrandTotal;
    const billUdharAmount = billUdharOn ? round2(billGrandTotal - billReceived) : 0;
    // Mix payment (admin ON for this seller, DB): the amount paid now is split into Cash + Online.
    // With Udhar ON, only the 'Received Now' part is split; the rest stays Udhar.
    const [billMix, setBillMix] = useState({ on: false, cash: '' });
    const mixAllowed = isOfflineBooking && Boolean(user?.mixPaymentEnabled ?? selectedSeller?.mixPaymentEnabled);
    const billMixOn = mixAllowed && billMix.on;
    const billPayNow = billUdharOn ? billReceived : billGrandTotal;
    const billMixCash = billMixOn ? Math.min(billPayNow, round2(toNum(billMix.cash))) : 0;
    const billMixOnline = billMixOn ? round2(billPayNow - billMixCash) : 0;

    // Tax Invoice PDF (download / print). Item GST % comes from the product HSN (DB, /hsn/active);
    // Include: tax = amount - amount / (1 + GST%); Exclude: tax = GST% on top of the price. Totals are the same as the screen.
    const handleBill = async (mode = 'download') => {
        try {
            const { jsPDF } = await import('jspdf');
            let hsnRates = {};
            try {
                const res = await axiosInstance.get('/hsn/active');
                (res?.data?.results || res?.data?.result || []).forEach(h => { hsnRates[String(h._id)] = Number(h.gstPercentage) || 0; });
            } catch { hsnRates = {}; }

            const doc = new jsPDF('p', 'mm', 'a4');
            const W = doc.internal.pageSize.getWidth();
            const H = doc.internal.pageSize.getHeight();
            const M = 14;
            let y = 16;
            const money = (v) => `Rs. ${fmt2(v)}`;
            const num = (v) => fmt2(v);
            const ensure = (h) => { if (y + h > H - 16) { doc.addPage(); y = 16; } };
            const fmtDate = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || ''))
                ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' })
                : String(v || ''));
            // Amount in words (Indian system): rupees + paise
            const toWords = (amount) => {
                const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
                const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
                const two = (n) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`);
                const three = (n) => `${n >= 100 ? `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' : ''}` : ''}${n % 100 ? two(n % 100) : ''}`;
                const words = (n) => {
                    if (n === 0) return 'Zero';
                    const parts = [];
                    const crore = Math.floor(n / 10000000); n %= 10000000;
                    const lakh = Math.floor(n / 100000); n %= 100000;
                    const thousand = Math.floor(n / 1000); n %= 1000;
                    if (crore) parts.push(`${words(crore)} Crore`);
                    if (lakh) parts.push(`${two(lakh)} Lakh`);
                    if (thousand) parts.push(`${two(thousand)} Thousand`);
                    if (n) parts.push(three(n));
                    return parts.join(' ');
                };
                const total = round2(amount);
                const rupees = Math.floor(total);
                const paise = Math.round((total - rupees) * 100);
                return `${words(rupees)} Rupees${paise ? ` and ${two(paise)} Paise` : ''}`;
            };

            const now = new Date();
            const billNo = `BILL-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getTime()).slice(-6)}`;

            // Lines: products (GST from HSN; Include = inside the price, Exclude = added on top) + additional charges (amount + GST)
            const lines = selectedProducts.map((product) => {
                const quantity = Number(product.quantity || 1);
                const pricing = getProductPricing(product);
                const lineBase = round2((pricing.baseUnitPrice * quantity) + pricing.totalAddOnExtra);
                const hsnKey = String(product.hsnId?._id || product.hsnId || '');
                const productGst = getProductGst(product, lineBase);
                const gst = (product.hsnId && typeof product.hsnId === 'object') ? productGst.gstPercentage : (Number(hsnRates[hsnKey]) || 0);
                const amount = round2(lineBase + productGst.gstAmount);
                const taxable = productGst.gstType === 'exclusive' ? lineBase : round2(amount / (1 + gst / 100));
                return {
                    name: `${product.name || 'Item'}${product.selectedVariant?.name ? ` (${product.selectedVariant.name})` : ''}${pricing.totalAddOnExtra > 0 ? ` + Add-ons ${money(pricing.totalAddOnExtra)}` : ''}`,
                    qty: `${quantity} PCS`, qtyNum: quantity,
                    rate: round2(taxable / quantity), tax: round2(amount - taxable), gst, amount, taxable,
                };
            });
            if (baseAmount > 0) lines.push({ name: selectedPackage ? `${selectedPackage.template?.packageName || 'Package'}` : 'Budget', qty: '1', qtyNum: 1, rate: baseAmount, tax: 0, gst: 0, amount: round2(baseAmount), taxable: round2(baseAmount) });
            billChargeRows.forEach(c => lines.push({ name: String(c.name || '').trim() || 'Additional Charge', qty: '1', qtyNum: 1, rate: c.amount, tax: c.gstAmount, gst: Number(c.gst) || 0, amount: c.total, taxable: c.amount }));
            const totalQty = lines.reduce((s, l) => s + l.qtyNum, 0);
            const totalTax = round2(lines.reduce((s, l) => s + l.tax, 0));
            const totalAmountLines = round2(lines.reduce((s, l) => s + l.amount, 0));
            const taxableTotal = round2(totalAmountLines - totalTax);
            const byRate = {};
            lines.filter(l => l.gst > 0).forEach(l => { byRate[l.gst] = round2((byRate[l.gst] || 0) + l.tax); });

            // ── Header ──
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(0, 0, 0);
            doc.text('TAX INVOICE', M, y);
            const tw = doc.getTextWidth('TAX INVOICE');
            doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120, 120, 130);
            const tag = 'ORIGINAL FOR RECIPIENT';
            doc.setDrawColor(120, 120, 130); doc.rect(M + tw + 3, y - 3.6, doc.getTextWidth(tag) + 4, 5);
            doc.text(tag, M + tw + 5, y);
            y += 10;
            doc.setTextColor(0, 0, 0); doc.setFont('helvetica', 'bold'); doc.setFontSize(18);
            doc.text(String(selectedSeller?.shopName || selectedSeller?.name || ''), M, y);
            y += 6;
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
            const addrLines = doc.splitTextToSize(String(selectedSeller?.address || ''), W - M * 2);
            if (addrLines.length && addrLines[0]) { doc.text(addrLines, M, y); y += addrLines.length * 4.3; }
            if (selectedSeller?.phone) { doc.text(`Mobile: ${selectedSeller.phone}`, M, y); y += 4.3; }
            if (String(selectedSeller?.gstNumber || '').trim()) {
                doc.setFont('helvetica', 'bold'); doc.text('GSTIN:', M, y);
                doc.setFont('helvetica', 'normal'); doc.text(String(selectedSeller.gstNumber).trim(), M + 13, y); y += 4.3;
            }
            y += 2;
            doc.setFillColor(0, 0, 0); doc.rect(M, y, W - M * 2, 2, 'F'); y += 2;
            doc.setFillColor(229, 229, 229); doc.rect(M, y, W - M * 2, 10, 'F');
            doc.setFontSize(9.5);
            doc.setFont('helvetica', 'bold'); doc.text('Invoice No.:', M + 4, y + 6.3);
            doc.setFont('helvetica', 'normal'); doc.text(billNo, M + 26, y + 6.3);
            const dateText = now.toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' });
            doc.text(dateText, W - M - 4, y + 6.3, { align: 'right' });
            doc.setFont('helvetica', 'bold'); doc.text('Invoice Date:', W - M - 4 - doc.getTextWidth(dateText) - 2, y + 6.3, { align: 'right' });
            y += 16;

            // ── Bill To / Ship To ──
            const half = (W - M * 2) / 2;
            const colX = M + half + 4;
            let yL = y; let yR = y;
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
            doc.text('BILL TO', M, yL); doc.text('SHIP TO', colX, yR);
            yL += 6; yR += 6;
            doc.setFontSize(10);
            doc.text(String(offlineCustomer?.name || 'Cash Sale'), M, yL); doc.text(String(offlineCustomer?.name || 'Cash Sale'), colX, yR);
            yL += 5; yR += 5;
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
            if (offlineCustomer?.mobile) { doc.text(`Mobile: ${offlineCustomer.mobile}`, M, yL); yL += 4.5; }
            if (selectedSeller?.state) { doc.text(`Place of Supply: ${selectedSeller.state}`, M, yL); yL += 4.5; }
            if (String(offlineCustomer?.address || '').trim()) {
                const a = doc.splitTextToSize(String(offlineCustomer.address).trim(), half - 6);
                doc.text(a, colX, yR); yR += a.length * 4.5;
            }
            const eventLines = [
                eventData?.eventType && eventData.eventType !== 'Not selected' ? `Event: ${eventData.eventType}` : '',
                ...(Array.isArray(eventData?.multipleEvents) && eventData.multipleEvents.length > 0
                    ? eventData.multipleEvents.map(item => `Date: ${fmtDate(item.date)}${item.time ? ` at ${item.time}` : ''}`)
                    : [eventData?.date ? `Date: ${fmtDate(eventData.date)}${eventData?.time ? ` at ${eventData.time}` : ''}` : '']),
            ].filter(Boolean);
            eventLines.forEach(t => { doc.text(t, colX, yR); yR += 4.5; });
            y = Math.max(yL, yR) + 4;

            // ── Items table ──
            const cQty = M + 105; const cRate = M + 130; const cTax = M + 155; const cAmt = W - M - 2;
            const tableHead = () => {
                doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.5); doc.line(M, y, W - M, y);
                y += 6;
                doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5);
                doc.text('ITEMS/SERVICES', M + 2, y);
                doc.text('QTY.', cQty, y, { align: 'right' }); doc.text('RATE', cRate, y, { align: 'right' });
                doc.text('TAX', cTax, y, { align: 'right' }); doc.text('AMOUNT', cAmt, y, { align: 'right' });
                y += 3; doc.line(M, y, W - M, y); doc.setLineWidth(0.2);
                y += 6;
            };
            tableHead();
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
            lines.forEach((l) => {
                const nameLines = doc.splitTextToSize(l.name, cQty - M - 22);
                const h = Math.max(nameLines.length * 4.5, l.gst > 0 ? 8 : 4.5) + 3;
                if (y + h > H - 20) { doc.addPage(); y = 16; tableHead(); doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); }
                doc.text(nameLines, M + 2, y);
                doc.text(l.qty, cQty, y, { align: 'right' });
                doc.text(num(l.rate), cRate, y, { align: 'right' });
                doc.text(num(l.tax), cTax, y, { align: 'right' });
                if (l.gst > 0) { doc.setFontSize(7.5); doc.setTextColor(100, 100, 100); doc.text(`(${l.gst}%)`, cTax, y + 3.8, { align: 'right' }); doc.setFontSize(9.5); doc.setTextColor(0, 0, 0); }
                doc.text(num(l.amount), cAmt, y, { align: 'right' });
                y += h - 3;
                doc.setDrawColor(220, 220, 220); doc.line(M, y, W - M, y);
                y += 6;
            });
            ensure(14);
            y += 2;
            doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.5); doc.line(M, y, W - M, y);
            y += 6;
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
            doc.text('SUBTOTAL', M + 2, y);
            doc.text(String(totalQty), cQty, y, { align: 'right' });
            doc.text(money(totalTax), cTax, y, { align: 'right' });
            doc.text(money(totalAmountLines), cAmt, y, { align: 'right' });
            y += 3; doc.line(M, y, W - M, y); doc.setLineWidth(0.2);
            y += 6;

            // ── Left: remarks · Right: tax summary & totals ──
            const startY = y;
            const lx = M + 2; const rLabel = W - M - 40; const rVal = W - M - 2;
            let yr = startY;
            const sumRow = (label, value, bold = false) => {
                doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(bold ? 10 : 9.5);
                doc.text(label, rLabel, yr, { align: 'right' }); doc.text(value, rVal, yr, { align: 'right' });
                yr += 5;
            };
            sumRow('Taxable Amount', money(taxableTotal));
            Object.keys(byRate).map(Number).sort((a, b) => a - b).forEach(rate => {
                const cgst = round2(byRate[rate] / 2);
                const sgst = round2(byRate[rate] - cgst);
                sumRow(`CGST @${rate / 2}%`, money(cgst));
                sumRow(`SGST @${rate / 2}%`, money(sgst));
            });
            if (billDiscountAmount > 0) sumRow(`Discount After Tax (${billDiscountPercent}%)`, `- ${money(billDiscountAmount)}`);
            if (billTcsAmount > 0) sumRow(`TCS @${toNum(billTcs.percent)}%`, money(billTcsAmount));
            if (billRoundOffAmount !== 0) sumRow('Round Off', `${billRoundOffAmount > 0 ? '+' : '-'} ${money(Math.abs(billRoundOffAmount))}`);
            doc.setDrawColor(120, 120, 120); doc.line(rLabel - 45, yr - 2.5, rVal, yr - 2.5); yr += 2;
            sumRow('Total Amount', money(billGrandTotal), true);
            doc.line(rLabel - 45, yr - 2.5, rVal, yr - 2.5); yr += 2;
            if (billUdharOn) {
                sumRow('Received', money(billReceived));
                sumRow('Udhar (Balance)', money(billUdharAmount), true);
            }
            if (billMixOn) {
                sumRow('Paid in Cash', money(billMixCash));
                sumRow('Paid Online', money(billMixOnline));
            }
            const advancePercent = Number(selectedSeller?.advancePaymentPercentage);
            if (selectedSeller?.advanceBookingEnabled && advancePercent > 0) {
                sumRow(`Advance Token (${advancePercent}%)`, money(Math.round((totalAmount * advancePercent) / 100)));
            }
            yr += 4;
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
            doc.text('Total Amount (in words)', rVal, yr, { align: 'right' }); yr += 5;
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
            const wordsLines = doc.splitTextToSize(toWords(billGrandTotal), 85);
            wordsLines.forEach(t => { doc.text(t, rVal, yr, { align: 'right' }); yr += 4.5; });

            let yl = startY;
            if (billRemarks.trim()) {
                doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
                doc.text('REMARKS', lx, yl); yl += 5;
                doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
                const r = doc.splitTextToSize(billRemarks.trim(), 80);
                doc.text(r, lx, yl); yl += r.length * 4.5;
            }

            const fileName = `Bill_${billNo}.pdf`;
            if (mode === 'print') {
                doc.autoPrint();
                const win = window.open(doc.output('bloburl'), '_blank');
                if (!win) doc.save(fileName); // popup blocked (e.g. mobile app) -> download instead
            } else {
                doc.save(fileName);
            }
        } catch (error) {
            console.error('Bill PDF failed:', error);
            toast.error('Could not create the bill. Please try again.');
        }
    };

    const handleSendRequest = async () => {
        if (!isAuthenticated && !user) {
            toast.error("Please login or signup first to send request.");
            navigate('/login', { state: { from: '/plan-my-event/checkout' } });
            return;
        }

        setIsSending(true);
        toast.loading("Sending Request to Providers...", { id: 'booking' });
        try {
            await customerApi.createEventBooking({
                eventData,
                preferences,
                selectedCategories,
                sellerId: selectedSeller._id,
                selectedShop: selectedShop ? {
                    uniqueCode: selectedShop.uniqueCode || '',
                    shopNo: selectedShop.shopNo || '',
                    bookingType: selectedShop.bookingType || 'MULTIPLE',
                    capacityType: selectedShop.capacityType || '',
                    minimum: Number(selectedShop.minimum || 0),
                    maximum: Number(selectedShop.maximum || selectedShop.totalCapacity || 0),
                    totalCapacity: Number(selectedShop.totalCapacity || 0)
                } : null,
                packageId: selectedPackage?._id,
                paymentMethod: 'ONLINE', // Will be finalized at payment time
                amount: baseAmount,
                selectedProducts: selectedProducts.map(product => {
                    const pricing = getProductPricing(product);
                    return {
                        productId: product._id,
                        quantity: Number(product.quantity || 1),
                        price: pricing.baseUnitPrice,
                        selectedColors: product.selectedColors || [],
                        selectedVariant: product.selectedVariant || product.variants?.[0] || null,
                        uniqueCode: (product.selectedVariant || product.variants?.[0])?.uniqueCode || product.uniqueCode || '',
                        shopNo: (product.selectedVariant || product.variants?.[0])?.shopNo || product.shopNo || '',
                        selectedAddOns: product.selectedAddOns || []
                    };
                })
            });
            sessionStorage.removeItem(CHECKOUT_STATE_KEY);
            sessionStorage.removeItem(`jalapino_plan_event_products_${selectedSeller._id}`);
            toast.success("Request Sent! Awaiting Seller Approval.", { id: 'booking' });
            navigate('/orders?tab=events', { state: { tab: 'events' } }); // Go to orders page with Events tab active
        } catch (error) {
            const status = error?.response?.status;
            let apiMessage = error?.response?.data?.message || "Failed to send request.";
            if (status === 401 || apiMessage.toLowerCase().includes('unauthorized') || apiMessage.toLowerCase().includes('token')) {
                apiMessage = "Please login or signup first.";
                navigate('/login', { state: { from: '/plan-my-event/checkout' } });
            }
            toast.error(apiMessage, { id: 'booking' });
            setIsSending(false);
        }
    };

    return (
        <div className="min-h-screen bg-slate-50 flex flex-col font-sans">
            <div className="sticky top-0 left-0 right-0 h-16 bg-white z-50 flex items-center px-4 shadow-sm shrink-0">
                    <button onClick={() => navigate(backPath)} className="p-2 -ml-2 rounded-full hover:bg-slate-100 transition-colors">
                    <ArrowBackIcon />
                </button>
                <div className="ml-2">
                    <h1 className="text-lg font-bold text-slate-800 leading-tight">Event Checkout</h1>
                    <p className="text-[10px] text-slate-500 font-medium">{isOfflineBooking ? 'Offline Booking' : 'Secure your booking'}</p>
                </div>
            </div>

            <div className={`flex-1 overflow-y-auto ${isOfflineBooking ? 'pb-8' : 'pb-32'}`}>
                <div className="max-w-xl mx-auto p-4 space-y-6">

                    {/* Seller GST number (only when the seller filled it in Profile) */}
                    {String(selectedSeller?.gstNumber || '').trim() && (
                        <div className="bg-white px-5 py-3 rounded-2xl shadow-sm border border-purple-100 flex items-center justify-between gap-4">
                            <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider shrink-0">🧾 Seller GST No</span>
                            <span className="font-semibold text-slate-800 break-words text-right min-w-0">{String(selectedSeller.gstNumber).trim()}</span>
                        </div>
                    )}

                    {/* Offline booking: walk-in customer entered by the seller */}
                    {isOfflineBooking && (
                        <div className="bg-white p-5 rounded-2xl shadow-sm border border-purple-100">
                            <h2 className="font-bold text-lg text-slate-800 mb-4 border-b pb-2 flex items-center gap-2">
                                <span>👤</span> Customer Details
                            </h2>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                {[
                                    ['Customer Name', offlineCustomer?.name],
                                    ['Customer Mobile No', offlineCustomer?.mobile],
                                    ['Customer Address', offlineCustomer?.address],
                                ].filter(([, value]) => String(value || '').trim()).map(([label, value]) => (
                                    <div key={label} className="min-w-0">
                                        <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider block mb-1">{label}</span>
                                        <span className="font-semibold text-slate-800 break-words">{value}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Customer Event Details Card */}
                    {(() => {
                        // Exactly what the customer filled for this booking (same rows as Plan Summary).
                        const rows = getEventDetailRows(eventData?.eventInfo || {});
                        if (rows.length === 0) return null;

                        return (
                            <div className="bg-white p-5 rounded-2xl shadow-sm border border-purple-100 relative overflow-hidden">
                                <div className="absolute top-0 right-0 p-4 opacity-5">
                                    <CelebrationIcon sx={{ fontSize: 100 }} />
                                </div>
                                <h2 className="font-bold text-lg text-slate-800 mb-4 border-b pb-2 flex items-center gap-2">
                                    <span>🎉</span> Your Event Details
                                </h2>
                                <div className="grid grid-cols-2 gap-4">
                                    {rows.map(([label, value]) => (
                                        <div key={label} className="min-w-0">
                                            <span className="text-[10px] font-black text-slate-500 uppercase tracking-wider block mb-1">{label}</span>
                                            <span className="font-semibold text-slate-800 break-words">{value}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        );
                    })()}

                    {/* Summary Card */}
                    <div className="bg-white p-5 rounded-2xl shadow-sm border border-slate-100">
                        <h2 className="font-bold text-lg text-slate-800 mb-4 border-b pb-2">Booking Summary</h2>
                        <div className="space-y-3">
                            {/* Only filled values are shown (no empty rows). */}
                            {eventData?.eventType && (
                                <div className="flex justify-between">
                                    <span className="text-slate-500">Event Type</span>
                                    <span className="font-semibold text-slate-800 capitalize">{eventData.eventType}</span>
                                </div>
                            )}
                            {Array.isArray(eventData?.multipleEvents) && eventData.multipleEvents.length > 0 ? (
                                <div>
                                    <span className="text-slate-500">Dates & Remarks</span>
                                    <div className="mt-1 space-y-1">
                                        {eventData.multipleEvents.map((item, idx) => (
                                            <div key={item.id || idx} className="flex flex-col gap-0.5 rounded-lg bg-slate-50 px-2 py-1 sm:flex-row sm:justify-between sm:gap-3">
                                                <span className="font-semibold text-slate-700">{item.typeName || ''}</span>
                                                <span className="min-w-0 break-words font-semibold text-slate-800 sm:text-right">
                                                    {`${item.date ? new Date(`${String(item.date).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN') : ''}${item.time ? ` at ${item.time}` : ""}`}
                                                    {String(item.remarks || '').trim() && <span className="block text-xs font-medium italic text-slate-500">📝 {item.remarks}</span>}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            ) : eventData?.date && (
                                <>
                                    <div className="flex justify-between gap-4">
                                        <span className="shrink-0 text-slate-500">Booking Date</span>
                                        <span className="font-semibold text-slate-800 text-right">
                                            {/^\d{4}-\d{2}-\d{2}/.test(String(eventData.date))
                                                ? new Date(`${String(eventData.date).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' })
                                                : eventData.date}
                                        </span>
                                    </div>
                                    {eventData.time && (
                                        <div className="flex justify-between gap-4">
                                            <span className="shrink-0 text-slate-500">Booking Time Slot</span>
                                            <span className="font-semibold text-slate-800 text-right">{eventData.time}</span>
                                        </div>
                                    )}
                                    {String(eventData.remarks || '').trim() && (
                                        <div className="flex justify-between gap-4">
                                            <span className="shrink-0 text-slate-500">Remarks / Occasion</span>
                                            <span className="min-w-0 break-words font-semibold text-slate-800 text-right">{eventData.remarks}</span>
                                        </div>
                                    )}
                                </>
                            )}
                            {eventData?.eventInfo?.noOfGuests && (
                                <div className="flex justify-between">
                                    <span className="text-slate-500">Guests</span>
                                    <span className="font-semibold text-slate-800">
                                        {`${eventData.eventInfo.noOfGuests} People${selectedShop && (selectedShop.minimum || selectedShop.maximum || selectedShop.totalCapacity) ? ` (Limit: ${selectedShop.minimum || 1}-${selectedShop.maximum || selectedShop.totalCapacity || 'Max'})` : ''}`}
                                    </span>
                                </div>
                            )}
                            {selectedShop && (
                                <div className="flex justify-between items-center bg-purple-50 p-2.5 rounded-xl border border-purple-200">
                                    <span className="text-purple-900 font-bold text-xs">📍 Selected Shop/Area</span>
                                    <span className="font-extrabold text-purple-700 text-xs">
                                        {(() => {
                                            // Alag-alag hall wale variants select hon to sabhi hall dikhao (sirf pehla nahi).
                                            const hallNames = [];
                                            selectedProducts.forEach(p => {
                                                const v = p.selectedVariant || p.variants?.[0];
                                                if (!String(v?.capacityType || p?.capacityType || '').toUpperCase().includes('SHOP')) return;
                                                const label = String(v?.uniqueCode || p?.uniqueCode || '').trim();
                                                if (label && !hallNames.includes(label)) hallNames.push(label);
                                            });
                                            return hallNames.length > 1 ? hallNames.join(', ') : (selectedShop.uniqueCode || `Shop ${selectedShop.shopNo}`);
                                        })()}
                                    </span>
                                </div>
                            )}
                            {selectedPackage ? (
                                <div className="flex justify-between border-t pt-3 mt-3">
                                    <span className="text-slate-500">Selected Package</span>
                                    <div className="text-right">
                                        <span className="font-bold text-slate-800 block">{selectedPackage.template?.packageName}</span>
                                        <span className="text-xs text-slate-500">₹{selectedPackage.pricing}/guest</span>
                                    </div>
                                </div>
                            ) : (
                                <div className="flex justify-between">
                                    <span className="text-slate-500">Selected Services</span>
                                    <span className="font-semibold text-slate-800">{selectedCategories?.length} Services</span>
                                </div>
                            )}
                            {selectedProducts.map((product, idx) => {
                                const quantity = Number(product.quantity || 1);
                                const pricing = getProductPricing(product);
                                const lineBase = (pricing.baseUnitPrice * quantity) + pricing.totalAddOnExtra;
                                const lineGst = getProductGst(product, lineBase);
                                const lineTotal = Math.round((lineBase + lineGst.gstAmount) * 100) / 100;
                                const lineOriginalTotal = (pricing.originalPrice * quantity) + pricing.totalAddOnExtra + lineGst.gstAmount;
                                const variantKey = product.selectedVariant?.sku || product.selectedVariant?.name || idx;
                                return (
                                    <div key={`${product._id}-${variantKey}`} className="flex flex-col text-sm">
                                        <div className="flex justify-between">
                                            <span className="text-slate-500">
                                                {product.name}
                                                {product.selectedVariant?.name ? ` (${product.selectedVariant.name})` : ''} × {quantity}
                                            </span>
                                            <span className="flex items-center gap-2 font-semibold text-slate-800">
                                                {pricing.hasSalePrice && lineOriginalTotal > lineTotal && (
                                                    <span className="text-xs text-slate-400 line-through">₹{lineOriginalTotal.toLocaleString()}</span>
                                                )}
                                                <span>₹{lineTotal.toLocaleString()}</span>
                                            </span>
                                        </div>
                                        <span className="text-[10px] font-semibold text-slate-500 pl-2">
                                            ({quantity} × ₹{pricing.baseUnitPrice.toLocaleString('en-IN')})
                                        </span>
                                        {lineGst.gstPercentage > 0 && (
                                            <span className="text-[10px] font-semibold text-slate-500 pl-2">
                                                {lineGst.gstType === 'exclusive'
                                                    ? `+ GST ${lineGst.gstPercentage}% (Exclude): ₹${lineGst.gstAmount.toLocaleString('en-IN')}`
                                                    : `GST ${lineGst.gstPercentage}% (Include in price)`}
                                            </span>
                                        )}
                                        {Array.isArray(product.selectedColors) && product.selectedColors.length > 0 && (
                                            <span className="flex flex-wrap items-center gap-1 text-[10px] font-bold text-slate-600 pl-2 mt-0.5">
                                                🎨 Colors:
                                                {product.selectedColors.map((c) => (
                                                    <span key={c} title={c} className="inline-flex items-center gap-1 border border-slate-200 rounded px-1 py-0.5 bg-white">
                                                        <span className="w-2.5 h-2.5 rounded-full border border-slate-300" style={{ backgroundColor: c }} />{getColorName(c)}
                                                    </span>
                                                ))}
                                            </span>
                                        )}
                                        {(product.selectedVariant?.minimum || product.selectedVariant?.maximum || product.selectedVariant?.totalCapacity) && (
                                            <span className="text-[10px] font-bold text-purple-700 pl-2">
                                                👥 Cap: Min = {product.selectedVariant.minimum || 1}, Max = {product.selectedVariant.maximum || product.selectedVariant.totalCapacity || 'No limit'}
                                            </span>
                                        )}
                                        {product.selectedAddOns?.length > 0 && (
                                            <div className="flex flex-wrap gap-1 text-[11px] text-purple-700 pl-2 mt-0.5">
                                                {product.selectedAddOns.map((ad, aIndex) => (
                                                    <span key={aIndex} className="bg-purple-50 border border-purple-200 px-1.5 py-0.2 rounded">
                                                        + {ad.name} (₹{ad.price})
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                        {(String(product.cancellationPolicy || '').trim() !== '' || (product.cancellationRules || []).length > 0) && (() => {
                                            const isOpen = openPolicyIndex === idx;
                                            const policyText = String(product.cancellationPolicy || '').trim();
                                            const rules = [...(product.cancellationRules || [])].sort((a, b) => b.hoursBefore - a.hoursBefore);
                                            const refundRows = rules.map((r, i) => ({
                                                label: i === 0 ? `${r.hoursBefore}+ hrs before event` : `${r.hoursBefore}–${rules[i - 1].hoursBefore} hrs before event`,
                                                percent: Math.min(100, Math.max(0, Number(r.refundPercent) || 0)),
                                            }));
                                            const last = rules[rules.length - 1];
                                            if (last && Number(last.hoursBefore) > 0) refundRows.push({ label: `Less than ${last.hoursBefore} hrs before event`, percent: 0 });
                                            return (
                                                <div className="mt-1.5 ml-2 sm:max-w-sm rounded-lg border border-rose-100 bg-rose-50/70 p-2 text-[10px]">
                                                    <p className="font-bold uppercase tracking-wider text-rose-800">Cancellation & Refund</p>
                                                    <p className="text-rose-700">Refund depends on how early you cancel before the event.</p>
                                                    <button
                                                        type="button"
                                                        onClick={() => setOpenPolicyIndex(isOpen ? null : idx)}
                                                        className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-md border border-purple-300 bg-white px-2 py-1.5 text-[10px] font-bold text-purple-700 hover:bg-purple-50"
                                                    >
                                                        {isOpen ? 'Hide' : 'View'} Policy, Cancel & Refund
                                                        <span className={`inline-block transition-transform ${isOpen ? 'rotate-180' : ''}`}>▾</span>
                                                    </button>
                                                    {isOpen && (
                                                        <div className="mt-1.5 space-y-1.5">
                                                            {policyText !== '' && (
                                                                <div className="rounded-md border border-slate-100 bg-white p-2">
                                                                    <p className="mb-0.5 font-bold uppercase tracking-wider text-purple-800">Policy</p>
                                                                    <p className="whitespace-pre-line text-slate-600">{policyText}</p>
                                                                </div>
                                                            )}
                                                            {refundRows.length > 0 && (
                                                                <div className="rounded-md border border-slate-100 bg-white p-2">
                                                                    <p className="mb-1 font-bold uppercase tracking-wider text-purple-800">Cancel & Refund</p>
                                                                    <div className="space-y-1">
                                                                        {refundRows.map((row, rowIndex) => {
                                                                            const tone = row.percent >= 100
                                                                                ? ['bg-emerald-50', 'bg-emerald-500', 'bg-emerald-100 text-emerald-700']
                                                                                : row.percent > 0
                                                                                    ? ['bg-amber-50', 'bg-amber-500', 'bg-amber-100 text-amber-700']
                                                                                    : ['bg-rose-50', 'bg-rose-500', 'bg-rose-100 text-rose-700'];
                                                                            return (
                                                                                <div key={rowIndex} className={`flex items-center gap-2 rounded-md px-2 py-1.5 ${tone[0]}`}>
                                                                                    <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone[1]}`} />
                                                                                    <div className="min-w-0 flex-1">
                                                                                        <p className="font-semibold text-slate-700">{row.label}</p>
                                                                                        <p className="text-[9px] text-slate-500">{row.percent > 0 ? `${row.percent}% of the amount you pay` : 'No amount refunded'}</p>
                                                                                    </div>
                                                                                    <span className={`shrink-0 rounded-full px-1.5 py-0.5 text-[9px] font-bold ${tone[2]}`}>
                                                                                        {row.percent > 0 ? `${row.percent}% refund` : 'No refund'}
                                                                                    </span>
                                                                                </div>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })()}
                                    </div>
                                );
                            })}
                            {selectedProducts.length > 0 && (
                                <div className="flex justify-between text-xs border-t pt-2">
                                    <span className="text-slate-500">Product subtotal</span>
                                    <span className="font-semibold text-slate-800">₹{selectedProductsSubtotal.toLocaleString()}</span>
                                </div>
                            )}
                        </div>

                        <div className="mt-4 pt-4 border-t border-slate-100 flex flex-col space-y-2">
                            <div className="flex justify-between items-center">
                                <span className="font-bold text-slate-800">Total Amount</span>
                                <span className="font-bold text-lg text-slate-500">₹{totalAmount.toLocaleString()}</span>
                            </div>
                            <p className="text-right text-[10px] font-medium text-slate-400 -mt-1">Inclusive of all taxes</p>
                            {(() => {
                                const isAdvanceEnabled = Boolean(selectedSeller?.advanceBookingEnabled);
                                const sellerPercent = Number(selectedSeller?.advancePaymentPercentage);

                                if (!isAdvanceEnabled || isNaN(sellerPercent) || sellerPercent <= 0) return null;

                                const advancePercent = sellerPercent;

                                return (
                                    <div className="flex justify-between items-center bg-purple-50 p-3 rounded-xl border border-purple-100">
                                        <div className="flex flex-col">
                                            <span className="font-black text-purple-900">Advance Token to Pay Later</span>
                                            <span className="text-[10px] text-purple-600 font-bold uppercase tracking-wider">
                                                ({advancePercent}% required to confirm)
                                            </span>
                                        </div>
                                        <span className="font-black text-xl text-purple-700">
                                            ₹{Math.round((totalAmount * advancePercent) / 100).toLocaleString('en-IN')}
                                        </span>
                                    </div>
                                );
                            })()}
                        </div>
                    </div>

                    {/* Offline booking: Bill / Invoice (additional charges, discount after tax, round off, TCS, remarks) */}
                    {isOfflineBooking && (
                        <div className="bg-white p-5 rounded-2xl shadow-sm border border-purple-100 space-y-4">
                            <h2 className="font-bold text-lg text-slate-800 border-b pb-2 flex items-center gap-2"><span>🧾</span> Bill / Invoice</h2>

                            <div className="flex justify-between text-sm">
                                <span className="text-slate-500">Item Total (incl. taxes)</span>
                                <span className="font-semibold text-slate-800">₹{fmt2(totalAmount)}</span>
                            </div>

                            {/* Additional charges */}
                            <div className="space-y-2">
                                <div className="flex items-center justify-between">
                                    <span className="text-[11px] font-black uppercase tracking-wider text-slate-600">Add Additional Charges</span>
                                    <button type="button" onClick={() => setBillCharges(prev => [...prev, { id: Date.now(), name: '', amount: '', gst: 0 }])} className="h-7 w-7 rounded-full bg-purple-600 text-white text-lg leading-none font-bold">+</button>
                                </div>
                                {billChargeRows.map((c) => (
                                    <div key={c.id} className="flex items-center gap-2">
                                        <button type="button" onClick={() => setBillCharges(prev => prev.filter(x => x.id !== c.id))} className="h-6 w-6 shrink-0 rounded-full bg-slate-200 text-slate-600 text-xs font-bold">✕</button>
                                        <input type="text" value={billCharges.find(x => x.id === c.id)?.name || ''} onChange={(e) => setBillCharges(prev => prev.map(x => x.id === c.id ? { ...x, name: e.target.value } : x))} placeholder="Charge name" className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2 py-2 text-sm outline-none focus:border-purple-400" />
                                        <input type="number" min="0" step="0.01" inputMode="decimal" value={billCharges.find(x => x.id === c.id)?.amount ?? ''} onChange={(e) => setBillCharges(prev => prev.map(x => x.id === c.id ? { ...x, amount: e.target.value } : x))} placeholder="₹" className="w-20 sm:w-24 rounded-lg border border-slate-200 px-2 py-2 text-sm outline-none focus:border-purple-400" />
                                        <select value={c.gst} onChange={(e) => setBillCharges(prev => prev.map(x => x.id === c.id ? { ...x, gst: Number(e.target.value) } : x))} className="w-20 sm:w-24 rounded-lg border border-slate-200 px-1 py-2 text-xs outline-none focus:border-purple-400">
                                            {[0, 5, 12, 18, 28].map(g => <option key={g} value={g}>GST {g}%</option>)}
                                        </select>
                                    </div>
                                ))}
                                {billChargeRows.length > 0 && (
                                    <div className="flex justify-between text-xs text-slate-500">
                                        <span>Charges incl. GST</span><span className="font-semibold text-slate-700">₹{fmt2(billChargesTotal)}</span>
                                    </div>
                                )}
                            </div>

                            {/* Discount after tax: % or ₹ (the other is calculated) */}
                            <div className="flex items-center gap-2">
                                <span className="flex-1 text-sm text-slate-600">Discount After Tax</span>
                                <div className="relative w-20 sm:w-24">
                                    <input type="number" min="0" max="100" step="0.01" inputMode="decimal" value={billDiscount.type === 'percent' ? billDiscount.value : (billDiscountAmount > 0 ? billDiscountPercent : '')} onChange={(e) => setBillDiscount({ type: 'percent', value: e.target.value })} placeholder="0" className="w-full rounded-lg border border-slate-200 py-2 pl-2 pr-6 text-sm outline-none focus:border-purple-400" />
                                    <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">%</span>
                                </div>
                                <div className="relative w-24 sm:w-28">
                                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">₹</span>
                                    <input type="number" min="0" step="0.01" inputMode="decimal" value={billDiscount.type === 'amount' ? billDiscount.value : (billDiscountAmount > 0 ? billDiscountAmount : '')} onChange={(e) => setBillDiscount({ type: 'amount', value: e.target.value })} placeholder="0" className="w-full rounded-lg border border-slate-200 py-2 pl-5 pr-2 text-sm outline-none focus:border-purple-400" />
                                </div>
                            </div>

                            {/* Round off: - / + */}
                            <div className="flex items-center gap-2">
                                <span className="flex-1 text-sm text-slate-600">Round Off</span>
                                <div className="flex rounded-full bg-slate-100 p-0.5">
                                    {[[-1, '−'], [1, '+']].map(([s, l]) => (
                                        <button key={s} type="button" onClick={() => setBillRoundOff(prev => ({ ...prev, sign: s }))} className={`h-7 w-9 rounded-full text-sm font-black ${billRoundOff.sign === s ? 'bg-purple-600 text-white' : 'text-slate-600'}`}>{l}</button>
                                    ))}
                                </div>
                                <div className="relative w-24 sm:w-28">
                                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">₹</span>
                                    <input type="number" min="0" step="0.01" inputMode="decimal" value={billRoundOff.value} onChange={(e) => setBillRoundOff(prev => ({ ...prev, value: e.target.value }))} placeholder="0" className="w-full rounded-lg border border-slate-200 py-2 pl-5 pr-2 text-sm outline-none focus:border-purple-400" />
                                </div>
                            </div>

                            {/* Apply TCS */}
                            {billTcs.on ? (
                                <div className="flex items-center gap-2">
                                    <button type="button" onClick={() => setBillTcs({ on: false, percent: '' })} className="h-6 w-6 shrink-0 rounded-full bg-slate-200 text-slate-600 text-xs font-bold">✕</button>
                                    <span className="flex-1 text-sm text-slate-600">TCS</span>
                                    <div className="relative w-20 sm:w-24">
                                        <input type="number" min="0" max="100" step="0.01" inputMode="decimal" value={billTcs.percent} onChange={(e) => setBillTcs(prev => ({ ...prev, percent: e.target.value }))} placeholder="0" className="w-full rounded-lg border border-slate-200 py-2 pl-2 pr-6 text-sm outline-none focus:border-purple-400" />
                                        <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">%</span>
                                    </div>
                                    <span className="w-24 sm:w-28 text-right text-sm font-semibold text-slate-800">₹{fmt2(billTcsAmount)}</span>
                                </div>
                            ) : (
                                <div className="text-right">
                                    <button type="button" onClick={() => setBillTcs({ on: true, percent: '' })} className="text-sm font-bold text-purple-700">+ Apply TCS</button>
                                </div>
                            )}

                            {/* Remarks */}
                            <textarea rows={2} value={billRemarks} onChange={(e) => setBillRemarks(e.target.value)} placeholder="Remarks / notes for the bill" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-purple-400" />

                            <div className="flex items-center justify-between border-t pt-3">
                                <span className="font-bold text-slate-800">Total Amount</span>
                                <span className="font-black text-xl text-purple-700">₹{fmt2(billGrandTotal)}</span>
                            </div>

                            {/* Udhar payment (admin ON for this seller) */}
                            {udharAllowed && (
                                <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                                    <div className="flex items-center justify-between">
                                        <span className="text-sm font-bold text-slate-800">Udhar Payment</span>
                                        <button type="button" role="switch" aria-checked={billUdhar.on} onClick={() => setBillUdhar(prev => ({ ...prev, on: !prev.on }))} className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${billUdhar.on ? 'bg-emerald-600' : 'bg-slate-300'}`}>
                                            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${billUdhar.on ? 'left-[22px]' : 'left-0.5'}`} />
                                        </button>
                                    </div>
                                    {billUdhar.on && (
                                        <>
                                            <div className="flex items-center gap-2">
                                                <span className="flex-1 text-sm text-slate-600">Received Now</span>
                                                <div className="relative w-24 sm:w-28">
                                                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">₹</span>
                                                    <input type="number" min="0" step="0.01" inputMode="decimal" value={billUdhar.received} onChange={(e) => setBillUdhar(prev => ({ ...prev, received: e.target.value }))} placeholder="0" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-5 pr-2 text-sm outline-none focus:border-purple-400" />
                                                </div>
                                            </div>
                                            <div className="flex items-center justify-between text-sm">
                                                <span className="font-bold text-amber-800">Udhar (Balance)</span>
                                                <span className="font-black text-amber-800">₹{fmt2(billUdharAmount)}</span>
                                            </div>
                                        </>
                                    )}
                                </div>
                            )}

                            {/* Mix payment: Cash + Online (admin ON for this seller) */}
                            {mixAllowed && (
                                <div className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/60 p-3">
                                    <div className="flex items-center justify-between">
                                        <span className="text-sm font-bold text-slate-800">Mix Payment</span>
                                        <button type="button" role="switch" aria-checked={billMix.on} onClick={() => setBillMix(prev => ({ ...prev, on: !prev.on }))} className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${billMix.on ? 'bg-emerald-600' : 'bg-slate-300'}`}>
                                            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${billMix.on ? 'left-[22px]' : 'left-0.5'}`} />
                                        </button>
                                    </div>
                                    {billMix.on && (
                                        <>
                                            <p className="text-[11px] text-slate-500">Paying now: ₹{fmt2(billPayNow)}{billUdharOn ? ' (Received Now)' : ''}</p>
                                            <div className="flex items-center gap-2">
                                                <span className="flex-1 text-sm text-slate-600">Cash</span>
                                                <div className="relative w-24 sm:w-28">
                                                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">₹</span>
                                                    <input type="number" min="0" step="0.01" inputMode="decimal" value={billMix.cash} onChange={(e) => setBillMix(prev => ({ ...prev, cash: e.target.value }))} placeholder="0" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-5 pr-2 text-sm outline-none focus:border-purple-400" />
                                                </div>
                                            </div>
                                            <div className="flex items-center justify-between text-sm">
                                                <span className="font-bold text-indigo-800">Online</span>
                                                <span className="font-black text-indigo-800">₹{fmt2(billMixOnline)}</span>
                                            </div>
                                        </>
                                    )}
                                </div>
                            )}

                            <div className="grid grid-cols-2 gap-3">
                                <button type="button" onClick={() => handleBill('download')} className="rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3 text-sm font-bold text-white shadow-md active:scale-95 transition-transform">Download Bill</button>
                                <button type="button" onClick={() => handleBill('print')} className="rounded-xl border-2 border-purple-200 bg-white py-3 text-sm font-bold text-purple-700 active:scale-95 transition-transform">Print Bill</button>
                            </div>
                        </div>
                    )}

                    {/* Reservation Status Removed for Request Flow */}

                </div>
            </div>

            {/* Bottom Action Bar (offline booking stops at this checkout view for now) */}
            {!isOfflineBooking && (
            <div className="fixed bottom-0 left-0 right-0 p-4 bg-white border-t border-slate-100 shadow-[0_-4px_20px_rgba(0,0,0,0.05)]">
                <div className="max-w-xl mx-auto">
                    <button
                        onClick={handleSendRequest}
                        disabled={isSending}
                        className={`w-full font-bold rounded-xl py-4 transition-all shadow-lg ${isSending ? 'bg-slate-300 text-slate-500' : 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white shadow-purple-500/30 hover:scale-[1.02] active:scale-95'}`}
                    >
                        {isSending ? 'Sending Request...' : 'Send Request to Seller'}
                    </button>
                </div>
            </div>
            )}
        </div>
    );
};

export default EventCheckoutPage;
