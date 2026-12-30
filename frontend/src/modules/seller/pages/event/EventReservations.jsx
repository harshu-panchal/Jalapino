import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { sellerEventApi } from '../../services/sellerEventApi';
import CircularProgress from '@mui/material/CircularProgress';
import { motion, AnimatePresence } from 'framer-motion';
import Dialog from '@mui/material/Dialog';
import { HiOutlineCheck, HiOutlineXMark, HiOutlineCalendarDays, HiOutlineUserGroup, HiOutlineMapPin, HiOutlineClock, HiOutlineCamera, HiOutlineVideoCamera, HiChevronLeft, HiChevronRight } from 'react-icons/hi2';
import axiosInstance from '@core/api/axios';
import { useAuth } from '@core/context/AuthContext';
import { getColorName } from '@/shared/utils/colorName';
import { downloadEventBill } from '@/shared/utils/eventBillPdf';
import { openBookingForUpdate } from '../../../customer/pages/events/OfflineQuotationList';

// One date / time format on this screen: "20 Nov 2026" and "10:30 AM".
const formatResDate = (value) => {
    if (!value) return '';
    const text = String(value);
    const d = /^\d{4}-\d{2}-\d{2}/.test(text) ? new Date(`${text.slice(0, 10)}T00:00:00`) : new Date(value);
    return Number.isNaN(d.getTime()) ? text : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};
// "10:30" / "23:11" / "6:00 pm - 10:30 PM" -> "10:30 AM" / "11:11 PM" / "06:00 PM - 10:30 PM"
const formatResTime = (value) => {
    if (!value) return '';
    return String(value).split('-').map((part) => {
        const m = part.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
        if (!m) return part.trim();
        let h = Number(m[1]);
        const min = m[2];
        let period = m[3] ? m[3].toUpperCase() : (h >= 12 ? 'PM' : 'AM');
        if (!m[3]) h = h % 12 || 12;
        return `${String(h).padStart(2, '0')}:${min} ${period}`;
    }).join(' - ');
};

// Customer's "Your Event Details" as [label, value] rows, ONLY for filled fields
// (same rows the customer sees in Plan Summary / Checkout / My Orders).
const getEventDetailRows = (info = {}) => {
    const type = String(info?.bookingType || '').toLowerCase();
    const fmtDate = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || ''))
        ? formatResDate(v)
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

// Amount shown next to TOTAL, by payment mode:
// - Online: advance amount (as before)
// - COD: full cash the seller collects (minus any online part already paid);
//   after "Save COD Paid" it shows as collected. No "advance" for COD.
const getSecondAmount = (res) => {
    const total = Number(res?.amount || res?.totalAmount || 0);
    const mode = String(res?.paymentMode || 'COD').toUpperCase();
    const pct = Number(res?.advancePaymentPercentage && res.advancePaymentPercentage > 0 ? res.advancePaymentPercentage : 30);
    const advance = (res?.advancePaymentAmount !== undefined && res?.advancePaymentAmount !== null && Number(res.advancePaymentAmount) > 0)
        ? Number(res.advancePaymentAmount)
        : Math.round((total * pct) / 100);
    if (mode === 'COD') {
        const codCollected = Number(res?.codAmountCollected) || 0;
        const isCollected = String(res?.paymentStatus || '').toUpperCase() === 'PAID';
        if (isCollected) {
            // Offline booking: the money can be Cash + Physical Payment + Online, so the whole amount received is shown.
            if (res?.bookingSource === 'OFFLINE') return { label: 'Total Paid', value: getPaidBreakdown(res).paid, isCod: true };
            const onlinePaid = Math.max(0, (Number(res?.amountPaid) || 0) - codCollected);
            const cash = codCollected > 0 ? codCollected : Math.max(0, total - onlinePaid);
            return { label: 'COD Collected (Cash)', value: cash, isCod: true };
        }
        // Advance already paid online, only the remaining balance is in cash.
        if ((Number(res?.amountPaid) || 0) > codCollected) {
            return { label: 'Advance Paid · Online', value: (Number(res?.amountPaid) || 0) - codCollected, isCod: false };
        }
        // Not fully paid yet: advance to take in cash (same advance as online).
        return { label: `Advance Amount (${pct}%) · Cash`, value: advance, isCod: true };
    }
    return { label: `Advance Amount (${pct}%)`, value: advance, isCod: false };
};

// How much has actually been paid, split into online and COD (cash).
const getPaidBreakdown = (res) => {
    const total = Number(res?.amount || res?.totalAmount || 0);
    const mode = String(res?.paymentMode || 'COD').toUpperCase();
    const status = String(res?.paymentStatus || 'PENDING').toUpperCase();
    let cod = Number(res?.codAmountCollected) || 0;
    let online = Math.max(0, (Number(res?.amountPaid) || 0) - cod);
    // Older bookings (before paid amounts were recorded): work it out from the status.
    if (cod === 0 && online === 0) {
        if (status === 'PAID') {
            if (mode === 'COD') cod = total; else online = total;
        } else if (status === 'ADVANCE_PAID') {
            online = Number(res?.advancePaymentAmount) || 0;
        }
    }
    // Just marked "COD Paid" on this screen: the rest was collected in cash.
    if (mode === 'COD' && status === 'PAID' && cod === 0 && online < total) cod = total - online;
    const paid = Math.min(total, cod + online);
    return { online, cod, paid, balance: Math.max(0, total - paid), isCod: mode === 'COD' };
};

// When the booked event ends, in India time (same rule as the backend):
// slot "10:30 AM - 4:00 PM" -> 4:00 PM, single (start) time or no time -> end of
// that day (23:59), slot past midnight -> next day, multiple dates -> the latest one.
const getEventEndIST = (res) => {
    const toMinutes = (value) => {
        const m = String(value || '').trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
        if (!m) return null;
        let h = Number(m[1]);
        const min = Number(m[2] || 0);
        const p = m[3]?.toUpperCase();
        if (p) { if (h === 12) h = p === 'AM' ? 0 : 12; else if (p === 'PM') h += 12; }
        return h * 60 + min;
    };
    const toDateStr = (value) => {
        if (!value) return '';
        const text = String(value);
        if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
    };
    const endOf = (dateValue, time) => {
        const dateStr = toDateStr(dateValue);
        if (!dateStr) return null;
        const parts = String(time || '').split('-').map(p => p.trim()).filter(Boolean);
        const startMin = parts.length ? toMinutes(parts[0]) : null;
        let endMin = parts.length > 1 ? toMinutes(parts[parts.length - 1]) : null;
        if (endMin === null) endMin = 23 * 60 + 59;
        const end = new Date(`${dateStr}T${String(Math.floor(endMin / 60)).padStart(2, '0')}:${String(endMin % 60).padStart(2, '0')}:00+05:30`);
        if (Number.isNaN(end.getTime())) return null;
        if (parts.length > 1 && startMin !== null && endMin < startMin) end.setTime(end.getTime() + 24 * 60 * 60 * 1000);
        return end;
    };
    const ends = [
        endOf(res?.eventDate, res?.eventTime),
        ...((res?.multipleEvents || []).map(e => endOf(e?.date || res?.eventDate, e?.time || res?.eventTime))),
    ].filter(Boolean);
    return ends.length ? new Date(Math.max(...ends.map(d => d.getTime()))) : null;
};

// When the booked slot starts, in India time (same rule as the backend):
// slot "10:30 AM - 4:00 PM" -> 10:30 AM, single time -> that time, no time -> 00:00,
// multiple dates -> the latest date's start.
const getEventStartIST = (res) => {
    const toMinutes = (value) => {
        const m = String(value || '').trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
        if (!m) return null;
        let h = Number(m[1]);
        const min = Number(m[2] || 0);
        const p = m[3]?.toUpperCase();
        if (p) { if (h === 12) h = p === 'AM' ? 0 : 12; else if (p === 'PM') h += 12; }
        return h * 60 + min;
    };
    const toDateStr = (value) => {
        if (!value) return '';
        const text = String(value);
        if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
    };
    const startOf = (dateValue, time) => {
        const dateStr = toDateStr(dateValue);
        if (!dateStr) return null;
        const parts = String(time || '').split('-').map(p => p.trim()).filter(Boolean);
        let startMin = parts.length ? toMinutes(parts[0]) : null;
        if (startMin === null) startMin = 0;
        const start = new Date(`${dateStr}T${String(Math.floor(startMin / 60)).padStart(2, '0')}:${String(startMin % 60).padStart(2, '0')}:00+05:30`);
        return Number.isNaN(start.getTime()) ? null : start;
    };
    const starts = [
        startOf(res?.eventDate, res?.eventTime),
        ...((res?.multipleEvents || []).map(e => startOf(e?.date || res?.eventDate, e?.time || res?.eventTime))),
    ].filter(Boolean);
    return starts.length ? new Date(Math.max(...starts.map(d => d.getTime()))) : null;
};

