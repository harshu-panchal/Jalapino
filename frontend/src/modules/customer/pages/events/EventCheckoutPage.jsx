import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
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
import { addProductCoverPages, addBillLogo, addBillSignature, addBillNotes, addPaymentHistory } from '@/shared/utils/eventBillPdf';
import OfflineQuotationList, { OFFLINE_QUOTATION_REF_KEY, OFFLINE_BOOKING_EDIT_KEY, readQuotationRef, readBookingEdit, toProductsDraft } from './OfflineQuotationList';
import UdharLedger from './UdharLedger';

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
    let clickBoxList = [];
    if (product?.selectedAddOns && Array.isArray(product.selectedAddOns)) {
        const fixedNames = new Set(validFixedList.map(f => f.name?.trim().toLowerCase()));
        clickBoxList = product.selectedAddOns.filter(item => !fixedNames.has(item.name?.trim().toLowerCase()));
        selectedClickBoxExtra = clickBoxList
            .reduce((sum, item) => sum + (Number(item.price) || 0), 0);
    }

    const totalAddOnExtra = fixedExtra + selectedClickBoxExtra;
    const addOnList = [...(hasAddOn ? validFixedList : []), ...clickBoxList];

    // Offline bill only: rate changed by the seller with the item EDIT (never set in online booking).
    const hasRateOverride = product?.rateOverride !== undefined && product?.rateOverride !== null && Number.isFinite(Number(product.rateOverride));
    const hasSalePrice = !hasRateOverride && salePrice > 0 && salePrice < originalPrice;
    const baseUnitPrice = hasRateOverride ? Number(product.rateOverride) : (hasSalePrice ? salePrice : originalPrice);
    return { originalPrice, unitPrice: baseUnitPrice + totalAddOnExtra, baseUnitPrice, hasSalePrice, fixedExtra, selectedClickBoxExtra, totalAddOnExtra, addOnList };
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

// Offline booking: every add-on (e.g. Hall charge) is shown on its own line with its own price.
// Product line amount = line total - these amounts, so the totals stay the same.
const getOfflineAddOnRows = (product, pricing) => pricing.addOnList.map((item) => {
    const price = Number(item.price) || 0;
    const { gstAmount } = getProductGst(product, price);
    return { name: String(item.name || '').trim() || 'Add-on', price, gstAmount, amount: Math.round((price + gstAmount) * 100) / 100 };
});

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

// Offline booking: event details only when the seller really filled them (Booking Type alone is a default)
// and Booking Mode is ON. Online booking uses getEventDetailRows as before.
const getOfflineEventDetailRows = (info, detailsOff) => {
    const rows = getEventDetailRows(info || {});
    return detailsOff || rows.every(([label]) => label === 'Booking Type') ? [] : rows;
};

