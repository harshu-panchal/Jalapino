import React, { useEffect, useState } from 'react';
import { useNavigate, Link, useLocation as useRouterLocation } from 'react-router-dom';
import { Package, ChevronRight, Clock, CheckCircle, Loader2, ChevronLeft, Edit2, XCircle, X, AlertCircle, CreditCard, Star, Download } from 'lucide-react';
import { customerApi } from '../services/customerApi';
import { getOrderStatusLabel, getLegacyStatusFromOrder } from '@/shared/utils/orderStatus';
import { applyCloudinaryTransform } from '@/core/utils/imageUtils';
import { useSettings } from '@/core/context/SettingsContext';
import { useAuth } from '@core/context/AuthContext';
import { toast } from 'sonner';
import { useLocation } from '../context/LocationContext';
import { useCustomerMode } from '../context/CustomerModeContext';
import CustomerNotificationBell from '../components/shared/CustomerNotificationBell';
import { getColorName } from '@/shared/utils/colorName';

// "Your Event Details" as [label, value] rows, ONLY for fields the customer filled
// (same rows as the Plan Summary and Checkout).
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
            ['Marriage/Anniversary Date', fmtDate(info?.anniversaryDate)],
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

// RedBus-style refund slabs -> readable rows ("48+ hrs: 100% refund", ...).
const formatRefundRules = (rules = []) => {
    const sorted = [...rules].sort((a, b) => b.hoursBefore - a.hoursBefore);
    if (sorted.length === 0) return [];
    const rows = sorted.map((r, i) => `${i === 0 ? `${r.hoursBefore}+ hrs` : `${r.hoursBefore}–${sorted[i - 1].hoursBefore} hrs`} before event: ${Number(r.refundPercent) > 0 ? `${r.refundPercent}% refund` : 'No refund'}`);
    const last = sorted[sorted.length - 1];
    if (Number(last.hoursBefore) > 0) rows.push(`Less than ${last.hoursBefore} hrs before event: No refund`);
    return rows;
};

// Same calculation as the backend (event start in India time, % of amount paid).
const previewEventRefund = (booking) => {
    const minutesOf = (time) => {
        const m = String(time || '').trim().split('-')[0].trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
        if (!m) return 0;
        let h = Number(m[1]);
        const min = Number(m[2] || 0);
        const p = m[3]?.toUpperCase();
        if (p) { if (h === 12) h = p === 'AM' ? 0 : 12; else if (p === 'PM') h += 12; }
        return h * 60 + min;
    };
    // Hours are counted from the event date at first payment (same as backend).
    const baseDate = booking.refundBaseEventDate || booking.eventDate;
    const baseTime = booking.refundBaseEventDate ? booking.refundBaseEventTime : booking.eventTime;
    const dateStr = baseDate ? new Date(baseDate).toISOString().slice(0, 10) : '';
    const mins = minutesOf(baseTime);
    const start = dateStr ? new Date(`${dateStr}T${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}:00+05:30`) : null;
    const hoursLeft = start ? (start.getTime() - Date.now()) / 3600000 : 0;
    const total = Number(booking.totalAmount) || 0;
    const verifiedPaid = Math.min(total, Number(booking.amountPaid) || 0);
    const legacyPaid = booking.paymentStatus === 'PAID' ? total : booking.paymentStatus === 'ADVANCE_PAID' ? Math.min(total, Number(booking.advancePaymentAmount) || 0) : 0;
    const isVerified = verifiedPaid > 0;
    const paid = isVerified ? verifiedPaid : legacyPaid;
    const lines = (booking.selectedProducts || []).map(line => {
        const addOns = (line.selectedAddOns || []).reduce((s, a) => s + (Number(a.price) || 0), 0);
        const lineTotal = (Number(line.price || line.unitPrice) || 0) * (Number(line.quantity) || 1) + addOns + (Number(line.gstAmount) || 0);
        const rules = [...(line.cancellationRules || [])].sort((a, b) => b.hoursBefore - a.hoursBefore);
        const slab = rules.find(r => hoursLeft >= Number(r.hoursBefore));
        const refundPercent = slab ? Math.min(100, Math.max(0, Number(slab.refundPercent) || 0)) : 0;
        const linePaid = total > 0 ? paid * (lineTotal / total) : 0;
        return { name: line.productId?.name || line.productName || 'Product', refundPercent, refundAmount: Math.round(linePaid * refundPercent) / 100, hasRules: rules.length > 0 };
    });
    const refundAmount = Math.round(lines.reduce((s, l) => s + l.refundAmount, 0) * 100) / 100;
    // COD cash part can only go to the wallet; the online part can go back to the account.
    const codShare = isVerified && verifiedPaid > 0
        ? Math.round(refundAmount * Math.min(1, (Number(booking.codAmountCollected) || 0) / verifiedPaid) * 100) / 100
        : 0;
    return { hoursLeft, paid, lines, isVerified, refundAmount, onlineRefund: Math.round((refundAmount - codShare) * 100) / 100, codRefund: codShare };
};