const EventReservations = () => {
    const { user: sellerUser } = useAuth();
    const navigate = useNavigate();
    const [reservations, setReservations] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [selectedRes, setSelectedRes] = useState(null);
    const [modalOpen, setModalOpen] = useState(false);
    // While the detail popup is open, the page behind must not scroll (wheel, touch or keyboard).
    useEffect(() => {
        if (!modalOpen) return;
        const root = document.documentElement;
        const prev = root.style.overflow;
        root.style.overflow = 'hidden';
        return () => { root.style.overflow = prev; };
    }, [modalOpen]);
    const [actionLoading, setActionLoading] = useState(false);
    const [loadingResId, setLoadingResId] = useState(null);
    const [filter, setFilter] = useState('all');
    const [filterDate, setFilterDate] = useState(''); // Calendar button: only bookings of this date (YYYY-MM-DD)
    const [calMonth, setCalMonth] = useState(null); // Calendar popup (Event Calendar design): month shown; null = closed
    const bookingsListRef = useRef(null); // Calendar date click -> scroll down to that date's bookings (web + mobile)
    const [searchParams] = useSearchParams();

    // Restore modal state from URL or session storage on initial load
    useEffect(() => {
        if (reservations.length > 0) {
            const urlResId = searchParams.get('id');
            const savedResId = urlResId || sessionStorage.getItem('openReservationId');
            if (savedResId) {
                const res = reservations.find(r => String(r._id) === String(savedResId));
                if (res && !modalOpen) {
                    setSelectedRes(res);
                    setModalOpen(true);
                    sessionStorage.setItem('openReservationId', res._id);
                }
            }
        }
    }, [reservations, searchParams]);

    // Live Kitchen State
    const [liveStreamUrl, setLiveStreamUrl] = useState('');
    const [livePhotoDescription, setLivePhotoDescription] = useState('');
    const [livePhoto, setLivePhoto] = useState(null);
    const [isLiveKitchenLoading, setIsLiveKitchenLoading] = useState(false);

    // Helper to fix localhost port mismatches for uploaded images
    const getResolvedImageUrl = (url) => {
        if (!url) return '';
        if (typeof url === 'string') {
            const baseUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
            const origin = baseUrl.replace(/\/api\/?$/, '');
            
            if (url.includes('localhost:7000')) {
                return url.replace('http://localhost:7000', origin);
            }
            if (url.startsWith('/images/')) {
                return `${origin}${url}`;
            }
        }
        return url;
    };

    useEffect(() => {
        fetchReservations();
    }, []);

    const fetchReservations = async () => {
        try {
            const data = await sellerEventApi.getReservations();
            setReservations(data);
        } catch (error) {
            console.error("Failed to fetch reservations", error);
        } finally {
            setIsLoading(false);
        }
    };

    const handleStatusUpdate = async (id, status) => {
        setActionLoading(true);
        try {
            await sellerEventApi.updateReservationStatus(id, status);
            // Update local state
            setReservations(prev => prev.map(r => r._id === id ? { ...r, status } : r));
            if (selectedRes?._id === id) {
                setSelectedRes({ ...selectedRes, status });
            }
        } catch (error) {
            alert(error?.response?.data?.message || 'Failed to update status');
        } finally {
            setActionLoading(false);
        }
    };

    const handleStreamSubmit = async () => {
        if (!liveStreamUrl) return;
        setIsLiveKitchenLoading(true);
        try {
            await axiosInstance.post('/kitchen/stream', { orderId: selectedRes._id, streamUrl: liveStreamUrl });
            alert('Live stream URL updated successfully!');
            setLiveStreamUrl('');
        } catch (error) {
            alert('Failed to update stream URL');
        } finally {
            setIsLiveKitchenLoading(false);
        }
    };

    const handlePhotoSubmit = async () => {
        if (!livePhoto) return;
        setIsLiveKitchenLoading(true);
        try {
            // First, upload the image to the generic media endpoint
            const formData = new FormData();
            formData.append('file', livePhoto);
            
            const uploadRes = await axiosInstance.post('/media/upload', formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });
            
            const imageUrl = uploadRes.data?.url || uploadRes.data?.data?.url || uploadRes.data?.result?.url || uploadRes.data;

            if (typeof imageUrl !== 'string') {
                throw new Error("Invalid image URL received from upload endpoint");
            }

            // Save to Live Kitchen
            await axiosInstance.post('/kitchen/photo', { 
                orderId: selectedRes._id, 
                imageUrl: imageUrl, 
                description: livePhotoDescription 
            });

            alert('Photo uploaded successfully to Live Kitchen!');
            setLivePhoto(null);
            setLivePhotoDescription('');
        } catch (error) {
            console.error("Live Kitchen Upload Error:", error);
            alert('Failed to upload photo update. Please ensure the media endpoint is running.');
        } finally {
            setIsLiveKitchenLoading(false);
        }
    };

    // Physical / QR payment not found in the seller's bank / UPI -> customer must pay again.
    const handleRejectQr = async (id) => {
        if (!window.confirm('QR payment not received? The customer will be asked to pay again.')) return;
        setLoadingResId(id);
        try {
            await sellerEventApi.rejectPhysicalPayment(id);
            await fetchReservations();
            setModalOpen(false);
        } catch (error) {
            alert(error?.response?.data?.message || 'Failed to update payment');
        } finally {
            setLoadingResId(null);
        }
    };
    // Online booking: ask the customer to pay an amount now ("Custom" or the full "Balance Amount"); paid online from My Orders.
    const [balReq, setBalReq] = useState({ id: null, mode: 'balance', amount: '' });
    const [balReqLoading, setBalReqLoading] = useState(false);
    const handleSendBalanceRequest = async (res, amount) => {
        if (balReqLoading) return;
        setBalReqLoading(true);
        try {
            const data = await sellerEventApi.requestBalancePayment(res._id, amount);
            const balanceRequest = data?.result?.balanceRequest || { amount, requestedAt: new Date().toISOString() };
            setReservations(prev => prev.map(r => r._id === res._id ? { ...r, balanceRequest } : r));
            setSelectedRes(prev => prev?._id === res._id ? { ...prev, balanceRequest } : prev);
            setBalReq({ id: null, mode: 'balance', amount: '' });
            alert(`Payment request of ₹${Number(amount).toLocaleString('en-IN')} sent to the customer.`);
        } catch (error) {
            alert(error?.response?.data?.message || 'Failed to send the payment request');
        } finally {
            setBalReqLoading(false);
        }
    };
    // Payment request paid in Cash / QR by the customer: received -> only that amount is saved; QR not received -> request open again.
    const handleRequestReceived = async (res, received) => {
        if (balReqLoading) return;
        if (!received && !window.confirm('QR payment not received? The customer will be asked to pay again.')) return;
        setBalReqLoading(true);
        try {
            const data = received ? await sellerEventApi.confirmCODPayment(res._id, undefined, undefined, true) : await sellerEventApi.rejectPhysicalPayment(res._id, true);
            const b = data?.result || {};
            const patch = { balanceRequest: b.balanceRequest && Number(b.balanceRequest.amount) > 0 ? b.balanceRequest : null, ...(received ? { amountPaid: b.amountPaid, paymentStatus: b.paymentStatus, codAmountCollected: b.codAmountCollected } : {}) };
            setReservations(prev => prev.map(r => r._id === res._id ? { ...r, ...patch } : r));
            setSelectedRes(prev => prev?._id === res._id ? { ...prev, ...patch } : prev);
            if (received) fetchReservations();
            alert(data?.message || 'Updated');
        } catch (error) {
            alert(error?.response?.data?.message || 'Failed to update payment');
        } finally {
            setBalReqLoading(false);
        }
    };
    // QR verified: amount = advance if the booking has an advance, else the full amount.
    const qrPart = (r) => {
        const total = Number(r?.amount || r?.totalAmount || 0);
        const adv = getSecondAmount(r).value;
        return adv > 0 && adv < total ? 'advance' : undefined;
    };

    // Offline booking only: "Update Bill" opens this booking on the offline event checkout, until it is marked as completed.
    const canUpdateBill = (r) => r?.bookingSource === 'OFFLINE' && r.status === 'confirmed' && !['CANCELLED', 'COMPLETED'].includes(r.overallStatus);
    const [updateLoading, setUpdateLoading] = useState(false);
    const handleUpdateBill = async () => {
        if (updateLoading) return;
        setUpdateLoading(true);
        try {
            const checkout = await openBookingForUpdate(selectedRes._id, sellerUser);
            navigate('/seller/offline-booking/checkout', { state: checkout });
        } catch (error) {
            alert(error?.response?.data?.message || error.message || 'Could not open the booking');
            setUpdateLoading(false);
        }
    };
    // Online booking: "Update Bill" opens the Plan My Event View Details page with this booking inside the seller panel (same rules as the customer's Orders "Edit").
    const canUpdateOnline = (r) => r?.bookingSource !== 'OFFLINE' && ['PENDING', 'PAYMENT_PENDING', 'CONFIRMED'].includes(r?.overallStatus);
    const handleUpdateOnline = async () => {
        if (updateLoading) return;
        setUpdateLoading(true);
        try {
            const r = selectedRes;
            const sellerId = String(sellerUser?._id || sellerUser?.id || '');
            const [types, sellersRes] = await Promise.all([
                axiosInstance.get('/event-config/types').then(x => x.data?.results || x.data?.data || x.data || []).catch(() => []),
                axiosInstance.get('/events/sellers/search', { params: { q: sellerUser?.shopName || sellerUser?.name || '' } }).catch(() => null),
            ]);
            const seller = (Array.isArray(sellersRes?.data?.result) ? sellersRes.data.result : []).find(s => String(s._id) === sellerId);
            if (!seller) throw new Error('Your shop is not available in Plan My Event right now.');
            const type = (Array.isArray(types) ? types : []).find(t => t.name === r.eventType);
            const bookedDate = r.eventDate ? new Date(r.eventDate).toISOString().slice(0, 10) : '';
            const multipleEvents = (r.multipleEvents || []).map(({ id, typeId, typeName, date, time, remarks }) => ({ id, typeId, typeName, date, time, remarks }));
            // Same rule as the customer "Edit": only before the seller's advance booking notice (buffer) of the booked date/time starts.
            if (seller.advanceBookingBufferEnabled && bookedDate) {
                const toMin = (value) => {
                    const match = String(value || '').trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
                    if (!match) return null;
                    let hours = Number(match[1]);
                    const period = match[3]?.toUpperCase();
                    if (period === 'PM' && hours !== 12) hours += 12;
                    if (period === 'AM' && hours === 12) hours = 0;
                    return hours * 60 + Number(match[2] || 0);
                };
                const parts = String(r.eventTime || '').split('-').map(p => p.trim()).filter(Boolean);
                const openMin = toMin(seller.shopOpeningTime);
                const closeMin = toMin(seller.shopClosingTime);
                const shopTiming = seller.shopTimingsEnabled && openMin !== null && closeMin !== null && openMin < closeMin;
                let checkMin = shopTiming ? (parts.length > 0 ? toMin(parts[parts.length - 1]) : closeMin) : (parts.length > 0 ? toMin(parts[0]) : null);
                if (checkMin === null) checkMin = 23 * 60 + 59;
                const checkAt = new Date(`${bookedDate}T00:00:00`);
                checkAt.setHours(Math.floor(checkMin / 60), checkMin % 60, 0, 0);
                const buffer = Number(seller.advanceBookingBuffer) || 0;
                const bufferHours = buffer <= 0 ? 0 : seller.advanceBookingBufferUnit === 'hours' ? buffer : (buffer * 24) + Math.max(0, Number.parseFloat(String(seller.advanceBookingBufferTime ?? 0)) || 0);
                if (checkAt.getTime() < Date.now() + bufferHours * 60 * 60 * 1000) {
                    throw new Error("This booking can't be edited now. The seller's advance booking notice time has started.");
                }
            }
            // Advance (any payment) received: Booking Date & Time Slot can't be changed.
            const dateTimeLocked = (Number(r.amountPaid) || 0) > 0 || ['ADVANCE_PAID', 'PAID', 'REFUNDED'].includes(r.paymentStatus);
            sessionStorage.setItem(`jalapino_online_booking_edit_products_${r._id}`, JSON.stringify((r.selectedProducts || [])
                .filter(line => line?.productId)
                .map(line => ({
                    productId: String(line.productId?._id || line.productId),
                    quantity: Number(line.quantity) || 1,
                    selectedColors: line.selectedColors || [],
                    ...(line.selectedVariant ? { selectedVariant: line.selectedVariant } : {}),
                    selectedAddOns: (line.selectedAddOns || []).map(({ name, price, isFixed }) => ({ name, price, ...(isFixed ? { isFixed } : {}) })),
                }))));
            const eventInfo = r.eventInfo || {};
            navigate('/seller/reservations/update-bill', {
                state: {
                    openSeller: seller,
                    onlineBookingEdit: { _id: r._id, bookingId: r.bookingId, sellerId, amountPaid: Number(r.amountPaid) || 0, dateTimeLocked, bySeller: true },
                    onlineEditView: {
                        selectedType: type ? (type.value || type._id) : (r.eventType || ''),
                        filterDate: multipleEvents.length > 0 ? '' : bookedDate,
                        filterEndDate: '',
                        filterTime: multipleEvents.length > 0 ? '' : (r.eventTime || ''),
                        filterMultipleDates: multipleEvents,
                        filterRemarks: r.remarks || '',
                        eventInfo,
                    },
                },
            });
        } catch (error) {
            alert(error?.message || 'Could not open the booking');
            setUpdateLoading(false);
        }
    };
    // Offline booking: "Mark as Completed" is confirmed with the code 1234.
    const [completeId, setCompleteId] = useState(null);
    const [completeCode, setCompleteCode] = useState('');

    // Offline booking: bill PDF with the latest payment and quantities from the DB.
    const [billLoadingId, setBillLoadingId] = useState(null);
    const handleDownloadBill = async (id) => {
        if (billLoadingId) return;
        setBillLoadingId(id);
        try {
            const booking = await sellerEventApi.getOfflineBill(id);
            if (!booking?._id) throw new Error('Booking not found');
            await downloadEventBill(booking, { sellerCopy: true });
        } catch (error) {
            alert(error?.response?.data?.message || 'Failed to download the bill');
        } finally {
            setBillLoadingId(null);
        }
    };

    const handleConfirmCOD = async (id, part, mode) => {
        setLoadingResId(id);
        try {
            const response = await sellerEventApi.confirmCODPayment(id, part, mode);
            const saved = response?.result || response?.data || {};
            const patch = {
                paymentStatus: saved.paymentStatus || (part === 'advance' ? 'ADVANCE_PAID' : 'PAID'),
                status: 'confirmed',
                ...(saved.amountPaid !== undefined ? { amountPaid: saved.amountPaid } : {}),
                ...(saved.codAmountCollected !== undefined ? { codAmountCollected: saved.codAmountCollected } : {}),
                ...(saved.overallStatus ? { overallStatus: saved.overallStatus } : {}),
                ...(saved.offlineUpi !== undefined ? { offlineUpi: saved.offlineUpi, paymentMode: saved.paymentMode } : {}),
            };
            // Completed booking stays COMPLETED after saving COD paid.
            setReservations(prev => prev.map(r => r._id === id ? { ...r, ...patch, status: r.status === 'completed' ? 'completed' : patch.status } : r));
            if (selectedRes?._id === id) {
                setSelectedRes(prev => ({ ...prev, ...patch, status: prev?.status === 'completed' ? 'completed' : patch.status }));
            }
        } catch (error) {
            console.error('Failed to confirm COD payment:', error);
            alert((mode && error?.response?.data?.message) || 'Failed to confirm COD payment');
        } finally {
            setLoadingResId(null);
        }
    };

    if (isLoading) {
        return (
            <div className="flex items-center justify-center h-[70vh]">
                <CircularProgress sx={{ color: '#ef4444' }} />
            </div>
        );
    }

    const formatCreatedDateTime = (dateStr) => {
        if (!dateStr) return '';
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return '';
        const datePart = formatResDate(d);
        const timePart = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
        return `${datePart} · ${timePart}`;
    };

    const getDisplayStatus = (res) => {
        if (!res) return { label: 'REQUESTED', color: 'bg-amber-100 text-amber-700 border-amber-200' };
        if (res.status === 'rejected') {
            return { label: 'REJECTED', color: 'bg-red-100 text-red-700 border-red-200' };
        }
        if (res.status === 'cancelled' || res.overallStatus === 'CANCELLED') {
            return { label: 'CANCELLED', color: 'bg-red-100 text-red-700 border-red-200' };
        }
        // COMPLETED only after the seller pressed "Mark as Completed" (after the event).
        if (res.status === 'completed') {
            return { label: 'COMPLETED', color: 'bg-blue-100 text-blue-700 border-blue-200' };
        }
        // CONFIRMED only after the seller accepted AND the payment is received (online advance /
        // full, or COD cash saved by the seller). COD not received yet -> still REQUESTED.
        const payStatus = String(res.paymentStatus || '').toUpperCase();
        const customerPaid = Number(res.amountPaid) > 0
            || payStatus === 'ADVANCE_PAID' || payStatus === 'PAID';
        if (res.status === 'confirmed' && customerPaid) {
            return { label: 'CONFIRMED', color: 'bg-green-100 text-green-700 border-green-200' };
        }
        return { label: 'REQUESTED', color: 'bg-amber-100 text-amber-700 border-amber-200' };
    };

    // Balance save buttons. Offline booking: Cash, and Physical Payment when the admin turned 'Physical Payment (Offline)' ON.
    // Online booking: one "Save COD Paid" button.
    const getBalanceButtons = (res) => (res.bookingSource !== 'OFFLINE' ? [['Save COD Paid', undefined]]
        : sellerUser?.physicalPaymentOfflineEnabled ? [['Save Cash Paid', 'CASH'], ['Save Physical Payment UPI', 'PHYSICAL']]
            : [['Save COD Paid', 'CASH']]);

    // Offline booking with no payment yet (Requested): no "COD Pending" badge and no Save buttons (payment is taken on the bill).
    const isOfflineUnpaid = (r) => r?.bookingSource === 'OFFLINE' && getPaidBreakdown(r).paid <= 0;

    const getPaymentBadge = (res) => {
        if (!res) return { label: 'COD Pending', color: 'bg-amber-100 text-amber-800 border-amber-200', isPendingCOD: true };
        const mode = String(res.paymentMode || 'COD').toUpperCase();
        const status = String(res.paymentStatus || 'PENDING').toUpperCase();

        // Offline booking can be paid in more than one mode, so only "Paid" (the amounts mode wise are in the popup).
        if (res.bookingSource === 'OFFLINE' && status === 'PAID') {
            return { label: 'Paid', color: 'bg-emerald-100 text-emerald-800 border-emerald-200', isPendingCOD: false };
        }

        // Physical / QR payment: customer entered a UTR, seller must verify it.
        if (mode === 'PHYSICAL') {
            if (status === 'PAID') {
                return { label: 'QR Paid', color: 'bg-emerald-100 text-emerald-800 border-emerald-200', isPendingCOD: false };
            }
            if (status === 'ADVANCE_PAID') {
                return { label: 'Advance Paid (QR)', color: 'bg-purple-100 text-purple-800 border-purple-200', isPendingCOD: true };
            }
            return { label: 'QR Payment · Verify', color: 'bg-amber-100 text-amber-800 border-amber-200', isPendingCOD: false, isPendingQR: true };
        }

        if (mode === 'COD') {
            if (status === 'PAID') {
                return { label: 'COD Paid', color: 'bg-emerald-100 text-emerald-800 border-emerald-200', isPendingCOD: false };
            }
            if (status === 'ADVANCE_PAID') {
                return { label: 'Advance Paid (COD)', color: 'bg-purple-100 text-purple-800 border-purple-200', isPendingCOD: true };
            }
            return { label: 'COD Pending', color: 'bg-amber-100 text-amber-800 border-amber-200', isPendingCOD: true };
        }

        // Online mode
        if (status === 'PAID') {
            return { label: 'Paid (Online)', color: 'bg-emerald-100 text-emerald-800 border-emerald-200', isPendingCOD: false };
        }
        if (status === 'ADVANCE_PAID') {
            return { label: 'Advance Paid (Online)', color: 'bg-purple-100 text-purple-800 border-purple-200', isPendingCOD: false };
        }
        return { label: 'Payment Pending', color: 'bg-amber-100 text-amber-800 border-amber-200', isPendingCOD: false };
    };

    // Each tab shows exactly the bookings whose badge (shown on the card) matches it.
    // Same day as shown on the card (formatResDate), as YYYY-MM-DD.
    const toDayKey = (value) => {
        if (!value) return '';
        const text = String(value);
        const d = /^\d{4}-\d{2}-\d{2}/.test(text) ? new Date(`${text.slice(0, 10)}T00:00:00`) : new Date(value);
        return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };
    const filteredReservations = reservations.filter(r => {
        if (filterDate && ![r.eventDate, ...(r.multipleEvents || []).map(e => e?.date)].some(v => toDayKey(v) === filterDate)) return false;
        if (filter === 'all') return true;
        const disp = getDisplayStatus(r).label.toLowerCase();
        if (filter === 'pending') return disp === 'requested';
        if (filter === 'confirmed') return disp === 'confirmed';
        // No separate "Cancelled" tab, so cancelled bookings are listed under Rejected.
        if (filter === 'rejected') return disp === 'rejected' || disp === 'cancelled';
        if (filter === 'completed') return disp === 'completed';
        return disp === filter;
    });

    const getStatusColor = (status) => {
        switch(status) {
            case 'pending': return 'bg-amber-100 text-amber-700 border-amber-200';
            case 'confirmed': case 'active': return 'bg-green-100 text-green-700 border-green-200';
            case 'rejected': case 'cancelled': return 'bg-red-100 text-red-700 border-red-200';
            case 'completed': return 'bg-blue-100 text-blue-700 border-blue-200';
            default: return 'bg-slate-100 text-slate-700 border-slate-200';
        }
    };

    return (
        <div className="max-w-7xl mx-auto space-y-6">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-end gap-4">
                <div>
                    <h1 className="text-2xl font-bold text-slate-800">Event Reservations</h1>
                    <p className="text-sm text-slate-500 mt-1">Manage your event bookings and requests.</p>
                </div>
                
                <div className="flex gap-2 bg-white p-1 rounded-xl shadow-sm border border-slate-200 overflow-x-auto w-full sm:w-auto">
                    {/* Calendar: pick a date -> only that date's bookings (with the status tab below) */}
                    <button type="button" onClick={() => { if (calMonth) { setCalMonth(null); return; } const d = filterDate ? new Date(`${filterDate}T00:00:00`) : new Date(); setCalMonth(new Date(d.getFullYear(), d.getMonth(), 1)); }} className={`relative flex shrink-0 cursor-pointer items-center gap-1.5 px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap transition-colors ${filterDate ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100'}`} aria-label="Filter by date">
                        <HiOutlineCalendarDays className="w-4 h-4 shrink-0" />
                        {filterDate ? formatResDate(filterDate) : 'Calendar'}
                    </button>
                    {filterDate && (
                        <button type="button" onClick={() => setFilterDate('')} className="shrink-0 px-2 py-2 rounded-lg text-xs sm:text-sm font-bold text-slate-500 hover:bg-slate-100" aria-label="Clear date">✕</button>
                    )}
                    {[
                        { key: 'all', label: 'All' },
                        { key: 'pending', label: 'Requested' },
                        { key: 'confirmed', label: 'Confirmed' },
                        { key: 'rejected', label: 'Rejected' },
                        { key: 'completed', label: 'Completed' }
                    ].map(f => (
                        <button 
                            key={f.key}
                            onClick={() => setFilter(f.key)}
                            className={`px-3 sm:px-4 py-2 rounded-lg text-xs sm:text-sm font-bold whitespace-nowrap transition-colors ${filter === f.key ? 'bg-slate-800 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
                        >
                            {f.label}
                        </button>
                    ))}
                </div>
            </div>

            {/* Calendar on this page (same design as Event Calendar, without Blocked): click a date -> that date's bookings below it */}
            {calMonth && (() => {
                const y = calMonth.getFullYear(), m = calMonth.getMonth();
                const daysInMonth = new Date(y, m + 1, 0).getDate();
                const firstDayOfMonth = new Date(y, m, 1).getDay();
                const today = new Date(); today.setHours(0, 0, 0, 0);
                const byDay = {};
                reservations.forEach(r => {
                    [...new Set([r.eventDate, ...(r.multipleEvents || []).map(e => e?.date)].map(toDayKey).filter(Boolean))].forEach(k => { (byDay[k] = byDay[k] || []).push(r); });
                });
                const monthNames = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
                const days = [];
                for (let i = 0; i < firstDayOfMonth; i++) days.push(<div key={`blank-${i}`} className="bg-transparent"></div>);
                for (let d = 1; d <= daysInMonth; d++) {
                    const key = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
                    const dayReservations = byDay[key] || [];
                    const isPast = new Date(y, m, d) < today;
                    const isSelected = filterDate === key;
                    days.push(
                        <div
                            key={`day-${d}`}
                            onClick={() => { setFilterDate(key); setTimeout(() => bookingsListRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80); }}
                            className={`min-h-[5.5rem] sm:min-h-[5rem] p-0.5 sm:p-2 border rounded-lg sm:rounded-xl relative cursor-pointer transition-all ${
                                isSelected ? 'bg-blue-50 border-blue-400 ring-1 ring-blue-300' :
                                isPast ? 'bg-slate-50 border-black/40 opacity-50' :
                                dayReservations.length > 0 ? 'bg-green-50 border-black/40 hover:border-black' :
                                'bg-white border-black/40 hover:border-black'
                            }`}
                        >
                            <div className="flex flex-col h-full">
                                <div className="flex justify-between items-start">
                                    <span className={`font-bold text-xs sm:text-sm leading-none ${isPast ? 'text-slate-400' : dayReservations.length > 0 ? 'text-green-700' : 'text-slate-700'}`}>{d}</span>
                                    {/* Booking count (mobile + desktop) */}
                                    {dayReservations.length > 0 && (
                                        <span className="text-[8px] sm:text-[9px] bg-green-200 text-green-800 px-1 sm:px-1.5 py-0.5 rounded-full font-bold leading-none sm:leading-normal">{dayReservations.length}</span>
                                    )}
                                </div>
                                {/* Booking pills (mobile: time and event type on two lines) */}
                                <div className="flex mt-1 flex-col gap-0.5">
                                    {dayReservations.slice(0, 2).map(res => {
                                        const time = res.eventTime && !(res.bookingSource === 'OFFLINE' && res.eventType === 'Offline Booking') ? String(res.eventTime).split(' - ')[0] : '';
                                        return (
                                            <div key={res._id} className="text-[8px] sm:text-[9px] bg-green-100 text-green-800 px-0.5 sm:px-1.5 py-0.5 rounded leading-tight font-medium truncate">
                                                {time && <span className="block sm:inline truncate"><span className="hidden sm:inline">🕐 </span>{time}<span className="hidden sm:inline"> · </span></span>}
                                                <span className="block sm:inline truncate">{res.eventType || ''}</span>
                                            </div>
                                        );
                                    })}
                                    {dayReservations.length > 2 && (
                                        <div className="text-[9px] text-green-600 font-bold px-1">+{dayReservations.length - 2}</div>
                                    )}
                                </div>
                            </div>
                        </div>
                    );
                }
                return (
                    <div className="w-full">
                        <div className="w-full bg-white rounded-2xl border border-slate-200 p-2 sm:p-6 shadow-sm">
                            <div className="flex justify-between items-center mb-3 sm:mb-6">
                                <button type="button" onClick={() => setCalMonth(new Date(y, m - 1, 1))} className="p-2 rounded-xl hover:bg-slate-100 transition-colors">
                                    <HiChevronLeft className="w-6 h-6 text-slate-600" />
                                </button>
                                <h2 className="text-lg sm:text-xl font-bold text-slate-800">
                                    {monthNames[m]} {y}
                                </h2>
                                <div className="flex items-center">
                                    <button type="button" onClick={() => setCalMonth(new Date(y, m + 1, 1))} className="p-2 rounded-xl hover:bg-slate-100 transition-colors">
                                        <HiChevronRight className="w-6 h-6 text-slate-600" />
                                    </button>
                                    <button type="button" onClick={() => setCalMonth(null)} className="p-2 rounded-xl hover:bg-slate-100 transition-colors" aria-label="Close calendar">
                                        <HiOutlineXMark className="w-6 h-6 text-slate-600" />
                                    </button>
                                </div>
                            </div>

                            <div className="grid grid-cols-7 gap-1 mb-2 text-center font-bold text-slate-400 text-xs tracking-wider uppercase">
                                <div>Sun</div><div>Mon</div><div>Tue</div><div>Wed</div><div>Thu</div><div>Fri</div><div>Sat</div>
                            </div>

                            <div className="grid grid-cols-7 gap-0.5 sm:gap-1">
                                {days}
                            </div>

                            {/* Legend */}
                            <div className="flex gap-4 mt-4 pt-4 border-t border-slate-100">
                                <div className="flex items-center gap-1.5"><div className="w-3 h-3 rounded bg-green-100 border border-green-300"></div><span className="text-[10px] text-slate-500 font-medium">Has Booking</span></div>
                                <div className="flex items-center gap-1.5"><div className="w-3 h-3 rounded bg-blue-50 border border-blue-400 ring-1 ring-blue-300"></div><span className="text-[10px] text-slate-500 font-medium">Selected</span></div>
                            </div>
                        </div>
                    </div>
                );
            })()}

            <div ref={bookingsListRef} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6 scroll-mt-24">
                <AnimatePresence>
                    {filteredReservations.map((res, i) => {
                        const displayStatus = getDisplayStatus(res);
                        const paymentBadge = getPaymentBadge(res);
                        const totalAmt = Number(res.amount || res.totalAmount || 0);

                        return (
                            <motion.div 
                                layout
                                initial={{ opacity: 0, scale: 0.9 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.9 }}
                                key={res._id}
                                onClick={() => { setSelectedRes(res); setModalOpen(true); sessionStorage.setItem('openReservationId', res._id); }}
                                className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 shadow-sm cursor-pointer hover:shadow-md transition-shadow hover:border-red-200 group flex flex-col justify-between"
                            >
                                <div>
                                    <div className="flex justify-center mb-2">
                                        <span className={`text-xs px-4 py-1 rounded-lg font-black uppercase tracking-wider text-white shadow-sm ${res.bookingSource === 'OFFLINE' ? 'bg-green-800' : ''}`} style={res.bookingSource === 'OFFLINE' ? undefined : { background: 'linear-gradient(135deg, #0D0929 0%, #4A1070 50%, #C2185B 100%)' }}>{res.bookingSource === 'OFFLINE' ? 'Offline' : 'Online'}</span>
                                    </div>
                                    {/* Top Row: Date/Time & Status */}
                                    <div className="flex justify-between items-start mb-3 gap-2">
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className={`text-[10px] px-2.5 py-1 rounded-md font-bold uppercase tracking-wider border shrink-0 ${displayStatus.color}`}>
                                                {displayStatus.label}
                                            </span>
                                            <span className="text-[10px] font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                                                #{res.bookingId || String(res._id).slice(-8)}
                                            </span>
                                        </div>
                                        <span className="text-xs text-slate-500 font-semibold whitespace-nowrap">
                                            {formatCreatedDateTime(res.createdAt) || new Date(res.createdAt).toLocaleDateString()}
                                        </span>
                                    </div>

                                    {res.closedReason && (
                                        <p className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-bold text-rose-700">🚫 {res.closedReason}</p>
                                    )}

                                    {/* Customer Details */}
                                    <h3 className="text-lg sm:text-xl font-black text-slate-800 mb-1 group-hover:text-red-600 transition-colors break-words">
                                        {res.customerInfo?.name || "Customer Name"}
                                    </h3>
                                    <p className="text-xs sm:text-sm font-medium text-slate-500 mb-4 break-words">
                                        {res.customerInfo?.phone || "No Phone"} • {res.customerInfo?.email || "No Email"}
                                    </p>

                                    {/* Event Details */}
                                    <div className="space-y-2 mb-4">
                                        {!(res.bookingSource === 'OFFLINE' && res.eventType === 'Offline Booking') && (<>
                                        <div className="flex items-center gap-3 text-xs sm:text-sm text-slate-600">
                                            <HiOutlineCalendarDays className="w-4 h-4 text-slate-400 shrink-0" />
                                            <span className="font-semibold text-slate-700">
                                                {formatResDate(res.eventDate)}
                                            </span>
                                        </div>
                                        <div className="flex items-center gap-3 text-xs sm:text-sm text-slate-600">
                                            <HiOutlineClock className="w-4 h-4 text-slate-400 shrink-0" />
                                            <span className="font-semibold text-slate-700">{formatResTime(res.eventTime) || "Time not specified"}</span>
                                        </div>
                                        </>)}
                                        {/* Guests: only reflect if guestCount is active / > 0 */}
                                        {Boolean(res.guestCount && Number(res.guestCount) > 0) && (
                                            <div className="flex items-center gap-3 text-xs sm:text-sm text-slate-600">
                                                <HiOutlineUserGroup className="w-4 h-4 text-slate-400 shrink-0" />
                                                <span className="font-semibold text-slate-700">
                                                    {res.guestCount} {Number(res.guestCount) === 1 ? 'Guest' : 'Guests'}
                                                </span>
                                            </div>
                                        )}
                                    </div>

                                    {/* Financial Breakdown & Payment Status Box (Matching Client Spec) */}
                                    <div className="bg-slate-50 border border-slate-200/90 rounded-xl p-3 mb-2 text-xs">
                                        <div className="grid grid-cols-2 gap-2 pb-2.5 border-b border-slate-200">
                                            <div>
                                                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                                                    TOTAL Amount
                                                </span>
                                                <span className="text-xs sm:text-sm font-black text-slate-900">
                                                    ₹{totalAmt.toLocaleString('en-IN')}/-
                                                </span>
                                            </div>
                                            <div>
                                                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                                                    {getSecondAmount(res).label}
                                                </span>
                                                <span className={`text-xs sm:text-sm font-black ${getSecondAmount(res).isCod ? 'text-amber-700' : 'text-purple-700'}`}>
                                                    ₹{getSecondAmount(res).value.toLocaleString('en-IN')}/-
                                                </span>
                                            </div>
                                        </div>

                                        <div className="pt-2.5 flex items-center justify-between gap-2 flex-wrap">
                                            {!isOfflineUnpaid(res) && (
                                            <div>
                                                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">
                                                    Payment Status
                                                </span>
                                                <span className={`inline-flex items-center px-2 py-0.5 rounded text-[11px] font-bold border ${paymentBadge.color}`}>
                                                    {paymentBadge.label}
                                                </span>
                                            </div>
                                            )}

                                            {/* Physical / QR payment: verify UTR */}
                                            {paymentBadge.isPendingQR && (
                                                <div className="w-full flex flex-col gap-1.5" onClick={(e) => e.stopPropagation()}>
                                                    <span className="text-[11px] font-semibold text-amber-800">UTR: {res.physicalPaymentRef || '-'}</span>
                                                    <div className="flex gap-1.5 flex-wrap">
                                                        <button onClick={() => handleConfirmCOD(res._id, qrPart(res))} disabled={loadingResId === res._id} className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold disabled:opacity-50">✓ QR Payment Received</button>
                                                        <button onClick={() => handleRejectQr(res._id)} disabled={loadingResId === res._id} className="px-2.5 py-1.5 border border-rose-200 text-rose-700 rounded-lg text-xs font-bold disabled:opacity-50">✗ Not Received</button>
                                                    </div>
                                                </div>
                                            )}

                                            {/* Save Advance Paid (COD) - same as inside the details popup */}
                                            {paymentBadge.isPendingCOD && !isOfflineUnpaid(res) && getPaidBreakdown(res).paid <= 0 && getSecondAmount(res).value > 0 && getSecondAmount(res).value < totalAmt && (
                                                <button
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleConfirmCOD(res._id, 'advance');
                                                    }}
                                                    disabled={loadingResId === res._id}
                                                    className="px-2.5 py-1.5 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-xs font-bold shadow-sm transition-all flex items-center gap-1.5 disabled:opacity-50"
                                                >
                                                    <HiOutlineCheck className="w-3.5 h-3.5" />
                                                    Save Advance Paid (₹{getSecondAmount(res).value.toLocaleString('en-IN')} Cash)
                                                </button>
                                            )}

                                            {/* Save COD Paid - COD only, after "Mark as Completed" */}
                                            {paymentBadge.isPendingCOD && !isOfflineUnpaid(res) && (res.status === 'completed' || !(getSecondAmount(res).value > 0 && getSecondAmount(res).value < totalAmt)) && getBalanceButtons(res).map(([label, mode]) => (
                                                <button
                                                    key={label}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleConfirmCOD(res._id, undefined, mode);
                                                    }}
                                                    disabled={loadingResId === res._id}
                                                    className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold shadow-sm transition-all flex items-center gap-1.5 disabled:opacity-50"
                                                    title="Save COD confirmation"
                                                >
                                                    {loadingResId === res._id ? (
                                                        <CircularProgress size={12} color="inherit" />
                                                    ) : (
                                                        <HiOutlineCheck className="w-3.5 h-3.5" />
                                                    )}
                                                    {label}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                </div>

                                {res.bookingSource === 'OFFLINE' && (
                                    <button
                                        type="button"
                                        onClick={(e) => { e.stopPropagation(); handleDownloadBill(res._id); }}
                                        disabled={billLoadingId === res._id}
                                        className="mt-2 w-full rounded-xl border border-indigo-200 bg-indigo-50 py-2.5 text-sm font-bold text-indigo-700 hover:bg-indigo-100 transition-colors disabled:opacity-60"
                                    >
                                        {billLoadingId === res._id ? 'Downloading...' : 'Download Bill'}
                                    </button>
                                )}

                                {res.status === 'pending' && (
                                    <div className="flex gap-3 mt-3 pt-3 border-t border-slate-100">
                                        <button 
                                            onClick={(e) => { e.stopPropagation(); handleStatusUpdate(res._id, 'confirmed'); }}
                                            disabled={actionLoading}
                                            className="flex-1 bg-green-50 text-green-700 hover:bg-green-100 hover:text-green-800 py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                                        >
                                            <HiOutlineCheck className="w-5 h-5" /> Accept
                                        </button>
                                        <button 
                                            onClick={(e) => { e.stopPropagation(); handleStatusUpdate(res._id, 'rejected'); }}
                                            disabled={actionLoading}
                                            className="flex-1 bg-red-50 text-red-700 hover:bg-red-100 hover:text-red-800 py-2.5 rounded-xl font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-50"
                                        >
                                            <HiOutlineXMark className="w-5 h-5" /> Reject
                                        </button>
                                    </div>
                                )}
                            </motion.div>
                        );
                    })}
                </AnimatePresence>
                
                {filteredReservations.length === 0 && (
                    <div className="col-span-full py-20 text-center">
                        <p className="text-slate-500 font-medium text-lg">No {filter !== 'all' ? filter : ''} reservations found{filterDate ? ` on ${formatResDate(filterDate)}` : ''}.</p>
                    </div>
                )}
            </div>

            {/* Detail Modal */}
            <Dialog
                open={modalOpen}
                onClose={() => {
                    setModalOpen(false);
                    sessionStorage.removeItem('openReservationId');
                }}
                maxWidth="sm"
                fullWidth
                data-lenis-prevent
                PaperProps={{
                    sx: {
                        borderRadius: { xs: 3, sm: 4 },
                        margin: { xs: 2, sm: 4 },
                        maxHeight: { xs: 'calc(100% - 32px)', sm: 'calc(100% - 64px)' },
                        overflowY: 'auto'
                    }
                }}
            >
                {selectedRes && (
                    <div data-lenis-prevent tabIndex={-1} ref={(el) => { if (el && !el.contains(document.activeElement)) el.focus({ preventScroll: true }); }} className="p-4 sm:p-6 overflow-y-auto overscroll-contain max-h-[85vh] outline-none">
                        <div className="flex justify-center mb-2">
                            <span className={`text-xs px-4 py-1 rounded-lg font-black uppercase tracking-wider text-white shadow-sm ${selectedRes.bookingSource === 'OFFLINE' ? 'bg-green-800' : ''}`} style={selectedRes.bookingSource === 'OFFLINE' ? undefined : { background: 'linear-gradient(135deg, #0D0929 0%, #4A1070 50%, #C2185B 100%)' }}>{selectedRes.bookingSource === 'OFFLINE' ? 'Offline' : 'Online'}</span>
                        </div>
                        <div className="flex justify-between items-start mb-4 sm:mb-6 gap-2">
                            <div className="min-w-0 flex-1">
                                <span className="text-[11px] font-bold text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-100 mb-1 inline-block">
                                    Order ID: #{selectedRes.bookingId || selectedRes._id}
                                </span>
                                <h2 className="text-xl sm:text-2xl font-black text-slate-800 break-words">{selectedRes.customerInfo?.name}</h2>
                                <p className="text-xs sm:text-sm text-slate-500 font-medium break-all">{selectedRes.customerInfo?.phone} • {selectedRes.customerInfo?.email}</p>
                            </div>
                            <span className={`text-[10px] sm:text-xs px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-lg font-bold uppercase tracking-wider border shrink-0 ${getDisplayStatus(selectedRes).color}`}>
                                {getDisplayStatus(selectedRes).label}
                            </span>
                        </div>

                        {selectedRes.closedReason && (
                            <p className="mb-4 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">🚫 {selectedRes.closedReason}</p>
                        )}

                        <div className="bg-slate-50 rounded-2xl p-4 sm:p-5 space-y-4 mb-5 border border-slate-100">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
                                {/* Offline booking made with Booking Mode OFF: no booking date / time slot */}
                                {!(selectedRes.bookingSource === 'OFFLINE' && selectedRes.eventType === 'Offline Booking') && (<>
                                <div>
                                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Booking Date</p>
                                    <p className="font-bold text-slate-700 flex items-center gap-2 text-xs sm:text-sm">
                                        <HiOutlineCalendarDays className="w-4 h-4 text-red-500 shrink-0" />
                                        {formatResDate(selectedRes.eventDate)}
                                    </p>
                                </div>
                                <div>
                                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Booking Time Slot</p>
                                    <p className="font-bold text-slate-700 flex items-center gap-2 text-xs sm:text-sm">
                                        <HiOutlineClock className="w-4 h-4 text-red-500 shrink-0" />
                                        {formatResTime(selectedRes.eventTime)}
                                    </p>
                                </div>
                                </>)}
                                {Boolean(selectedRes.guestCount && Number(selectedRes.guestCount) > 0) && (
                                    <div>
                                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Guests</p>
                                        <p className="font-bold text-slate-700 flex items-center gap-2 text-xs sm:text-sm">
                                            <HiOutlineUserGroup className="w-4 h-4 text-red-500 shrink-0" />
                                            {selectedRes.guestCount} {Number(selectedRes.guestCount) === 1 ? 'Guest' : 'Guests'}
                                        </p>
                                    </div>
                                )}
                                {/* Location only if the customer actually filled it */}
                                {selectedRes.location?.address && !['Pending Address', 'Pending Location', 'Not specified'].includes(selectedRes.location.address) && (
                                    <div>
                                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Location</p>
                                        <p className="font-bold text-slate-700 flex items-center gap-2 text-xs sm:text-sm">
                                            <HiOutlineMapPin className="w-4 h-4 text-red-500 shrink-0" />
                                            <span className="truncate">{selectedRes.location.address}</span>
                                        </p>
                                    </div>
                                )}
                                <div>
                                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">TOTAL Amount</p>
                                    <p className="font-extrabold text-slate-800 text-xs sm:text-sm">
                                        ₹{Number(selectedRes.amount || selectedRes.totalAmount || 0).toLocaleString('en-IN')}/-
                                    </p>
                                </div>
                                <div>
                                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">
                                        {getSecondAmount(selectedRes).label.replace(' · Cash', '')}
                                    </p>
                                    <p className={`font-extrabold text-xs sm:text-sm ${getSecondAmount(selectedRes).isCod ? 'text-amber-700' : 'text-purple-700'}`}>
                                        ₹{getSecondAmount(selectedRes).value.toLocaleString('en-IN')}/-
                                    </p>
                                </div>
                                <div className="col-span-1 sm:col-span-2">
                                    <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Payment Status</p>
                                    <div className="flex items-center gap-2.5 flex-wrap">
                                        {!isOfflineUnpaid(selectedRes) && (
                                        <span className={`inline-flex items-center px-2.5 py-1 rounded-md text-xs font-bold border ${getPaymentBadge(selectedRes).color}`}>
                                            {getPaymentBadge(selectedRes).label}
                                        </span>
                                        )}
                                        {getPaymentBadge(selectedRes).isPendingQR && (
                                            <>
                                                <span className="text-xs font-semibold text-amber-800">UTR: {selectedRes.physicalPaymentRef || '-'}</span>
                                                <button onClick={() => handleConfirmCOD(selectedRes._id, qrPart(selectedRes))} disabled={loadingResId === selectedRes._id} className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold disabled:opacity-50">✓ QR Payment Received</button>
                                                <button onClick={() => handleRejectQr(selectedRes._id)} disabled={loadingResId === selectedRes._id} className="px-3 py-1 border border-rose-200 text-rose-700 rounded-lg text-xs font-bold disabled:opacity-50">✗ Not Received</button>
                                            </>
                                        )}
                                        {getPaymentBadge(selectedRes).isPendingCOD && !isOfflineUnpaid(selectedRes) && getPaidBreakdown(selectedRes).paid <= 0 && getSecondAmount(selectedRes).value > 0 && getSecondAmount(selectedRes).value < Number(selectedRes.amount || selectedRes.totalAmount || 0) && (
                                            <button
                                                onClick={() => handleConfirmCOD(selectedRes._id, 'advance')}
                                                disabled={loadingResId === selectedRes._id}
                                                className="px-3 py-1 bg-purple-600 hover:bg-purple-700 text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 disabled:opacity-50"
                                            >
                                                <HiOutlineCheck className="w-3.5 h-3.5" />
                                                Save Advance Paid (₹{getSecondAmount(selectedRes).value.toLocaleString('en-IN')} Cash)
                                            </button>
                                        )}
                                        {getPaymentBadge(selectedRes).isPendingCOD && !isOfflineUnpaid(selectedRes) && (selectedRes.status === 'completed' || !(getSecondAmount(selectedRes).value > 0 && getSecondAmount(selectedRes).value < Number(selectedRes.amount || selectedRes.totalAmount || 0))) && getBalanceButtons(selectedRes).map(([label, mode]) => (
                                            <button
                                                key={label}
                                                onClick={() => handleConfirmCOD(selectedRes._id, undefined, mode)}
                                                disabled={loadingResId === selectedRes._id}
                                                className="px-3 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 disabled:opacity-50"
                                            >
                                                {loadingResId === selectedRes._id ? (
                                                    <CircularProgress size={12} color="inherit" />
                                                ) : (
                                                    <HiOutlineCheck className="w-3.5 h-3.5" />
                                                )}
                                                {label}
                                            </button>
                                        ))}
                                    </div>
                                    {/* Amount actually paid (online / COD cash) */}
                                    {(() => {
                                        const p = getPaidBreakdown(selectedRes);
                                        const offline = selectedRes.bookingSource === 'OFFLINE';
                                        const upi = offline ? Math.min(p.cod, Number(selectedRes.offlineUpi) || 0) : 0;
                                        const cash = Math.round((p.cod - upi) * 100) / 100;
                                        const rows = [
                                            p.online > 0 && ['Paid Online', p.online, 'text-purple-700'],
                                            offline && cash > 0 && ['Paid in Cash', cash, 'text-emerald-700'],
                                            offline && upi > 0 && ['Physical Payment UPI', upi, 'text-emerald-700'],
                                            !offline && p.cod > 0 && [String(selectedRes.paymentMode || '').toUpperCase() === 'PHYSICAL' ? 'Paid by QR (verified)' : 'Paid in Cash (COD)', p.cod, 'text-emerald-700'],
                                            ['Total Paid', p.paid, 'text-slate-900'],
                                            p.balance > 0 && ['Balance Due', p.balance, 'text-amber-700'],
                                        ].filter(Boolean);
                                        return (
                                            <div className="mt-2.5 rounded-lg border border-slate-200 bg-white px-3 py-2 space-y-1 text-xs">
                                                {rows.map(([label, value, color]) => (
                                                    <div key={label} className="flex items-center justify-between gap-3">
                                                        <span className="font-semibold text-slate-500">{label}</span>
                                                        <span className={`font-extrabold ${color}`}>₹{Number(value).toLocaleString('en-IN')}/-</span>
                                                    </div>
                                                ))}
                                                {/* Online booking: each amount received - payment mode + date & time (DB) */}
                                                {!offline && Array.isArray(selectedRes.paymentHistory) && selectedRes.paymentHistory.length > 0 && (
                                                    <div className="mt-1.5 border-t border-slate-100 pt-1.5 space-y-1">
                                                        <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Payment History</p>
                                                        {selectedRes.paymentHistory.map((ph, i) => (
                                                            <div key={i} className="flex justify-between items-start gap-3">
                                                                <span className="font-semibold text-slate-600 text-[13px] sm:text-sm">
                                                                    {i + 1}. {{ Cash: 'Cash', UPI: 'Physical Payment UPI', Online: 'Online (Razorpay)' }[ph.mode] || ph.mode}
                                                                    <span className="block text-[11px] sm:text-xs font-medium text-slate-500">{ph.at ? new Date(ph.at).toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '-'}</span>
                                                                </span>
                                                                <span className="shrink-0 font-extrabold text-emerald-700">₹{Number(ph.amount).toLocaleString('en-IN')}/-</span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })()}
                                </div>
                                {selectedRes.eventType && (
                                    <div>
                                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Event Type</p>
                                        <p className="font-bold text-slate-700 capitalize text-xs sm:text-sm">
                                            {selectedRes.eventType}
                                        </p>
                                    </div>
                                )}
                                {Array.isArray(selectedRes.multipleEvents) && selectedRes.multipleEvents.length > 0 ? (
                                    <div className="col-span-1 sm:col-span-2">
                                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Dates & Remarks</p>
                                        <div className="space-y-1">
                                            {selectedRes.multipleEvents.map((item, idx) => (
                                                <div key={item.id || idx} className="flex flex-col gap-0.5 rounded-lg bg-slate-50 px-2 py-1.5 text-xs sm:flex-row sm:justify-between sm:gap-2 sm:text-sm">
                                                    <span className="font-bold text-slate-700">{item.typeName || ''}</span>
                                                    <span className="min-w-0 break-words font-semibold text-slate-700 sm:text-right">
                                                        {`${item.date ? formatResDate(item.date) : ''}${item.time ? ` · ${formatResTime(item.time)}` : ''}`}
                                                        {String(item.remarks || '').trim() && <span className="block text-[11px] font-medium italic text-slate-500">📝 {item.remarks}</span>}
                                                    </span>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                ) : selectedRes.remarks && (
                                    <div className="col-span-1 sm:col-span-2">
                                        <p className="text-[10px] font-bold text-slate-400 uppercase tracking-wider mb-1">Remarks / Occasion</p>
                                        <p className="font-semibold text-slate-700 text-xs sm:text-sm">
                                            {selectedRes.remarks}
                                        </p>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Customer Event Details (Primary Contact, Gender, DOB, etc.) */}
                        {selectedRes.eventInfo && typeof selectedRes.eventInfo === 'object' && Object.keys(selectedRes.eventInfo).length > 0 && (
                            <div className="mb-5 bg-purple-50/50 rounded-2xl p-3.5 sm:p-4 border border-purple-100">
                                <h3 className="text-xs font-black text-purple-900 uppercase tracking-wider mb-3 pb-1 border-b border-purple-200">
                                    👤 Event & Contact Details
                                </h3>
                                {/* Same details the customer filled (only filled fields). */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:gap-3 text-xs">
                                    {getEventDetailRows(selectedRes.eventInfo).map(([label, value]) => (
                                        <div key={label} className="min-w-0">
                                            <span className="text-[10px] text-slate-400 uppercase block font-bold">{label}</span>
                                            <span className="font-bold text-slate-800 break-words">{value}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {/* Selected Products & Add-ons */}
                        {Array.isArray(selectedRes.selectedProducts) && selectedRes.selectedProducts.length > 0 && (
                            <div className="mb-6 bg-slate-50 rounded-2xl p-4 border border-slate-200">
                                <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider mb-3 pb-1 border-b border-slate-200 flex items-center justify-between gap-2">
                                    <span>🛍️ Selected Items ({selectedRes.selectedProducts.length})</span>
                                    {(canUpdateBill(selectedRes) || canUpdateOnline(selectedRes)) && (
                                        <button type="button" onClick={canUpdateBill(selectedRes) ? handleUpdateBill : handleUpdateOnline} disabled={updateLoading} className="shrink-0 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1 text-xs font-bold normal-case tracking-normal text-amber-700 disabled:opacity-50">{updateLoading ? 'Opening…' : 'Update Bill'}</button>
                                    )}
                                </h3>
                                <div className="space-y-2">
                                    {selectedRes.selectedProducts.map((p, pIdx) => (
                                        <div key={pIdx} className="bg-white p-2.5 rounded-xl border border-slate-200 text-xs">
                                            <div className="flex justify-between font-bold text-slate-800">
                                                <span>{p.productName || 'Product'} {p.selectedVariant?.name ? `(${p.selectedVariant.name})` : ''} × {p.quantity || 1}</span>
                                                <span className="text-purple-700">₹{((p.price || p.unitPrice || 0) * (p.quantity || 1) + (p.selectedAddOns || []).reduce((s, a) => s + (Number(a.price) || 0), 0) + (Number(p.gstAmount) || 0)).toLocaleString('en-IN')}</span>
                                            </div>
                                            <div className="text-[10px] font-semibold text-slate-500 pl-1 mt-0.5">
                                                ({p.quantity || 1} × ₹{Number(p.price || p.unitPrice || 0).toLocaleString('en-IN')})
                                            </div>
                                            {Number(p.gstPercentage) > 0 && (
                                                <div className="text-[10px] font-semibold text-slate-500 pl-1 mt-0.5">
                                                    {p.gstType === 'exclusive' ? `+ GST ${p.gstPercentage}% (Exclude): ₹${Number(p.gstAmount || 0).toLocaleString('en-IN')}` : `GST ${p.gstPercentage}% (Include in price)`}
                                                </div>
                                            )}
                                            {Array.isArray(p.selectedAddOns) && p.selectedAddOns.length > 0 && (
                                                <div className="flex flex-wrap gap-1 mt-1.5 pl-1">
                                                    {p.selectedAddOns.map((ad, aIdx) => (
                                                        <span key={aIdx} className="text-[10px] bg-purple-50 text-purple-700 border border-purple-200 px-1.5 py-0.2 rounded font-semibold">
                                                            + {ad.name} (₹{ad.price})
                                                        </span>
                                                    ))}
                                                </div>
                                            )}
                                            {Array.isArray(p.selectedColors) && p.selectedColors.length > 0 && (
                                                <div className="flex flex-wrap items-center gap-1 mt-1.5 pl-1 text-[10px] font-bold text-slate-600">
                                                    🎨 Colors:
                                                    {p.selectedColors.map((c) => (
                                                        <span key={c} title={c} className="inline-flex items-center gap-1 border border-slate-200 rounded px-1 py-0.5 bg-white">
                                                            <span className="w-2.5 h-2.5 rounded-full border border-slate-300" style={{ backgroundColor: c }} />{getColorName(c)}
                                                        </span>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        {selectedRes.customerPreferences && typeof selectedRes.customerPreferences === 'object' && Object.entries(selectedRes.customerPreferences).filter(([k, v]) => {
                            if (v === null || v === undefined) return false;
                            // Hide legacy product internal fields that are already properly shown in SELECTED ITEMS
                            const lowerKey = k.toLowerCase().replace(/[^a-z]/g, '');
                            if (lowerKey === 'selectedproducts' || lowerKey === 'selectedproductquantities' || lowerKey === 'selectedproductcolors') return false;
                            if (typeof v === 'string') return v.trim() !== '';
                            if (Array.isArray(v)) return v.length > 0;
                            if (typeof v === 'object') return Object.keys(v).length > 0;
                            return true;
                        }).length > 0 && (
                            <div className="mb-8">
                                <h3 className="text-sm font-bold text-slate-800 uppercase tracking-wider mb-3 pb-2 border-b border-slate-100">Customer Preferences</h3>
                                <div className="space-y-3">
                                    {Object.entries(selectedRes.customerPreferences)
                                        .filter(([k, v]) => {
                                            if (v === null || v === undefined) return false;
                                            const lowerKey = k.toLowerCase().replace(/[^a-z]/g, '');
                                            if (lowerKey === 'selectedproducts' || lowerKey === 'selectedproductquantities' || lowerKey === 'selectedproductcolors') return false;
                                            if (typeof v === 'string') return v.trim() !== '';
                                            if (Array.isArray(v)) return v.length > 0;
                                            if (typeof v === 'object') return Object.keys(v).length > 0;
                                            return true;
                                        })
                                        .map(([key, value]) => (
                                        <div key={key} className="flex flex-col bg-white p-3 rounded-xl border border-slate-200">
                                            <span className="text-xs font-bold text-slate-400 capitalize mb-1">{key.replace(/([A-Z])/g, ' $1').trim()}</span>
                                            {typeof value === 'string' && (value.startsWith('http') || value.match(/\.(jpeg|jpg|gif|png|webp)$/i)) ? (
                                                <a href={getResolvedImageUrl(value)} target="_blank" rel="noreferrer" className="block max-w-xs overflow-hidden rounded-lg border border-slate-100 shadow-sm mt-1 hover:opacity-90 transition-opacity">
                                                    <img src={getResolvedImageUrl(value)} alt={key} className="w-full h-auto object-cover max-h-48" onError={(e) => { e.target.style.display = 'none'; e.target.insertAdjacentHTML('afterend', `<span class="text-xs text-red-500">Image failed to load: ${value}</span>`); }} />
                                                </a>
                                            ) : key === "Theme Color" || (typeof value === 'string' && value.startsWith('#') && value.length === 7) ? (
                                                <div className="flex items-center gap-2">
                                                    <div className="w-6 h-6 rounded-md shadow-sm border border-slate-200" style={{ backgroundColor: value }}></div>
                                                    <span className="text-sm font-bold text-slate-800 uppercase">{value}</span>
                                                </div>
                                            ) : (value !== null && typeof value === 'object' && !Array.isArray(value)) ? (
                                                // Handle corrupted old data fallback
                                                <div className="space-y-2 mt-1">
                                                    {Object.entries(value).map(([subKey, subVal]) => (
                                                        <div key={subKey}>
                                                            <span className="text-xs font-bold text-slate-500 capitalize">{subKey}: </span>
                                                            {typeof subVal === 'string' && subVal.startsWith('http') ? (
                                                                <a href={getResolvedImageUrl(subVal)} target="_blank" rel="noreferrer" className="inline-block mt-1">
                                                                    <img src={getResolvedImageUrl(subVal)} alt={subKey} className="w-32 h-auto object-cover rounded-lg border border-slate-200 shadow-sm" onError={(e) => { e.target.style.display = 'none'; }} />
                                                                </a>
                                                            ) : subKey === "Theme Color" ? (
                                                                <div className="inline-flex items-center gap-2 align-middle">
                                                                    <div className="w-4 h-4 rounded shadow-sm border border-slate-200" style={{ backgroundColor: subVal }}></div>
                                                                    <span className="text-sm font-bold text-slate-800 uppercase">{subVal}</span>
                                                                </div>
                                                            ) : (
                                                                <span className="text-sm font-medium text-slate-800">{String(subVal ?? '')}</span>
                                                            )}
                                                        </div>
                                                    ))}
                                                </div>
                                            ) : (
                                                <span className="text-sm font-medium text-slate-800">
                                                    {String(value ?? '')}
                                                </span>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}


                        {selectedRes.sellerRating > 0 && (
                            <div className="mb-6 bg-amber-50/70 border border-amber-200/80 rounded-2xl p-4">
                                <h3 className="text-xs font-black text-amber-900 uppercase tracking-wider mb-2 flex items-center gap-1.5">
                                    ⭐ Customer Review & Rating
                                </h3>
                                <div className="flex items-center gap-2 mb-1.5">
                                    <div className="flex text-amber-400 text-sm">
                                        {[1, 2, 3, 4, 5].map((star) => (
                                            <span key={star} className={star <= selectedRes.sellerRating ? 'text-amber-500' : 'text-slate-200'}>
                                                ★
                                            </span>
                                        ))}
                                    </div>
                                    <span className="text-xs font-bold text-slate-800">{selectedRes.sellerRating} / 5</span>
                                    {selectedRes.sellerReviewedAt && (
                                        <span className="text-[10px] text-slate-400">
                                            • {new Date(selectedRes.sellerReviewedAt).toLocaleDateString()}
                                        </span>
                                    )}
                                </div>
                                {selectedRes.sellerReview && (
                                    <p className="text-xs text-slate-700 italic bg-white p-2.5 rounded-xl border border-amber-100">
                                        "{selectedRes.sellerReview}"
                                    </p>
                                )}
                            </div>
                        )}

                        {/* Online booking: "To be Received Amount" - Custom / Balance Amount, sent to the customer (paid online from My Orders) */}
                        {selectedRes.bookingSource !== 'OFFLINE' && ['CONFIRMED', 'COMPLETED'].includes(selectedRes.overallStatus) && (() => {
                            const balance = getPaidBreakdown(selectedRes).balance;
                            if (!(balance > 0)) return null;
                            const req = balReq.id === selectedRes._id ? balReq : { id: selectedRes._id, mode: 'balance', amount: '' };
                            const amount = req.mode === 'balance' ? balance : Math.round((Number(req.amount) || 0) * 100) / 100;
                            const valid = amount >= 1 && amount <= balance;
                            const sent = Number(selectedRes.balanceRequest?.amount) > 0 ? selectedRes.balanceRequest : null;
                            // Admin (Seller Review / Seller Active) "To be Received Amount" ON for this seller.
                            // OFF: nothing here, except a Cash / QR payment the customer already chose (so it can still be saved as received).
                            const enabled = sellerUser?.balanceRequestEnabled === true;
                            const waitingCashOrQr = Boolean(sent && ['COD', 'PHYSICAL'].includes(sent.mode) && Number(sent.cashAmount) > 0);
                            if (!enabled && !waitingCashOrQr) return null;
                            return (
                                <div className="mt-6 sm:mt-8 space-y-2.5 rounded-xl border border-amber-200 bg-amber-50/60 p-3 sm:p-4">
                                    <div className="flex items-center justify-between gap-3 text-xs sm:text-sm">
                                        <span className="font-bold text-slate-800">To be Received Amount</span>
                                        <span className="font-semibold text-slate-500">Balance Due <b className="text-amber-700">₹{balance.toLocaleString('en-IN')}/-</b></span>
                                    </div>
                                    {enabled && (<>
                                    <div className="flex items-center gap-2">
                                        <div className="relative min-w-0 flex-1">
                                            <span className="absolute left-0 top-1/2 -translate-y-1/2 text-sm text-slate-500">₹</span>
                                            <input type="number" min="1" step="0.01" inputMode="decimal" readOnly={req.mode === 'balance'} value={req.mode === 'balance' ? balance : req.amount} onChange={(e) => setBalReq({ id: selectedRes._id, mode: 'custom', amount: e.target.value })} placeholder="Enter amount" className="w-full border-b border-slate-300 bg-transparent py-1.5 pl-4 text-sm text-slate-800 outline-none focus:border-indigo-500" />
                                        </div>
                                        <select value={req.mode} onChange={(e) => setBalReq({ id: selectedRes._id, mode: e.target.value, amount: '' })} className="w-32 sm:w-40 border-b border-slate-300 bg-transparent py-1.5 text-sm text-slate-800 outline-none focus:border-indigo-500">
                                            <option value="custom">Custom</option>
                                            <option value="balance">Balance Amount</option>
                                        </select>
                                    </div>
                                    {req.mode === 'custom' && req.amount !== '' && !valid && (
                                        <p className="text-[11px] font-semibold text-rose-600">Enter an amount between ₹1 and ₹{balance.toLocaleString('en-IN')}.</p>
                                    )}
                                    {sent && !['COD', 'PHYSICAL'].includes(sent.mode) && (
                                        <p className="text-[11px] font-semibold text-amber-800">
                                            Requested ₹{Number(sent.amount).toLocaleString('en-IN')}{sent.requestedAt ? ` on ${new Date(sent.requestedAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}. Waiting for the customer to pay.
                                        </p>
                                    )}
                                    </>)}
                                    {/* Customer chose Cash (COD) / QR for the request (or the cash part of a Mix payment): seller saves only that amount */}
                                    {sent && ['COD', 'PHYSICAL'].includes(sent.mode) && Number(sent.cashAmount) > 0 && (
                                        <div className="space-y-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2.5">
                                            <p className="text-[11px] font-semibold text-emerald-800">
                                                {sent.mode === 'PHYSICAL'
                                                    ? `Customer paid ₹${Number(sent.cashAmount).toLocaleString('en-IN')} by QR / UPI (UTR: ${sent.utr || '-'}). Please verify it.`
                                                    : `Customer will pay ₹${Number(sent.cashAmount).toLocaleString('en-IN')} in cash.`}
                                            </p>
                                            <div className="flex gap-2">
                                                <button type="button" onClick={() => handleRequestReceived(selectedRes, true)} disabled={balReqLoading} className="flex-1 rounded-lg bg-emerald-600 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
                                                    ✓ ₹{Number(sent.cashAmount).toLocaleString('en-IN')} {sent.mode === 'PHYSICAL' ? 'QR Payment Received' : 'Cash Received'}
                                                </button>
                                                {sent.mode === 'PHYSICAL' && (
                                                    <button type="button" onClick={() => handleRequestReceived(selectedRes, false)} disabled={balReqLoading} className="rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs font-bold text-rose-700 disabled:opacity-50">✗ Not Received</button>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                    {enabled && (
                                    <button type="button" onClick={() => handleSendBalanceRequest(selectedRes, amount)} disabled={!valid || balReqLoading || sent?.mode === 'PHYSICAL'} className="w-full rounded-xl bg-amber-600 py-2.5 text-xs sm:text-sm font-bold text-white hover:bg-amber-700 transition-colors disabled:opacity-50 disabled:cursor-not-allowed">
                                        {balReqLoading ? 'Sending…' : sent ? 'Send New Request to Customer' : 'Send to Customer'}
                                    </button>
                                    )}
                                </div>
                            );
                        })()}

                        <div className="flex flex-col sm:flex-row gap-2.5 sm:gap-3 mt-6 sm:mt-8">
                            <button 
                                onClick={() => {
                                    setModalOpen(false);
                                    sessionStorage.removeItem('openReservationId');
                                }}
                                className="px-5 py-2.5 sm:py-3 bg-slate-100 text-slate-700 rounded-xl font-bold hover:bg-slate-200 transition-colors w-full text-xs sm:text-sm"
                            >
                                Close
                            </button>
                            {selectedRes.status === 'pending' && (
                                <>
                                    <button 
                                        onClick={() => { 
                                            handleStatusUpdate(selectedRes._id, 'rejected'); 
                                            setModalOpen(false); 
                                            sessionStorage.removeItem('openReservationId');
                                        }}
                                        disabled={actionLoading}
                                        className="px-5 py-2.5 sm:py-3 bg-red-50 text-red-600 rounded-xl font-bold hover:bg-red-100 transition-colors w-full disabled:opacity-50 text-xs sm:text-sm"
                                    >
                                        Reject
                                    </button>
                                    <button 
                                        onClick={() => { 
                                            handleStatusUpdate(selectedRes._id, 'confirmed'); 
                                            setModalOpen(false); 
                                            sessionStorage.removeItem('openReservationId');
                                        }}
                                        disabled={actionLoading}
                                        className="px-5 py-2.5 sm:py-3 bg-slate-900 text-white rounded-xl font-bold hover:bg-slate-800 transition-colors w-full disabled:opacity-50 text-xs sm:text-sm"
                                    >
                                        Accept Booking
                                    </button>
                                </>
                            )}
                            {selectedRes.status === 'confirmed' && getDisplayStatus(selectedRes).label === 'CONFIRMED' && (() => {
                                // Allowed only after the booked slot's start date & time.
                                const eventEnd = getEventStartIST(selectedRes);
                                const notEndedYet = Boolean(eventEnd) && Date.now() < eventEnd.getTime();
                                const endLabel = eventEnd
                                    ? eventEnd.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                                    : '';
                                return (
                                    <div className="w-full flex flex-col gap-1">
                                        <button
                                            onClick={() => {
                                                if (selectedRes.bookingSource === 'OFFLINE') { setCompleteCode(''); setCompleteId(selectedRes._id); return; }
                                                handleStatusUpdate(selectedRes._id, 'completed'); setModalOpen(false);
                                            }}
                                            disabled={actionLoading || notEndedYet}
                                            className="px-5 py-2.5 sm:py-3 bg-blue-600 text-white rounded-xl font-bold hover:bg-blue-700 transition-colors w-full disabled:opacity-50 disabled:cursor-not-allowed text-xs sm:text-sm"
                                        >
                                            Mark as Completed
                                        </button>
                                        {notEndedYet && (
                                            <p className="text-[11px] font-semibold text-slate-500 text-center">
                                                Available after the event starts ({endLabel})
                                            </p>
                                        )}
                                    </div>
                                );
                            })()}
                        </div>
                    </div>
                )}
            </Dialog>

            {/* Offline booking: Mark as Completed confirmation */}
            <Dialog open={Boolean(completeId)} onClose={() => setCompleteId(null)} fullWidth maxWidth="xs" PaperProps={{ sx: { borderRadius: '1rem' } }}>
                <div className="space-y-3 p-5">
                    <h3 className="text-base font-bold text-slate-800">Are you sure you want to mark this as completed?</h3>
                    <p className="text-xs text-slate-500">After this, the bill can not be updated.</p>
                    <label className="block text-xs font-semibold text-slate-600">Enter OTP <b>1234</b> to confirm.
                        <input type="text" inputMode="numeric" autoComplete="off" maxLength={4} autoFocus value={completeCode} onChange={(e) => setCompleteCode(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="● ● ● ●" className="mt-2 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-center text-lg font-bold tracking-[0.5em] text-slate-800 outline-none focus:border-blue-500" />
                    </label>
                    {completeCode.length === 4 && completeCode !== '1234' && <p className="text-xs font-bold text-rose-600">Incorrect OTP. Please enter 1234.</p>}
                    <div className="grid grid-cols-2 gap-2 pt-1">
                        <button type="button" onClick={() => setCompleteId(null)} className="rounded-xl border border-slate-300 bg-white py-2.5 text-sm font-bold text-slate-700">Cancel</button>
                        <button type="button" disabled={completeCode !== '1234' || actionLoading} onClick={() => { handleStatusUpdate(completeId, 'completed'); setCompleteId(null); setModalOpen(false); }} className="rounded-xl bg-blue-600 py-2.5 text-sm font-bold text-white disabled:opacity-50">Yes</button>
                    </div>
                </div>
            </Dialog>
        </div>
    );
};

export default EventReservations;