const EventCheckoutPage = () => {
    const { state: routeState, pathname } = useLocation();
    // Seller panel "Offline Booking" opens this same checkout at /seller/offline-booking/checkout.
    const isOfflineBooking = String(pathname || '').startsWith('/seller/');
    const backPath = isOfflineBooking ? '/seller/offline-booking' : '/plan-my-event';
    const state = routeState || readSavedCheckoutState(isOfflineBooking ? 'jalapino_offline_event_checkout' : CHECKOUT_STATE_KEY);
    const offlineCustomer = isOfflineBooking ? (state?.offlineCustomer || {}) : null;
    // Online booking opened from Orders "Edit": the same booking is updated.
    const onlineBookingEdit = !isOfflineBooking && state?.onlineBookingEdit?._id ? state.onlineBookingEdit : null;
    // Offline Booking Mode OFF: the advance payment (token) is hidden too.
    const offlineEventDetailsOff = isOfflineBooking && Boolean(state?.offlineEventDetailsOff);
    const navigate = useNavigate();
    const { settings } = useSettings();
    const { user, isAuthenticated } = useAuth();
    const eventData = state?.eventData;
    const preferences = state?.preferences;
    const selectedCategories = state?.selectedCategories;
    const selectedSeller = state?.selectedSeller;
    const selectedPackage = state?.selectedPackage;
    const selectedShop = state?.selectedShop;
    const stateProducts = Array.isArray(state?.selectedProducts) ? state.selectedProducts : [];
    // Offline: bill values kept when the seller went to "Edit Quotation Details" and came back.
    const [savedBill] = useState(() => {
        if (!isOfflineBooking) return null;
        // Saved booking opened again (refresh): the bill it was saved with.
        if (state?.offlineSavedBooking && state?.offlineSavedBill) return state.offlineSavedBill;
        try { return JSON.parse(sessionStorage.getItem('jalapino_offline_quotation_bill') || 'null'); } catch { return null; }
    });
    useEffect(() => { if (isOfflineBooking) sessionStorage.removeItem('jalapino_offline_quotation_bill'); }, []);
    // Offline bill: item EDIT (Qty / Rate) like the billing app. Online booking never uses this.
    const billItemKey = (p) => `${p?._id}|${p?.selectedVariant?.sku || p?.selectedVariant?.name || ''}`;
    const [billItemEdits] = useState(() => (savedBill?.itemRates && typeof savedBill.itemRates === 'object' ? savedBill.itemRates : {}));
    const selectedProducts = isOfflineBooking
        ? stateProducts.map((p) => {
            const e = billItemEdits[billItemKey(p)];
            if (!e) return p;
            const q = parseFloat(e.qty);
            const r = parseFloat(e.rate);
            return { ...p, ...(Number.isFinite(q) && q > 0 ? { quantity: q } : {}), ...(Number.isFinite(r) && r >= 0 ? { rateOverride: r } : {}) };
        })
        : stateProducts;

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
    const [billCharges, setBillCharges] = useState(() => (Array.isArray(savedBill?.charges) ? savedBill.charges : [])); // [{ id, name, amount, gst }]
    const [billDiscount, setBillDiscount] = useState(() => savedBill?.discount || { type: 'percent', value: '' }); // the field the seller typed in
    const [billRoundOff, setBillRoundOff] = useState(() => savedBill?.roundOff || { sign: 1, value: '' });
    const [billTcs, setBillTcs] = useState(() => savedBill?.tcs || { on: false, percent: '' });
    const [billRemarks, setBillRemarks] = useState(() => savedBill?.remarks || '');
    // Which rows are open (the "+ Discount / + Round Off / + Notes" links); open again when coming back with a value.
    const [billOpen, setBillOpen] = useState(() => ({ discount: Boolean(savedBill?.discount?.value), roundOff: Boolean(savedBill?.roundOff?.value), notes: Boolean(savedBill?.remarks) }));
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
    // advance = only the advance token is received now; keep = bill edited without a new payment.
    // New booking starts with the advance (seller's advance OFF / Booking Mode OFF = full amount).
    const [billUdhar, setBillUdhar] = useState(() => (isOfflineBooking && !state?.offlineSavedBooking && readBookingEdit()?.paid
        ? { on: true, keep: true, received: '' }
        : savedBill?.udhar || (isOfflineBooking && !state?.offlineSavedBooking ? { on: true, advance: true, received: '' } : { on: false, received: '' })));
    const [savedBooking, setSavedBooking] = useState(() => (isOfflineBooking ? state?.offlineSavedBooking || null : null));
    const [bookingEdit] = useState(() => (isOfflineBooking && !state?.offlineSavedBooking ? readBookingEdit() : null));
    // Invoice "Edit": what is already received stays as it was paid; only the extra amount is collected.
    const paidBefore = { cash: round2(bookingEdit?.paid?.cash), upi: round2(bookingEdit?.paid?.upi), online: round2(bookingEdit?.paid?.online) };
    const billReceivedBefore = round2(paidBefore.cash + paidBefore.upi + paidBefore.online);
    // Advance token: same seller settings as online booking.
    const billAdvancePercent = Number(selectedSeller?.advancePaymentPercentage) || 0;
    const advanceAllowed = isOfflineBooking && !offlineEventDetailsOff && Boolean(selectedSeller?.advanceBookingEnabled) && billAdvancePercent > 0;
    const billAdvance = Math.min(billGrandTotal, Math.round((billGrandTotal * billAdvancePercent) / 100));
    // Offline: the logged-in seller's profile is loaded fresh from the DB on every page load,
    // so an admin ON/OFF shows after a refresh of this page (no need to start the booking again).
    const udharAllowed = isOfflineBooking && Boolean(user?.udharPaymentEnabled ?? selectedSeller?.udharPaymentEnabled);
    // Update of a booking whose total is already received: no more payment is taken, only saved.
    const billPaidFull = billReceivedBefore > 0 && billGrandTotal <= billReceivedBefore;
    const billIsAdvance = advanceAllowed && !(billReceivedBefore > 0) && Boolean(billUdhar.on && billUdhar.advance);
    const billIsKeep = billPaidFull || Boolean(bookingEdit?.paid && billUdhar.on && billUdhar.keep);
    // Update Bill of a booking with a balance: "Custom" (part of the balance now) or "Balance Amount" (full balance now).
    const billBalanceUpdate = !savedBooking && Boolean(bookingEdit?.paid) && billReceivedBefore > 0 && billGrandTotal > billReceivedBefore;
    const billUdharOn = billIsAdvance || billIsKeep || ((udharAllowed || Boolean(savedBooking) || billBalanceUpdate) && billUdhar.on && !billUdhar.advance && !billUdhar.keep);
    const billReceived = !billUdharOn ? billGrandTotal
        : Math.min(billGrandTotal, billIsAdvance ? billAdvance : (billIsKeep ? billReceivedBefore : round2(toNum(billUdhar.received))));
    const billUdharAmount = billUdharOn ? round2(billGrandTotal - billReceived) : 0;
    // Amount typed more than the total (before the payment): shown as Excess Amount (to give back); the booking keeps the total.
    const billExcessAmount = billUdharOn && !billIsAdvance && !billIsKeep ? Math.max(0, round2(toNum(billUdhar.received) - billGrandTotal)) : 0;
    // Mix payment (admin ON for this seller, DB): the amount paid now is split into Cash + Online.
    // With Udhar ON, only the 'Received Now' part is split; the rest stays Udhar.
    const [billMix, setBillMix] = useState(() => savedBill?.mix || { on: false, cash: '' });
    // Split Payment: "Save" next to Cash / Physical Payment UPI shows the amount is saved (box locked; click again to change).
    const [mixSaved, setMixSaved] = useState({ cash: false, upi: false });
    // Offline payment options from the admin Payment Options (seller profile, DB): Online = Razorpay ON, Cash = COD ON.
    // Offline: admin 'Razorpay (Offline)' toggle (not set yet = same as Razorpay (Online), as before).
    const razorpaySeller = user?.acceptsRazorpay !== undefined || user?.razorpayOfflineEnabled !== undefined ? user : selectedSeller;
    const razorpayAllowed = isOfflineBooking && (razorpaySeller?.razorpayOfflineEnabled ?? razorpaySeller?.acceptsRazorpay) !== false;
    // Physical Payment = the seller's own QR / UPI ID (Profile); only when the admin turned 'Physical Payment (Offline)' ON.
    const upiSeller = user?.physicalPaymentOfflineEnabled !== undefined ? user : selectedSeller;
    const upiAllowed = isOfflineBooking && Boolean(upiSeller?.physicalPaymentOfflineEnabled);
    // Offline booking: Cash (COD) is always shown (the admin COD switch is for online booking only).
    const cashAllowed = isOfflineBooking;
    // Mix = part Cash + part Razorpay, so Cash and Razorpay must both be allowed too.
    const mixAllowed = isOfflineBooking && Boolean(user?.mixPaymentEnabled ?? selectedSeller?.mixPaymentEnabled) && razorpayAllowed && cashAllowed;
    const billMixOn = mixAllowed && billMix.on && !billPaidFull;
    const billExtra = round2(billReceived - billReceivedBefore); // paid with this bill (new booking: all of it)
    const billPayNow = Math.max(0, billExtra);
    const billMixCash = billMixOn ? Math.min(billPayNow, round2(toNum(billMix.cash))) : 0;
    // Mix: Physical Payment part only when the admin turned 'Physical Payment (Offline)' ON; the rest is Online.
    const billMixUpi = billMixOn && upiAllowed ? Math.min(round2(billPayNow - billMixCash), round2(toNum(billMix.upi))) : 0;
    const billMixOnline = billMixOn ? round2(billPayNow - billMixCash - billMixUpi) : 0;
    // Received Amount payment mode (Cash / Online; Mix only when the admin turned Mix ON).
    const [billPayMode, setBillPayMode] = useState(() => (['Online', 'UPI'].includes(savedBill?.payMode) ? savedBill.payMode : 'Cash'));
    // Payment buttons / list: only what the admin allowed for this seller.
    const billPayModes = [cashAllowed && ['Cash', 'Cash'], upiAllowed && ['UPI', 'Physical Payment UPI'], razorpayAllowed && ['Online', 'Online (Razorpay)']].filter(Boolean);
    const billPayModeShown = billPayModes.some(([m]) => m === billPayMode) ? billPayMode : (billPayModes[0]?.[0] || 'Cash');
    const [receivedOpen, setReceivedOpen] = useState(true);
    // Online part is collected with Razorpay (admin account); then the booking is saved in the DB (bookingSource OFFLINE).
    const billOnlineDue = billMixOn ? billMixOnline : (billPayModeShown === 'Online' ? billPayNow : 0);
    const billUpiDue = billMixOn ? billMixUpi : (billPayModeShown === 'UPI' ? billPayNow : 0);
    const billLess = Math.max(0, -billExtra); // received corrected to less than before: cash first, then UPI
    const billPaidParts = {
        cash: round2(Math.max(0, paidBefore.cash - billLess) + (billPayNow - billOnlineDue - billUpiDue)),
        upi: round2(paidBefore.upi - Math.max(0, billLess - paidBefore.cash) + billUpiDue),
        online: round2(paidBefore.online + billOnlineDue),
    };
    const billBalance = round2(billGrandTotal - billReceived);
    // Saved booking: how it was paid (from the DB), e.g. "Cash" or "Cash + Razorpay".
    const savedPayText = [['Cash', savedBooking?.paid?.cash], ['Physical Payment UPI', savedBooking?.paid?.upi], ['Online', savedBooking?.paid?.online]].filter(([, v]) => Number(v) > 0).map(([label]) => label).join(' + ');
    // Advance is compulsory (seller's advance ON), as in online booking; an advance already taken stays enough on Edit.
    const billMinimum = !advanceAllowed ? 0 : (billReceivedBefore > 0 ? Math.min(billAdvance, billReceivedBefore) : billAdvance);
    const advanceMissing = () => {
        if (billReceived >= billMinimum) return false;
        toast.error(`Advance ₹${fmt2(billMinimum)} (${billAdvancePercent}%) is required to confirm this booking.`);
        return true;
    };
    // Advance / balance buttons: amount + payment mode in one click.
    const takePayment = (kind, mode) => {
        setBillMix(prev => ({ ...prev, on: false }));
        setBillPayMode(mode);
        // Update Bill with "Custom" chosen: Cash / Physical Payment / Online (Razorpay) only sets the mode; the Custom amount stays.
        if (kind === 'full' && billBalanceUpdate && billUdharOn && !billIsKeep) return;
        setBillUdhar(kind === 'advance' ? { on: true, advance: true, received: '' } : { on: false, received: '' });
    };
    const [rzpPaid, setRzpPaid] = useState(null); // { razorpay_order_id, razorpay_payment_id, razorpay_signature, amount }
    const [rzpLoading, setRzpLoading] = useState(false);
    const savingRef = useRef(false);
    const rzpOk = !(billOnlineDue > 0) || (rzpPaid && Math.abs(Number(rzpPaid.amount) - billOnlineDue) < 0.01);
    // Payment link (Razorpay): kept on this device for this customer / booking until the booking is saved, so a refresh does not lose it.
    const payLinkKey = `jalapino_offline_payment_link_${selectedSeller?._id || 'seller'}_${offlineCustomer?.mobile || ''}_${bookingEdit?._id || 'new'}`;
    const [payLink, setPayLinkState] = useState(() => {
        if (!isOfflineBooking || state?.offlineSavedBooking) return null;
        try { return JSON.parse(localStorage.getItem(payLinkKey) || 'null'); } catch { return null; }
    }); // { id, url, amount, status, paymentId }
    const setPayLink = (link) => {
        setPayLinkState(link);
        try { if (link) localStorage.setItem(payLinkKey, JSON.stringify(link)); else localStorage.removeItem(payLinkKey); } catch { /* storage blocked */ }
    };
    const [payLinkLoading, setPayLinkLoading] = useState(false);
    const payLinkMatches = Boolean(payLink) && Math.abs(Number(payLink.amount) - billOnlineDue) < 0.01;
    // After Razorpay payment / payment link / save the bill can't be changed (amounts must match the DB).
    // Offline: Generate Bill first shows the bill, then the payment is taken below it; the booking is saved with the payment.
    const [billReady, setBillReady] = useState(false);
    const billShown = billReady || Boolean(savedBooking) || Boolean(payLink) || Boolean(rzpPaid);
    const billCardRef = useRef(null);
    // Generate Bill: the booking is saved as Requested (no payment) and shows in Event Reservations; the payment updates this same booking.
    // Kept on this device (seller + customer mobile) until the payment, so Edit / refresh does not make a second booking.
    const requestedKey = `jalapino_offline_requested_${selectedSeller?._id || 'seller'}`;
    const [requestedBooking, setRequestedBooking] = useState(() => {
        if (!isOfflineBooking || state?.offlineSavedBooking || bookingEdit?._id) return null;
        try {
            const r = JSON.parse(sessionStorage.getItem(requestedKey) || 'null');
            return r?._id && r.mobile === String(offlineCustomer?.mobile || '') ? r : null;
        } catch { return null; }
    });
    const requestedRef = useRef(requestedBooking); // latest value for the save body
    const requestSaving = useRef(null); // Generate Bill request still saving: the payment waits for it (no second booking)
    const keepRequested = (r) => {
        requestedRef.current = r;
        setRequestedBooking(r);
        try { if (r) sessionStorage.setItem(requestedKey, JSON.stringify(r)); else sessionStorage.removeItem(requestedKey); } catch { /* storage blocked */ }
    };
    // Invoice No. made on the first Generate Bill; after the payment the booking keeps this same number.
    const [billInvoiceNo, setBillInvoiceNo] = useState(() => (isOfflineBooking ? String(requestedBooking?.bookingId || state?.offlineInvoiceNo || '') : ''));
    const saveRequested = async () => {
        const send = (r) => axiosInstance.post('/seller/offline-bookings', { ...getBookingBody(null), requestOnly: true, ...(r ? { editBookingId: r._id, payment: { ...getBookingBody(null).payment, receivedBefore: 0, totalBefore: r.total } } : { editBookingId: undefined }) });
        try {
            let res;
            const before = requestedRef.current;
            try { res = await send(before); } catch (error) {
                // The earlier requested booking is not there any more (cancelled / removed): a new one is made.
                if (!before || ![400, 404].includes(error?.response?.status) || /Payment is already received|changed after this page/.test(error?.response?.data?.message || '')) throw error;
                res = await send(null);
            }
            const booking = res?.data?.result;
            if (!booking?._id) throw new Error('Could not save the booking');
            keepRequested({ _id: booking._id, bookingId: booking.bookingId, total: Number(booking.totalAmount) || 0, mobile: String(offlineCustomer?.mobile || '') });
            setBillInvoiceNo(booking.bookingId);
        } catch (error) {
            toast.error(error?.response?.data?.message || error.message || 'Could not save the booking request');
        }
    };
    const showBill = () => {
        if (isOfflineBooking && !savedBooking && !bookingEdit?._id && !billInvoiceNo) {
            const no = `EVT-${Date.now()}`;
            setBillInvoiceNo(no);
            try {
                const next = { ...(state || {}), offlineInvoiceNo: no };
                sessionStorage.setItem('jalapino_offline_event_checkout', JSON.stringify(next));
                navigate(pathname, { replace: true, state: next });
            } catch { /* storage blocked */ }
        }
        setBillReady(true);
        setTimeout(() => billCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
        if (isOfflineBooking && !savedBooking && !bookingEdit?._id) {
            requestSaving.current = saveRequested().finally(() => { requestSaving.current = null; });
        }
    };
    const billLocked = Boolean(rzpPaid) || Boolean(savedBooking) || payLinkMatches;
    const createPayLink = async () => {
        if (payLinkLoading || payLink || rzpPaid || !(billOnlineDue > 0)) return;
        if (advanceMissing()) return;
        setPayLinkLoading(true);
        try {
            if (requestSaving.current) await requestSaving.current; // the link pays the same requested booking
            const res = await axiosInstance.post('/seller/offline-bookings/razorpay/link', { amount: billOnlineDue, name: offlineCustomer?.name || '', mobile: offlineCustomer?.mobile || '', booking: getBookingBody(null) });
            if (!res?.data?.result?.url) throw new Error('Could not create the payment link');
            setPayLink(res.data.result);
            toast.success(`Payment link created. Razorpay sends it by SMS to ${offlineCustomer?.mobile || 'the customer'}.`);
        } catch (error) {
            toast.error(error?.response?.data?.message || error.message || 'Could not create the payment link');
        } finally {
            setPayLinkLoading(false);
        }
    };
    const applyPayLink = (link) => {
        if (!link?.id) return;
        if (['cancelled', 'expired'].includes(link.status)) { setPayLink(null); toast.info(`Payment link ${link.status}`); return; }
        // Booking already saved for this payment while the page was closed, and this is another bill: the old link is removed.
        if (link.bookingId && !payLinkMatches) { setPayLink(null); toast.info(`₹${fmt2(link.amount)} paid with the payment link is already saved in booking ${link.bookingId}.`); return; }
        if (link.paymentId) setPayLink(link);
    };
    const cancelPayLink = async () => {
        if (payLinkLoading || !payLink) return;
        setPayLinkLoading(true);
        try {
            const res = await axiosInstance.post(`/seller/offline-bookings/razorpay/link/${payLink.id}/cancel`);
            applyPayLink(res?.data?.result);
        } catch (error) {
            toast.error(error?.response?.data?.message || 'Could not cancel the payment link');
        } finally {
            setPayLinkLoading(false);
        }
    };
    const copyPayLink = async () => {
        try { await navigator.clipboard.writeText(payLink.url); toast.success('Link copied'); } catch { toast.error('Could not copy. Please copy the link shown here.'); }
    };
    const sharePayLink = () => window.open(`https://wa.me/91${String(offlineCustomer?.mobile || '').replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(`Please pay ₹${fmt2(payLink.amount)} to ${selectedSeller?.shopName || 'Jalpaino'} for your booking: ${payLink.url}`)}`, '_blank');
    // Waiting for the customer: the link is checked with Razorpay every few seconds.
    useEffect(() => {
        if (!payLink?.id || (payLink.paymentId && payLinkMatches) || savedBooking) return undefined;
        let stopped = false;
        let timer;
        const check = async () => {
            clearTimeout(timer);
            if (document.hidden) return; // checked when the seller is back on this page
            try {
                const res = await axiosInstance.get(`/seller/offline-bookings/razorpay/link/${payLink.id}`);
                if (!stopped) applyPayLink(res?.data?.result);
            } catch { /* checked again */ }
            clearTimeout(timer);
            if (!stopped) timer = setTimeout(check, 10000);
        };
        check();
        document.addEventListener('visibilitychange', check);
        return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange', check); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [payLink?.id, payLink?.paymentId, payLinkMatches, savedBooking]);
    // Link paid: same as a Razorpay payment on this page (booking saved and invoice opened by itself).
    useEffect(() => {
        if (!payLink?.paymentId || !payLinkMatches || rzpPaid || savedBooking) return;
        setRzpPaid({ payment_link_id: payLink.id, razorpay_payment_id: payLink.paymentId, amount: payLink.amount });
        toast.success(`₹${fmt2(payLink.amount)} received with Razorpay`);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [payLink?.paymentId, payLinkMatches]);
    const handleOfflineRazorpay = async () => {
        if (rzpLoading || !(billOnlineDue > 0) || rzpPaid) return;
        if (advanceMissing()) return;
        if (!window.Razorpay) { toast.error('Razorpay could not load. Please check the internet and refresh.'); return; }
        setRzpLoading(true);
        try {
            const res = await axiosInstance.post('/seller/offline-bookings/razorpay/create', { amount: billOnlineDue });
            const order = res?.data?.result;
            if (!order?.id) throw new Error('Could not start Razorpay payment');
            const amount = billOnlineDue;
            const rzp = new window.Razorpay({
                key: import.meta.env.VITE_RAZORPAY_KEY_ID || "rzp_test_S3IcSS1NbymL6D",
                amount: order.amount,
                currency: order.currency,
                order_id: order.id,
                name: selectedSeller?.shopName || 'Jalapino',
                description: `Offline booking - ${offlineCustomer?.name || ''}`,
                prefill: { name: offlineCustomer?.name || '', contact: offlineCustomer?.mobile || '' },
                theme: { color: '#4338ca' },
                handler: (response) => {
                    setRzpPaid({ ...response, amount });
                    toast.success(`₹${fmt2(amount)} received with Razorpay`);
                },
                modal: { ondismiss: () => toast.info('Razorpay payment cancelled') },
            });
            rzp.on('payment.failed', (r) => toast.error(r?.error?.description || 'Razorpay payment failed'));
            rzp.open();
        } catch (error) {
            toast.error(error?.response?.data?.message || error.message || 'Could not start Razorpay payment');
        } finally {
            setRzpLoading(false);
        }
    };
    // Data to save the booking (also kept with a payment link, so it can be saved when the customer pays later).
    const getBookingBody = (razorpay) => ({
        editBookingId: bookingEdit?._id || requestedRef.current?._id || undefined,
        invoiceNo: !bookingEdit?._id && !requestedRef.current?._id && billInvoiceNo ? billInvoiceNo : undefined, // same Invoice No. as shown on the bill
        eventDetailsOff: offlineEventDetailsOff,
        offlineCustomer,
        // Booking Mode OFF: no event type / date / time / remarks / event details are saved.
        eventData: offlineEventDetailsOff
            ? { ...(eventData || {}), eventType: '', date: '', time: '', multipleEvents: [], remarks: '', guestCount: '', eventInfo: {} }
            : (getOfflineEventDetailRows(eventData?.eventInfo, offlineEventDetailsOff).length > 0 ? eventData : { ...(eventData || {}), eventInfo: {} }),
        selectedCategories,
        selectedShop,
        selectedProducts: selectedProducts.map((p) => {
            const pr = getProductPricing(p);
            return { productId: p._id, quantity: Number(p.quantity || 1), price: pr.baseUnitPrice, addOnTotal: pr.totalAddOnExtra, selectedVariant: p.selectedVariant || null, selectedAddOns: p.selectedAddOns || [], selectedColors: p.selectedColors || [] };
        }),
        bill: { charges: billCharges, discount: billDiscount, tcs: billTcs, roundOff: billRoundOff, remarks: billRemarks, grandTotal: billGrandTotal },
        payment: { udhar: billUdharOn && !billIsAdvance && !billIsKeep, advance: billIsAdvance, keep: billIsKeep, received: billReceived, excess: billExcessAmount, mode: billPayModeShown, mix: billMixOn, cash: billMixCash, upi: billMixUpi, razorpay,
            // Update: what this page was opened with (the server checks that nothing changed since).
            ...(bookingEdit?._id ? { receivedBefore: billReceivedBefore, totalBefore: bookingEdit.total } : (requestedRef.current?._id ? { receivedBefore: 0, totalBefore: requestedRef.current.total } : {})) },
    });
    // Bill (Generate / Download / Print) = the booking is saved once in the DB; later clicks use the same booking.
    const ensureOfflineBookingSaved = async () => {
        if (savedBooking) return savedBooking;
        if (savingRef.current) return null;
        if (requestSaving.current) await requestSaving.current; // same requested booking gets the payment
        if (advanceMissing()) return null;
        if (payLink && !payLinkMatches) { toast.error(payLink.paymentId ? `₹${fmt2(payLink.amount)} is already received with the payment link. Please keep the online amount ₹${fmt2(payLink.amount)}.` : 'The payment link is for a different amount. Please cancel the link first.'); return null; }
        if (!rzpOk) { toast.error(`Please collect the online amount ₹${fmt2(billOnlineDue)} with Razorpay first.`); return null; }
        if (billReceived < paidBefore.online) { toast.error(`₹${fmt2(paidBefore.online)} is already paid with Razorpay, so the received amount can not be less than that.`); return null; }
        savingRef.current = true;
        try {
            const res = await axiosInstance.post('/seller/offline-bookings', getBookingBody(billOnlineDue > 0 ? rzpPaid : null));
            const booking = res?.data?.result;
            if (!booking?._id) throw new Error('Could not save the booking');
            const savedRef = { _id: booking._id, bookingId: booking.bookingId, createdAt: booking.createdAt, total: Number(booking.totalAmount) || 0, balance: Number(booking.offlineBill?.balance) || 0, paid: { cash: Number(booking.offlineBill?.cash) || 0, upi: Number(booking.offlineBill?.upi) || 0, online: Number(booking.offlineBill?.online) || 0 }, razorpayRefs: (booking.razorpayPayments || []).map(p => p.paymentId).filter(Boolean), lastPaidAt: booking.offlineBill?.lastPaidAt || null, excess: Number(booking.offlineBill?.excess) || 0 };
            setSavedBooking(savedRef);
            setPayLink(null);
            keepRequested(null); // paid: no longer a request
            try {
                // Next offline booking starts fresh; a refresh of this page won't save it twice.
                sessionStorage.removeItem(OFFLINE_BOOKING_EDIT_KEY);
                sessionStorage.removeItem(`jalapino_offline_event_products_${selectedSeller?._id || 'seller'}`);
                const next = { ...(state || {}), offlineSavedBooking: savedRef, offlineSavedBill: { ...getBillDraft(), udhar: billUdharOn ? { on: true, received: String(billReceived) } : { on: false, received: '' } } };
                sessionStorage.setItem('jalapino_offline_event_checkout', JSON.stringify(next));
                navigate(pathname, { replace: true, state: next });
            } catch { /* storage blocked */ }
            toast.success(`Booking ${booking.bookingId} ${bookingEdit?._id ? 'updated' : 'saved'}`);
            return savedRef;
        } catch (error) {
            toast.error(error?.response?.data?.message || error.message || 'Could not save the booking');
            // This link's payment is already saved with a booking: do not keep the old link here.
            if (error?.response?.status === 409 && payLink) { setPayLink(null); setRzpPaid(null); }
            return null;
        } finally {
            savingRef.current = false;
        }
    };
    // Offline: after "Generate Quotation" an Edit button opens the offline booking page with the same details.
    // Stays shown when this booking already has a quotation (opened with Edit, or generated before going back).
    const [quotationGenerated, setQuotationGenerated] = useState(() => isOfflineBooking && Boolean(readQuotationRef()?.id));
    const getBillDraft = () => {
        const itemRates = {};
        Object.entries(billItemEdits).forEach(([k, e]) => { if (Number.isFinite(parseFloat(e?.rate))) itemRates[k] = { rate: e.rate }; });
        return { charges: billCharges, discount: billDiscount, roundOff: billRoundOff, tcs: billTcs, remarks: billRemarks, udhar: billUdhar, mix: billMix, payMode: billPayMode, itemRates };
    };
    // Offline: what the seller filled is kept, so going back from this page (back arrow, browser back
    // or Edit) opens the offline booking page filled. After the booking is saved it starts fresh.
    const persistOfflineDraft = () => {
        try {
            sessionStorage.setItem('jalapino_offline_quotation_edit', '1');
            sessionStorage.setItem('jalapino_offline_quotation_bill', JSON.stringify(getBillDraft()));
            // Qty changed with the item EDIT shows on the offline booking page too.
            const productsKey = `jalapino_offline_event_products_${selectedSeller?._id || 'seller'}`;
            const savedItems = JSON.parse(sessionStorage.getItem(productsKey) || 'null');
            if (Array.isArray(savedItems)) {
                sessionStorage.setItem(productsKey, JSON.stringify(savedItems.map((item) => {
                    const e = billItemEdits[`${item.productId}|${item.selectedVariant?.sku || item.selectedVariant?.name || ''}`];
                    const q = parseFloat(e?.qty);
                    return Number.isFinite(q) && q > 0 ? { ...item, quantity: q } : item;
                })));
            }
        } catch { /* storage blocked */ }
    };
    // Offline Quotation list (DB): search by mobile / quotation no., date range, Download Data, PDF, Print, Edit.
    const [quotationListOpen, setQuotationListOpen] = useState(false);
    const [udharOpen, setUdharOpen] = useState(false); // Udhar (Credit Ledger) popup
    // This booking's quotation (Edit / generated before) is updated with what is on this page first,
    // so the list, Download PDF and Print show the latest details (same quotation number).
    const quotationSyncRef = useRef(false);
    const openQuotationList = async () => {
        if (quotationSyncRef.current) return;
        if (readQuotationRef()?.id && !savedBooking) {
            quotationSyncRef.current = true;
            try { await handleBill('quotation'); } finally { quotationSyncRef.current = false; }
        }
        setQuotationListOpen(true);
    };
    useEffect(() => {
        if (!isOfflineBooking || !eventData) return;
        if (savedBooking) {
            sessionStorage.removeItem('jalapino_offline_quotation_edit');
            sessionStorage.removeItem('jalapino_offline_quotation_bill');
            return;
        }
        persistOfflineDraft();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [savedBooking, billCharges, billDiscount, billRoundOff, billTcs, billRemarks, billUdhar, billMix, billPayMode, billItemEdits]);

    // Generate Bill: the invoice opens on this page with Edit / Cancel on the left.
    const [invoice, setInvoice] = useState(null); // { url, fileName }
    // Any payment in Cash (COD) / Physical Payment (advance, part or full) is confirmed with the code 1234 before the booking is saved.
    const [payConfirm, setPayConfirm] = useState(null); // 'generate' | 'download' | 'print'
    const [payConfirmCode, setPayConfirmCode] = useState('');
    const needsPayConfirm = isOfflineBooking && !savedBooking && billPayNow > 0 && !(billOnlineDue > 0);
    const [cancelOpen, setCancelOpen] = useState(false);
    const [cancelReason, setCancelReason] = useState('');
    const [cancelling, setCancelling] = useState(false);
    const invoiceUrl = invoice?.url;
    const savedBookingId = savedBooking?._id;
    useEffect(() => {
        if (!invoiceUrl) return undefined;
        const html = document.documentElement;
        const prev = [document.body.style.overflow, html.style.overflow];
        document.body.style.overflow = 'hidden';
        html.style.overflow = 'hidden';
        return () => { document.body.style.overflow = prev[0]; html.style.overflow = prev[1]; URL.revokeObjectURL(invoiceUrl); };
    }, [invoiceUrl]);
    // Razorpay auto sync: payment received -> booking saved and invoice opened by itself.
    useEffect(() => {
        if (isOfflineBooking && rzpPaid && !savedBooking) handleBill('generate');
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [rzpPaid]);
    // Bill saved: payment received later (Event Reservations / customer app) is taken from the DB, so the bill always shows it.
    const refreshBillPayment = async (saved) => {
        if (!isOfflineBooking || !saved?._id || saved.cancelled) return saved;
        try {
            const res = await axiosInstance.get(`/seller/offline-bookings/${saved._id}/payment`);
            const live = res?.data?.result;
            // Cancelled, or the quantity was changed in Event Reservations (other total): this bill stays as it was made.
            if (!live?.paid || live.overallStatus === 'CANCELLED' || Math.abs(Number(live.totalAmount) - billGrandTotal) > 0.01) return saved;
            const completed = live.overallStatus === 'COMPLETED'; // no more Edit
            const same = completed === Boolean(saved.completed) && ['cash', 'upi', 'online'].every(k => round2(live.paid[k]) === round2(saved.paid?.[k]))
                && (live.razorpayRefs || []).join() === (saved.razorpayRefs || []).join() && String(live.lastPaidAt || '') === String(saved.lastPaidAt || '');
            if (same) return saved;
            const received = round2(live.paid.cash + live.paid.upi + live.paid.online);
            const next = { ...saved, completed, balance: round2(Math.max(0, billGrandTotal - received)), paid: live.paid, razorpayRefs: live.razorpayRefs || [], lastPaidAt: live.lastPaidAt || null };
            const udhar = received < billGrandTotal ? { on: true, received: String(received) } : { on: false, received: '' };
            setSavedBooking(next);
            setBillUdhar(udhar);
            try {
                const nextState = { ...(state || {}), offlineSavedBooking: next, offlineSavedBill: { ...(state?.offlineSavedBill || getBillDraft()), udhar } };
                sessionStorage.setItem('jalapino_offline_event_checkout', JSON.stringify(nextState));
                navigate(pathname, { replace: true, state: nextState });
            } catch { /* storage blocked */ }
            if (invoice) handleBill('generate', next); // open invoice: again with the new payment
            return next;
        } catch { return saved; } // no network: the bill as last known
    };
    const refreshPaymentRef = useRef(null);
    refreshPaymentRef.current = () => refreshBillPayment(savedBooking);
    useEffect(() => {
        if (!isOfflineBooking || !savedBookingId) return undefined;
        const refresh = () => { if (document.visibilityState === 'visible') refreshPaymentRef.current?.(); };
        refresh();
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', refresh);
        return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); };
    }, [isOfflineBooking, savedBookingId]);
    const closeInvoice = () => { setInvoice(null); setCancelOpen(false); setCancelReason(''); };
    // Phones / app can't show a PDF inside the page: open it (blocked -> download).
    const openInvoicePdf = () => {
        const win = window.open(invoice.url, '_blank');
        if (win) return;
        const a = document.createElement('a');
        a.href = invoice.url; a.download = invoice.fileName;
        document.body.appendChild(a); a.click(); a.remove();
    };
    // Edit: offline booking page filled with this booking; Generate Bill then updates the same booking.
    const handleInvoiceEdit = () => {
        try {
            sessionStorage.setItem('jalapino_offline_event_checkout', JSON.stringify({ ...(state || {}), offlineSavedBooking: undefined, offlineSavedBill: undefined }));
            sessionStorage.setItem('jalapino_offline_quotation_bill', JSON.stringify(getBillDraft()));
            sessionStorage.setItem(`jalapino_offline_event_products_${selectedSeller?._id || 'seller'}`, JSON.stringify(toProductsDraft(selectedProducts)));
            sessionStorage.setItem(OFFLINE_BOOKING_EDIT_KEY, JSON.stringify(savedBooking));
            sessionStorage.setItem('jalapino_offline_quotation_edit', '1');
        } catch { toast.error('Could not open the booking for edit'); return; }
        navigate(backPath);
    };
    const handleInvoiceCancel = async () => {
        const reason = cancelReason.trim();
        if (!reason) { toast.error('Please write the cancellation reason'); return; }
        // Before the payment (Generate Bill done): the Requested booking is cancelled the same way, then this bill is closed.
        // Update Bill (booking opened for update, before it is marked as completed): this same booking is cancelled.
        const requested = !savedBooking ? (requestedRef.current || (bookingEdit?._id ? bookingEdit : null)) : null;
        if (cancelling || !(savedBooking?._id || requested?._id)) return;
        setCancelling(true);
        if (requested) {
            try {
                await axiosInstance.post(`/seller/offline-bookings/${requested._id}/cancel`, { reason });
                if (!requestedRef.current && bookingEdit?._id) {
                    // Booking cancelled: opened in Event Reservations (it can no longer be updated here).
                    try { sessionStorage.removeItem(OFFLINE_BOOKING_EDIT_KEY); } catch { /* storage blocked */ }
                    toast.success(`Booking ${requested.bookingId} cancelled`);
                    navigate(`/seller/reservations?id=${requested._id}`, { replace: true });
                    return;
                }
                keepRequested(null);
                setBillInvoiceNo('');
                try {
                    const next = { ...(state || {}), offlineInvoiceNo: undefined };
                    sessionStorage.setItem('jalapino_offline_event_checkout', JSON.stringify(next));
                    navigate(pathname, { replace: true, state: next });
                } catch { /* storage blocked */ }
                setCancelOpen(false);
                setCancelReason('');
                setBillReady(false);
                toast.success(`Booking ${requested.bookingId} cancelled`);
            } catch (error) {
                toast.error(error?.response?.data?.message || error.message || 'Could not cancel the booking');
            } finally {
                setCancelling(false);
            }
            return;
        }
        try {
            await axiosInstance.post(`/seller/offline-bookings/${savedBooking._id}/cancel`, { reason });
            const cancelledRef = { ...savedBooking, cancelled: true, cancelReason: reason };
            setSavedBooking(cancelledRef);
            setCancelOpen(false);
            try {
                const next = { ...(state || {}), offlineSavedBooking: cancelledRef };
                sessionStorage.setItem('jalapino_offline_event_checkout', JSON.stringify(next));
                navigate(pathname, { replace: true, state: next });
            } catch { /* storage blocked */ }
            toast.success(`Booking ${savedBooking.bookingId} cancelled`);
            await handleBill('generate', cancelledRef); // invoice again, now with the reason
        } catch (error) {
            toast.error(error?.response?.data?.message || error.message || 'Could not cancel the booking');
        } finally {
            setCancelling(false);
        }
    };

    // Bill data: the PDF and the Bill / Invoice box on this page use the same functions, so both always show the same.
    const fmtDate = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || ''))
        ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' })
        : String(v || ''));
    // Date & time of the last amount received (DB), e.g. 21/12/2026, 02:15 pm
    const fmtDateTime = (v) => new Date(v).toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
    // Invoice date = the day the bill was made (DB); it stays the same on a later download or edit.
    const getBillDateText = (saved) => (saved?.createdAt ? new Date(saved.createdAt) : new Date()).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' });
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
    // Booking status on the bill: Requested (no payment yet) -> Confirmed (paid / saved) -> Completed (Mark as Completed).
    const getBillStatusText = (saved) => (saved?.cancelled ? 'Cancelled' : saved?.completed ? 'Completed' : (saved || bookingEdit?._id) ? 'Confirmed' : 'Requested');
    const getPayStatusText = (received) => (received >= billGrandTotal ? 'Paid' : received > 0 ? 'Partially Paid' : 'Pending');
    const getBillLines = (hsnRates = {}) => {
        // Lines: products (GST from HSN; Include = inside the price, Exclude = added on top) + additional charges (amount + GST)
        const lines = selectedProducts.flatMap((product, index) => {
            const quantity = Number(product.quantity || 1);
            const pricing = getProductPricing(product);
            const lineBase = round2((pricing.baseUnitPrice * quantity) + pricing.totalAddOnExtra);
            const hsnKey = String(product.hsnId?._id || product.hsnId || '');
            const productGst = getProductGst(product, (pricing.baseUnitPrice * quantity) + pricing.totalAddOnExtra); // not rounded first, same as the total and the server
            const gst = (product.hsnId && typeof product.hsnId === 'object') ? productGst.gstPercentage : (Number(hsnRates[hsnKey]) || 0);
            const amount = round2(lineBase + productGst.gstAmount);
            const taxable = productGst.gstType === 'exclusive' ? lineBase : round2(amount / (1 + gst / 100));
            // Add-ons (e.g. Hall charge) on their own lines; the product line keeps the rest, so the totals are the same.
            const addOnLines = getOfflineAddOnRows(product, pricing).filter(a => a.amount > 0).map((a) => {
                const addOnTaxable = productGst.gstType === 'exclusive' ? round2(a.price) : round2(a.amount / (1 + gst / 100));
                return { name: a.name, qty: '1', qtyNum: 1, rate: round2(a.price), tax: round2(a.amount - addOnTaxable), gst, amount: a.amount, taxable: addOnTaxable };
            });
            const less = (field) => addOnLines.reduce((s, l) => s + l[field], 0);
            return [{
                sr: index + 1, // Sr No. of the product; add-ons and charges have none
                name: `${product.name || 'Item'}${product.selectedVariant?.name ? ` (${product.selectedVariant.name})` : ''}`,
                qty: `${quantity} PCS`, qtyNum: quantity,
                rate: round2(pricing.baseUnitPrice), tax: round2(amount - taxable - less('tax')), gst, amount: round2(amount - less('amount')), taxable: round2(taxable - less('taxable')),
            }, ...addOnLines];
        });
        if (baseAmount > 0) lines.push({ name: selectedPackage ? `${selectedPackage.template?.packageName || 'Package'}` : 'Budget', qty: '1', qtyNum: 1, rate: baseAmount, tax: 0, gst: 0, amount: round2(baseAmount), taxable: round2(baseAmount) });
        billChargeRows.filter(c => c.amount > 0).forEach(c => lines.push({ name: String(c.name || '').trim() || 'Additional Charge', qty: '1', qtyNum: 1, rate: c.amount, tax: c.gstAmount, gst: Number(c.gst) || 0, amount: c.total, taxable: c.amount }));
        const totalQty = lines.reduce((s, l) => s + l.qtyNum, 0);
        const totalTax = round2(lines.reduce((s, l) => s + l.tax, 0));
        const totalAmountLines = round2(lines.reduce((s, l) => s + l.amount, 0));
        const taxableTotal = round2(totalAmountLines - totalTax);
        const byRate = {};
        lines.filter(l => l.gst > 0).forEach(l => { byRate[l.gst] = round2((byRate[l.gst] || 0) + l.tax); });
        return { lines, totalQty, totalTax, totalAmountLines, taxableTotal, byRate };
    };
    const getBillEventLines = () => (offlineEventDetailsOff ? [] : [
        eventData?.eventType && eventData.eventType !== 'Not selected' ? `Event: ${eventData.eventType}` : '',
        ...(Array.isArray(eventData?.multipleEvents) && eventData.multipleEvents.length > 0
            ? eventData.multipleEvents.map(item => `Date: ${fmtDate(item.date)}${item.time ? ` at ${item.time}` : ''}`)
            : [eventData?.date ? `Date: ${fmtDate(eventData.date)}${eventData?.time ? ` at ${eventData.time}` : ''}` : '']),
    ].filter(Boolean));
    const getBillDetailRows = () => ([
        ...getOfflineEventDetailRows(eventData?.eventInfo, offlineEventDetailsOff),
        ...(Array.isArray(eventData?.multipleEvents) && eventData.multipleEvents.length > 0
            ? eventData.multipleEvents.filter(item => String(item?.remarks || '').trim()).map(item => [`Remarks (${fmtDate(item.date)})`, String(item.remarks).trim()])
            : (String(eventData?.remarks || '').trim() ? [['Event Remarks', String(eventData.remarks).trim()]] : [])),
    ]);
    const [billHsnRates, setBillHsnRates] = useState({});
    useEffect(() => {
        if (!isOfflineBooking || !billShown) return;
        axiosInstance.get('/hsn/active')
            .then((res) => setBillHsnRates(Object.fromEntries((res?.data?.results || res?.data?.result || []).map(h => [String(h._id), Number(h.gstPercentage) || 0]))))
            .catch(() => { /* same as the PDF: no rates */ });
    }, [isOfflineBooking, billShown]);

    // Tax Invoice PDF (download / print). Item GST % comes from the product HSN (DB, /hsn/active);
    // Include: tax = amount - amount / (1 + GST%); Exclude: tax = GST% on top of the price. Totals are the same as the screen.
    const handleBill = async (mode = 'download', savedRef = null, confirmed = false) => {
        // Offline: Download / Print Bill before the payment = only the bill PDF (status Requested); the booking is saved with the payment.
        const preview = isOfflineBooking && ['download', 'print'].includes(mode) && !savedRef && !savedBooking;
        if (mode !== 'quotation' && !preview && !savedRef && !confirmed && needsPayConfirm) { setPayConfirmCode(''); setPayConfirm(mode); return; }
        try {
            // Generate / Download / Print Bill -> booking saved in the DB first (quotation is not saved).
            const savedForBill = mode === 'quotation' || preview ? null : (savedRef || (savedBooking ? await refreshBillPayment(savedBooking) : await ensureOfflineBookingSaved()));
            if (mode !== 'quotation' && !preview && !savedForBill) return;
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
            // Quotation: same layout, titled QUOTATION (no payment rows).
            const isQuote = mode === 'quotation';
            const now = new Date();
            // Quotation opened with "Edit" from the Offline Quotation list keeps its own number.
            const quoteRef = isQuote ? readQuotationRef() : null;
            const billNo = savedForBill?.bookingId || quoteRef?.quotationNo || (!isQuote && (bookingEdit?.bookingId || billInvoiceNo)) || `${isQuote ? 'QUO' : 'BILL'}-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(now.getDate()).padStart(2, '0')}-${String(now.getTime()).slice(-6)}`;

            const { lines, totalQty, totalTax, totalAmountLines, taxableTotal, byRate } = getBillLines(hsnRates);

            // ── Header ──
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(0, 0, 0);
            doc.text(isQuote ? 'QUOTATION' : 'TAX INVOICE', M, y);
            const tw = doc.getTextWidth(isQuote ? 'QUOTATION' : 'TAX INVOICE');
            doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120, 120, 130);
            if (!isQuote) {
                const tag = 'ORIGINAL FOR RECIPIENT';
                doc.setDrawColor(120, 120, 130); doc.rect(M + tw + 3, y - 3.6, doc.getTextWidth(tag) + 4, 5);
                doc.text(tag, M + tw + 5, y);
            }
            y += 10;
            // Bill (not quotation): seller's logo on the top left and signature at the bottom (Profile, DB).
            const billImages = !isQuote && isOfflineBooking ? await axiosInstance.get('/seller/profile').then(r => r?.data?.result || null).catch(() => null) : null;
            const logo = billImages ? await addBillLogo(doc, billImages.shopLogo, M, y - 6) : null;
            const hx = logo ? M + 26 : M; // shop details next to the logo
            doc.setTextColor(0, 0, 0); doc.setFont('helvetica', 'bold'); doc.setFontSize(18);
            doc.text(String(selectedSeller?.shopName || selectedSeller?.name || ''), hx, y);
            y += 6;
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
            const addrLines = doc.splitTextToSize(String(selectedSeller?.address || ''), W - M - hx);
            if (addrLines.length && addrLines[0]) { doc.text(addrLines, hx, y); y += addrLines.length * 4.3; }
            if (selectedSeller?.phone) { doc.text(`Mobile: ${selectedSeller.phone}`, hx, y); y += 4.3; }
            if (String(selectedSeller?.gstNumber || '').trim()) {
                doc.setFont('helvetica', 'bold'); doc.text('GSTIN:', hx, y);
                doc.setFont('helvetica', 'normal'); doc.text(String(selectedSeller.gstNumber).trim(), hx + 13, y); y += 4.3;
            }
            if (logo) y = Math.max(y, logo.bottom + 2);
            y += 2;
            doc.setFillColor(0, 0, 0); doc.rect(M, y, W - M * 2, 2, 'F'); y += 2;
            doc.setFillColor(229, 229, 229); doc.rect(M, y, W - M * 2, 10, 'F');
            doc.setFontSize(9.5);
            doc.setFont('helvetica', 'bold'); doc.text(isQuote ? 'Quotation No.:' : 'Invoice No.:', M + 4, y + 6.3);
            doc.setFont('helvetica', 'normal'); doc.text(billNo, M + (isQuote ? 29 : 26), y + 6.3);
            const dateText = getBillDateText(savedForBill); // quotation: today
            doc.text(dateText, W - M - 4, y + 6.3, { align: 'right' });
            doc.setFont('helvetica', 'bold'); doc.text(isQuote ? 'Quotation Date:' : 'Invoice Date:', W - M - 4 - doc.getTextWidth(dateText) - 2, y + 6.3, { align: 'right' });
            if (!isQuote && isOfflineBooking) doc.text(`Status: ${getBillStatusText(savedForBill)}`, W / 2, y + 6.3, { align: 'center' });
            y += 16;
            if (savedForBill?.cancelled) {
                doc.setTextColor(200, 0, 0); doc.setFontSize(11);
                doc.text('BOOKING CANCELLED', M, y); y += 5;
                doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
                const reasonLines = doc.splitTextToSize(`Reason: ${savedForBill.cancelReason || ''}`, W - M * 2);
                doc.text(reasonLines, M, y); y += reasonLines.length * 4.5 + 4;
                doc.setTextColor(0, 0, 0);
            }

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
            const eventLines = getBillEventLines();
            eventLines.forEach(t => { doc.text(t, colX, yR); yR += 4.5; });
            y = Math.max(yL, yR) + 4;

            // ── Event details: every field the seller filled (same rows as "Your Event Details" on the screen) ──
            const detailRows = getBillDetailRows();
            if (detailRows.length > 0) {
                ensure(12);
                doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
                doc.text('EVENT DETAILS', M, y); y += 5.5;
                doc.setFontSize(9);
                const colW = (W - M * 2) / 2;
                for (let i = 0; i < detailRows.length; i += 2) {
                    const pair = detailRows.slice(i, i + 2).map(([label, value]) => doc.splitTextToSize(`${label}: ${value}`, colW - 6));
                    const h = Math.max(...pair.map(p => p.length)) * 4.3;
                    ensure(h + 1);
                    doc.setFont('helvetica', 'normal');
                    pair.forEach((p, idx) => doc.text(p, idx === 0 ? M : M + colW + 4, y));
                    y += h;
                }
                y += 4;
            }

            // ── Items table ──
            const cQty = M + 105; const cRate = M + 130; const cTax = M + 155; const cAmt = W - M - 2;
            const nameX = isQuote ? M + 2 : M + 17; // bill: Sr No. column first
            const tableHead = () => {
                doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.5); doc.line(M, y, W - M, y);
                y += 6;
                doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5);
                if (!isQuote) doc.text('SR NO.', M + 2, y);
                doc.text('ITEMS/SERVICES', nameX, y);
                doc.text('QTY.', cQty, y, { align: 'right' }); doc.text('RATE', cRate, y, { align: 'right' });
                doc.text('TAX', cTax, y, { align: 'right' }); doc.text('AMOUNT', cAmt, y, { align: 'right' });
                y += 3; doc.line(M, y, W - M, y); doc.setLineWidth(0.2);
                y += 6;
            };
            tableHead();
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
            lines.forEach((l) => {
                const nameLines = doc.splitTextToSize(l.name, cQty - nameX - 20);
                const h = Math.max(nameLines.length * 4.5, l.gst > 0 ? 8 : 4.5) + 3;
                if (y + h > H - 20) { doc.addPage(); y = 16; tableHead(); doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); }
                if (!isQuote && l.sr) doc.text(String(l.sr), M + 2, y);
                doc.text(nameLines, nameX, y);
                doc.text(l.qty, cQty, y, { align: 'right' });
                doc.text(num(!isQuote && l.qtyNum > 0 ? round2(l.taxable / l.qtyNum) : l.rate), cRate, y, { align: 'right' }); // bill only: rate without tax (Inclusive: tax taken out; Exclusive: as entered)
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
            doc.text(!isQuote && selectedProducts.length > 0 ? `SUBTOTAL (Total Products: ${selectedProducts.length})` : 'SUBTOTAL', M + 2, y);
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
            let balanceNow = billBalance;
            if (!isQuote) {
                // Cash + online together (Mix, or an edited bill whose first part was paid online) -> both shown.
                const paid = savedForBill?.paid || (preview ? paidBefore : billPaidParts); // before the payment: only what is received already
                const paidRows = [['Cash', 'Paid in Cash', paid.cash], ['UPI', 'Physical Payment UPI', paid.upi], ['Online', 'Paid Online', paid.online]].filter(([, , v]) => Number(v) > 0);
                const splitPaid = (!preview && billMixOn) || paidRows.length > 1;
                const receivedNow = savedForBill?.paid ? Math.min(billGrandTotal, round2(Number(paid.cash || 0) + Number(paid.upi || 0) + Number(paid.online || 0))) : (preview ? billReceivedBefore : billReceived);
                balanceNow = round2(billGrandTotal - receivedNow);
                sumRow('Payment Status', getPayStatusText(receivedNow));
                sumRow(splitPaid ? 'Received' : `Received (${(paidRows[0]?.[0] || billPayModeShown).replace('UPI', 'Physical Payment UPI')})`, money(receivedNow));
                if (splitPaid) paidRows.forEach(([, label, value]) => sumRow(label, money(value)));
                const razorpayRefs = savedForBill?.razorpayRefs?.length ? savedForBill.razorpayRefs : (preview ? [] : [rzpPaid?.razorpay_payment_id].filter(Boolean));
                razorpayRefs.forEach(ref => sumRow('Razorpay Ref', String(ref)));
                if (savedForBill?.lastPaidAt && receivedNow > 0) sumRow('Payment Date & Time', fmtDateTime(savedForBill.lastPaidAt));
                if (Number(savedForBill?.excess) > 0) sumRow('Excess Amount', money(savedForBill.excess));
                if (balanceNow > 0) sumRow('Balance Amount', money(balanceNow), true);
            }
            const advancePercent = Number(selectedSeller?.advancePaymentPercentage);
            // Any payment received (advance / full): no advance row on the bill.
            if (!offlineEventDetailsOff && selectedSeller?.advanceBookingEnabled && advancePercent > 0 && (isQuote || (balanceNow > 0 && balanceNow >= billGrandTotal))) {
                sumRow(`Advance Token (${advancePercent}%)`, money(Math.round((billGrandTotal * advancePercent) / 100)));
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
            // Payment history (each amount received: mode, date & time) from the DB, for the saved booking.
            const payHistory = billImages && savedForBill?._id ? await axiosInstance.get(`/seller/offline-bookings/${savedForBill._id}/payment`).then(r => r?.data?.result?.paymentHistory || []).catch(() => []) : [];
            if (billImages) await addBillSignature(doc, billImages.signatureImage, selectedSeller?.shopName || selectedSeller?.name || '', addBillNotes(doc, billImages.billNotes, addPaymentHistory(doc, payHistory, Math.max(yr, yl))));

            // Each product's main cover photo after the bill / quotation: only when Booking Mode is ON.
            if (isOfflineBooking && !offlineEventDetailsOff) {
                const missed = await addProductCoverPages(doc, selectedProducts.map(p => ({ key: String(p._id), name: p.name, url: p.mainImage })), { small: isQuote });
                if (missed > 0) toast.info(`${missed} product photo(s) could not be added to the PDF.`);
            }
            const fileName = `${isQuote ? 'Quotation' : 'Bill'}_${billNo}.pdf`;
            if (isQuote) {
                // Generate Quotation: saved in the DB (Offline Quotation list: Download PDF / Print / Edit).
                persistOfflineDraft();
                const draft = {
                    checkout: { ...(state || {}), offlineSavedBooking: undefined, offlineSavedBill: undefined, offlineInvoiceNo: undefined },
                    bill: JSON.parse(sessionStorage.getItem('jalapino_offline_quotation_bill') || 'null'),
                    // Products for Edit: from this checkout (same fields the offline booking page restores).
                    products: toProductsDraft(selectedProducts),
                };
                const res = await axiosInstance.post('/seller/offline-quotations', {
                    id: quoteRef?.id || undefined,
                    quotationNo: billNo,
                    customer: offlineCustomer,
                    amount: billGrandTotal,
                    pdfData: doc.output('datauristring').split(',')[1] || '',
                    draft: JSON.stringify(draft),
                });
                const saved = res?.data?.result;
                if (!saved?._id) throw new Error('Could not save the quotation');
                try { sessionStorage.setItem(OFFLINE_QUOTATION_REF_KEY, JSON.stringify({ id: saved._id, quotationNo: saved.quotationNo })); } catch { /* storage blocked */ }
                setQuotationGenerated(true);
                toast.success(`Quotation ${saved.quotationNo} saved`);
            } else if (mode === 'generate') {
                // Generate Bill: the invoice opens on this page (Edit / Cancel on its left).
                setInvoice({ url: URL.createObjectURL(doc.output('blob')), fileName });
            } else if (mode === 'print') {
                doc.autoPrint();
                const win = window.open(doc.output('bloburl'), '_blank');
                if (!win) doc.save(fileName); // popup blocked (e.g. mobile app) -> download instead
            } else {
                doc.save(fileName);
            }
            // Generate / Download / Print Bill done: this booking's quotation no longer shows Quotation No. to Edit in the list.
            const billedRef = !isQuote && !preview && isOfflineBooking ? readQuotationRef() : null;
            if (billedRef?.id) {
                try { await axiosInstance.post('/seller/offline-quotations', { id: billedRef.id, billGenerated: true, customer: offlineCustomer }); }
                catch { toast.error('Bill is ready, but the Offline Quotation list was not updated. Please click the bill button again.'); }
            }
        } catch (error) {
            console.error('Bill PDF failed:', error);
            toast.error(mode === 'quotation'
                ? (error?.response?.data?.message || 'Could not save the quotation. Please try again.')
                : 'Could not create the bill. Please try again.');
        }
    };

    const handleSendRequest = async () => {
        if (!isAuthenticated && !user) {
            toast.error("Please login or signup first to send request.");
            navigate('/login', { state: { from: '/plan-my-event/checkout' } });
            return;
        }

        setIsSending(true);
        toast.loading(onlineBookingEdit ? "Updating Booking..." : "Sending Request to Providers...", { id: 'booking' });
        try {
            await customerApi.createEventBooking({
                ...(onlineBookingEdit ? { editBookingId: onlineBookingEdit._id } : {}),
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
            sessionStorage.removeItem(onlineBookingEdit ? `jalapino_online_booking_edit_products_${onlineBookingEdit._id}` : `jalapino_plan_event_products_${selectedSeller._id}`);
            toast.success(onlineBookingEdit ? `Booking ${onlineBookingEdit.bookingId || ''} updated` : "Request Sent! Awaiting Seller Approval.", { id: 'booking' });
            navigate('/orders?tab=events', { state: { tab: 'events' } }); // Go to orders page with Events tab active
        } catch (error) {
            const status = error?.response?.status;
            let apiMessage = error?.response?.data?.message || "Failed to send request.";
            if (status === 401 || apiMessage.toLowerCase().includes('unauthorized') || apiMessage.toLowerCase().includes('token')) {
                apiMessage = "Please login or signup first.";
                navigate('/login', { state: { from: '/plan-my-event/checkout' } });
            }
            toast.error(onlineBookingEdit && apiMessage === "Failed to send request." ? "Failed to update booking." : apiMessage, { id: 'booking' });
            setIsSending(false);
        }
    };

    return (
        <div className="min-h-screen bg-slate-50 flex flex-col font-sans">
            <div className="sticky top-0 left-0 right-0 h-16 bg-white z-50 flex items-center px-4 shadow-sm shrink-0">
                    <button onClick={() => (onlineBookingEdit ? navigate('/plan-my-event', { state: { openSeller: selectedSeller, onlineBookingEdit, onlineEditView: state?.onlineEditView } }) : navigate(backPath))} className="p-2 -ml-2 rounded-full hover:bg-slate-100 transition-colors">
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
                        const rows = isOfflineBooking ? getOfflineEventDetailRows(eventData?.eventInfo, offlineEventDetailsOff) : getEventDetailRows(eventData?.eventInfo || {});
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
                            {!offlineEventDetailsOff && eventData?.eventType && (
                                <div className="flex justify-between">
                                    <span className="text-slate-500">Event Type</span>
                                    <span className="font-semibold text-slate-800 capitalize">{eventData.eventType}</span>
                                </div>
                            )}
                            {offlineEventDetailsOff ? null : Array.isArray(eventData?.multipleEvents) && eventData.multipleEvents.length > 0 ? (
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
                                const addOnRows = isOfflineBooking ? getOfflineAddOnRows(product, pricing) : [];
                                const addOnRowsTotal = addOnRows.reduce((s, a) => s + a.amount, 0);
                                const addOnRowsGst = addOnRows.reduce((s, a) => s + a.gstAmount, 0);
                                const productOnly = (v) => Math.round((v - addOnRowsTotal) * 100) / 100;
                                return (
                                    <div key={`${product._id}-${variantKey}`} className="flex flex-col text-sm">
                                        <div className="flex justify-between">
                                            <span className="text-slate-500">
                                                {isOfflineBooking ? `${idx + 1}. ` : ''}{product.name}
                                                {product.selectedVariant?.name ? ` (${product.selectedVariant.name})` : ''} × {quantity}
                                            </span>
                                            <span className="flex items-center gap-2 font-semibold text-slate-800">
                                                {pricing.hasSalePrice && lineOriginalTotal > lineTotal && (
                                                    <span className="text-xs text-slate-400 line-through">₹{productOnly(lineOriginalTotal).toLocaleString()}</span>
                                                )}
                                                <span>₹{productOnly(lineTotal).toLocaleString()}</span>
                                            </span>
                                        </div>
                                        <span className="text-[10px] font-semibold text-slate-500 pl-2">
                                            ({quantity} × ₹{pricing.baseUnitPrice.toLocaleString('en-IN')})
                                        </span>
                                        {lineGst.gstPercentage > 0 && (
                                            <span className="text-[10px] font-semibold text-slate-500 pl-2">
                                                {lineGst.gstType === 'exclusive'
                                                    ? `+ GST ${lineGst.gstPercentage}% (Exclude): ₹${(Math.round((lineGst.gstAmount - addOnRowsGst) * 100) / 100).toLocaleString('en-IN')}`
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
                                        {addOnRows.map((ad, aIndex) => (
                                            <div key={aIndex} className="mt-0.5 flex items-start justify-between gap-4 pl-2">
                                                <span className="min-w-0 break-words text-purple-700">+ {ad.name}{ad.gstAmount > 0 ? <span className="block text-[10px] font-semibold text-slate-500">(₹{ad.price.toLocaleString('en-IN')} + GST {lineGst.gstPercentage}% ₹{ad.gstAmount.toLocaleString('en-IN')})</span> : null}</span>
                                                <span className="shrink-0 font-semibold text-slate-800">₹{ad.amount.toLocaleString()}</span>
                                            </div>
                                        ))}
                                        {!isOfflineBooking && product.selectedAddOns?.length > 0 && (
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
                            {isOfflineBooking && selectedProducts.length > 0 && (
                                <div className="flex justify-between text-xs border-t pt-2">
                                    <span className="text-slate-500">Total Products</span>
                                    <span className="font-semibold text-slate-800">{selectedProducts.length}</span>
                                </div>
                            )}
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
                            {/* Offline booking: charges, discount, round off, TCS -> Total Amount -> Notes (locked after payment / save) */}
                            {isOfflineBooking && (
                                <fieldset disabled={billLocked} className="m-0 min-w-0 space-y-4 border-0 p-0">
                                <div className="-mx-5 space-y-3 bg-indigo-50/50 px-5 py-3">
                                    {/* Additional charges */}
                                    {billChargeRows.map((c) => (
                                        <div key={c.id} className="flex items-center gap-2">
                                            <button type="button" onClick={() => setBillCharges(prev => prev.filter(x => x.id !== c.id))} className="h-6 w-6 shrink-0 rounded-full bg-slate-200 text-slate-600 text-xs font-bold">✕</button>
                                            <input type="text" value={billCharges.find(x => x.id === c.id)?.name || ''} onChange={(e) => setBillCharges(prev => prev.map(x => x.id === c.id ? { ...x, name: e.target.value } : x))} placeholder="Charge name" className="min-w-0 flex-1 rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm outline-none focus:border-purple-400" />
                                            <input type="number" min="0" step="0.01" inputMode="decimal" value={billCharges.find(x => x.id === c.id)?.amount ?? ''} onChange={(e) => setBillCharges(prev => prev.map(x => x.id === c.id ? { ...x, amount: e.target.value } : x))} placeholder="₹" className="w-20 sm:w-24 rounded-lg border border-slate-200 bg-white px-2 py-2 text-sm outline-none focus:border-purple-400" />
                                            <select value={c.gst} onChange={(e) => setBillCharges(prev => prev.map(x => x.id === c.id ? { ...x, gst: Number(e.target.value) } : x))} className="w-20 sm:w-24 rounded-lg border border-slate-200 bg-white px-1 py-2 text-xs outline-none focus:border-purple-400">
                                                {[0, 5, 12, 18, 28].map(g => <option key={g} value={g}>GST {g}%</option>)}
                                            </select>
                                        </div>
                                    ))}
                                    {billChargeRows.length > 0 && (
                                        <div className="flex justify-between text-xs text-slate-500">
                                            <span>Charges incl. GST</span><span className="font-semibold text-slate-700">₹{fmt2(billChargesTotal)}</span>
                                        </div>
                                    )}
                                    <div className="text-right">
                                        <button type="button" onClick={() => setBillCharges(prev => [...prev, { id: Date.now(), name: '', amount: '', gst: 0 }])} className="text-sm font-bold text-indigo-700">+ Additional Charges</button>
                                    </div>

                                    {/* Discount after tax: % or ₹ (the other is calculated) */}
                                    {billOpen.discount ? (
                                        <div className="flex items-center gap-2">
                                            <button type="button" onClick={() => { setBillDiscount({ type: 'percent', value: '' }); setBillOpen(prev => ({ ...prev, discount: false })); }} className="h-6 w-6 shrink-0 rounded-full bg-slate-200 text-slate-600 text-xs font-bold">✕</button>
                                            <span className="flex-1 text-sm text-slate-600">Discount After Tax</span>
                                            <div className="relative w-20 sm:w-24">
                                                <input type="number" min="0" max="100" step="0.01" inputMode="decimal" value={billDiscount.type === 'percent' ? billDiscount.value : (billDiscountAmount > 0 ? billDiscountPercent : '')} onChange={(e) => setBillDiscount({ type: 'percent', value: e.target.value })} placeholder="0" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-2 pr-6 text-sm outline-none focus:border-purple-400" />
                                                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">%</span>
                                            </div>
                                            <div className="relative w-24 sm:w-28">
                                                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">₹</span>
                                                <input type="number" min="0" step="0.01" inputMode="decimal" value={billDiscount.type === 'amount' ? billDiscount.value : (billDiscountAmount > 0 ? billDiscountAmount : '')} onChange={(e) => setBillDiscount({ type: 'amount', value: e.target.value })} placeholder="0" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-5 pr-2 text-sm outline-none focus:border-purple-400" />
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="text-right">
                                            <button type="button" onClick={() => setBillOpen(prev => ({ ...prev, discount: true }))} className="text-sm font-bold text-indigo-700">+ Discount</button>
                                        </div>
                                    )}

                                    {/* Round off: - / + */}
                                    {billOpen.roundOff ? (
                                        <div className="flex items-center gap-2">
                                            <button type="button" onClick={() => { setBillRoundOff({ sign: 1, value: '' }); setBillOpen(prev => ({ ...prev, roundOff: false })); }} className="h-6 w-6 shrink-0 rounded-full bg-slate-200 text-slate-600 text-xs font-bold">✕</button>
                                            <span className="flex-1 text-sm text-slate-600">Round Off</span>
                                            <div className="flex rounded-full bg-slate-100 p-0.5">
                                                {[[-1, '−'], [1, '+']].map(([s, l]) => (
                                                    <button key={s} type="button" onClick={() => setBillRoundOff(prev => ({ ...prev, sign: s }))} className={`h-7 w-9 rounded-full text-sm font-black ${billRoundOff.sign === s ? 'bg-purple-600 text-white' : 'text-slate-600'}`}>{l}</button>
                                                ))}
                                            </div>
                                            <div className="relative w-24 sm:w-28">
                                                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">₹</span>
                                                <input type="number" min="0" step="0.01" inputMode="decimal" value={billRoundOff.value} onChange={(e) => setBillRoundOff(prev => ({ ...prev, value: e.target.value }))} placeholder="0" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-5 pr-2 text-sm outline-none focus:border-purple-400" />
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="text-right">
                                            <button type="button" onClick={() => setBillOpen(prev => ({ ...prev, roundOff: true }))} className="text-sm font-bold text-indigo-700">+ Round Off</button>
                                        </div>
                                    )}

                                    {/* Apply TCS */}
                                    {billTcs.on ? (
                                        <div className="flex items-center gap-2">
                                            <button type="button" onClick={() => setBillTcs({ on: false, percent: '' })} className="h-6 w-6 shrink-0 rounded-full bg-slate-200 text-slate-600 text-xs font-bold">✕</button>
                                            <span className="flex-1 text-sm text-slate-600">TCS</span>
                                            <div className="relative w-20 sm:w-24">
                                                <input type="number" min="0" max="100" step="0.01" inputMode="decimal" value={billTcs.percent} onChange={(e) => setBillTcs(prev => ({ ...prev, percent: e.target.value }))} placeholder="0" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-2 pr-6 text-sm outline-none focus:border-purple-400" />
                                                <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">%</span>
                                            </div>
                                            <span className="w-24 sm:w-28 text-right text-sm font-semibold text-slate-800">₹{fmt2(billTcsAmount)}</span>
                                        </div>
                                    ) : (
                                        <div className="text-right">
                                            <button type="button" onClick={() => setBillTcs({ on: true, percent: '' })} className="text-sm font-bold text-indigo-700">+ Apply TCS</button>
                                        </div>
                                    )}
                                </div>

                                <div className="flex items-center justify-between border-t pt-3">
                                    <span className="font-bold text-slate-800">Total Amount</span>
                                    <span className="font-black text-xl text-purple-700">₹{fmt2(billGrandTotal)}</span>
                                </div>

                                {/* Notes (remarks on the bill) */}
                                {billOpen.notes ? (
                                    <div className="flex items-start gap-2">
                                        <button type="button" onClick={() => { setBillRemarks(''); setBillOpen(prev => ({ ...prev, notes: false })); }} className="mt-2 h-6 w-6 shrink-0 rounded-full bg-slate-200 text-slate-600 text-xs font-bold">✕</button>
                                        <textarea rows={2} value={billRemarks} onChange={(e) => setBillRemarks(e.target.value)} placeholder="Notes for the bill" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-purple-400" />
                                    </div>
                                ) : (
                                    <div className="text-right">
                                        <button type="button" onClick={() => setBillOpen(prev => ({ ...prev, notes: true }))} className="text-sm font-bold text-indigo-700">+ Notes</button>
                                    </div>
                                )}
                                </fieldset>
                            )}
                            {(() => {
                                const isAdvanceEnabled = Boolean(selectedSeller?.advanceBookingEnabled);
                                const sellerPercent = Number(selectedSeller?.advancePaymentPercentage);

                                if (offlineEventDetailsOff || !isAdvanceEnabled || isNaN(sellerPercent) || sellerPercent <= 0) return null;
                                // Offline: advance already received -> not shown any more.
                                if (isOfflineBooking && (billReceivedBefore > 0 || (savedBooking && billReceived > 0))) return null;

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
                                            ₹{Math.round(((isOfflineBooking ? billGrandTotal : totalAmount) * advancePercent) / 100).toLocaleString('en-IN')}
                                        </span>
                                    </div>
                                );
                            })()}
                            {isOfflineBooking && (
                                <div className="space-y-4 pt-2">
                                <div className="flex items-center justify-between">
                                    <span className="font-bold text-slate-800">Balance Due</span>
                                    <span className="font-bold text-slate-800">₹{fmt2(Math.max(0, billGrandTotal - (savedBooking ? billReceived : billReceivedBefore)))}</span>
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    {/* Bill generated: no quotation any more */}
                                    {!savedBooking && <button type="button" onClick={() => handleBill('quotation')} className="rounded-xl border border-indigo-200 bg-indigo-50 py-3 text-sm font-bold text-indigo-700 active:scale-95 transition-transform">Generate Quotation</button>}
                                    <button type="button" onClick={() => (savedBooking ? handleBill('generate') : showBill())} className={`rounded-xl bg-indigo-700 py-3 text-sm font-bold text-white shadow-md active:scale-95 transition-transform ${savedBooking && !quotationGenerated ? 'col-span-2' : ''}`}>{bookingEdit?._id ? 'Update Bill' : 'Generate Bill'}</button>
                                    {quotationGenerated && (
                                        <button type="button" onClick={openQuotationList} className="rounded-xl border border-amber-300 bg-amber-50 py-2.5 text-sm font-bold text-amber-700 active:scale-95 transition-transform">Offline Quotation</button>
                                    )}
                                </div>
                                {!savedBooking && <p className="text-center text-[11px] font-semibold text-amber-700">{billPaidFull ? (billShown ? 'Bill is ready below. Click Save Booking to update it.' : `Click ${bookingEdit?._id ? 'Update Bill' : 'Generate Bill'} first, then save the booking.`) : billShown ? 'Bill is ready below. Take the payment to save the booking.' : `Click ${bookingEdit?._id ? 'Update Bill' : 'Generate Bill'} first, then take the payment.`}</p>}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Offline booking: Bill / Invoice (additional charges, discount after tax, round off, TCS, remarks) */}
                    {isOfflineBooking && billShown && (
                        <div ref={billCardRef} className="scroll-mt-20 bg-white p-5 rounded-2xl shadow-sm border border-purple-100 space-y-4">
                            <div className="flex items-center justify-between gap-2 border-b pb-2">
                                <h2 className="font-bold text-lg text-slate-800 flex items-center gap-2"><span>🧾</span> Bill / Invoice</h2>
                                {/* Bill generated: same Edit / Cancel as in the invoice view (Edit until the booking is marked as completed) */}
                                {savedBooking && !savedBooking.cancelled && (
                                    <div className="flex shrink-0 gap-2">
                                        {!savedBooking.completed && <button type="button" onClick={handleInvoiceEdit} disabled={cancelling} className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-700 active:scale-95 transition-transform">Edit</button>}
                                        <button type="button" onClick={() => setCancelOpen(o => !o)} disabled={cancelling} className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 active:scale-95 transition-transform">Cancel</button>
                                    </div>
                                )}
                                {/* First Generate Bill (payment not taken yet): Edit = back to the offline booking page (all filled), Cancel = close this bill (nothing saved) */}
                                {!savedBooking && !billLocked && !payLink && (
                                    <div className="flex shrink-0 gap-2">
                                        <button type="button" onClick={() => { persistOfflineDraft(); navigate(backPath); }} className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-700 active:scale-95 transition-transform">Edit</button>
                                        <button type="button" onClick={() => { setCancelOpen(false); setBillReady(false); }} className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 active:scale-95 transition-transform">Close Bill</button>
                                        {(requestedBooking?._id || bookingEdit?._id) && <button type="button" onClick={() => setCancelOpen(o => !o)} disabled={cancelling} className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 active:scale-95 transition-transform">Cancel</button>}
                                    </div>
                                )}
                            </div>
                            {(savedBooking ? !savedBooking.cancelled : Boolean((requestedBooking?._id || bookingEdit?._id) && !billLocked && !payLink)) && cancelOpen && (
                                <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50/60 p-3">
                                    <textarea rows={3} maxLength={500} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Cancellation reason" className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-rose-400" />
                                    {!savedBooking && bookingEdit?._id && billReceivedBefore > 0 && <p className="text-[11px] text-slate-500">₹{fmt2(billReceivedBefore)} received will not be refunded automatically.</p>}
                                    {savedBooking && billReceived > 0 && <p className="text-[11px] text-slate-500">₹{fmt2(billReceived)} received will not be refunded automatically.</p>}
                                    <button type="button" onClick={handleInvoiceCancel} disabled={cancelling} className="w-full rounded-xl bg-rose-600 py-2.5 text-sm font-bold text-white disabled:opacity-60">{cancelling ? 'Saving…' : 'Save & Cancel Booking'}</button>
                                </div>
                            )}
                            {bookingEdit?._id && !savedBooking && (
                                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">Editing booking {bookingEdit.bookingId}. Saving will update this same booking.{billReceivedBefore > 0 ? ` ₹${fmt2(billReceivedBefore)} is already received.` : ''}</p>
                            )}

                            {/* Bill details: after Generate Bill. Download / Print: after the payment (booking saved). */}
                            {/* After Razorpay payment / save the bill is locked (amounts must match the saved booking). */}
                            <fieldset disabled={billLocked} className="m-0 mb-4 min-w-0 space-y-4 border-0 p-0">
                            {/* Same data as the bill PDF */}
                            {(() => {
                                const bill = getBillLines(billHsnRates);
                                const eventLines = getBillEventLines();
                                const detailRows = getBillDetailRows();
                                const row = 'flex justify-between gap-3 text-sm text-slate-600';
                                const val = 'shrink-0 font-semibold text-slate-800';
                                return (
                                    <>
                                        <div className="space-y-0.5 text-xs text-slate-600">
                                            <p className="text-base font-bold text-slate-800 break-words">{selectedSeller?.shopName || selectedSeller?.name || ''}</p>
                                            {selectedSeller?.address && <p className="break-words">{selectedSeller.address}</p>}
                                            {selectedSeller?.phone && <p>Mobile: {selectedSeller.phone}</p>}
                                            {String(selectedSeller?.gstNumber || '').trim() && <p><b>GSTIN:</b> {String(selectedSeller.gstNumber).trim()}</p>}
                                        </div>
                                        <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-700">
                                            <span className="break-all"><b>Invoice No.:</b> {savedBooking?.bookingId || bookingEdit?.bookingId || billInvoiceNo || 'After payment'}</span>
                                            <span><b>Status:</b> {getBillStatusText(savedBooking)}</span>
                                            <span><b>Invoice Date:</b> {getBillDateText(savedBooking || bookingEdit)}</span>
                                        </div>
                                        <div className="grid grid-cols-1 gap-3 text-xs text-slate-600 sm:grid-cols-2">
                                            <div className="min-w-0 space-y-0.5">
                                                <p className="font-bold text-slate-800">BILL TO</p>
                                                <p className="break-words text-sm font-semibold text-slate-800">{offlineCustomer?.name || 'Cash Sale'}</p>
                                                {offlineCustomer?.mobile && <p>Mobile: {offlineCustomer.mobile}</p>}
                                                {selectedSeller?.state && <p>Place of Supply: {selectedSeller.state}</p>}
                                            </div>
                                            <div className="min-w-0 space-y-0.5">
                                                <p className="font-bold text-slate-800">SHIP TO</p>
                                                <p className="break-words text-sm font-semibold text-slate-800">{offlineCustomer?.name || 'Cash Sale'}</p>
                                                {String(offlineCustomer?.address || '').trim() && <p className="break-words">{String(offlineCustomer.address).trim()}</p>}
                                                {eventLines.map((t, i) => <p key={i} className="break-words">{t}</p>)}
                                            </div>
                                        </div>
                                        {detailRows.length > 0 && (
                                            <div className="text-xs text-slate-600">
                                                <p className="mb-1 font-bold text-slate-800">EVENT DETAILS</p>
                                                <div className="grid grid-cols-1 gap-x-3 gap-y-0.5 sm:grid-cols-2">
                                                    {detailRows.map(([label, value], i) => <p key={i} className="min-w-0 break-words">{label}: {value}</p>)}
                                                </div>
                                            </div>
                                        )}
                                        <div className="divide-y divide-slate-100 border-t border-slate-200">
                                            {bill.lines.map((l, i) => (
                                                <div key={i} className="flex items-start justify-between gap-3 py-2.5">
                                                    <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-800 break-words">{l.sr ? `${l.sr}. ` : ''}{l.name}</p>
                            <p className="mt-0.5 flex flex-wrap gap-x-6 text-[11px] text-slate-500"><span>Qty x Rate</span><span>{l.qty} x {fmt2(l.rate)}</span><span>Tax: {fmt2(l.tax)}{l.gst > 0 ? ` (${l.gst}%)` : ''}</span></p>
                                                    </div>
                                                    <span className="shrink-0 text-sm font-bold text-slate-800">₹{fmt2(l.amount)}</span>
                                                </div>
                                            ))}
                                        </div>
                                        <div className="flex justify-between gap-3 border-y border-slate-200 py-2 text-sm font-bold text-slate-800">
                                            <span>Subtotal <span className="text-[11px] font-semibold text-slate-500">({selectedProducts.length > 0 ? `Total Products ${selectedProducts.length}, ` : ''}Qty {bill.totalQty}, Tax ₹{fmt2(bill.totalTax)})</span></span><span className="shrink-0">₹{fmt2(bill.totalAmountLines)}</span>
                                        </div>
                                        <div className={row}><span>Taxable Amount</span><span className={val}>₹{fmt2(bill.taxableTotal)}</span></div>
                                        {Object.keys(bill.byRate).map(Number).sort((a, b) => a - b).map((rate) => {
                                            const cgst = round2(bill.byRate[rate] / 2);
                                            return (
                                                <React.Fragment key={rate}>
                                                    <div className={row}><span>CGST @{rate / 2}%</span><span className={val}>₹{fmt2(cgst)}</span></div>
                                                    <div className={row}><span>SGST @{rate / 2}%</span><span className={val}>₹{fmt2(round2(bill.byRate[rate] - cgst))}</span></div>
                                                </React.Fragment>
                                            );
                                        })}
                                    </>
                                );
                            })()}
                            {billDiscountAmount > 0 && (
                                <div className="flex justify-between gap-3 text-sm text-slate-600"><span>Discount After Tax ({billDiscountPercent}%)</span><span className="shrink-0 font-semibold text-slate-800">− ₹{fmt2(billDiscountAmount)}</span></div>
                            )}
                            {billRoundOffAmount !== 0 && (
                                <div className="flex justify-between gap-3 text-sm text-slate-600"><span>Round Off</span><span className="shrink-0 font-semibold text-slate-800">{billRoundOffAmount < 0 ? '−' : '+'} ₹{fmt2(Math.abs(billRoundOffAmount))}</span></div>
                            )}
                            {billTcsAmount > 0 && (
                                <div className="flex justify-between gap-3 text-sm text-slate-600"><span>TCS ({toNum(billTcs.percent)}%)</span><span className="shrink-0 font-semibold text-slate-800">+ ₹{fmt2(billTcsAmount)}</span></div>
                            )}

                            <div className="flex items-center justify-between border-t pt-3">
                                <span className="font-bold text-slate-800">Total Amount</span>
                                <span className="font-black text-xl text-purple-700">₹{fmt2(billGrandTotal)}</span>
                            </div>

                            <p className="text-right text-xs text-slate-600"><b className="block text-slate-800">Total Amount (in words)</b>{toWords(billGrandTotal)}</p>
                            {String(billRemarks || '').trim() && <p className="whitespace-pre-line break-words text-sm text-slate-600"><b className="text-slate-800">Notes:</b> {String(billRemarks).trim()}</p>}
                            </fieldset>

                            {/* Download / Print Bill: also before the payment (bill PDF only, status Requested) */}
                            <div className="grid grid-cols-2 gap-3">
                                <button type="button" onClick={() => handleBill('download')} className="rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 py-3 text-sm font-bold text-white shadow-md active:scale-95 transition-transform">Download Bill</button>
                                <button type="button" onClick={() => handleBill('print')} className="rounded-xl border-2 border-purple-200 bg-white py-3 text-sm font-bold text-purple-700 active:scale-95 transition-transform">Print Bill</button>
                            </div>
                            {!savedBooking && (
                            <h3 className="border-t border-slate-200 pt-4 text-base font-bold text-slate-800">Payment</h3>
                            )}

                            {/* Booking saved: only what was received and the balance (payment options are not needed any more) */}
                            {savedBooking ? (
                                <div className="space-y-2 border-t border-slate-100 pt-3">
                                    <div className="flex justify-between gap-3 text-sm text-slate-600"><span>Payment Status</span><span className="shrink-0 font-semibold text-slate-800">{getPayStatusText(billReceived)}</span></div>
                                    <div className="flex items-center justify-between gap-3">
                                        <span className="min-w-0 font-bold text-slate-800">Received Amount{savedPayText ? ` (${savedPayText})` : ''}</span>
                                        <span className="shrink-0 font-black text-slate-800">₹{fmt2(billReceived)}</span>
                                    </div>
                                    {savedPayText.includes(' + ') && [['Paid in Cash', savedBooking.paid?.cash], ['Physical Payment UPI', savedBooking.paid?.upi], ['Paid Online', savedBooking.paid?.online]].filter(([, v]) => Number(v) > 0).map(([label, v]) => (
                                        <div key={label} className="flex justify-between gap-3 pl-3 text-sm text-slate-600"><span>{label}</span><span className="shrink-0 font-semibold">₹{fmt2(v)}</span></div>
                                    ))}
                                    {(savedBooking.razorpayRefs || []).map(ref => (
                                        <div key={ref} className="flex justify-between gap-3 pl-3 text-xs text-slate-500"><span className="shrink-0">Razorpay Ref</span><span className="break-all text-right">{ref}</span></div>
                                    ))}
                                    {savedBooking.lastPaidAt && billReceived > 0 && (
                                        <div className="flex justify-between gap-3 text-sm text-slate-600"><span>Payment Date & Time</span><span className="shrink-0 font-semibold text-slate-800">{fmtDateTime(savedBooking.lastPaidAt)}</span></div>
                                    )}
                                    {Number(savedBooking.excess) > 0 && (
                                        <div className="flex justify-between gap-3 text-sm text-slate-600"><span>Excess Amount</span><span className="shrink-0 font-semibold text-rose-600">₹{fmt2(savedBooking.excess)}</span></div>
                                    )}
                                    <div className="flex items-center justify-between gap-3">
                                        <span className={`font-bold ${billBalance > 0 ? 'text-amber-700' : 'text-emerald-600'}`}>Balance Amount</span>
                                        <span className={`shrink-0 font-black ${billBalance > 0 ? 'text-amber-700' : 'text-emerald-600'}`}>₹{fmt2(billBalance)}</span>
                                    </div>
                                    {advanceAllowed && billBalance > 0 && !(billReceived > 0) && (
                                        <div className="flex justify-between gap-3 text-sm text-slate-600"><span>Advance Token ({billAdvancePercent}%)</span><span className="shrink-0 font-semibold">₹{fmt2(billAdvance)}</span></div>
                                    )}
                                </div>
                            ) : billPaidFull ? (
                                <div className="space-y-2">
                                    <div className="flex items-center justify-between gap-3"><span className="font-bold text-slate-800">Received Amount</span><span className="shrink-0 font-black text-slate-800">₹{fmt2(billReceivedBefore)}</span></div>
                                    <div className="flex items-center justify-between gap-3"><span className="font-bold text-emerald-600">Balance Amount</span><span className="shrink-0 font-black text-emerald-600">₹{fmt2(billBalance)}</span></div>
                                    {billLess > 0 && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-800">New total is ₹{fmt2(billGrandTotal)}. Return ₹{fmt2(billLess)} to the customer.</p>}
                                </div>
                            ) : (
                            <fieldset disabled={billLocked} className="m-0 min-w-0 space-y-4 border-0 p-0">

                            {/* Advance token / balance: buttons only for the payment options the admin allowed */}
                            {advanceAllowed && billAdvance > 0 && billReceivedBefore === 0 && (
                                <div className="space-y-2 rounded-xl border border-purple-200 bg-purple-50/60 p-3">
                                    <div className="flex items-center justify-between gap-3">
                                        <span className="min-w-0 text-sm font-bold text-slate-800">Advance Token to Pay Later
                                            <span className="block text-[11px] font-semibold text-slate-500">({billAdvancePercent}% required to confirm)</span>
                                        </span>
                                        <span className="shrink-0 font-black text-purple-700">₹{fmt2(billAdvance)}</span>
                                    </div>
                                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                        {billPayModes.map(([m, label]) => (
                                            <button key={m} type="button" onClick={() => takePayment('advance', m)} className={`rounded-lg border px-2 py-2 text-xs font-bold ${billIsAdvance && !billMixOn && billPayModeShown === m ? 'border-purple-600 bg-purple-600 text-white' : 'border-purple-200 bg-white text-purple-700'}`}>{m === 'Cash' ? 'Cash (COD)' : label}</button>
                                        ))}
                                        {/* Split Payment (admin ON): advance token, split in the Split Payment box below */}
                                        {mixAllowed && <button type="button" onClick={() => { takePayment('advance', billPayModeShown); setBillMix(prev => ({ ...prev, on: true })); }} className={`rounded-lg border px-2 py-2 text-xs font-bold ${billIsAdvance && billMixOn ? 'border-purple-600 bg-purple-600 text-white' : 'border-purple-200 bg-white text-purple-700'}`}>Split Payment</button>}
                                    </div>
                                </div>
                            )}
                            {bookingEdit?.paid && billGrandTotal > billReceivedBefore && (
                                <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3">
                                    <div className="flex items-center justify-between gap-3 text-sm">
                                        <span className="font-bold text-slate-800">Balance to collect</span>
                                        <span className="font-black text-amber-700">₹{fmt2(billGrandTotal - billReceivedBefore)}</span>
                                    </div>
                                    <div className="grid grid-cols-2 gap-2">
                                        {billPayModes.map(([m, label]) => (
                                            <button key={m} type="button" onClick={() => takePayment('full', m)} className={`rounded-lg border px-2 py-2 text-xs font-bold ${(!billUdharOn || (billBalanceUpdate && !billIsKeep)) && !billMixOn && billPayModeShown === m ? 'border-amber-600 bg-amber-600 text-white' : 'border-amber-300 bg-white text-amber-700'}`}>{label}</button>
                                        ))}
                                        {/* Split Payment (admin ON): balance, split in the Split Payment box below */}
                                        {mixAllowed && <button type="button" onClick={() => { takePayment('full', billPayModeShown); setBillMix(prev => ({ ...prev, on: true })); }} className={`rounded-lg border px-2 py-2 text-xs font-bold ${billMixOn && !billIsKeep ? 'border-amber-600 bg-amber-600 text-white' : 'border-amber-300 bg-white text-amber-700'}`}>Split Payment</button>}
                                        <button type="button" onClick={() => setBillUdhar({ on: true, keep: true, received: '' })} className={`rounded-lg border px-2 py-2 text-xs font-bold ${billIsKeep ? 'border-amber-600 bg-amber-600 text-white' : 'border-amber-300 bg-white text-amber-700'}`}>{udharAllowed ? 'Udhar' : 'Pay Later'}</button>
                                    </div>
                                </div>
                            )}

                            {/* Received Amount (billing-app format). Received less than total (Balance = Udhar) only when the admin
                                turned Udhar ON for this seller (DB). Mix Payment has its own switch below (admin ON). */}
                            <div className="-mx-5 space-y-2 border-y border-slate-100 px-5 py-3">
                                <button type="button" onClick={() => setReceivedOpen(o => !o)} className="flex w-full items-center justify-between">
                                    <span className="flex items-center gap-2 text-sm font-semibold text-slate-700"><span className={`text-xs transition-transform ${receivedOpen ? '' : 'rotate-180'}`}>▲</span> {billBalanceUpdate ? 'To be Received Amount' : (rzpPaid || billReceivedBefore > 0 ? 'Received Amount' : 'Amount to Receive')}</span>
                                    <span className="text-sm font-bold text-slate-800">₹{fmt2(billBalanceUpdate ? billPayNow : billReceived)}</span>
                                </button>
                                {receivedOpen && (
                                    <>
                                        <div className="flex items-center gap-2">
                                            {(udharAllowed || billUdharOn) && (
                                                <button type="button" onClick={() => setBillUdhar({ on: false, received: '' })} className="h-6 w-6 shrink-0 rounded-full bg-slate-200 text-slate-600 text-xs font-bold">✕</button>
                                            )}
                                            <div className="relative min-w-0 flex-1">
                                                <span className="absolute left-0 top-1/2 -translate-y-1/2 text-sm text-slate-500">₹</span>
                                                {billBalanceUpdate ? (
                                                    <input type="number" min="0" step="0.01" inputMode="decimal" value={billUdharOn && !billIsKeep ? (billUdhar.now ?? '') : billPayNow} onChange={(e) => setBillUdhar({ on: true, now: e.target.value, received: String(round2(billReceivedBefore + toNum(e.target.value))) })} placeholder="Enter amount" className="w-full border-b border-slate-300 bg-transparent py-1.5 pl-4 text-sm text-slate-800 outline-none focus:border-indigo-500" />
                                                ) : (
                                                <input type="number" min="0" step="0.01" inputMode="decimal" readOnly={!udharAllowed} value={billUdharOn && !billIsAdvance && !billIsKeep ? billUdhar.received : billReceived} onChange={(e) => setBillUdhar({ on: true, received: e.target.value })} className="w-full border-b border-slate-300 bg-transparent py-1.5 pl-4 text-sm text-slate-800 outline-none focus:border-indigo-500" />
                                                )}
                                            </div>
                                            {billBalanceUpdate ? (
                                                <select value={!billUdharOn ? 'balance' : 'custom'} onChange={(e) => setBillUdhar(e.target.value === 'balance' ? { on: false, received: '' } : { on: true, now: '', received: String(billReceivedBefore) })} className="w-32 sm:w-40 border-b border-slate-300 bg-transparent py-1.5 text-sm text-slate-800 outline-none focus:border-indigo-500">
                                                    <option value="custom">Custom</option>
                                                    <option value="balance">Balance Amount</option>
                                                </select>
                                            ) : !billMixOn && (
                                                <select value={billPayModeShown} onChange={(e) => setBillPayMode(e.target.value)} className="w-32 sm:w-40 border-b border-slate-300 bg-transparent py-1.5 text-sm text-slate-800 outline-none focus:border-indigo-500">
                                                    {billPayModes.map(([m, label]) => <option key={m} value={m}>{label}</option>)}
                                                </select>
                                            )}
                                        </div>
                                        {billIsAdvance && !savedBooking && billBalance > 0 && (
                                            <button type="button" onClick={() => setBillUdhar({ on: false, received: '' })} className="block text-left text-xs font-bold text-indigo-700">Received full payment? Click here (₹{fmt2(billGrandTotal)})</button>
                                        )}
                                        {udharAllowed && !billIsAdvance && <p className="text-[11px] text-slate-500">Enter a lower amount; the rest will be added to Udhar</p>}
                                    </>
                                )}
                            </div>
                            <div className="flex items-center justify-between">
                                <span className={`font-bold ${billUdharAmount > 0 ? 'text-amber-700' : 'text-emerald-600'}`}>Balance after this payment{udharAllowed ? ' (Udhar)' : ''}</span>
                                <span className={`font-black ${billUdharAmount > 0 ? 'text-amber-700' : 'text-emerald-600'}`}>₹{fmt2(billUdharAmount)}</span>
                            </div>
                            <div className="flex items-center justify-between">
                                <span className={`font-bold ${billExcessAmount > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>Excess Amount</span>
                                <span className={`font-black ${billExcessAmount > 0 ? 'text-rose-600' : 'text-emerald-600'}`}>₹{fmt2(billExcessAmount)}</span>
                            </div>

                            {/* Physical Payment: the seller's own QR / UPI ID */}
                            {!billMixOn && billUpiDue > 0 && !savedBooking && (
                                <div className="space-y-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-center">
                                    <p className="text-sm font-bold text-slate-800">Collect ₹{fmt2(billUpiDue)} by Physical Payment UPI</p>
                                    {upiSeller?.paymentQrCode && <img src={upiSeller.paymentQrCode} alt="Seller Payment QR" className="mx-auto h-48 w-48 rounded-xl border border-slate-200 bg-white object-contain" />}
                                    {upiSeller?.paymentUpiId && <p className="break-all text-xs text-slate-600">UPI ID: <b>{upiSeller.paymentUpiId}</b></p>}
                                    <p className="text-[11px] text-slate-500">{upiSeller?.paymentQrCode || upiSeller?.paymentUpiId ? 'Check that the payment is received, then click the green button below.' : 'Please add your QR code or UPI ID in Profile.'}</p>
                                </div>
                            )}

                            {/* Mix payment: Cash + Physical Payment + Online (admin ON for this seller) */}
                            {mixAllowed && (
                                <div className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/60 p-3">
                                    <div className="flex items-center justify-between">
                                        <span className="text-sm font-bold text-slate-800">Split Payment</span>
                                        <button type="button" role="switch" aria-checked={billMix.on} onClick={() => setBillMix(prev => ({ ...prev, on: !prev.on }))} className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${billMix.on ? 'bg-emerald-600' : 'bg-slate-300'}`}>
                                            <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${billMix.on ? 'left-[22px]' : 'left-0.5'}`} />
                                        </button>
                                    </div>
                                    {billMix.on && (
                                        <>
                                            <p className="text-[11px] text-slate-500">Paying now: ₹{fmt2(billPayNow)}{billUdharOn ? ` (${rzpPaid || billReceivedBefore > 0 ? 'Received Amount' : 'Amount to Receive'})` : ''}</p>
                                            <div className="flex items-center gap-2">
                                                <span className="flex-1 text-sm text-slate-600">Cash</span>
                                                <div className="relative w-24 sm:w-28">
                                                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">₹</span>
                                                    <input type="number" min="0" step="0.01" inputMode="decimal" readOnly={mixSaved.cash} value={billMix.cash} onChange={(e) => setBillMix(prev => ({ ...prev, cash: e.target.value }))} placeholder="0" className={`w-full rounded-lg border py-2 pl-5 pr-2 text-sm outline-none focus:border-purple-400 ${mixSaved.cash ? 'border-emerald-400 bg-emerald-50' : 'border-slate-200 bg-white'}`} />
                                                </div>
                                                <button type="button" onClick={() => setMixSaved(prev => ({ ...prev, cash: !prev.cash }))} className={`w-16 shrink-0 rounded-lg px-2 py-2 text-xs font-bold ${mixSaved.cash ? 'bg-emerald-600 text-white' : 'border border-indigo-300 bg-white text-indigo-700'}`}>{mixSaved.cash ? '✓ Saved' : 'Save'}</button>
                                            </div>
                                            {upiAllowed && (
                                            <div className="flex items-center gap-2">
                                                <span className="flex-1 text-sm text-slate-600">Physical Payment UPI</span>
                                                <div className="relative w-24 sm:w-28">
                                                    <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">₹</span>
                                                    <input type="number" min="0" step="0.01" inputMode="decimal" readOnly={mixSaved.upi} value={billMix.upi || ''} onChange={(e) => setBillMix(prev => ({ ...prev, upi: e.target.value }))} placeholder="0" className={`w-full rounded-lg border py-2 pl-5 pr-2 text-sm outline-none focus:border-purple-400 ${mixSaved.upi ? 'border-emerald-400 bg-emerald-50' : 'border-slate-200 bg-white'}`} />
                                                </div>
                                                <button type="button" onClick={() => setMixSaved(prev => ({ ...prev, upi: !prev.upi }))} className={`w-16 shrink-0 rounded-lg px-2 py-2 text-xs font-bold ${mixSaved.upi ? 'bg-emerald-600 text-white' : 'border border-indigo-300 bg-white text-indigo-700'}`}>{mixSaved.upi ? '✓ Saved' : 'Save'}</button>
                                            </div>
                                            )}
                                            <div className="flex items-center justify-between text-sm">
                                                <span className="font-bold text-indigo-800">Online (Razorpay)</span>
                                                <span className="font-black text-indigo-800">₹{fmt2(billMixOnline)}</span>
                                            </div>
                                        </>
                                    )}
                                </div>
                            )}
                            {billMixOn && billUpiDue > 0 && !savedBooking && (
                                <div className="space-y-2 rounded-xl border border-sky-200 bg-sky-50 p-3 text-center">
                                    <p className="text-sm font-bold text-slate-800">Collect ₹{fmt2(billUpiDue)} by Physical Payment UPI</p>
                                    {upiSeller?.paymentQrCode && <img src={upiSeller.paymentQrCode} alt="Seller Payment QR" className="mx-auto h-48 w-48 rounded-xl border border-slate-200 bg-white object-contain" />}
                                    {upiSeller?.paymentUpiId && <p className="break-all text-xs text-slate-600">UPI ID: <b>{upiSeller.paymentUpiId}</b></p>}
                                    <p className="text-[11px] text-slate-500">{upiSeller?.paymentQrCode || upiSeller?.paymentUpiId ? (billOnlineDue > 0 ? 'Check that the payment is received before the online payment.' : 'Check that the payment is received, then click the green button below.') : 'Please add your QR code or UPI ID in Profile.'}</p>
                                </div>
                            )}

                            </fieldset>
                            )}

                            {/* Online part: collect with Razorpay (admin ON for this seller) */}
                            {payLink && !savedBooking && !rzpPaid && (
                                <div className="space-y-2 rounded-xl border border-sky-200 bg-sky-50 p-3">
                                    <p className="text-sm font-bold text-slate-800">Payment Link · ₹{fmt2(payLink.amount)}</p>
                                    {payLink.paymentId ? (
                                        <p className="text-xs font-semibold text-emerald-700">✓ Payment received. Please keep the online amount ₹{fmt2(payLink.amount)} to save this booking.</p>
                                    ) : (
                                        <>
                                            <a href={payLink.url} target="_blank" rel="noreferrer" className="block break-all text-sm font-semibold text-sky-700 underline">{payLink.url}</a>
                                            {payLinkMatches ? (
                                                <>
                                                    <div className="grid grid-cols-3 gap-2">
                                                        <button type="button" onClick={() => window.open(payLink.url, '_blank')} className="rounded-lg bg-sky-600 py-2 text-xs font-bold text-white">Open</button>
                                                        <button type="button" onClick={copyPayLink} className="rounded-lg border border-sky-300 bg-white py-2 text-xs font-bold text-sky-700">Copy</button>
                                                        <button type="button" onClick={sharePayLink} className="rounded-lg border border-emerald-300 bg-white py-2 text-xs font-bold text-emerald-700">WhatsApp</button>
                                                    </div>
                                                    <p className="text-[11px] font-semibold text-slate-500">⏳ Waiting for payment… The booking is saved after payment. Keep this page open to see the invoice.</p>
                                                </>
                                            ) : (
                                                <p className="text-[11px] font-semibold text-amber-700">The amount is changed. Please cancel this link and create a new one.</p>
                                            )}
                                            <button type="button" onClick={cancelPayLink} disabled={payLinkLoading} className="w-full rounded-lg border border-rose-200 bg-white py-2 text-xs font-bold text-rose-600 disabled:opacity-60">Cancel Link</button>
                                        </>
                                    )}
                                </div>
                            )}
                            {billOnlineDue > 0 && !savedBooking && (!payLink || rzpPaid) && (
                                rzpOk ? (
                                    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-700">
                                        ✓ ₹{fmt2(rzpPaid.amount)} received with Razorpay <span className="block text-[11px] font-medium text-emerald-600">Ref: {rzpPaid.razorpay_payment_id}</span>
                                    </div>
                                ) : (
                                    <div className="space-y-2">
                                    <button type="button" onClick={handleOfflineRazorpay} disabled={rzpLoading || payLinkLoading} className="w-full rounded-xl bg-sky-600 py-3 text-sm font-bold text-white shadow-md active:scale-95 transition-transform disabled:opacity-60">
                                        {rzpLoading ? 'Opening Razorpay…' : `Pay ₹${fmt2(billOnlineDue)} with Razorpay`}
                                    </button>
                                    <button type="button" onClick={createPayLink} disabled={rzpLoading || payLinkLoading} className="w-full rounded-xl border border-sky-300 bg-white py-3 text-sm font-bold text-sky-700 active:scale-95 transition-transform disabled:opacity-60">
                                        {payLinkLoading ? 'Creating link…' : 'Create Payment Link'}
                                    </button>
                                    </div>
                                )
                            )}
                            {/* Cash / Physical Payment received: the booking is saved and the invoice opens (no new payment: only saved) */}
                            {!savedBooking && !(billOnlineDue > 0) && (
                                <button type="button" onClick={() => handleBill('generate')} className="mt-4 w-full rounded-xl bg-emerald-600 px-3 py-3 text-sm font-bold text-white shadow-md active:scale-95 transition-transform">{billPayNow > 0 ? `${billUpiDue > 0 ? 'Payment' : 'Cash'} Received ₹${fmt2(billPayNow)} - Save Booking` : 'Save Booking'}</button>
                            )}
                            {/* Credit Ledger (Udhar): this bill is put in the Udhar (DB), then the ledger opens. Bills without it are not in it.
                                Only when the admin turned Credit Ledger ON for this seller. */}
                            {user?.creditLedgerEnabled === true && <button type="button" onClick={async () => {
                                const billId = savedBooking?._id || requestedRef.current?._id || bookingEdit?._id;
                                if (billId) {
                                    try {
                                        const res = await axiosInstance.post(`/seller/udhar-ledger/bills/${billId}`);
                                        const r = res?.data?.result;
                                        if (r?.shown) toast.success(`Bill ${r.bookingId || ''} added to Credit Ledger`);
                                        else toast.error(`Bill ${r?.bookingId || ''} is cancelled, so it is not shown in Credit Ledger`);
                                    } catch (error) {
                                        toast.error(error?.response?.data?.message || 'Could not add the bill to Credit Ledger');
                                    }
                                }
                                setUdharOpen(true);
                            }} className="w-full rounded-xl border border-indigo-300 bg-indigo-50 px-3 py-3 text-sm font-bold text-indigo-700 active:scale-95 transition-transform">Credit Ledger</button>}
                            {savedBooking?.cancelled && (
                                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-700">
                                    Booking {savedBooking.bookingId} cancelled
                                    <span className="block whitespace-pre-line break-words text-[11px] font-medium text-rose-600">Reason: {savedBooking.cancelReason}</span>
                                </div>
                            )}
                            {/* Before the payment (Generate Bill done): the booking is saved as Requested; the Event ID opens it in Event Reservations */}
                            {!savedBooking && !bookingEdit?._id && billInvoiceNo && (
                                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm font-bold text-amber-700">
                                    Booking <button type="button" onClick={() => navigate(requestedBooking?._id ? `/seller/reservations?id=${requestedBooking._id}` : '/seller/reservations')} title="Open in Event Reservations" className="break-all font-bold text-indigo-700 underline">{billInvoiceNo}</button> requested (Offline)
                                    <span className="block text-[11px] font-medium text-amber-600">Take the payment to confirm it.</span>
                                </div>
                            )}
                            {savedBooking && !savedBooking.cancelled && (
                                <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm font-bold text-emerald-700">
                                    ✓ Booking <button type="button" onClick={() => navigate(`/seller/reservations?id=${savedBooking._id}`)} title="Open in Event Reservations" className="break-all font-bold text-indigo-700 underline">{savedBooking.bookingId}</button> confirmed (Offline)
                                    <span className="block text-[11px] font-medium text-emerald-600">It will appear in Dashboard, Event Requests and Sales Report.</span>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Offline Quotation list (seller's saved quotations from the DB) */}
                    {isOfflineBooking && <OfflineQuotationList open={quotationListOpen} onClose={() => setQuotationListOpen(false)} />}
                    {isOfflineBooking && <UdharLedger open={udharOpen} onClose={() => setUdharOpen(false)} />}

                    {/* Cash (COD) / Physical Payment check before the booking is saved */}
                    {payConfirm && needsPayConfirm && createPortal(
                        <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-4 md:left-72" data-lenis-prevent data-lenis-prevent-touch>
                            <div role="dialog" aria-modal="true" className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5 shadow-xl">
                                <h3 className="text-base font-bold text-slate-800">Are you sure to pay by {billUpiDue > 0 && billPayNow - billUpiDue > 0 ? 'Cash (COD) + Physical Payment UPI' : (billUpiDue > 0 ? 'Physical Payment UPI' : 'Cash (COD)')}?</h3>
                                <p className="text-sm text-slate-700">Payment of <b>₹{fmt2(billPayNow)}</b> received in <b>{billUpiDue > 0 && billPayNow - billUpiDue > 0 ? `Cash ₹${fmt2(billPayNow - billUpiDue)} + Physical Payment UPI ₹${fmt2(billUpiDue)}` : (billUpiDue > 0 ? 'Physical Payment UPI' : 'Cash')}</b>.{billBalance > 0 ? <> Balance after this payment: <b>₹{fmt2(billBalance)}</b>.</> : ''}</p>
                                <label className="block text-xs font-semibold text-slate-600">Enter OTP <b>1234</b> to confirm this payment.
                                    <input type="text" inputMode="numeric" autoComplete="off" maxLength={4} autoFocus value={payConfirmCode} onChange={(e) => setPayConfirmCode(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="● ● ● ●" className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-center text-lg font-bold tracking-[0.5em] text-slate-800 outline-none focus:border-indigo-500" />
                                </label>
                                {payConfirmCode.length === 4 && payConfirmCode !== '1234' && <p className="text-xs font-bold text-rose-600">Incorrect OTP. Please enter 1234.</p>}
                                <div className="grid grid-cols-2 gap-2 pt-1">
                                    <button type="button" onClick={() => setPayConfirm(null)} className="rounded-xl border border-slate-300 bg-white py-2.5 text-sm font-bold text-slate-700 active:scale-95 transition-transform">Cancel</button>
                                    <button type="button" disabled={payConfirmCode !== '1234'} onClick={() => { const mode = payConfirm; setPayConfirm(null); handleBill(mode, null, true); }} className="rounded-xl bg-indigo-700 py-2.5 text-sm font-bold text-white active:scale-95 transition-transform disabled:opacity-50">Yes</button>
                                </div>
                            </div>
                        </div>,
                        document.body
                    )}

                    {/* Generate Bill: invoice view, Edit / Cancel on the left */}
                    {isOfflineBooking && invoice && savedBooking && createPortal(
                        <div className="fixed inset-0 z-[9999] flex flex-col bg-white md:left-72 md:flex-row" data-lenis-prevent data-lenis-prevent-touch>
                            <div className="flex shrink-0 flex-col gap-3 overflow-y-auto border-b border-slate-200 p-4 md:w-60 md:border-b-0 md:border-r">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="min-w-0">
                                        <h3 className="text-base font-bold text-slate-800">Bill / Invoice</h3>
                                        <p className="break-all text-xs font-semibold text-slate-500">{savedBooking.bookingId}</p>
                                    </div>
                                    <button type="button" onClick={closeInvoice} className="h-8 w-8 shrink-0 rounded-full bg-slate-100 font-bold text-slate-600">✕</button>
                                </div>
                                {savedBooking.cancelled ? (
                                    <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm font-bold text-rose-700">
                                        Booking cancelled
                                        <span className="mt-1 block whitespace-pre-line break-words text-xs font-medium text-rose-600">Reason: {savedBooking.cancelReason}</span>
                                    </div>
                                ) : (
                                    <>
                                        <div className="grid grid-cols-2 gap-2 md:grid-cols-1">
                                            {/* Edit until the booking is marked as completed */}
                                            {!savedBooking.completed && <button type="button" onClick={handleInvoiceEdit} disabled={cancelling} className="rounded-xl border border-amber-300 bg-amber-50 py-2.5 text-sm font-bold text-amber-700 active:scale-95 transition-transform">Edit</button>}
                                            <button type="button" onClick={() => setCancelOpen(o => !o)} disabled={cancelling} className="rounded-xl border border-rose-300 bg-rose-50 py-2.5 text-sm font-bold text-rose-700 active:scale-95 transition-transform">Cancel</button>
                                        </div>
                                        <p className="text-xs font-semibold text-slate-500">{billBalance > 0 ? `Balance: ₹${fmt2(billBalance)}` : 'Full payment received'}</p>
                                        {cancelOpen && (
                                            <div className="space-y-2">
                                                <textarea rows={3} maxLength={500} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Cancellation reason" className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-rose-400" />
                                                {billReceived > 0 && <p className="text-[11px] text-slate-500">₹{fmt2(billReceived)} received will not be refunded automatically.</p>}
                                                <button type="button" onClick={handleInvoiceCancel} disabled={cancelling} className="w-full rounded-xl bg-rose-600 py-2.5 text-sm font-bold text-white disabled:opacity-60">{cancelling ? 'Saving…' : 'Save & Cancel Booking'}</button>
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                            {navigator.pdfViewerEnabled === false ? (
                                <div className="flex flex-1 items-center justify-center p-6">
                                    <button type="button" onClick={openInvoicePdf} className="rounded-xl bg-indigo-700 px-6 py-3 text-sm font-bold text-white">Open Invoice PDF</button>
                                </div>
                            ) : (
                                <iframe title="Invoice" src={invoice.url} className="min-h-0 w-full flex-1 border-0" />
                            )}
                        </div>,
                        document.body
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
                        {onlineBookingEdit ? (isSending ? 'Updating Booking...' : 'Update Booking') : (isSending ? 'Sending Request...' : 'Send Request to Seller')}
                    </button>
                </div>
            </div>
            )}
        </div>
    );
};

export default EventCheckoutPage;