const OrdersPage = () => {
    const navigate = useNavigate();
    const routerLocation = useRouterLocation();
    const { settings } = useSettings();
    const { user } = useAuth();

    // Event bookings carry the seller's configured advance percentage.
    // Fall back to the global setting only for legacy bookings without it.
    const getEventAdvancePercentage = (booking) => {
        const bookingPercentage = Number(booking?.advancePaymentPercentage);
        if (Number.isFinite(bookingPercentage) && bookingPercentage >= 0) return bookingPercentage;
        return Number(settings?.bookingControl?.advanceBookingLimitPercent ?? 20);
    };
    // Booking ke saare hall/area (selectedShop + har hall wala variant) -> "HALL NO A, HALL NO B".
    const getBookingShopLabel = (booking) => {
        const labels = [];
        const main = booking?.selectedShop?.uniqueCode || (booking?.selectedShop?.shopNo ? `Shop ${booking.selectedShop.shopNo}` : '');
        if (main) labels.push(main);
        (Array.isArray(booking?.selectedProducts) ? booking.selectedProducts : []).forEach(line => {
            if (!String(line?.selectedVariant?.capacityType || '').toUpperCase().includes('SHOP')) return;
            const code = String(line.uniqueCode || line.selectedVariant?.uniqueCode || '').trim();
            if (code && !labels.some(l => l.toUpperCase() === code.toUpperCase())) labels.push(code);
        });
        return labels.join(', ');
    };
    // Remaining amount = total - what was really paid (same as "Balance Due" and the backend).
    const getEventRemainingDue = (booking) => {
        const total = Number(booking?.totalAmount || 0);
        let paid = Number(booking?.amountPaid) || 0;
        if (paid <= 0 && String(booking?.paymentStatus || '').toUpperCase() === 'ADVANCE_PAID') {
            paid = Number(booking?.advancePaymentAmount) > 0
                ? Number(booking.advancePaymentAmount)
                : Math.round((total * getEventAdvancePercentage(booking)) / 100);
        }
        return Math.max(0, Math.round((total - paid) * 100) / 100);
    };
    const { currentLocation, availableModules } = useLocation();
    const { toggleMode } = useCustomerMode();

    // Check if a specific tab was requested via route state or URL params (e.g., /orders?tab=events)
    const queryTab = new URLSearchParams(routerLocation.search).get('tab');
    const initialTab = routerLocation.state?.tab || queryTab || sessionStorage.getItem('jalapino_orders_tab') || 'retail';

    const [activeTab, setActiveTab] = useState(initialTab);

    useEffect(() => {
        if (routerLocation.state?.tab) {
            setActiveTab(routerLocation.state.tab);
        } else if (queryTab) {
            setActiveTab(queryTab);
        }
    }, [routerLocation.state, queryTab]);

    // Keep ?tab= in the URL same as the selected tab (mobile bottom bar shows Retail / Plan My Event buttons from it).
    useEffect(() => {
        const params = new URLSearchParams(routerLocation.search);
        if (activeTab && params.get('tab') !== activeTab) {
            params.set('tab', activeTab);
            navigate({ pathname: routerLocation.pathname, search: `?${params.toString()}` }, { replace: true });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [activeTab]);

    // Determine enabled tabs based on current location DB settings & platform settings
    const isRetailVisible = availableModules ? Boolean(availableModules.retailEnabled && settings?.platformControl?.retailEnabled !== false) : true;
    const isWholesaleVisible = availableModules ? Boolean(availableModules.wholesaleEnabled && settings?.platformControl?.wholesaleEnabled !== false) : false;
    const isEventsVisible = availableModules ? Boolean(availableModules.planMyEventEnabled && settings?.platformControl?.planMyEventEnabled !== false) : true;

    // Auto-select valid active tab if current active tab is not visible in current location
    useEffect(() => {
        if (activeTab === 'retail' && !isRetailVisible) {
            if (isWholesaleVisible) setActiveTab('wholesale');
            else if (isEventsVisible) setActiveTab('events');
        } else if (activeTab === 'wholesale' && !isWholesaleVisible) {
            if (isRetailVisible) setActiveTab('retail');
            else if (isEventsVisible) setActiveTab('events');
        } else if (activeTab === 'events' && !isEventsVisible) {
            if (isRetailVisible) setActiveTab('retail');
            else if (isWholesaleVisible) setActiveTab('wholesale');
        }
    }, [activeTab, isRetailVisible, isWholesaleVisible, isEventsVisible]);
    const [orders, setOrders] = useState([]);
    const [eventBookings, setEventBookings] = useState([]);
    const [loading, setLoading] = useState(true);
    const [editingEvent, setEditingEvent] = useState(null);
    const [editFormData, setEditFormData] = useState({ guestCount: '', budget: '', date: '', time: '', location: '' });
    const [quotationBusy, setQuotationBusy] = useState('');
    // Cancel popup with Wallet / Account refund choice (only for sellers allowed by admin).
    const [refundChoice, setRefundChoice] = useState(null);

    const handleQuotationResponse = async (booking, service, action) => {
        let note = '';
        if (action === 'REQUEST_REVISION') {
            note = window.prompt('Seller ko revision ke liye kya update chahiye?') || '';
            if (!note.trim()) return;
        }
        const busyKey = `${booking._id}:${service.seller?._id || service.seller}`;
        setQuotationBusy(busyKey);
        try {
            const { data } = await customerApi.respondToEventQuotation(booking._id, { sellerId: service.seller?._id || service.seller, action, note });
            const updated = data?.result || data?.data || data;
            setEventBookings(prev => prev.map(item => String(item._id) === String(booking._id) ? updated : item));
            toast.success(action === 'APPROVE' ? 'Quotation approved' : 'Revision requested');
        } catch (error) {
            toast.error(error?.response?.data?.message || 'Quotation response failed');
        } finally {
            setQuotationBusy('');
        }
    };

    const filteredRetailOrders = orders.filter(order => {
        if (order.moduleType === 'wholesale') return false; // Default to retail if missing
        if (!currentLocation?.city) return true;
        const sellerCity = order.seller?.address?.city || order.items?.[0]?.product?.seller?.address?.city || order.address?.city || '';
        return sellerCity.toLowerCase().includes(currentLocation.city.toLowerCase());
    });

    const filteredWholesaleOrders = orders.filter(order => {
        if (order.moduleType !== 'wholesale') return false;
        if (!currentLocation?.city) return true;
        const sellerCity = order.seller?.address?.city || order.items?.[0]?.product?.seller?.address?.city || order.address?.city || '';
        return sellerCity.toLowerCase().includes(currentLocation.city.toLowerCase());
    });

    // My Orders shows ALL of the customer's own Plan My Event bookings (any city),
    // so web and mobile always show the same bookings.
    const filteredEventBookings = eventBookings;

    // Alternative Seller States
    const [altModalOpen, setAltModalOpen] = useState(false);
    const [altLoading, setAltLoading] = useState(false);
    const [altSellers, setAltSellers] = useState([]);
    const [selectedServiceForAlt, setSelectedServiceForAlt] = useState(null);
    const [selectedAltBookingId, setSelectedAltBookingId] = useState(null);

    // Support Ticket State
    const [ticketModalOpen, setTicketModalOpen] = useState(false);
    const [ticketFormData, setTicketFormData] = useState({ subject: '', category: 'booking', description: '', priority: 'medium' });

    // Event Seller Review States
    const [reviewModalOpen, setReviewModalOpen] = useState(false);
    const [selectedReviewBooking, setSelectedReviewBooking] = useState(null);
    const [reviewRating, setReviewRating] = useState(5);
    const [reviewHoverRating, setReviewHoverRating] = useState(0);
    const [reviewText, setReviewText] = useState('');
    const [isSubmittingReview, setIsSubmittingReview] = useState(false);

    // Auto-open review modal if reviewBookingId in query params
    const reviewBookingId = new URLSearchParams(routerLocation.search).get('reviewBookingId');
    useEffect(() => {
        if (reviewBookingId && eventBookings.length > 0) {
            const targetBooking = eventBookings.find(b => String(b._id) === String(reviewBookingId));
            if (targetBooking) {
                setActiveTab('events');
                setSelectedReviewBooking(targetBooking);
                setReviewRating(targetBooking.sellerRating || 5);
                setReviewText(targetBooking.sellerReview || '');
                setReviewModalOpen(true);
            }
        }
    }, [reviewBookingId, eventBookings]);

    // Opened from a notification (?bookingId=...) -> scroll to that booking and highlight it.
    const focusBookingId = new URLSearchParams(routerLocation.search).get('bookingId');
    useEffect(() => {
        if (!focusBookingId || activeTab !== 'events' || eventBookings.length === 0) return;
        const target = eventBookings.find(b => String(b._id) === String(focusBookingId) || String(b.bookingId) === String(focusBookingId));
        if (!target) return;
        const t = setTimeout(() => {
            document.getElementById(`event-booking-${target._id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 300);
        return () => clearTimeout(t);
    }, [focusBookingId, activeTab, eventBookings]);

    const handleOpenReviewModal = (booking) => {
        setSelectedReviewBooking(booking);
        setReviewRating(booking.sellerRating || 5);
        setReviewText(booking.sellerReview || '');
        setReviewModalOpen(true);
    };

    const handleSubmitReview = async (e) => {
        e?.preventDefault();
        if (!selectedReviewBooking) return;
        if (!reviewRating || reviewRating < 1 || reviewRating > 5) {
            return toast.error("Please select a rating between 1 and 5 stars");
        }
        setIsSubmittingReview(true);
        toast.loading("Submitting review...", { id: 'review' });
        try {
            const res = await customerApi.submitEventBookingReview(selectedReviewBooking._id, {
                rating: reviewRating,
                review: reviewText
            });
            if (res.data?.success) {
                toast.success("Thank you! Your review has been saved in database.", { id: 'review' });
                setEventBookings(prev => prev.map(b => {
                    if (b._id === selectedReviewBooking._id) {
                        return {
                            ...b,
                            sellerRating: reviewRating,
                            sellerReview: reviewText,
                            sellerReviewedAt: new Date()
                        };
                    }
                    return b;
                }));
                setReviewModalOpen(false);
                setSelectedReviewBooking(null);
            } else {
                toast.error(res.data?.message || "Failed to submit review", { id: 'review' });
            }
        } catch (err) {
            console.error("Submit review error:", err);
            toast.error(err.response?.data?.message || "Failed to submit review", { id: 'review' });
        } finally {
            setIsSubmittingReview(false);
        }
    };

    useEffect(() => {
        const fetchOrders = async () => {
            try {
                const response = await customerApi.getMyOrders();
                const payload = response?.data;
                const items =
                    payload?.result?.items ||
                    payload?.results ||
                    [];
                setOrders(Array.isArray(items) ? items : []);
                
                try {
                    const eventRes = await customerApi.getMyEventBookings();
                    const eventItems = eventRes.data?.results || eventRes.data?.result || [];
                    setEventBookings(Array.isArray(eventItems) ? eventItems : []);
                } catch (err) {
                    console.warn("[OrdersPage] Event API error:", err?.response?.data?.message);
                }

            } catch (error) {
                console.error("Failed to fetch orders:", error);
            } finally {
                setLoading(false);
            }
        };

        fetchOrders();
    }, [routerLocation.key]); // re-fetch when opened again from a notification (same page, no refresh needed)

    const handleCancelEvent = async (id) => {
        // Show the seller's policy + the refund the customer will get if they cancel now.
        const booking = eventBookings.find(b => b._id === id);
        const policies = (booking?.selectedProducts || [])
            .filter(p => String(p.cancellationPolicy || '').trim() !== '')
            .map(p => `• ${p.productId?.name || p.productName || 'Product'}: ${String(p.cancellationPolicy).trim()}`);
        const preview = booking ? previewEventRefund(booking) : null;
        const refundLines = preview && preview.lines.some(l => l.hasRules)
            ? [
                `Refund if you cancel now:`,
                ...preview.lines.filter(l => l.hasRules).map(l => `• ${l.name}: ${l.refundPercent}%`),
                preview.paid > 0
                    ? (preview.isVerified
                        ? `Total refund to wallet: ₹${preview.refundAmount.toLocaleString('en-IN')} (of ₹${preview.paid.toLocaleString('en-IN')} paid)`
                        : `Refund of ₹${preview.refundAmount.toLocaleString('en-IN')} will be reviewed before it is credited.`)
                    : 'No payment made yet, so nothing to refund.',
            ]
            : [];
        // Admin allowed "Refund to Account" for this seller and there is an online amount
        // to send back -> let the customer choose Wallet or Account.
        const canChooseAccount = !!preview?.isVerified && Number(preview?.onlineRefund) > 0
            && (booking?.services || []).some(s => s?.seller?.accountRefundEnabled === true);
        if (canChooseAccount) {
            setRefundChoice({ id, policies, preview, method: 'WALLET' });
            return;
        }
        const confirmText = [
            policies.length > 0 ? `Cancellation & Refund Policy:\n${policies.join('\n')}` : '',
            refundLines.join('\n'),
            'Are you sure you want to cancel this event booking?',
        ].filter(Boolean).join('\n\n');
        if (!window.confirm(confirmText)) return;
        await performCancelEvent(id);
    };

    const performCancelEvent = async (id, refundMethod) => {
        try {
            toast.loading("Cancelling booking...", { id: 'cancel' });
            const res = await customerApi.cancelEventBooking(id, refundMethod ? { refundMethod } : undefined);
            const cancellationRefund = res?.data?.result?.cancellationRefund || res?.data?.data?.cancellationRefund;
            const refunded = ['CREDITED_TO_WALLET', 'REFUNDED_TO_ACCOUNT', 'ACCOUNT_AND_WALLET'].includes(cancellationRefund?.refundStatus);
            setEventBookings(prev => prev.map(b => b._id === id
                ? { ...b, overallStatus: 'CANCELLED', ...(cancellationRefund ? { cancellationRefund, paymentStatus: refunded ? 'REFUNDED' : b.paymentStatus } : {}) }
                : b));
            const fmt = (v) => `₹${Number(v || 0).toLocaleString('en-IN')}`;
            if (cancellationRefund?.refundStatus === 'REFUNDED_TO_ACCOUNT') {
                toast.success(`Booking cancelled. ${fmt(cancellationRefund.accountRefundAmount)} will be refunded to your original payment method in 5-7 working days.`, { id: 'cancel' });
                return;
            }
            if (cancellationRefund?.refundStatus === 'ACCOUNT_AND_WALLET') {
                toast.success(`Booking cancelled. ${fmt(cancellationRefund.accountRefundAmount)} to your account (5-7 working days) and ${fmt(cancellationRefund.walletRefundAmount)} to your wallet.`, { id: 'cancel' });
                return;
            }
            if (cancellationRefund?.refundStatus === 'CREDITED_TO_WALLET') {
                toast.success(`Booking cancelled. ${fmt(cancellationRefund.walletRefundAmount || cancellationRefund.refundAmount)} refunded to your wallet.`, { id: 'cancel' });
                return;
            }
            if (cancellationRefund?.refundStatus === 'PENDING_REVIEW') {
                toast.success(`Booking cancelled. Refund of ₹${Number(cancellationRefund.refundAmount).toLocaleString('en-IN')} is under review.`, { id: 'cancel' });
                return;
            }
            toast.success("Booking cancelled successfully", { id: 'cancel' });
        } catch (error) {
            toast.error("Failed to cancel booking", { id: 'cancel' });
        }
    };

    // Bill PDF for one event booking (from DB), same Tax Invoice format as the seller's offline booking bill.
    const handleDownloadEventBill = async (booking) => {
        try {
            const { jsPDF } = await import('jspdf');
            const doc = new jsPDF('p', 'mm', 'a4');
            const W = doc.internal.pageSize.getWidth();
            const H = doc.internal.pageSize.getHeight();
            const M = 14;
            let y = 16;
            const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
            const num = (v) => Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
            const money = (v) => `Rs. ${num(v)}`;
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
                const t = r2(amount);
                const rupees = Math.floor(t);
                const paise = Math.round((t - rupees) * 100);
                return `${words(rupees)} Rupees${paise ? ` and ${two(paise)} Paise` : ''}`;
            };

            const total = Number(booking.totalAmount) || 0;
            const advance = Math.round((total * getEventAdvancePercentage(booking)) / 100);
            const paid = Number(booking.amountPaid) > 0
                ? Math.min(total, Number(booking.amountPaid))
                : booking.paymentStatus === 'PAID' ? total : booking.paymentStatus === 'ADVANCE_PAID' ? advance : 0;
            const service = (booking.services || [])[0] || {};
            const seller = service.seller || {};
            const ob = booking.offlineBill || null; // only on bookings the seller made with Offline Booking

            // Lines: products (same amounts as before) + offline additional charges
            const lines = (booking.selectedProducts || []).map((p) => {
                const qty = Number(p.quantity || 1);
                const rate = Number(p.price || p.unitPrice || 0);
                const addOns = (p.selectedAddOns || []).reduce((s, a) => s + (Number(a.price) || 0), 0);
                const amount = r2((rate * qty) + addOns + (Number(p.gstAmount) || 0)); // + GST when 'exclusive'
                const gst = Number(p.gstPercentage) || 0;
                const taxable = p.gstType === 'exclusive' ? r2(amount - (Number(p.gstAmount) || 0)) : r2(amount / (1 + gst / 100));
                const name = `${p.productId?.name || p.productName || 'Product'}${p.selectedVariant?.name ? ` (${p.selectedVariant.name})` : ''}`;
                const notes = [];
                if (p.selectedAddOns?.length > 0) notes.push([`Add-ons: ${p.selectedAddOns.map(a => `${a.name} (${money(a.price)})`).join(', ')}`, [100, 116, 139]]);
                const refundRows = formatRefundRules(p.cancellationRules);
                const policy = String(p.cancellationPolicy || '').trim();
                if (refundRows.length > 0 || policy) notes.push([`Cancellation & Refund: ${[refundRows.join(' | '), policy].filter(Boolean).join(' - ')}`, [159, 18, 57]]);
                return { name, notes, qty: `${qty} PCS`, qtyNum: qty, rate: ob ? r2(rate) : r2(p.gstType === 'exclusive' ? rate : rate / (1 + gst / 100)), tax: r2(amount - taxable), gst, amount, taxable };
            });
            (Array.isArray(ob?.charges) ? ob.charges : []).filter(c => Number(c.amount) > 0).forEach(c => lines.push({
                name: String(c.name || '').trim() || 'Additional Charge', notes: [], qty: '1', qtyNum: 1,
                rate: r2(c.amount), tax: r2(c.gstAmount), gst: Number(c.gst) || 0, amount: r2(c.total), taxable: r2(c.amount),
            }));
            const totalQty = lines.reduce((s, l) => s + l.qtyNum, 0);
            const totalTax = r2(lines.reduce((s, l) => s + l.tax, 0));
            const totalAmountLines = r2(lines.reduce((s, l) => s + l.amount, 0));
            const taxableTotal = r2(totalAmountLines - totalTax);
            const byRate = {};
            lines.filter(l => l.gst > 0).forEach(l => { byRate[l.gst] = r2((byRate[l.gst] || 0) + l.tax); });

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
            const companyName = seller.shopName || seller.businessName || seller.name || service.category?.name || settings?.appName || 'Jalpaino';
            doc.text(doc.splitTextToSize(String(companyName), W - M * 2)[0], M, y);
            y += 6;
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
            const sellerAddress = [seller.address, seller.locality, seller.city, seller.pincode]
                .map(v => String(v || '').trim())
                .filter((v, i, arr) => v && !arr.slice(0, i).some(prev => prev.toLowerCase().includes(v.toLowerCase())))
                .join(', ');
            const addrLines = doc.splitTextToSize(sellerAddress, W - M * 2);
            if (sellerAddress) { doc.text(addrLines, M, y); y += addrLines.length * 4.3; }
            if (seller.phone || seller.mobile) { doc.text(`Mobile: ${seller.phone || seller.mobile}`, M, y); y += 4.3; }
            if (String(seller.gstNumber || '').trim()) {
                doc.setFont('helvetica', 'bold'); doc.text('GSTIN:', M, y);
                doc.setFont('helvetica', 'normal'); doc.text(String(seller.gstNumber).trim(), M + 13, y); y += 4.3;
            }
            y += 2;
            doc.setFillColor(0, 0, 0); doc.rect(M, y, W - M * 2, 2, 'F'); y += 2;
            doc.setFillColor(229, 229, 229); doc.rect(M, y, W - M * 2, 10, 'F');
            doc.setFontSize(9.5);
            const billNo = `#${booking.bookingId || booking._id}`;
            doc.setFont('helvetica', 'bold'); doc.text('Invoice No.:', M + 4, y + 6.3);
            doc.setFont('helvetica', 'normal'); doc.text(billNo, M + 26, y + 6.3);
            const dateText = booking.createdAt ? new Date(booking.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
            doc.text(dateText, W - M - 4, y + 6.3, { align: 'right' });
            doc.setFont('helvetica', 'bold'); doc.text('Invoice Date:', W - M - 4 - doc.getTextWidth(dateText) - 2, y + 6.3, { align: 'right' });
            y += 16;

            // ── Bill To / Ship To ──
            const half = (W - M * 2) / 2;
            const colX = M + half + 4;
            let yL = y; let yR = y;
            const custName = String(ob?.customer?.name || user?.name || 'Customer');
            const custMobile = ob?.customer?.mobile || user?.phone || user?.mobile || '';
            const location = typeof booking.location === 'string' ? booking.location : booking.location?.address;
            const custAddress = String(ob?.customer?.address || (location && !['Pending Address', 'Pending Location'].includes(location) ? location : '') || '').trim();
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
            doc.text('BILL TO', M, yL); doc.text('SHIP TO', colX, yR);
            yL += 6; yR += 6;
            doc.text(doc.splitTextToSize(custName, half - 6)[0], M, yL); doc.text(doc.splitTextToSize(custName, half - 6)[0], colX, yR);
            yL += 5; yR += 5;
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
            if (custMobile) { doc.text(`Mobile: ${custMobile}`, M, yL); yL += 4.5; }
            doc.text(`Status: ${booking.overallStatus || ''}`, M, yL); yL += 4.5;
            if (custAddress) {
                const a = doc.splitTextToSize(custAddress, half - 6);
                doc.text(a, colX, yR); yR += a.length * 4.5;
            }
            const hasEventType = booking.eventType && booking.eventType !== 'Offline Booking';
            const eventLines = [
                hasEventType ? `Event: ${booking.eventType}` : '',
                ...(Array.isArray(booking.multipleEvents) && booking.multipleEvents.length > 0
                    ? booking.multipleEvents.map(item => `Date: ${item.typeName ? `${item.typeName}: ` : ''}${fmtDate(item.date)}${item.time ? ` at ${item.time}` : ''}`)
                    : [booking.eventDate && (hasEventType || !ob) ? `Date: ${new Date(booking.eventDate).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' })}${booking.eventTime ? ` at ${booking.eventTime}` : ''}` : '']),
            ].filter(Boolean);
            eventLines.forEach(t => { const l = doc.splitTextToSize(t, half - 6); doc.text(l, colX, yR); yR += l.length * 4.5; });
            y = Math.max(yL, yR) + 4;

            // ── Event details (only what was filled) ──
            const detailRows = getEventDetailRows(booking.eventInfo || {})
                .filter(([label]) => !(ob && label === 'Booking Type' && getEventDetailRows(booking.eventInfo || {}).length === 1));
            if (booking.selectedShop?.uniqueCode || booking.selectedShop?.shopNo) {
                detailRows.push(['Shop / Area', `${getBookingShopLabel(booking)}${booking.selectedShop.bookingType ? ` (${booking.selectedShop.bookingType})` : ''}`]);
            }
            if (Array.isArray(booking.multipleEvents) && booking.multipleEvents.length > 0) {
                booking.multipleEvents.filter(item => String(item?.remarks || '').trim()).forEach(item => detailRows.push([`Remarks (${fmtDate(item.date)})`, String(item.remarks).trim()]));
            } else if (String(booking.remarks || '').trim()) {
                detailRows.push(['Remarks / Occasion', String(booking.remarks).trim()]);
            }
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
                doc.setFontSize(7.5);
                const noteLines = l.notes.map(([t, color]) => [doc.splitTextToSize(t, cQty - M - 22), color]);
                doc.setFontSize(9.5);
                const notesH = noteLines.reduce((s, [t]) => s + t.length * 3.5, 0);
                const h = Math.max(nameLines.length * 4.5 + notesH, l.gst > 0 ? 8 : 4.5) + 3;
                if (y + h > H - 20) { doc.addPage(); y = 16; tableHead(); doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); }
                doc.text(nameLines, M + 2, y);
                doc.text(l.qty, cQty, y, { align: 'right' });
                doc.text(num(l.rate), cRate, y, { align: 'right' });
                doc.text(num(l.tax), cTax, y, { align: 'right' });
                if (l.gst > 0) { doc.setFontSize(7.5); doc.setTextColor(100, 100, 100); doc.text(`(${l.gst}%)`, cTax, y + 3.8, { align: 'right' }); doc.setFontSize(9.5); doc.setTextColor(0, 0, 0); }
                doc.text(num(l.amount), cAmt, y, { align: 'right' });
                let yn = y + nameLines.length * 4.5 - 0.5;
                noteLines.forEach(([t, color]) => {
                    doc.setFontSize(7.5); doc.setTextColor(...color);
                    doc.text(t, M + 3, yn); yn += t.length * 3.5;
                });
                doc.setFontSize(9.5); doc.setTextColor(0, 0, 0);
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

            // ── Left: remarks · Right: tax summary, totals & payment (same numbers as the booking card) ──
            ensure(60);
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
                const cgst = r2(byRate[rate] / 2);
                const sgst = r2(byRate[rate] - cgst);
                sumRow(`CGST @${rate / 2}%`, money(cgst));
                sumRow(`SGST @${rate / 2}%`, money(sgst));
            });
            if (Number(ob?.discount?.amount) > 0) sumRow(`Discount After Tax${ob.discount.type === 'percent' ? ` (${ob.discount.value}%)` : ''}`, `- ${money(ob.discount.amount)}`);
            if (Number(ob?.tcs?.amount) > 0) sumRow(`TCS @${ob.tcs.percent}%`, money(ob.tcs.amount));
            if (Number(ob?.roundOff)) sumRow('Round Off', `${Number(ob.roundOff) > 0 ? '+' : '-'} ${money(Math.abs(Number(ob.roundOff)))}`);
            doc.setDrawColor(120, 120, 120); doc.line(rLabel - 45, yr - 2.5, rVal, yr - 2.5); yr += 2;
            sumRow('Total Amount', money(total), true);
            doc.line(rLabel - 45, yr - 2.5, rVal, yr - 2.5); yr += 2;
            sumRow('Payment Mode', String(booking.paymentMode || 'ONLINE'));
            sumRow('Payment Status', String(booking.paymentStatus || 'PENDING'));
            sumRow('Amount Paid', money(paid));
            if (booking.overallStatus !== 'CANCELLED') sumRow('Balance Due', money(Math.max(0, total - paid)), true);
            yr += 4;
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
            doc.text('Total Amount (in words)', rVal, yr, { align: 'right' }); yr += 5;
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
            doc.splitTextToSize(toWords(total), 85).forEach(t => { doc.text(t, rVal, yr, { align: 'right' }); yr += 4.5; });

            let yl = startY;
            const remarks = String(ob?.remarks || '').trim();
            if (remarks) {
                doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
                doc.text('REMARKS', lx, yl); yl += 5;
                doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
                const r = doc.splitTextToSize(remarks, 80);
                doc.text(r, lx, yl); yl += r.length * 4.5;
            }
            y = Math.max(yr, yl);

            const cr = booking.cancellationRefund;
            if (booking.overallStatus === 'CANCELLED' && cr?.cancelledAt) {
                ensure(30); y += 4;
                doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.5); doc.line(M, y, W - M, y); doc.setLineWidth(0.2);
                y += 6;
                doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
                doc.text('CANCELLATION & REFUND', M, y); y += 5.5;
                const status = {
                    CREDITED_TO_WALLET: 'Refunded to wallet',
                    REFUNDED_TO_ACCOUNT: `Refunded to original payment method (${money(cr.accountRefundAmount)})`,
                    ACCOUNT_AND_WALLET: `${money(cr.accountRefundAmount)} to account + ${money(cr.walletRefundAmount)} to wallet`,
                    PROCESSING: 'Refund is being processed',
                    PENDING_REVIEW: 'Refund under review',
                }[cr.refundStatus] || 'No refund';
                doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
                [['Cancelled on', new Date(cr.cancelledAt).toLocaleString('en-IN')], ['Refund Amount', money(cr.refundAmount)], ['Refund Status', status]].forEach(([label, value]) => {
                    const t = doc.splitTextToSize(`${label}: ${value}`, W - M * 2);
                    ensure(t.length * 4.5); doc.text(t, M, y); y += t.length * 4.5;
                });
            }

            ensure(14); y += 8;
            doc.setFont('helvetica', 'italic'); doc.setFontSize(8); doc.setTextColor(148, 163, 184);
            doc.text('This is a computer-generated bill and does not need a signature.', W / 2, y, { align: 'center' });

            doc.save(`Bill_${booking.bookingId || booking._id}.pdf`);
            toast.success('Bill downloaded');
        } catch (error) {
            console.error('Bill PDF failed:', error);
            toast.error('Failed to download bill');
        }
    };

    const handleEditClick = (booking) => {
        setEditingEvent(booking);
        setEditFormData({
            guestCount: booking.guestCount || '',
            budget: booking.budget || '',
            date: booking.eventDate ? new Date(booking.eventDate).toISOString().split('T')[0] : '',
            time: booking.eventTime || '',
            location: booking.location?.address || booking.location || ''
        });
    };

    const handleSaveEdit = async () => {
        try {
            toast.loading("Saving changes...", { id: 'edit' });
            const { data } = await customerApi.updateEventBooking(editingEvent._id, { eventData: editFormData });
            setEventBookings(prev => prev.map(b => b._id === editingEvent._id ? (data.result || data) : b));
            setEditingEvent(null);
            toast.success("Event updated successfully", { id: 'edit' });
        } catch (error) {
            toast.error(error?.response?.data?.message || "Failed to update event", { id: 'edit' });
        }
    };

    // Physical / QR payment: customer pays the seller's QR, enters UTR; seller verifies it.
    const [qrPayBooking, setQrPayBooking] = useState(null);
    const [qrUtr, setQrUtr] = useState('');
    // Selected product whose Cancellation & Refund details are open (booking id + line index).
    const [openPolicyKey, setOpenPolicyKey] = useState(null);
    const [qrSubmitting, setQrSubmitting] = useState(false);
    const canPayByQr = (booking) => {
        const sellers = (booking?.services || []).map(s => s?.seller).filter(Boolean);
        return sellers.length > 0 && sellers.every(sel => sel?.physicalPaymentEnabled);
    };
    // COD / Razorpay: shown only when admin kept it enabled for the seller (Payment Options).
    const sellersAllow = (booking, field) => (booking?.services || []).map(s => s?.seller).filter(Boolean).every(sel => sel?.[field] !== false);
    // Mix Payment (admin ON for the seller, DB): only after the booking is COMPLETED - part online now, rest in cash.
    const canMixPay = (booking) => {
        const sellers = (booking?.services || []).map(s => s?.seller).filter(Boolean);
        return sellers.length > 0 && sellers.every(sel => sel?.mixPaymentEnabled === true) && sellersAllow(booking, 'acceptsRazorpay') && sellersAllow(booking, 'acceptsCOD');
    };
    const [mixPayBookingId, setMixPayBookingId] = useState(null);
    const [mixCash, setMixCash] = useState('');
    const handleQrPayment = async () => {
        if (!qrPayBooking) return;
        if (qrUtr.trim().length < 4) {
            toast.error('Please enter the UTR / Transaction ID of your QR payment.');
            return;
        }
        setQrSubmitting(true);
        toast.loading("Submitting QR payment...", { id: 'payment' });
        try {
            await customerApi.updateEventBooking(qrPayBooking._id, { paymentMode: 'PHYSICAL', paymentStatus: 'PENDING', overallStatus: 'CONFIRMED', physicalPaymentRef: qrUtr.trim() });
            toast.success("QR payment submitted. The seller will verify it and confirm your booking.", { id: 'payment' });
            setQrPayBooking(null);
            setQrUtr('');
            const eventRes = await customerApi.getMyEventBookings();
            setEventBookings(eventRes.data?.results || eventRes.data?.result || []);
        } catch (error) {
            toast.error(error?.response?.data?.message || "Failed to submit QR payment.", { id: 'payment' });
        } finally {
            setQrSubmitting(false);
        }
    };

    const handleCODPayment = async (booking) => {
        toast.loading("Confirming Booking...", { id: 'payment' });
        try {
            await customerApi.updateEventBooking(booking._id, { paymentMode: 'COD', paymentStatus: 'PENDING', overallStatus: 'CONFIRMED' });
            toast.success("Booking Confirmed via Cash on Delivery!", { id: 'payment' });
            const eventRes = await customerApi.getMyEventBookings();
            setEventBookings(eventRes.data?.results || eventRes.data?.result || []);
        } catch (error) {
            toast.error(error?.response?.data?.message || "Failed to confirm booking.", { id: 'payment' });
        }
    };

    const handleRazorpayPayment = async (booking) => {
        try {
            toast.loading("Initiating Gateway...", { id: 'payment' });
            
            // GASP: Calculate Advance Amount
            const advanceLimit = getEventAdvancePercentage(booking);
            const advanceAmount = Math.round((booking.totalAmount * advanceLimit) / 100);

            // 1. Create Gateway Order
            const rzpRes = await customerApi.createRazorpayOrder(booking._id, { amount: advanceAmount });
            
            if (!rzpRes.data || !rzpRes.data.result) {
                throw new Error("Failed to create Razorpay order");
            }

            const options = {
                key: "rzp_test_S3IcSS1NbymL6D", 
                amount: rzpRes.data.result.amount,
                currency: "INR",
                name: "Jalpaino Events",
                description: `Payment for Booking ${booking.bookingId}`,
                order_id: rzpRes.data.result.id,
                handler: async function (response) {
                    try {
                        toast.loading("Verifying payment...", { id: 'payment' });
                        // Server verifies the payment with Razorpay before marking it paid.
                        const { data } = await customerApi.verifyEventPayment(booking._id, {
                            razorpay_order_id: response.razorpay_order_id,
                            razorpay_payment_id: response.razorpay_payment_id,
                            razorpay_signature: response.razorpay_signature,
                        });
                        const updated = data?.result || data?.data;
                        toast.success(updated?.paymentStatus === 'PAID' ? "Payment successful! Booking confirmed." : "Advance Payment successful! Booking confirmed.", { id: 'payment' });
                        setEventBookings(prev => prev.map(b => b._id === booking._id
                            ? { ...b, ...(updated ? { paymentMode: updated.paymentMode, paymentStatus: updated.paymentStatus, overallStatus: updated.overallStatus, amountPaid: updated.amountPaid, refundBaseEventDate: updated.refundBaseEventDate, refundBaseEventTime: updated.refundBaseEventTime } : {}) }
                            : b));
                    } catch (err) {
                        toast.error(err?.response?.data?.message || "Failed to confirm booking after payment.", { id: 'payment' });
                    }
                },
                theme: {
                    color: "#9333ea" // purple-600
                }
            };

            const rzp = new window.Razorpay(options);
            rzp.on('payment.failed', function (response){
                toast.error("Payment failed: " + response.error.description, { id: 'payment' });
            });
            rzp.open();
            toast.dismiss('payment');
        } catch (error) {
            toast.error(error?.response?.data?.message || error.message || "Failed to initiate Razorpay payment", { id: 'payment' });
        }
    };

    const handleRemainingPayment = async (booking) => {
        try {
            toast.loading("Initiating Gateway...", { id: 'payment' });
            
            const remainingAmount = getEventRemainingDue(booking);

            const rzpRes = await customerApi.createRazorpayOrder(booking._id, { amount: remainingAmount });
            
            if (!rzpRes.data || !rzpRes.data.result) {
                throw new Error("Failed to create Razorpay order");
            }

            const options = {
                key: import.meta.env.VITE_RAZORPAY_KEY_ID || "rzp_test_S3IcSS1NbymL6D",
                amount: rzpRes.data.result.amount,
                currency: "INR",
                name: "Jalpaino Events",
                description: `Remaining Payment for Booking ${booking.bookingId}`,
                order_id: rzpRes.data.result.id,
                handler: async function (response) {
                    try {
                        toast.loading("Verifying payment...", { id: 'payment' });
                        // Server verifies the payment with Razorpay before marking it paid.
                        const { data } = await customerApi.verifyEventPayment(booking._id, {
                            razorpay_order_id: response.razorpay_order_id,
                            razorpay_payment_id: response.razorpay_payment_id,
                            razorpay_signature: response.razorpay_signature,
                        });
                        const updated = data?.result || data?.data;
                        toast.success("Remaining Payment successful!", { id: 'payment' });
                        setEventBookings(prev => prev.map(b => b._id === booking._id
                            ? { ...b, ...(updated ? { paymentStatus: updated.paymentStatus, overallStatus: updated.overallStatus, amountPaid: updated.amountPaid } : { paymentStatus: 'PAID' }) }
                            : b));
                    } catch (err) {
                        toast.error(err?.response?.data?.message || "Failed to confirm payment.", { id: 'payment' });
                    }
                },
                theme: { color: "#9333ea" }
            };

            const rzp = new window.Razorpay(options);
            rzp.on('payment.failed', function (response){
                toast.error("Payment failed: " + response.error.description, { id: 'payment' });
            });
            rzp.open();
            toast.dismiss('payment');
        } catch (error) {
            toast.error(error.message || "Failed to initiate payment", { id: 'payment' });
        }
    };

    // Mix Payment: the online part is paid now (Razorpay, verified by the server), then the rest
    // becomes cash (COD) - the seller collects it and marks "Save COD Paid" (same as the cash option).
    const handleRemainingMix = async (booking) => {
        const remainingAmount = getEventRemainingDue(booking);
        const cashAmount = Math.round((Number(mixCash) || 0) * 100) / 100;
        const onlineAmount = Math.round((remainingAmount - cashAmount) * 100) / 100;
        if (!(cashAmount > 0) || !(onlineAmount > 0)) {
            toast.error(`Enter a cash amount between ₹1 and ₹${Math.max(0, remainingAmount - 1).toLocaleString('en-IN')}.`, { id: 'payment' });
            return;
        }
        try {
            toast.loading("Initiating Gateway...", { id: 'payment' });
            const rzpRes = await customerApi.createRazorpayOrder(booking._id, { amount: onlineAmount });
            if (!rzpRes.data || !rzpRes.data.result) {
                throw new Error("Failed to create Razorpay order");
            }
            const options = {
                key: import.meta.env.VITE_RAZORPAY_KEY_ID || "rzp_test_S3IcSS1NbymL6D",
                amount: rzpRes.data.result.amount,
                currency: "INR",
                name: "Jalpaino Events",
                description: `Mix Payment (online part) for Booking ${booking.bookingId}`,
                order_id: rzpRes.data.result.id,
                handler: async function (response) {
                    try {
                        toast.loading("Verifying payment...", { id: 'payment' });
                        const { data } = await customerApi.verifyEventPayment(booking._id, {
                            razorpay_order_id: response.razorpay_order_id,
                            razorpay_payment_id: response.razorpay_payment_id,
                            razorpay_signature: response.razorpay_signature,
                        });
                        const updated = data?.result || data?.data;
                        // Rest of the balance in cash to the seller.
                        await customerApi.updateEventBooking(booking._id, { paymentMode: 'COD' });
                        toast.success(`₹${onlineAmount.toLocaleString('en-IN')} paid online. Pay ₹${cashAmount.toLocaleString('en-IN')} in cash to the seller.`, { id: 'payment' });
                        setEventBookings(prev => prev.map(b => b._id === booking._id
                            ? { ...b, paymentMode: 'COD', ...(updated ? { paymentStatus: updated.paymentStatus, overallStatus: updated.overallStatus, amountPaid: updated.amountPaid } : {}) }
                            : b));
                        setMixPayBookingId(null);
                        setMixCash('');
                    } catch (err) {
                        toast.error(err?.response?.data?.message || "Failed to confirm payment.", { id: 'payment' });
                    }
                },
                theme: { color: "#9333ea" }
            };
            const rzp = new window.Razorpay(options);
            rzp.on('payment.failed', function (response) {
                toast.error("Payment failed: " + response.error.description, { id: 'payment' });
            });
            rzp.open();
            toast.dismiss('payment');
        } catch (error) {
            toast.error(error?.response?.data?.message || error.message || "Failed to initiate payment", { id: 'payment' });
        }
    };

    // Remaining balance in cash: booking becomes COD, seller collects cash and marks "Save COD Paid".
    const handleRemainingCOD = async (booking) => {
        toast.loading("Updating payment method...", { id: 'payment' });
        try {
            await customerApi.updateEventBooking(booking._id, { paymentMode: 'COD' });
            toast.success("Remaining amount will be paid in cash to the seller.", { id: 'payment' });
            setEventBookings(prev => prev.map(b => b._id === booking._id ? { ...b, paymentMode: 'COD' } : b));
        } catch (error) {
            toast.error(error?.response?.data?.message || "Failed to update payment method.", { id: 'payment' });
        }
    };

    const handleOpenAlternative = async (bookingId, service) => {
        setSelectedServiceForAlt(service);
        setSelectedAltBookingId(bookingId);
        setAltModalOpen(true);
        setAltLoading(true);
        try {
            const res = await customerApi.getAlternativeSellers(bookingId, service.category._id || service.category);
            setAltSellers(res.data?.result || res.data || []);
        } catch (error) {
            toast.error("Failed to fetch alternative sellers");
        } finally {
            setAltLoading(false);
        }
    };

    const handleReassignSeller = async (newSellerId) => {
        toast.loading("Reassigning seller...", { id: 'reassign' });
        try {
            await customerApi.reassignSeller(selectedAltBookingId, {
                categoryId: selectedServiceForAlt.category._id || selectedServiceForAlt.category,
                newSellerId: newSellerId
            });
            toast.success("Seller reassigned successfully! Waiting for their approval.", { id: 'reassign' });
            setAltModalOpen(false);
            
            // Refresh bookings
            const eventRes = await customerApi.getMyEventBookings();
            setEventBookings(eventRes.data?.results || eventRes.data?.result || []);
        } catch (error) {
            toast.error(error.response?.data?.message || "Failed to reassign seller", { id: 'reassign' });
        }
    };

    if (loading) {
        return (
            <div className="min-h-screen flex items-center justify-center bg-[#FAF8F6]">
                <div className="flex items-center gap-3 px-4 py-3 rounded-2xl bg-white shadow-sm border border-slate-100">
                    <Loader2 className="animate-spin text-brand-600" size={22} />
                    <span className="text-sm font-medium text-slate-600">Loading your orders…</span>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen bg-[#FAF8F6] pb-24">
            <div 
                style={{
                    background: "var(--customer-header-gradient)",
                    backdropFilter: "blur(20px) saturate(180%)",
                    WebkitBackdropFilter: "blur(20px) saturate(180%)",
                    borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
                    borderBottomLeftRadius: "20px",
                    borderBottomRightRadius: "20px",
                }}
                className="sticky top-0 z-30 px-4 py-3 flex items-center gap-2 mb-4 shadow-[0_8px_32px_rgba(0,0,0,0.12)]"
            >
                <button
                    onClick={() => {
                        if (activeTab === 'events') {
                            navigate('/plan-my-event');
                        } else if (activeTab === 'wholesale') {
                            if (toggleMode) toggleMode('whole');
                            navigate('/');
                        } else {
                            if (toggleMode) toggleMode('retail');
                            navigate('/');
                        }
                    }}
                    className="w-10 h-10 flex items-center justify-center hover:bg-white/10 rounded-full transition-colors -ml-1"
                >
                    <ChevronLeft size={22} className="text-white" />
                </button>
                <h1 className="text-xl font-bold text-white tracking-tight font-['Inter']">My Orders</h1>
                {/* Web only: Retail tab -> retail notifications, Events tab -> Plan My Event notifications */}
                <div className="hidden md:flex ml-auto items-center">
                    <CustomerNotificationBell
                        key={activeTab === 'events' ? 'event' : 'retail'}
                        category={activeTab === 'events' ? 'event' : 'retail'}
                    />
                </div>
            </div>

            <div className="flex bg-white px-4 pt-2 border-b border-slate-100 mb-4 shadow-sm sticky top-[64px] z-20">
                {isRetailVisible && (
                    <button 
                        onClick={() => setActiveTab('retail')}
                        className={`flex-1 py-3 text-[13px] font-bold border-b-2 transition-colors ${activeTab === 'retail' ? 'border-brand-600 text-brand-600' : 'border-transparent text-slate-500'}`}
                    >
                        Retail
                    </button>
                )}
                {isWholesaleVisible && (
                    <button 
                        onClick={() => setActiveTab('wholesale')}
                        className={`flex-1 py-3 text-[13px] font-bold border-b-2 transition-colors ${activeTab === 'wholesale' ? 'border-brand-600 text-brand-600' : 'border-transparent text-slate-500'}`}
                    >
                        Wholesale
                    </button>
                )}
                {isEventsVisible && (
                    <button 
                        onClick={() => setActiveTab('events')}
                        className={`flex-1 py-3 text-[13px] font-bold border-b-2 transition-colors ${activeTab === 'events' ? 'border-brand-600 text-brand-600' : 'border-transparent text-slate-500'}`}
                    >
                        Events
                    </button>
                )}
            </div>

            <div className="space-y-4 px-4 pb-2">
                {activeTab === 'retail' && filteredRetailOrders.length === 0 && (
                    <div className="flex flex-col items-center justify-center py-20 text-center">
                        <Package size={56} className="text-slate-300 mb-4" />
                        <h3 className="text-base font-semibold text-slate-900 mb-1">No retail orders yet</h3>
                        <p className="text-slate-500 text-sm mb-6 max-w-[260px]">
                            When you place a retail order, it will appear here so you can track it easily.
                        </p>
                        <Link to="/" className="bg-primary hover:bg-[#0a6d19] text-white px-7 py-2.5 rounded-full font-semibold text-sm shadow-sm transition-colors">
                             Start Shopping
                        </Link>
                    </div>
                )}

                {activeTab === 'retail' && filteredRetailOrders.length > 0 && (
                    filteredRetailOrders.map((order) => {
                        const legacy = getLegacyStatusFromOrder(order);
                        return (
                        <Link
                            to={`/orders/${order.orderId}`}
                            key={order._id}
                            className="block bg-white rounded-2xl px-4 py-3.5 shadow-[0_8px_24px_rgba(15,23,42,0.06)] border border-slate-100/80 active:scale-[0.985] transition-transform cursor-pointer hover:shadow-[0_10px_30px_rgba(15,23,42,0.08)]"
                        >
                            <div className="flex justify-between items-start gap-3 mb-3.5">
                                <div className="flex gap-3.5 flex-1 min-w-0">
                                    <div className="h-12 w-12 rounded-xl overflow-hidden flex items-center justify-center bg-slate-50 ring-1 ring-slate-200/90 shrink-0">
                                        {order.items[0]?.image ? (
                                            <img
                                                src={applyCloudinaryTransform(order.items[0].image)}
                                                alt={order.items[0]?.name || 'Order thumbnail'}
                                                loading="lazy"
                                                className="w-full h-full object-cover"
                                            />
                                        ) : (
                                            <Package size={22} className="text-slate-400" />
                                        )}
                                    </div>
                                    <div className="min-w-0">
                                        <h3 className="font-semibold text-slate-900 text-sm tracking-tight leading-snug">
                                            Order #{order.orderId.slice(-6)}
                                        </h3>
                                        <p className="mt-0.5 text-[11px] text-slate-500 font-medium leading-tight">
                                            {new Date(order.createdAt).toLocaleDateString('en-IN', {
                                                day: 'numeric',
                                                month: 'short',
                                            })}{' '}
                                            <span className="mx-1 text-slate-400">•</span>
                                            {new Date(order.createdAt).toLocaleTimeString('en-IN', {
                                                hour: '2-digit',
                                                minute: '2-digit',
                                            })}
                                        </p>
                                    </div>
                                </div>
                                <div className="flex flex-col items-end gap-1 shrink-0 text-right">
                                    <span
                                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] ${
                                            legacy === 'delivered'
                                                ? 'bg-brand-50 text-brand-700 border-brand-100'
                                                : legacy === 'cancelled'
                                                    ? 'bg-rose-50 text-rose-700 border-rose-100'
                                                    : 'bg-brand-50 text-brand-700 border-brand-100'
                                        }`}
                                    >
                                        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-white/80">
                                            <CheckCircle
                                                size={9}
                                                className={`${
                                                    legacy === 'delivered'
                                                        ? 'text-brand-600'
                                                        : legacy === 'cancelled'
                                                            ? 'text-rose-500'
                                                            : 'text-brand-500'
                                                }`}
                                            />
                                        </span>
                                        <span>{getOrderStatusLabel(order).toUpperCase()}</span>
                                    </span>
                                    <span className="inline-flex items-center text-[10px] font-medium text-slate-400">
                                        <span className="h-1 w-1 rounded-full bg-slate-300 mr-1" />
                                        Tap to view details
                                    </span>
                                </div>
                            </div>

                            <div className="border-t border-slate-100 pt-3 flex justify-between items-center gap-3">
                                <div className="text-[11px] text-slate-500 font-medium truncate max-w-[230px]">
                                    {order.items.map((i) => i.name).join(', ')}
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    <span className="text-[11px] font-medium text-slate-400">Total</span>
                                    <span className="text-sm font-semibold text-slate-900">
                                    ₹{order.pricing.total}
                                    </span>
                                    <ChevronRight size={16} className="text-slate-300" />
                                </div>
                            </div>
                        </Link>
                        );
                    })
                )}

                {activeTab === 'wholesale' && filteredWholesaleOrders.length === 0 && (
                    <div className="flex flex-col items-center justify-center py-20 text-center">
                        <Package size={56} className="text-slate-300 mb-4" />
                        <h3 className="text-base font-semibold text-slate-900 mb-1">No wholesale orders yet</h3>
                        <p className="text-slate-500 text-sm mb-6 max-w-[260px]">
                            When you place a wholesale order, it will appear here so you can track it easily.
                        </p>
                        <Link to="/" className="bg-primary hover:bg-[#0a6d19] text-white px-7 py-2.5 rounded-full font-semibold text-sm shadow-sm transition-colors">
                             Start Wholesale Shopping
                        </Link>
                    </div>
                )}

                {activeTab === 'wholesale' && filteredWholesaleOrders.length > 0 && (
                    filteredWholesaleOrders.map((order) => {
                        const legacy = getLegacyStatusFromOrder(order);
                        return (
                        <Link
                            to={`/orders/${order.orderId}`}
                            key={order._id}
                            className="block bg-white rounded-2xl px-4 py-3.5 shadow-[0_8px_24px_rgba(15,23,42,0.06)] border border-slate-100/80 active:scale-[0.985] transition-transform cursor-pointer hover:shadow-[0_10px_30px_rgba(15,23,42,0.08)]"
                        >
                            <div className="flex justify-between items-start gap-3 mb-3.5">
                                <div className="flex gap-3.5 flex-1 min-w-0">
                                    <div className="h-12 w-12 rounded-xl overflow-hidden flex items-center justify-center bg-slate-50 ring-1 ring-slate-200/90 shrink-0">
                                        {order.items[0]?.image ? (
                                            <img
                                                src={applyCloudinaryTransform(order.items[0].image)}
                                                alt={order.items[0]?.name || 'Order thumbnail'}
                                                loading="lazy"
                                                className="w-full h-full object-cover"
                                            />
                                        ) : (
                                            <Package size={22} className="text-slate-400" />
                                        )}
                                    </div>
                                    <div className="min-w-0">
                                        <h3 className="font-semibold text-slate-900 text-sm tracking-tight leading-snug">
                                            Order #{order.orderId.slice(-6)}
                                        </h3>
                                        <p className="mt-0.5 text-[11px] text-slate-500 font-medium leading-tight">
                                            {new Date(order.createdAt).toLocaleDateString('en-IN', {
                                                day: 'numeric',
                                                month: 'short',
                                            })}{' '}
                                            <span className="mx-1 text-slate-400">•</span>
                                            {new Date(order.createdAt).toLocaleTimeString('en-IN', {
                                                hour: '2-digit',
                                                minute: '2-digit',
                                            })}
                                        </p>
                                    </div>
                                </div>
                                <div className="flex flex-col items-end gap-1 shrink-0 text-right">
                                    <span
                                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.12em] ${
                                            legacy === 'delivered'
                                                ? 'bg-brand-50 text-brand-700 border-brand-100'
                                                : legacy === 'cancelled'
                                                    ? 'bg-rose-50 text-rose-700 border-rose-100'
                                                    : 'bg-brand-50 text-brand-700 border-brand-100'
                                        }`}
                                    >
                                        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-white/80">
                                            <CheckCircle
                                                size={9}
                                                className={`${
                                                    legacy === 'delivered'
                                                        ? 'text-brand-600'
                                                        : legacy === 'cancelled'
                                                            ? 'text-rose-500'
                                                            : 'text-brand-500'
                                                }`}
                                            />
                                        </span>
                                        <span>{getOrderStatusLabel(order).toUpperCase()}</span>
                                    </span>
                                    <span className="inline-flex items-center text-[10px] font-medium text-slate-400">
                                        <span className="h-1 w-1 rounded-full bg-slate-300 mr-1" />
                                        Tap to view details
                                    </span>
                                </div>
                            </div>

                            <div className="border-t border-slate-100 pt-3 flex justify-between items-center gap-3">
                                <div className="text-[11px] text-slate-500 font-medium truncate max-w-[230px]">
                                    {order.items.map((i) => i.name).join(', ')}
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    <span className="text-[11px] font-medium text-slate-400">Total</span>
                                    <span className="text-sm font-semibold text-slate-900">
                                    ₹{order.pricing.total}
                                    </span>
                                    <ChevronRight size={16} className="text-slate-300" />
                                </div>
                            </div>
                        </Link>
                        );
                    })
                )}

                {/* Customization & Quotation requests (separate from bookings) */}
                {/* Customization requests are shown on the seller's Plan My Event page; once the customization
                    product is booked it appears here like any other booking. */}

                {activeTab === 'events' && filteredEventBookings.length === 0 && (
                    <div className="flex flex-col items-center justify-center py-20 text-center">
                        <Clock size={56} className="text-slate-300 mb-4" />
                        <h3 className="text-base font-semibold text-slate-900 mb-1">No event bookings yet</h3>
                        <p className="text-slate-500 text-sm mb-6 max-w-[260px]">
                            You haven't planned any events yet. Let Jalapino make your next event memorable!
                        </p>
                        <Link to="/plan-my-event" className="bg-purple-600 hover:bg-purple-700 text-white px-7 py-2.5 rounded-full font-semibold text-sm shadow-sm transition-colors">
                            Plan an Event
                        </Link>
                    </div>
                )}

                {activeTab === 'events' && filteredEventBookings.length > 0 && (
                    filteredEventBookings.map((booking) => (
                        <div
                            key={booking._id}
                            id={`event-booking-${booking._id}`}
                            className={`block bg-white rounded-2xl px-4 py-3.5 shadow-[0_8px_24px_rgba(15,23,42,0.06)] border mb-4 ${focusBookingId && (String(booking._id) === String(focusBookingId) || String(booking.bookingId) === String(focusBookingId)) ? 'border-purple-400 ring-2 ring-purple-200' : 'border-slate-100/80'}`}
                        >
                            <div className="flex justify-between items-start mb-3 gap-2">
                                <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-2 flex-wrap mb-1">
                                        <h3 className="font-bold text-slate-900 capitalize text-sm">
                                            {booking.eventType} Event
                                        </h3>
                                        <span className="text-[11px] font-bold text-purple-700 bg-purple-50 border border-purple-200/80 px-2 py-0.5 rounded-md">
                                            Order ID: #{booking.bookingId || booking._id}
                                        </span>
                                    </div>
                                    {/* Event date & time slot the customer booked (same date/slot the seller sees) */}
                                    <p className="text-xs text-slate-500 mt-0.5">
                                        <span className="font-semibold text-slate-600">Booking Date:</span> {booking.eventDate ? new Date(booking.eventDate).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '-'}
                                    </p>
                                    {booking.eventTime ? (
                                        <p className="text-xs text-slate-500 mt-0.5">
                                            <span className="font-semibold text-slate-600">Booking Time Slot:</span> {booking.eventTime}
                                        </p>
                                    ) : null}
                                </div>
                                <div className="flex flex-col items-end gap-1 shrink-0">
                                    <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase shrink-0 ${booking.overallStatus === 'CANCELLED' ? 'bg-rose-50 text-rose-700 border-rose-100' : 'bg-purple-50 text-purple-700 border-purple-100'}`}>
                                        {booking.overallStatus === 'CANCELLED' && (booking.services || []).some(s => s?.sellerNotes === 'Payment not done within the booking buffer time. Please book again.')
                                            ? 'REJECTED'
                                            // COD: stays REQUESTED until the seller saves the cash received (same as seller app).
                                            : (['COD', 'PHYSICAL'].includes(String(booking.paymentMode || '').toUpperCase())
                                                && booking.overallStatus === 'CONFIRMED'
                                                && !(Number(booking.amountPaid) > 0 || ['ADVANCE_PAID', 'PAID'].includes(String(booking.paymentStatus || '').toUpperCase())))
                                                ? 'REQUESTED'
                                                : (booking.overallStatus || booking.status)}
                                    </span>
                                    {/* Booking date & time (same as the seller's reservation card) */}
                                    {booking.createdAt && !isNaN(new Date(booking.createdAt).getTime()) && (
                                        <span className="text-[11px] font-semibold text-slate-400 whitespace-nowrap">
                                            {`Ordered on: ${new Date(booking.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' })}, ${new Date(booking.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`}
                                        </span>
                                    )}
                                </div>
                            </div>
                            {/* Multiple dates: every date with its own time & remarks (remarks only if filled). */}
                            {Array.isArray(booking.multipleEvents) && booking.multipleEvents.length > 0 && (
                                <div className="mb-3 rounded-xl border border-amber-100 bg-amber-50/60 p-3 text-xs">
                                    <p className="mb-1.5 font-bold uppercase tracking-wider text-amber-800">Dates & Remarks</p>
                                    <div className="space-y-1">
                                        {booking.multipleEvents.map((item, idx) => (
                                            <div key={item.id || idx} className="flex flex-col gap-0.5 text-slate-700 sm:flex-row sm:justify-between sm:gap-2">
                                                <span className="font-semibold">{item.typeName || `Date ${idx + 1}`}</span>
                                                <span className="min-w-0 break-words font-semibold sm:text-right">
                                                    {`${item.date ? new Date(`${String(item.date).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN') : ''}${item.time ? ` at ${item.time}` : ''}`}
                                                    {String(item.remarks || '').trim() && <span className="block text-[11px] font-medium italic text-slate-500">📝 {item.remarks}</span>}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                            {/* Same event details the customer filled (only filled fields). */}
                            <div className="text-xs text-slate-600 mb-3 space-y-1">
                                {(() => {
                                    const rows = getEventDetailRows(booking.eventInfo || {});
                                    const address = typeof booking.location === 'string' ? booking.location : booking.location?.address;
                                    const hasLocationRow = rows.some(([label]) => label.endsWith('Location'));
                                    if (!hasLocationRow && address && !['Pending Address', 'Pending Location'].includes(address)) {
                                        rows.push(['Location', address]);
                                    }
                                    return rows.map(([label, value]) => (
                                        <p key={label} className="break-words"><span className="font-medium">{label}:</span> {value}</p>
                                    ));
                                })()}
                            </div>

                            {/* Only when a shop/hall was really selected (DB keeps an empty object otherwise) */}
                            {(booking.selectedShop?.uniqueCode || booking.selectedShop?.shopNo) && (
                                <div className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-purple-200 bg-purple-50 p-3 text-xs">
                                    <span className="font-black text-purple-900">📍 Selected Shop / Area</span>
                                    <span className="font-extrabold text-purple-700">
                                        {getBookingShopLabel(booking)} {booking.selectedShop.bookingType ? `(${booking.selectedShop.bookingType})` : ''}
                                    </span>
                                </div>
                            )}

                            {Array.isArray(booking.selectedProducts) && booking.selectedProducts.length > 0 && (
                                <div className="mb-4 rounded-xl border border-purple-100 bg-purple-50/60 p-3">
                                    <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-purple-900">Selected Products</p>
                                    <div className="space-y-1.5">
                                        {booking.selectedProducts.map((product, productIndex) => (
                                            <div key={productIndex} className="text-xs text-slate-700">
                                                <div className="flex items-center justify-between gap-3">
                                                    <span className="font-semibold">
                                                        {product.productId?.name || product.productName || 'Product'}{product.selectedVariant?.name ? ` (${product.selectedVariant.name})` : ''} × {product.quantity}
                                                    </span>
                                                    <span className="font-bold text-purple-700">₹{(((product.price || product.unitPrice || 0) * (product.quantity || 1) + (product.selectedAddOns || []).reduce((s, a) => s + (Number(a.price) || 0), 0)) + (Number(product.gstAmount) || 0)).toLocaleString('en-IN')}</span>
                                                </div>
                                                <div className="pl-2 text-[10px] font-semibold text-slate-500">({product.quantity || 1} × ₹{Number(product.price || product.unitPrice || 0).toLocaleString('en-IN')})</div>
                                                {Number(product.gstPercentage) > 0 && (
                                                    <div className="pl-2 text-[10px] font-semibold text-slate-500">
                                                        {product.gstType === 'exclusive' ? `+ GST ${product.gstPercentage}% (Exclude): ₹${Number(product.gstAmount || 0).toLocaleString('en-IN')}` : `GST ${product.gstPercentage}% (Include in price)`}
                                                    </div>
                                                )}
                                                {product.selectedAddOns?.length > 0 && <div className="pl-2 text-[10px] text-purple-700">Add-ons: {product.selectedAddOns.map(addOn => `${addOn.name} (₹${addOn.price})`).join(', ')}</div>}
                                                {Array.isArray(product.selectedColors) && product.selectedColors.length > 0 && (
                                                    <div className="pl-2 mt-0.5 flex flex-wrap items-center gap-1 text-[10px] font-bold text-slate-600">
                                                        🎨 Colors:
                                                        {product.selectedColors.map((c) => (
                                                            <span key={c} title={c} className="inline-flex items-center gap-1 border border-slate-200 rounded px-1 py-0.5 bg-white">
                                                                <span className="w-2.5 h-2.5 rounded-full border border-slate-300" style={{ backgroundColor: c }} />{getColorName(c)}
                                                            </span>
                                                        ))}
                                                    </div>
                                                )}
                                                {(String(product.cancellationPolicy || '').trim() !== '' || (product.cancellationRules || []).length > 0) && (() => {
                                                    const policyKey = `${booking._id}-${productIndex}`;
                                                    const isOpen = openPolicyKey === policyKey;
                                                    const policyText = String(product.cancellationPolicy || '').trim();
                                                    // Same slabs as formatRefundRules; amount = this product's share of the amount paid.
                                                    const sortedRules = [...(product.cancellationRules || [])].sort((a, b) => b.hoursBefore - a.hoursBefore);
                                                    const bookingTotal = Number(booking.totalAmount) || 0;
                                                    const productTotal = (((product.price || product.unitPrice || 0) * (product.quantity || 1) + (product.selectedAddOns || []).reduce((s, a) => s + (Number(a.price) || 0), 0)) || 0) + (Number(product.gstAmount) || 0);
                                                    const productPaid = bookingTotal > 0 ? previewEventRefund(booking).paid * (productTotal / bookingTotal) : 0;
                                                    const refundRows = sortedRules.map((r, i) => ({
                                                        label: i === 0 ? `${r.hoursBefore}+ hrs before event` : `${r.hoursBefore}–${sortedRules[i - 1].hoursBefore} hrs before event`,
                                                        percent: Math.min(100, Math.max(0, Number(r.refundPercent) || 0)),
                                                    }));
                                                    const lastRule = sortedRules[sortedRules.length - 1];
                                                    if (lastRule && Number(lastRule.hoursBefore) > 0) refundRows.push({ label: `Less than ${lastRule.hoursBefore} hrs before event`, percent: 0 });
                                                    return (
                                                        <div className="mt-1.5 ml-2 sm:max-w-sm rounded-lg border border-rose-100 bg-rose-50/70 p-2 text-[10px]">
                                                            <p className="font-bold uppercase tracking-wider text-rose-800">Cancellation & Refund</p>
                                                            <p className="text-rose-700">Refund depends on how early you cancel before the event.</p>
                                                            <button
                                                                type="button"
                                                                onClick={() => setOpenPolicyKey(isOpen ? null : policyKey)}
                                                                className="mt-1.5 flex w-full items-center justify-center gap-1 rounded-md border border-purple-300 bg-white px-2 py-1.5 text-[10px] font-bold text-purple-700 hover:bg-purple-50"
                                                            >
                                                                {isOpen ? 'Hide' : 'View'} Policy, Cancel & Refund
                                                                <ChevronRight size={12} className={`transition-transform ${isOpen ? '-rotate-90' : 'rotate-90'}`} />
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
                                                                                    const backAmount = Math.round(productPaid * row.percent) / 100;
                                                                                    return (
                                                                                        <div key={rowIndex} className={`flex items-center gap-2 rounded-md px-2 py-1.5 ${tone[0]}`}>
                                                                                            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${tone[1]}`} />
                                                                                            <div className="min-w-0 flex-1">
                                                                                                <p className="font-semibold text-slate-700">{row.label}</p>
                                                                                                <p className="text-[9px] text-slate-500">
                                                                                                    {row.percent === 0 ? 'No amount refunded' : productPaid > 0 ? `₹${backAmount.toLocaleString('en-IN')} back` : `${row.percent}% of the amount paid`}
                                                                                                </p>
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
                                        ))}
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => handleDownloadEventBill(booking)}
                                        className="mt-3 inline-flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg border border-purple-200 bg-white px-3 py-2 text-xs font-bold text-purple-700 hover:bg-purple-100 transition-colors"
                                    >
                                        <Download size={14} /> Download Bill (PDF)
                                    </button>
                                </div>
                            )}

                            <div className="mb-4">
                                <p className="text-xs font-bold text-slate-700 mb-2 uppercase tracking-wider">Requested Services</p>
                                <div className="space-y-2">
                                    {(booking.services || []).map((service, idx) => (
                                        <div key={idx} className="bg-slate-50 p-3 rounded-xl border border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                            <div>
                                                {(service.seller?.shopName || service.seller?.businessName) && (
                                                    <p className="text-sm font-bold text-slate-800">Company Name: {service.seller?.shopName || service.seller?.businessName}</p>
                                                )}
                                                <p className={(service.seller?.shopName || service.seller?.businessName) ? "text-[11px] text-slate-500" : "text-sm font-bold text-slate-800"}>Category Name: {service.category?.name || 'Category'}</p>
                                                <p className="text-[11px] text-slate-500">Provider: {service.seller?.name || service.seller?.businessName || 'Assigned Seller'}</p>
                                                {String(service.seller?.gstNumber || '').trim() && (
                                                    <p className="text-[11px] text-slate-500">GST No: {String(service.seller.gstNumber).trim()}</p>
                                                )}
                                            </div>
                                            <div className="flex items-center gap-2">
                                                <span className={`text-[10px] font-bold px-2 py-1 rounded-md uppercase ${
                                                    service.status === 'ACCEPTED' ? 'bg-green-100 text-green-700' :
                                                    service.status === 'REJECTED' ? 'bg-rose-100 text-rose-700' :
                                                    'bg-amber-100 text-amber-700'
                                                }`}>
                                                    {service.status || 'PENDING'}
                                                </span>
                                                {service.status === 'REJECTED' && (
                                                    <button 
                                                        onClick={() => handleOpenAlternative(booking._id, service)}
                                                        className="text-[10px] font-bold bg-purple-100 text-purple-700 px-3 py-1 rounded-md hover:bg-purple-200 transition-colors whitespace-nowrap"
                                                    >
                                                        Find Alternative
                                                    </button>
                                                )}
                                            </div>
                                            {service.quotation?.status && service.quotation.status !== 'NOT_SENT' && (
                                                <div className="w-full mt-2 rounded-lg border border-indigo-100 bg-indigo-50 p-3">
                                                    <p className="text-xs font-bold text-indigo-900">Seller Quotation: ₹{Number(service.quotation.amount || 0).toLocaleString('en-IN')} · {service.quotation.status.replaceAll('_', ' ')}</p>
                                                    {service.quotation.note && <p className="text-xs text-slate-600 mt-1">{service.quotation.note}</p>}
                                                    {(service.quotation.status === 'PENDING_CUSTOMER' || (service.quotation.status === 'APPROVED' && service.quotePermissions?.revision && service.status !== 'ACCEPTED')) && (
                                                        <div className="flex flex-wrap gap-2 mt-3">
                                                            {service.quotation.status === 'PENDING_CUSTOMER' && service.quotePermissions?.customerApproval && <button disabled={quotationBusy === `${booking._id}:${service.seller?._id || service.seller}`} onClick={() => handleQuotationResponse(booking, service, 'APPROVE')} className="px-3 py-1.5 rounded-lg bg-green-600 text-white text-xs font-bold disabled:opacity-50">Customer Approval · Approve</button>}
                                                            {service.quotePermissions?.revision && <button disabled={quotationBusy === `${booking._id}:${service.seller?._id || service.seller}`} onClick={() => handleQuotationResponse(booking, service, 'REQUEST_REVISION')} className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white text-amber-800 text-xs font-bold disabled:opacity-50">Quote Revision</button>}
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <div className="border-t border-slate-100 pt-3 flex flex-col gap-1 mb-3">
                                <div className="flex justify-between items-center">
                                    <span className="text-[11px] font-medium text-slate-500">
                                        Payment: {booking.paymentMode || 'ONLINE'} ({booking.paymentStatus})
                                    </span>
                                    <span className="text-sm font-bold text-slate-900">
                                        Total: ₹{booking.totalAmount?.toLocaleString()}
                                    </span>
                                </div>
                                <p className="text-right text-[10px] font-medium text-slate-400 -mt-1">Inclusive of all taxes</p>
                                {/* Amount actually paid (same as seller's booking view): online / COD cash / total / balance */}
                                {booking.overallStatus !== 'CANCELLED' && (() => {
                                    const total = Number(booking.totalAmount || 0);
                                    const mode = String(booking.paymentMode || 'ONLINE').toUpperCase();
                                    const status = String(booking.paymentStatus || 'PENDING').toUpperCase();
                                    let cod = Number(booking.codAmountCollected) || 0;
                                    let online = Math.max(0, (Number(booking.amountPaid) || 0) - cod);
                                    if (cod === 0 && online === 0) {
                                        if (status === 'PAID') { if (mode === 'COD') cod = total; else online = total; }
                                        else if (status === 'ADVANCE_PAID') online = Number(booking.advancePaymentAmount) > 0 ? Number(booking.advancePaymentAmount) : Math.round((total * getEventAdvancePercentage(booking)) / 100);
                                    }
                                    if (mode === 'COD' && status === 'PAID' && cod === 0 && online < total) cod = total - online;
                                    const paid = Math.min(total, cod + online);
                                    const balance = Math.max(0, total - paid);
                                    // COD booked, nothing paid yet: advance to give in cash (same advance as online).
                                    // Payment se pehle (PAYMENT_PENDING) wahi advance jo "Pay ₹X Online" button par hai.
                                    const isPaymentPending = booking.overallStatus === 'PAYMENT_PENDING';
                                    const advancePct = isPaymentPending ? getEventAdvancePercentage(booking) : (Number(booking.advancePaymentPercentage) > 0 ? Number(booking.advancePaymentPercentage) : 30);
                                    const codAdvance = isPaymentPending
                                        ? Math.round((total * advancePct) / 100)
                                        : (Number(booking.advancePaymentAmount) > 0 ? Number(booking.advancePaymentAmount) : Math.round((total * advancePct) / 100));
                                    // Advance row same as seller's Event Reservation ("Advance Amount (30%) · Cash" / "Advance Amount (30%)").
                                    const showCodAdvance = codAdvance > 0 && codAdvance < total
                                        && !(mode === 'COD' && (status === 'PAID' || online > 0));
                                    const rows = [
                                        showCodAdvance && [mode === 'COD' ? `Advance Amount (${advancePct}%) · Cash` : `Advance Amount (${advancePct}%)`, codAdvance, mode === 'COD' ? 'text-amber-700' : 'text-purple-700'],
                                        online > 0 && ['Paid Online', online, 'text-purple-700'],
                                        cod > 0 && [String(booking.paymentMode || '').toUpperCase() === 'PHYSICAL' ? 'Paid by QR (verified)' : 'Paid in Cash (COD)', cod, 'text-emerald-700'],
                                        ['Total Paid', paid, 'text-slate-900'],
                                        balance > 0 && [mode === 'COD' ? 'Balance Due (Cash)' : 'Balance Due', balance, 'text-amber-700'],
                                    ].filter(Boolean);
                                    return (
                                        <div className="mt-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 space-y-1">
                                            {rows.map(([label, value, color]) => (
                                                <div key={label} className="flex justify-between items-center gap-3">
                                                    <span className="text-[11px] font-semibold text-slate-500">{label}</span>
                                                    <span className={`text-xs font-extrabold ${color}`}>₹{Number(value).toLocaleString('en-IN')}/-</span>
                                                </div>
                                            ))}
                                        </div>
                                    );
                                })()}
                            </div>

                            {booking.overallStatus === 'PAYMENT_PENDING' && (
                                <div className="flex gap-2 border-t border-slate-100 pt-3 flex-col sm:flex-row">
                                    {sellersAllow(booking, 'acceptsCOD') && (
                                    <button 
                                        onClick={() => handleCODPayment(booking)}
                                        className="flex-1 flex items-center justify-center py-2.5 text-xs font-bold text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 transition-colors"
                                    >
                                        Cash on Delivery
                                    </button>
                                    )}
                                    {canPayByQr(booking) && (
                                        <button
                                            onClick={() => { setQrPayBooking(booking); setQrUtr(''); }}
                                            className="flex-1 flex items-center justify-center py-2.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl hover:bg-emerald-100 transition-colors"
                                        >
                                            Pay by QR / UPI
                                        </button>
                                    )}
                                    
                                    {(settings?.paymentControl?.paymentGateway && settings?.paymentControl?.paymentGateway !== 'none') && sellersAllow(booking, 'acceptsRazorpay') && (
                                        <button
                                            onClick={() => handleRazorpayPayment(booking)}
                                            className="flex-1 flex items-center justify-center gap-2 bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 text-white py-2.5 rounded-xl text-xs font-bold transition-all shadow-lg shadow-purple-200"
                                        >
                                            <CreditCard className="h-4 w-4" />
                                            Pay ₹{Math.round((booking.totalAmount * getEventAdvancePercentage(booking)) / 100).toLocaleString()} Online
                                        </button>
                                    )}
                                </div>
                            )}

                            {String(booking.paymentMode || '').toUpperCase() === 'PHYSICAL' && booking.overallStatus === 'CONFIRMED' && !(Number(booking.amountPaid) > 0) && (
                                <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800">
                                    ⏳ QR payment submitted (UTR: {booking.physicalPaymentRef || '-'}). Waiting for the seller to verify it.
                                </div>
                            )}

                            {/* Rejected automatically: payment not done within the seller's buffer time */}
                            {booking.overallStatus === 'CANCELLED' && (booking.services || []).some(s => s?.sellerNotes === 'Payment not done within the booking buffer time. Please book again.') && (
                                <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-700">
                                    🚫 Payment not done within the booking buffer time, so this booking was rejected. Please book again.
                                </div>
                            )}

                            {/* Closed automatically: another customer paid for the same slot */}
                            {booking.overallStatus === 'CANCELLED' && (booking.services || []).some(s => s?.sellerNotes === 'Slot booked by another customer (payment done).') && (
                                <div className="mb-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-700">
                                    🚫 Slot booked by another customer (payment done). Please choose another date or time.
                                </div>
                            )}

                            {/* Refund result after cancellation (worked out from the refund rules) */}
                            {booking.overallStatus === 'CANCELLED' && booking.cancellationRefund?.cancelledAt && (
                                <div className={`mb-3 rounded-xl border p-3 text-xs ${['CREDITED_TO_WALLET', 'REFUNDED_TO_ACCOUNT', 'ACCOUNT_AND_WALLET'].includes(booking.cancellationRefund.refundStatus) ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : ['PENDING_REVIEW', 'PROCESSING'].includes(booking.cancellationRefund.refundStatus) ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                                    <p className="font-bold">
                                        {booking.cancellationRefund.refundStatus === 'REFUNDED_TO_ACCOUNT'
                                            ? `₹${Number(booking.cancellationRefund.accountRefundAmount || 0).toLocaleString('en-IN')} refunded to your original payment method (5-7 working days)`
                                            : booking.cancellationRefund.refundStatus === 'ACCOUNT_AND_WALLET'
                                            ? `₹${Number(booking.cancellationRefund.accountRefundAmount || 0).toLocaleString('en-IN')} to your account (5-7 working days) + ₹${Number(booking.cancellationRefund.walletRefundAmount || 0).toLocaleString('en-IN')} to your wallet`
                                            : booking.cancellationRefund.refundStatus === 'PROCESSING'
                                            ? `Refund of ₹${Number(booking.cancellationRefund.refundAmount).toLocaleString('en-IN')} is being processed`
                                            : booking.cancellationRefund.refundStatus === 'CREDITED_TO_WALLET'
                                            ? `₹${Number(booking.cancellationRefund.refundAmount).toLocaleString('en-IN')} refunded to your wallet`
                                            : booking.cancellationRefund.refundStatus === 'PENDING_REVIEW'
                                                ? `Refund of ₹${Number(booking.cancellationRefund.refundAmount).toLocaleString('en-IN')} is under review`
                                                : 'No refund for this cancellation'}
                                    </p>
                                    <p className="text-[10px] mt-0.5 opacity-80">
                                        Cancelled {Math.max(0, Math.floor(booking.cancellationRefund.hoursBeforeEvent || 0))} hrs before the event · Paid ₹{Number(booking.cancellationRefund.paidAmount || 0).toLocaleString('en-IN')}
                                    </p>
                                    {(booking.cancellationRefund.lines || []).filter(l => l.hasRules).map((l, i) => (
                                        <p key={i} className="text-[10px]">• {l.productName}: {l.refundPercent}% (₹{Number(l.refundAmount || 0).toLocaleString('en-IN')})</p>
                                    ))}
                                </div>
                            )}

                            {booking.overallStatus !== 'CANCELLED' && booking.overallStatus !== 'PAYMENT_PENDING' && (
                                <div className="flex gap-2 border-t border-slate-100 pt-3 flex-wrap">
                                    {booking.paymentStatus === 'ADVANCE_PAID' && booking.overallStatus === 'COMPLETED' && sellersAllow(booking, 'acceptsRazorpay') && (
                                        <button 
                                            onClick={() => handleRemainingPayment(booking)}
                                            className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white py-2.5 rounded-xl text-xs font-bold transition-all shadow-md shadow-emerald-200 mb-1"
                                        >
                                            <CreditCard size={14} /> 
                                            Pay Remaining ₹{getEventRemainingDue(booking).toLocaleString('en-IN')} Online
                                        </button>
                                    )}

                                    {booking.paymentStatus === 'ADVANCE_PAID' && booking.overallStatus === 'COMPLETED' && Number(booking.amountPaid) > 0 && (
                                        String(booking.paymentMode || '').toUpperCase() === 'COD' ? (
                                            <div className="w-full text-left bg-amber-50 border border-dashed border-amber-200 text-amber-800 py-2 px-3 rounded-lg text-[11px] font-medium mb-1">
                                                ℹ️ Balance ₹{getEventRemainingDue(booking).toLocaleString('en-IN')} is to be paid in Cash (COD) to the seller. No action needed here — the seller will confirm after receiving the cash.
                                            </div>
                                        ) : sellersAllow(booking, 'acceptsCOD') && (
                                            <button
                                                onClick={() => handleRemainingCOD(booking)}
                                                className="w-full flex items-center justify-center gap-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 py-2.5 rounded-xl text-xs font-bold transition-all mb-1"
                                            >
                                                Pay Remaining ₹{getEventRemainingDue(booking).toLocaleString('en-IN')} in Cash (COD)
                                            </button>
                                        )
                                    )}

                                    {/* Mix Payment: only after COMPLETED, only when admin turned it ON for the seller */}
                                    {/* Online advance paid, COD advance paid in cash, or COD with nothing paid yet */}
                                    {booking.overallStatus === 'COMPLETED' && booking.paymentStatus !== 'PAID' && canMixPay(booking) && getEventRemainingDue(booking) > 1
                                        && ((booking.paymentStatus === 'ADVANCE_PAID' && Number(booking.amountPaid) > 0)
                                            || (String(booking.paymentMode || '').toUpperCase() === 'COD' && !(Number(booking.amountPaid) > 0))) && (
                                        mixPayBookingId === booking._id ? (
                                            <div className="w-full space-y-2 rounded-xl border border-purple-200 bg-purple-50/60 p-3 mb-1">
                                                <p className="text-xs font-bold text-purple-900">Mix Payment · Balance ₹{getEventRemainingDue(booking).toLocaleString('en-IN')}</p>
                                                <div className="flex items-center gap-2">
                                                    <span className="flex-1 text-xs text-slate-600">Cash to seller</span>
                                                    <div className="relative w-28">
                                                        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-slate-400">₹</span>
                                                        <input type="number" min="0" step="0.01" inputMode="decimal" value={mixCash} onChange={(e) => setMixCash(e.target.value)} placeholder="0" className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-5 pr-2 text-sm outline-none focus:border-purple-400" />
                                                    </div>
                                                </div>
                                                <div className="flex items-center justify-between text-xs">
                                                    <span className="text-slate-600">Online now</span>
                                                    <span className="font-bold text-slate-800">₹{Math.max(0, Math.round((getEventRemainingDue(booking) - (Number(mixCash) || 0)) * 100) / 100).toLocaleString('en-IN')}</span>
                                                </div>
                                                <div className="grid grid-cols-2 gap-2">
                                                    <button type="button" onClick={() => { setMixPayBookingId(null); setMixCash(''); }} className="rounded-xl border border-slate-300 bg-white py-2 text-xs font-bold text-slate-600">Cancel</button>
                                                    <button type="button" onClick={() => handleRemainingMix(booking)} className="rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 py-2 text-xs font-bold text-white">Pay Online Part</button>
                                                </div>
                                            </div>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => { setMixPayBookingId(booking._id); setMixCash(''); }}
                                                className="w-full flex items-center justify-center gap-2 bg-white border border-purple-300 hover:bg-purple-50 text-purple-700 py-2.5 rounded-xl text-xs font-bold transition-all mb-1"
                                            >
                                                Mix Payment (Cash + Online)
                                            </button>
                                        )
                                    )}

                                    {booking.overallStatus === 'COMPLETED' && (
                                        <div className="w-full mb-1">
                                            {booking.sellerRating ? (
                                                <div className="bg-amber-50/80 border border-amber-200/70 rounded-xl p-2.5 flex items-center justify-between text-xs">
                                                    <div className="flex items-center gap-1.5 text-amber-800 font-bold">
                                                        <Star size={15} className="fill-amber-400 text-amber-500" />
                                                        <span>Your Review: {booking.sellerRating}/5 Stars</span>
                                                    </div>
                                                    {booking.sellerReview && (
                                                        <span className="text-slate-600 truncate max-w-[200px] text-[11px] italic" title={booking.sellerReview}>
                                                            "{booking.sellerReview}"
                                                        </span>
                                                    )}
                                                </div>
                                            ) : (
                                                <button
                                                    onClick={() => handleOpenReviewModal(booking)}
                                                    className="w-full flex items-center justify-center gap-1.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 text-white py-2.5 rounded-xl text-xs font-bold transition-all shadow-md shadow-amber-200"
                                                >
                                                    <Star size={14} className="fill-white" />
                                                    Rate & Review Seller
                                                </button>
                                            )}
                                        </div>
                                    )}
                                    <button 
                                        onClick={() => handleEditClick(booking)}
                                        className="flex-1 flex items-center justify-center gap-1 py-2 text-xs font-semibold text-purple-600 bg-purple-50 rounded-lg hover:bg-purple-100 transition-colors"
                                    >
                                        <Edit2 size={14} /> Edit
                                    </button>
                                    <button 
                                        onClick={() => handleCancelEvent(booking._id)}
                                        className="flex-1 flex items-center justify-center gap-1 py-2 text-xs font-semibold text-rose-600 bg-rose-50 rounded-lg hover:bg-rose-100 transition-colors"
                                    >
                                        <XCircle size={14} /> Cancel
                                    </button>
                                    <button 
                                        onClick={() => {
                                            setSelectedAltBookingId(booking._id);
                                            setTicketModalOpen(true);
                                        }}
                                        className="flex-1 flex items-center justify-center gap-1 py-2 text-xs font-semibold text-blue-600 bg-blue-50 rounded-lg hover:bg-blue-100 transition-colors"
                                    >
                                        <AlertCircle size={14} /> Help
                                    </button>
                                </div>
                            )}
                        </div>
                    ))
                )}
            </div>

            {editingEvent && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
                    <div className="bg-white rounded-2xl w-full max-w-sm overflow-hidden shadow-2xl">
                        <div className="flex justify-between items-center p-4 border-b border-slate-100">
                            <h3 className="font-bold text-slate-800">Edit Event Details</h3>
                            <button onClick={() => setEditingEvent(null)} className="p-1 hover:bg-slate-100 rounded-full"><X size={20} className="text-slate-500" /></button>
                        </div>
                        <div className="p-4 space-y-4">
                            <div>
                                <label className="block text-xs font-semibold text-slate-600 mb-1">
                                    Guest Count {editingEvent?.paymentMode === 'ONLINE' && <span className="text-[10px] text-rose-500 font-normal ml-1">(Locked for Online Payments)</span>}
                                </label>
                                <input 
                                    type="number" 
                                    value={editFormData.guestCount} 
                                    onChange={(e) => setEditFormData({...editFormData, guestCount: e.target.value})} 
                                    disabled={editingEvent?.paymentMode === 'ONLINE'}
                                    className="w-full text-sm p-2.5 border rounded-xl disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed" 
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-semibold text-slate-600 mb-1">
                                    Budget (₹) {editingEvent?.paymentMode === 'ONLINE' && <span className="text-[10px] text-rose-500 font-normal ml-1">(Locked for Online Payments)</span>}
                                </label>
                                <input 
                                    type="number" 
                                    value={editFormData.budget} 
                                    onChange={(e) => setEditFormData({...editFormData, budget: e.target.value})} 
                                    disabled={editingEvent?.paymentMode === 'ONLINE'}
                                    className="w-full text-sm p-2.5 border rounded-xl disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed" 
                                />
                            </div>
                            {(() => {
                                // Date & time are locked once payment is done (same rule as backend).
                                const dateTimeLocked = (Number(editingEvent?.amountPaid) || 0) > 0
                                    || ['ADVANCE_PAID', 'PAID', 'REFUNDED'].includes(editingEvent?.paymentStatus)
                                    || (editingEvent?.paymentMode === 'COD' && ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'].includes(editingEvent?.overallStatus));
                                return (
                                    <div>
                                        <div className="flex gap-3">
                                            <div className="flex-1">
                                                <label className="block text-xs font-semibold text-slate-600 mb-1">Date</label>
                                                <input type="date" value={editFormData.date} disabled={dateTimeLocked} onChange={(e) => setEditFormData({...editFormData, date: e.target.value})} className="w-full text-sm p-2.5 border rounded-xl disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed" />
                                            </div>
                                            <div className="flex-1">
                                                <label className="block text-xs font-semibold text-slate-600 mb-1">Time</label>
                                                <input type="time" value={editFormData.time} disabled={dateTimeLocked} onChange={(e) => setEditFormData({...editFormData, time: e.target.value})} className="w-full text-sm p-2.5 border rounded-xl disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed" />
                                            </div>
                                        </div>
                                        {dateTimeLocked && (
                                            <p className="mt-1 text-[10px] text-rose-500 font-semibold">Date & time are locked after payment.</p>
                                        )}
                                    </div>
                                );
                            })()}
                            <div>
                                <label className="block text-xs font-semibold text-slate-600 mb-1">Location</label>
                                <input type="text" value={editFormData.location} onChange={(e) => setEditFormData({...editFormData, location: e.target.value})} className="w-full text-sm p-2.5 border rounded-xl" />
                            </div>
                            <button onClick={handleSaveEdit} className="w-full py-3 bg-purple-600 hover:bg-purple-700 text-white font-bold rounded-xl shadow-sm transition-colors mt-2">
                                Save Changes
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Alternative Seller Modal */}
            {altModalOpen && (
                <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-sm">
                    <div className="bg-white rounded-t-3xl sm:rounded-2xl w-full max-w-md overflow-hidden shadow-2xl flex flex-col max-h-[85vh]">
                        <div className="flex justify-between items-center p-4 sm:p-5 border-b border-slate-100 bg-white sticky top-0 z-10">
                            <div>
                                <h3 className="font-bold text-slate-800">Find Alternative Provider</h3>
                                <p className="text-xs text-slate-500">For {selectedServiceForAlt?.category?.name || 'Service'}</p>
                            </div>
                            <button onClick={() => setAltModalOpen(false)} className="p-2 hover:bg-slate-100 rounded-full transition-colors">
                                <X size={20} className="text-slate-500" />
                            </button>
                        </div>
                        
                        <div className="p-4 sm:p-5 overflow-y-auto">
                            {altLoading ? (
                                <div className="flex flex-col items-center justify-center py-10">
                                    <Loader2 className="w-8 h-8 text-purple-600 animate-spin mb-3" />
                                    <p className="text-sm font-medium text-slate-500">Searching available providers...</p>
                                </div>
                            ) : altSellers.length === 0 ? (
                                <div className="text-center py-10">
                                    <p className="text-slate-500 text-sm">No alternative providers found for this date and category.</p>
                                    <button 
                                        onClick={() => setAltModalOpen(false)}
                                        className="mt-4 text-sm font-bold text-purple-600 bg-purple-50 px-6 py-2 rounded-xl"
                                    >
                                        Go Back
                                    </button>
                                </div>
                            ) : (
                                <div className="space-y-3">
                                    {altSellers.map(seller => (
                                        <div key={seller._id} className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm hover:border-purple-300 transition-colors">
                                            <div className="flex justify-between items-start mb-2">
                                                <div>
                                                    <h4 className="font-bold text-slate-800 text-sm">{seller.businessName || seller.name}</h4>
                                                    <p className="text-xs text-slate-500 line-clamp-1">{seller.description || 'Premium Service Provider'}</p>
                                                </div>
                                                <div className="bg-green-50 text-green-700 text-[10px] font-bold px-2 py-1 rounded uppercase tracking-wider whitespace-nowrap">
                                                    Available
                                                </div>
                                            </div>
                                            
                                            {/* Packages if any */}
                                            {seller.packages && seller.packages.length > 0 && (
                                                <div className="mt-3 bg-slate-50 rounded-lg p-2.5 mb-3">
                                                    <p className="text-[10px] font-bold text-slate-500 uppercase mb-1.5">Starting Package</p>
                                                    <div className="flex justify-between items-center">
                                                        <p className="text-xs font-semibold text-slate-700">{seller.packages[0].name}</p>
                                                        <p className="text-xs font-bold text-slate-900">₹{seller.packages[0].price}</p>
                                                    </div>
                                                </div>
                                            )}

                                            <button 
                                                onClick={() => handleReassignSeller(seller._id)}
                                                className="w-full mt-2 bg-slate-900 text-white font-bold text-xs py-2.5 rounded-lg hover:bg-slate-800 transition-colors shadow-md shadow-slate-900/10"
                                            >
                                                Select & Request Booking
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Raise Support Ticket Modal */}
            {refundChoice && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
                    <div className="bg-white rounded-2xl w-full max-w-sm max-h-[90vh] overflow-y-auto shadow-2xl">
                        <div className="flex justify-between items-center p-4 border-b border-slate-100">
                            <h3 className="font-bold text-slate-800 flex items-center gap-2"><XCircle size={18} className="text-red-500" /> Cancel Booking</h3>
                            <button onClick={() => setRefundChoice(null)} className="p-1 hover:bg-slate-100 rounded-full"><X size={20} className="text-slate-500" /></button>
                        </div>
                        <div className="p-4 space-y-3 text-sm">
                            {refundChoice.policies.length > 0 && (
                                <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                                    <p className="font-bold text-slate-700 mb-1">Cancellation & Refund Policy</p>
                                    {refundChoice.policies.map((p, i) => <p key={i}>{p}</p>)}
                                </div>
                            )}
                            <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs text-emerald-800">
                                {refundChoice.preview.lines.filter(l => l.hasRules).map((l, i) => <p key={i}>• {l.name}: {l.refundPercent}%</p>)}
                                <p className="font-bold mt-1">Refund if you cancel now: ₹{refundChoice.preview.refundAmount.toLocaleString('en-IN')} (of ₹{refundChoice.preview.paid.toLocaleString('en-IN')} paid)</p>
                            </div>
                            <p className="text-xs font-semibold text-slate-600">Where do you want your refund?</p>
                            {[
                                { key: 'WALLET', title: 'Wallet', note: 'Instant credit to your wallet' },
                                { key: 'ACCOUNT', title: 'Bank / Original payment method', note: refundChoice.preview.codRefund > 0
                                    ? `₹${refundChoice.preview.onlineRefund.toLocaleString('en-IN')} in 5-7 working days · Cash (COD) part ₹${refundChoice.preview.codRefund.toLocaleString('en-IN')} goes to wallet`
                                    : '5-7 working days' },
                            ].map(opt => (
                                <label key={opt.key} className={`flex items-start gap-3 rounded-xl border p-3 cursor-pointer ${refundChoice.method === opt.key ? 'border-blue-500 bg-blue-50' : 'border-slate-200'}`}>
                                    <input
                                        type="radio"
                                        name="refundMethod"
                                        className="mt-1"
                                        checked={refundChoice.method === opt.key}
                                        onChange={() => setRefundChoice(prev => ({ ...prev, method: opt.key }))}
                                    />
                                    <span>
                                        <span className="block font-semibold text-slate-800">{opt.title}</span>
                                        <span className="block text-[11px] text-slate-500">{opt.note}</span>
                                    </span>
                                </label>
                            ))}
                            <div className="flex gap-2 pt-1">
                                <button onClick={() => setRefundChoice(null)} className="flex-1 py-2.5 rounded-xl border border-slate-200 font-semibold text-slate-600 hover:bg-slate-50">Keep Booking</button>
                                <button
                                    onClick={async () => {
                                        const { id, method } = refundChoice;
                                        setRefundChoice(null);
                                        await performCancelEvent(id, method);
                                    }}
                                    className="flex-1 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold"
                                >
                                    Cancel Booking
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {ticketModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
                    <div className="bg-white rounded-2xl w-full max-w-sm overflow-hidden shadow-2xl">
                        <div className="flex justify-between items-center p-4 border-b border-slate-100">
                            <h3 className="font-bold text-slate-800 flex items-center gap-2"><AlertCircle size={18} className="text-blue-500"/> Get Help</h3>
                            <button onClick={() => setTicketModalOpen(false)} className="p-1 hover:bg-slate-100 rounded-full"><X size={20} className="text-slate-500" /></button>
                        </div>
                        <div className="p-4 space-y-4">
                            <div>
                                <label className="block text-xs font-semibold text-slate-600 mb-1">Subject</label>
                                <input 
                                    type="text" 
                                    value={ticketFormData.subject} 
                                    onChange={(e) => setTicketFormData({...ticketFormData, subject: e.target.value})} 
                                    placeholder="e.g. Need to change date"
                                    className="w-full text-sm p-2.5 border rounded-xl" 
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-semibold text-slate-600 mb-1">Category</label>
                                <select 
                                    value={ticketFormData.category} 
                                    onChange={(e) => setTicketFormData({...ticketFormData, category: e.target.value})} 
                                    className="w-full text-sm p-2.5 border rounded-xl bg-white"
                                >
                                    <option value="booking">Booking Issue</option>
                                    <option value="payment">Payment Issue</option>
                                    <option value="seller">Seller Issue</option>
                                    <option value="other">Other</option>
                                </select>
                            </div>
                            <div>
                                <label className="block text-xs font-semibold text-slate-600 mb-1">Description</label>
                                <textarea 
                                    value={ticketFormData.description} 
                                    onChange={(e) => setTicketFormData({...ticketFormData, description: e.target.value})} 
                                    placeholder="Explain your issue in detail..."
                                    rows={3}
                                    className="w-full text-sm p-2.5 border rounded-xl resize-none" 
                                />
                            </div>
                            <button 
                                onClick={async () => {
                                    if(!ticketFormData.subject || !ticketFormData.description) return toast.error("Please fill all fields");
                                    toast.loading("Submitting ticket...", { id: 'ticket' });
                                    try {
                                        const res = await customerApi.createSupportTicket({ ...ticketFormData, relatedBookingId: selectedAltBookingId });
                                        if(res.data?.success) {
                                            toast.success("Ticket submitted! Our team will contact you soon.", { id: 'ticket' });
                                            setTicketModalOpen(false);
                                            setTicketFormData({ subject: '', category: 'booking', description: '', priority: 'medium' });
                                        } else {
                                            toast.error(res.data?.message || "Failed to submit ticket", { id: 'ticket' });
                                        }
                                    } catch(e) {
                                        toast.error("Failed to submit ticket", { id: 'ticket' });
                                    }
                                }} 
                                className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-sm transition-colors mt-2"
                            >
                                Submit Ticket
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Pay by QR / UPI (Physical payment) */}
            {qrPayBooking && (() => {
                const qrSellers = (qrPayBooking.services || []).map(s => s?.seller).filter(Boolean);
                const qrSeller = qrSellers.find(sel => sel?.paymentQrCode || sel?.paymentUpiId) || qrSellers[0];
                const qrAmount = Math.round((Number(qrPayBooking.totalAmount) || 0) * getEventAdvancePercentage(qrPayBooking) / 100);
                return (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm" onClick={() => !qrSubmitting && setQrPayBooking(null)}>
                        <div className="bg-white rounded-2xl w-full max-w-sm overflow-hidden shadow-2xl" onClick={(e) => e.stopPropagation()}>
                            <div className="flex justify-between items-center px-5 py-4 border-b border-slate-100">
                                <h3 className="font-bold text-slate-800">Pay by QR / UPI</h3>
                                <button onClick={() => setQrPayBooking(null)} className="text-slate-400 hover:text-slate-600 text-xl leading-none" aria-label="Close">×</button>
                            </div>
                            <div className="p-5 space-y-3 text-center">
                                <p className="text-sm font-bold text-slate-700">Pay <span className="text-purple-700">₹{qrAmount.toLocaleString('en-IN')}</span> to {qrSeller?.shopName || qrSeller?.name || 'the seller'}</p>
                                {qrSeller?.paymentQrCode ? (
                                    <img src={qrSeller.paymentQrCode} alt="Seller Payment QR" className="mx-auto h-48 w-48 object-contain rounded-xl border border-slate-100 bg-white p-2 shadow-sm" />
                                ) : !qrSeller?.paymentUpiId ? (
                                    <p className="text-xs text-slate-500">Seller has not added a QR image. Please pay the seller directly (UPI / at the shop).</p>
                                ) : null}
                                {/* "Pay with UPI App": opens PhonePe / GPay / Paytm with the amount filled (mobile) */}
                                {qrSeller?.paymentUpiId && (
                                    <div className="space-y-1.5">
                                        <a
                                            href={`upi://pay?pa=${encodeURIComponent(qrSeller.paymentUpiId)}&pn=${encodeURIComponent(qrSeller.shopName || qrSeller.name || 'Seller')}&am=${Number(qrAmount || 0).toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Booking ${qrPayBooking.bookingId || ''}`.trim())}`}
                                            className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
                                        >
                                            Pay ₹{qrAmount.toLocaleString('en-IN')} with UPI App
                                        </a>
                                        <p className="text-[10px] text-slate-500">Opens PhonePe / GPay / Paytm on your phone. UPI ID: <b>{qrSeller.paymentUpiId}</b></p>
                                        <p className="text-[10px] text-amber-700">If your UPI app declines the payment, scan the QR code above or enter this UPI ID manually in your UPI app.</p>
                                    </div>
                                )}
                                <div className="text-left space-y-1.5">
                                    <label className="block text-xs font-black uppercase text-slate-500">UTR / Transaction ID *</label>
                                    <input
                                        type="text"
                                        value={qrUtr}
                                        onChange={(e) => setQrUtr(e.target.value)}
                                        placeholder="e.g. 412345678901"
                                        className="w-full px-4 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-purple-600 text-slate-700 bg-white"
                                    />
                                    <p className="text-[10px] text-slate-500">After paying, enter the UTR from your UPI app. The seller will verify it and confirm your booking.</p>
                                </div>
                                <button
                                    disabled={qrSubmitting}
                                    onClick={handleQrPayment}
                                    className="w-full py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-bold disabled:opacity-50"
                                >
                                    {qrSubmitting ? 'Submitting...' : 'I have paid - Submit'}
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Rate & Review Seller (completed event booking) - uses existing review states + handleSubmitReview */}
            {reviewModalOpen && selectedReviewBooking && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-sm">
                    <form onSubmit={handleSubmitReview} className="bg-white rounded-2xl w-full max-w-sm overflow-hidden shadow-2xl">
                        <div className="flex justify-between items-center p-4 border-b border-slate-100">
                            <h3 className="font-bold text-slate-800 flex items-center gap-2"><Star size={18} className="fill-amber-400 text-amber-500" /> Rate & Review Seller</h3>
                            <button type="button" onClick={() => { setReviewModalOpen(false); setSelectedReviewBooking(null); }} className="p-1 hover:bg-slate-100 rounded-full"><X size={20} className="text-slate-500" /></button>
                        </div>
                        <div className="p-4 space-y-4">
                            <div className="flex items-center justify-center gap-2" onMouseLeave={() => setReviewHoverRating(0)}>
                                {[1, 2, 3, 4, 5].map((n) => (
                                    <button
                                        key={n}
                                        type="button"
                                        onClick={() => setReviewRating(n)}
                                        onMouseEnter={() => setReviewHoverRating(n)}
                                        className="p-0.5"
                                        aria-label={`${n} star`}
                                    >
                                        <Star size={30} className={(reviewHoverRating || reviewRating) >= n ? 'fill-amber-400 text-amber-500' : 'text-slate-300'} />
                                    </button>
                                ))}
                            </div>
                            <p className="text-center text-xs font-semibold text-slate-500">{reviewRating}/5 Stars</p>
                            <div>
                                <label className="block text-xs font-semibold text-slate-600 mb-1">Review</label>
                                <textarea
                                    value={reviewText}
                                    onChange={(e) => setReviewText(e.target.value)}
                                    placeholder="Share your experience..."
                                    rows={3}
                                    className="w-full text-sm p-2.5 border rounded-xl resize-none"
                                />
                            </div>
                            <button
                                type="submit"
                                disabled={isSubmittingReview}
                                className="w-full py-3 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-600 hover:to-amber-700 disabled:opacity-60 text-white font-bold rounded-xl shadow-sm transition-colors"
                            >
                                {isSubmittingReview ? 'Submitting...' : 'Submit Review'}
                            </button>
                        </div>
                    </form>
                </div>
            )}
        </div>
    );
};

export default OrdersPage;
