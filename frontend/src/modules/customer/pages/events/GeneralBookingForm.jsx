import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate, useLocation } from 'react-router-dom';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import EventIcon from '@mui/icons-material/Event';
import PeopleIcon from '@mui/icons-material/People';
import CurrencyRupeeIcon from '@mui/icons-material/CurrencyRupee';
import WhatsAppIcon from '@mui/icons-material/WhatsApp';
import InfoIcon from '@mui/icons-material/Info';
import CalendarMonthIcon from '@mui/icons-material/CalendarMonth';
import AccessTimeIcon from '@mui/icons-material/AccessTime';
import DeleteIcon from '@mui/icons-material/Delete';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import { generalBookingApi } from '../../services/generalBookingApi';
import { eventConfigApi } from '../../services/eventConfigApi';
import { toast } from 'sonner';
import axiosInstance from '@core/api/axios';
import { useLocation as useAppLocation } from '../../context/LocationContext';

const GeneralBookingForm = () => {
    const navigate = useNavigate();
    const routerLocation = useLocation();
    const { venue, prefilledDate, prefilledTimeSlot } = routerLocation.state || {}; // Pass selected venue from discover screen

    const [bookingType, setBookingType] = useState('Family');
    const [bookingDate, setBookingDate] = useState(prefilledDate || '');
    const [timeSlot, setTimeSlot] = useState(prefilledTimeSlot || '');
    const [members, setMembers] = useState([
        { name: '', age: '', gender: 'Male', mobileNumber: '', category: 'Adult' }
    ]);
    const [paymentMethod, setPaymentMethod] = useState('COD');
    // Physical / QR payment: UTR / transaction ID entered after paying the seller's QR.
    const [physicalPaymentRef, setPhysicalPaymentRef] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [isSuccess, setIsSuccess] = useState(false);
    const [bookingResult, setBookingResult] = useState(null);
    const [addonDecoration, setAddonDecoration] = useState(false);
    const [addonBridal, setAddonBridal] = useState(false);
    const [addonCatering, setAddonCatering] = useState(false);

    // Helper to format minutes into AM/PM
    const formatTime12h = (minutes) => {
        let h = Math.floor(minutes / 60);
        const m = minutes % 60;
        const period = h >= 12 ? 'PM' : 'AM';
        h = h % 12 || 12;
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
    };

    // Helper to parse '11:30' or '11:30 AM' into total minutes
    const parseTimeToMinutes = (timeStr) => {
        if (!timeStr) return null;
        const cleaned = timeStr.trim();
        const match12 = cleaned.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
        if (!match12) return null;
        let hours = parseInt(match12[1], 10);
        const minutes = parseInt(match12[2], 10);
        const meridiem = match12[3]?.toUpperCase();

        if (meridiem === 'PM' && hours < 12) hours += 12;
        if (meridiem === 'AM' && hours === 12) hours = 0;
        return hours * 60 + minutes;
    };

    // Preserve venue across page refresh via sessionStorage
    const [savedVenue, setSavedVenue] = useState(() => {
        if (venue) {
            try { sessionStorage.setItem('currentBookingVenue', JSON.stringify(venue)); } catch (e) {}
            return venue;
        }
        try {
            const stored = sessionStorage.getItem('currentBookingVenue');
            return stored ? JSON.parse(stored) : null;
        } catch (e) {
            return null;
        }
    });

    const [fullVenue, setFullVenue] = useState(savedVenue || venue || null);
    const activeVenue = fullVenue || savedVenue || venue;

    // Fetch complete product/seller data to ensure fresh cancellation buffer and policies
    // (customer product API needs lat/lng, else it refuses and old saved settings stay).
    const { currentLocation } = useAppLocation();
    const venueLat = currentLocation?.latitude;
    const venueLng = currentLocation?.longitude;
    useEffect(() => {
        const vId = venue?._id || savedVenue?._id;
        if (!vId) return;
        axiosInstance.get(`/products/${vId}`, { params: (venueLat && venueLng) ? { lat: venueLat, lng: venueLng } : {} })
            .then(res => {
                const p = res.data?.data || res.data?.result || res.data;
                if (p) {
                    setFullVenue(p);
                    try { sessionStorage.setItem('currentBookingVenue', JSON.stringify(p)); } catch (e) {}
                }
            })
            .catch(err => console.error("Error fetching complete venue seller info:", err));
    }, [venue?._id, savedVenue?._id, venueLat, venueLng]);

    // Compute dynamic time slots based on ticket or seller settings
    const availableSlots = React.useMemo(() => {
        // 1. If ticket has custom time slots defined
        const currentVenue = activeVenue || venue;
        const ticketSlots = currentVenue?.tickets?.[0]?.timeSlots;
        if (currentVenue?.tickets?.[0]?.timeSlotsEnabled && Array.isArray(ticketSlots) && ticketSlots.length > 0) {
            return ticketSlots.map(s => {
                const parts = [];
                if (s.date) parts.push(s.date);
                if (s.startTime && s.endTime) parts.push(`${s.startTime} - ${s.endTime}`);
                else if (s.startTime) parts.push(s.startTime);
                return parts.join(' · ') || `${s.startTime || ''} - ${s.endTime || ''}`;
            }).filter(Boolean);
        }

        // Check if selected bookingDate is marked as closed/holiday by seller
        const closedDates = currentVenue?.sellerId?.shopClosedDates || [];
        if (bookingDate && Array.isArray(closedDates) && closedDates.includes(bookingDate)) {
            return ["🚫 Shop Closed on this Date (Holiday)"];
        }

        // 2. If seller has strict operating hours set by admin (shopTimingsEnabled)
        const seller = currentVenue?.sellerId;
        if (seller && seller.shopTimingsEnabled && seller.shopOpeningTime && seller.shopClosingTime) {
            // Only this seller's own saved hours (no default times).
            const openMinutes = parseTimeToMinutes(seller.shopOpeningTime);
            const closeMinutes = parseTimeToMinutes(seller.shopClosingTime);

            if (openMinutes !== null && closeMinutes !== null && closeMinutes > openMinutes) {
                // Return direct full shop operating hours as single time slot
                return [`${formatTime12h(openMinutes)} - ${formatTime12h(closeMinutes)}`];
            }
        }

        // 3. Fallback standard slots for normal sellers (admin didn't enable shopTimingsEnabled)
        return [
            "10:00 AM - 12:00 PM",
            "12:00 PM - 02:00 PM",
            "02:00 PM - 04:00 PM",
            "04:00 PM - 06:00 PM"
        ];
    }, [activeVenue, venue, bookingDate]);

    useEffect(() => {
        if (!activeVenue) {
            toast.error("Please select a venue first.");
            navigate('/plan-my-event/venues');
            return;
        }
        if (activeVenue.sellerId?.acceptsCOD === false && activeVenue.sellerId?.acceptsRazorpay !== false) {
            setPaymentMethod('Razorpay');
        } else if (activeVenue.sellerId?.acceptsCOD === false && activeVenue.sellerId?.physicalPaymentEnabled) {
            setPaymentMethod('Physical');
        }
    }, [activeVenue]);

    const handleAddMember = () => {
        setMembers([...members, { name: '', age: '', gender: 'Male', mobileNumber: '', category: 'Adult' }]);
    };

    const handleRemoveMember = (index) => {
        if (members.length === 1) return;
        setMembers(members.filter((_, i) => i !== index));
    };

    const handleMemberChange = (index, field, value) => {
        const updated = [...members];
        updated[index][field] = value;

        if (isChildPolicyEnabled) {
            if (field === 'age') {
                const num = Number(value);
                if (value !== '' && !isNaN(num)) {
                    if (num <= childMaxLimit) {
                        updated[index].category = 'Child';
                    } else {
                        updated[index].category = 'Adult';
                    }
                }
            } else if (field === 'category') {
                const currentAge = Number(updated[index].age);
                if (value === 'Child' && currentAge > childMaxLimit) {
                    toast.warning(`Child age must be ≤ ${childMaxLimit} years. Resetting age or setting to Adult.`);
                    updated[index].age = '';
                }
            }
        }

        setMembers(updated);
    };

    // Shop timing ON: bookings only while the shop is open (opening to closing time), any date.
    const getShopClosedNowMessage = () => {
        const seller = activeVenue?.sellerId || venue?.sellerId;
        if (!seller?.shopTimingsEnabled) return '';
        const openMin = parseTimeToMinutes(seller.shopOpeningTime);
        const closeMin = parseTimeToMinutes(seller.shopClosingTime);
        if (openMin === null || openMin === undefined || closeMin === null || closeMin === undefined || closeMin <= openMin) return '';
        const now = new Date();
        // Only for TODAY's date. Next / other dates can be booked anytime (buffer rule still applies).
        const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        if (bookingDate && bookingDate !== todayStr) return '';
        const nowMin = now.getHours() * 60 + now.getMinutes();
        // Today's tickets can be booked any time BEFORE closing (also before the shop opens);
        // the seller's buffer then closes the counter "buffer" before closing time.
        if (nowMin < closeMin) return '';
        return `Shop is closed for today. Bookings for today were accepted only till ${seller.shopClosingTime}. Please choose another date.`;
    };

    // Seller profile advance-booking buffer (same as Plan My Event / backend):
    // closing 4 PM + buffer 1 hour -> this slot can be booked only till 3 PM.
    // infoOnly = true -> always returns the info line "Booking for this date open till ..."
    // (same calculation, from the seller's DB settings); used only to show, not to block.
    const getAdvanceBufferMessage = (infoOnly = false) => {
        const seller = activeVenue?.sellerId || venue?.sellerId;
        // No slot chosen yet -> check against the shop closing time (same as Plan My Event date check).
        if (!seller?.advanceBookingBufferEnabled || !bookingDate) return '';
        const buffer = Number(seller.advanceBookingBuffer) || 0;
        if (buffer <= 0) return '';
        const hrs = seller.advanceBookingBufferUnit === 'hours'
            ? buffer
            : buffer * 24 + Math.max(0, Number.parseFloat(String(seller.advanceBookingBufferTime ?? 0)) || 0);
        const toMin = (t) => parseTimeToMinutes(String(t || '').replace(/^.*·\s*/, '').trim());
        const parts = String(timeSlot).replace(/^.*·\s*/, '').split(' - ').map(p => p.trim()).filter(Boolean);
        const openMin = toMin(seller.shopOpeningTime);
        const closeMin = toMin(seller.shopClosingTime);
        const timingOn = seller.shopTimingsEnabled && openMin !== null && closeMin !== null && openMin < closeMin;
        const checkMin = timingOn
            ? (parts.length > 1 ? toMin(parts[parts.length - 1]) : parts.length === 1 ? toMin(parts[0]) : closeMin)
            : (parts.length ? toMin(parts[0]) : null);
        const checkAt = new Date(`${bookingDate}T00:00:00`);
        if (Number.isNaN(checkAt.getTime())) return '';
        if (checkMin === null) checkAt.setHours(23, 59, 59, 999);
        else checkAt.setHours(Math.floor(checkMin / 60), checkMin % 60, 0, 0);
        const label = checkMin === null ? 'closing time' : formatTime12h(checkMin);
        // 25 hours -> "1 day 1 hour", 5 -> "5 hours", 48 -> "2 days"
        const days = Math.floor(hrs / 24);
        const restHrs = Math.round((hrs - days * 24) * 100) / 100;
        const bufferText = [
            days > 0 ? `${days} ${days === 1 ? 'day' : 'days'}` : '',
            restHrs > 0 ? `${restHrs} ${restHrs === 1 ? 'hour' : 'hours'}` : '',
        ].filter(Boolean).join(' ') || `${hrs} hours`;
        if (infoOnly) {
            // Last moment this date / slot can be booked = slot end (or closing time) minus the buffer.
            const lastAt = new Date(checkAt.getTime() - hrs * 60 * 60 * 1000);
            const now = new Date();
            const sameDay = lastAt.toDateString() === now.toDateString();
            const lastTime = formatTime12h(lastAt.getHours() * 60 + lastAt.getMinutes());
            const lastDate = sameDay ? 'today' : lastAt.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
            return `Booking for this date is open till ${lastDate} ${lastTime} (${label} – ${bufferText} buffer).`;
        }
        if (checkAt.getTime() >= Date.now() + hrs * 60 * 60 * 1000) return '';
        return `Booking closed for this slot. Tickets can be booked only up to ${bufferText} before ${label}.`;
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        if (!bookingDate || !timeSlot) {
            toast.error("Please select date and time slot.");
            return;
        }
        // Buffer time message first (seller profile), then shop closed-now.
        const advanceBufferMsg = getAdvanceBufferMessage();
        if (advanceBufferMsg) {
            toast.error(advanceBufferMsg);
            return;
        }
        const shopClosedNow = getShopClosedNowMessage();
        if (shopClosedNow) {
            toast.error(shopClosedNow);
            return;
        }

        const isChildPolicy = Boolean(
            (venue?.sellerId?.shopTimingsEnabled || activeVenue?.sellerId?.shopTimingsEnabled) &&
            (venue?.sellerId?.childTicketPolicyEnabled || activeVenue?.sellerId?.childTicketPolicyEnabled)
        );
        const freeAgeLimit = Number(venue?.sellerId?.childFreeAgeLimit ?? 5);

        for (let i = 0; i < members.length; i++) {
            const m = members[i];
            if (!m.name || m.age === undefined || m.age === '' || !m.mobileNumber) {
                toast.error(`Please fill details for member #${i + 1}`);
                return;
            }
            if (m.mobileNumber.length !== 10) {
                toast.error(`Mobile number for member #${i + 1} must be exactly 10 digits.`);
                return;
            }
            if (Number(m.age) < 1) {
                toast.error(`Age for member #${i + 1} must be at least 1.`);
                return;
            }
        }

        if (paymentMethod === 'Physical' && physicalPaymentRef.trim().length < 4) {
            toast.error('Please pay using the QR code and enter the UTR / Transaction ID.');
            return;
        }

        setIsLoading(true);
        try {
            const res = await generalBookingApi.createBooking({
                venueId: venue._id,
                bookingType,
                bookingDate,
                timeSlot,
                members,
                paymentMethod,
                ...(paymentMethod === 'Physical' ? { physicalPaymentRef: physicalPaymentRef.trim() } : {}),
                addons: {
                    decoration: addonDecoration,
                    bridal: addonBridal,
                    catering: addonCatering
                }
            });

            if (paymentMethod === 'Razorpay') {
                const orderData = res.data.result;
                const options = {
                    key: orderData.keyId,
                    amount: orderData.amount * 100,
                    currency: 'INR',
                    name: 'Jalpaino Venues',
                    description: `Event Booking for ${venue.name}`,
                    order_id: orderData.razorpayOrderId,
                    handler: async (response) => {
                        try {
                            await generalBookingApi.verifyPayment({
                                bookingId: orderData.bookingId,
                                razorpay_order_id: response.razorpay_order_id,
                                razorpay_payment_id: response.razorpay_payment_id,
                                razorpay_signature: response.razorpay_signature,
                                members
                            });
                            toast.success("Payment successful! Tickets generated.");
                            setBookingResult({
                                bookingId: orderData.bookingId,
                                venueName: venue.name,
                                bookingDate,
                                timeSlot,
                                totalAmount,
                                paymentMethod,
                                membersCount: members.length,
                                members: members
                            });
                            setIsSuccess(true);
                        } catch (err) {
                            toast.error("Payment verification failed");
                        }
                    },
                    prefill: {
                        name: members[0].name,
                        contact: members[0].mobileNumber
                    },
                    theme: {
                        color: '#9333ea'
                    }
                };

                const rzp = new window.Razorpay(options);
                rzp.open();
            } else {
                toast.success(paymentMethod === 'Physical'
                    ? 'Booking submitted! The seller will verify your QR payment and confirm your tickets.'
                    : "Booking placed successfully under COD!");
                setBookingResult({
                    bookingId: res.data.result?.bookingId || 'COD-Booking',
                    venueName: venue.name,
                    bookingDate,
                    timeSlot,
                    totalAmount,
                    paymentMethod,
                    membersCount: members.length,
                    members: members
                });
                setIsSuccess(true);
            }
        } catch (err) {
            toast.error(err.response?.data?.message || "Booking failed");
        } finally {
            setIsLoading(false);
        }
    };

    if (!venue) return null;

    // No price filled by the seller -> 'Price not available' and the booking is stopped.
    const adultPricePerMember = Number(venue.price || venue.tickets?.[0]?.salePrice || venue.tickets?.[0]?.price) || 0;
    const noPrice = !(adultPricePerMember > 0);
    const isChildPolicyEnabled = Boolean(
        (venue?.sellerId?.shopTimingsEnabled || activeVenue?.sellerId?.shopTimingsEnabled) &&
        (venue?.sellerId?.childTicketPolicyEnabled || activeVenue?.sellerId?.childTicketPolicyEnabled)
    );
    const childFreeLimit = Number(venue?.sellerId?.childFreeAgeLimit ?? activeVenue?.sellerId?.childFreeAgeLimit ?? 5);
    const childMaxLimit = Number(venue?.sellerId?.childMaxAgeLimit ?? activeVenue?.sellerId?.childMaxAgeLimit ?? 12);
    const childPriceSetting = Number(venue?.sellerId?.childTicketPrice ?? activeVenue?.sellerId?.childTicketPrice ?? 0);

    // Calculate member-wise ticket cost
    let paidAdultsCount = 0;
    let paidChildrenCount = 0;
    let freeChildrenCount = 0;
    let baseAmount = 0;

    members.forEach(m => {
        const ageNum = Number(m.age);
        const hasValidAge = m.age !== '' && !isNaN(ageNum) && ageNum > 0;
        
        // Strictly only a child if within max age limit
        const isChild = isChildPolicyEnabled && (
            (m.category === 'Child' && (!hasValidAge || ageNum <= childMaxLimit)) ||
            (hasValidAge && ageNum <= childMaxLimit)
        ) && (hasValidAge ? ageNum <= childMaxLimit : true);

        if (isChild && isChildPolicyEnabled) {
            if (hasValidAge && ageNum <= childFreeLimit) {
                freeChildrenCount += 1;
            } else {
                paidChildrenCount += 1;
                baseAmount += childPriceSetting > 0 ? childPriceSetting : adultPricePerMember;
            }
        } else {
            paidAdultsCount += 1;
            baseAmount += adultPricePerMember;
        }
    });

    const pricePerMember = adultPricePerMember;
    
    // Add-on prices calculation
    const decorationPrice = (venue.sellerId?.addonDecorationEnabled && addonDecoration) ? (venue.sellerId.addonDecorationPrice || 0) : 0;
    const bridalPrice = (venue.sellerId?.addonBridalEnabled && addonBridal) ? (venue.sellerId.addonBridalPrice || 0) : 0;
    const cateringPrice = (venue.sellerId?.addonCateringEnabled && addonCatering) ? (venue.sellerId.addonCateringPrice || 0) : 0;
    
    const addonsAmount = decorationPrice + bridalPrice + cateringPrice;
    const totalAmount = baseAmount + addonsAmount;

    if (isSuccess && bookingResult) {
        return (
            <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center font-sans p-4">
                <motion.div 
                    initial={{ scale: 0.9, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    className="bg-white rounded-3xl p-8 max-w-md w-full shadow-xl border border-slate-100 text-center space-y-6"
                >
                    <div className="flex justify-center">
                        <motion.div
                            initial={{ scale: 0 }}
                            animate={{ scale: 1 }}
                            transition={{ type: "spring", stiffness: 200, damping: 15, delay: 0.2 }}
                            className="h-20 w-20 bg-green-50 rounded-full flex items-center justify-center text-green-500 shadow-inner"
                        >
                            <CheckCircleIcon sx={{ fontSize: 48 }} />
                        </motion.div>
                    </div>

                    <div className="space-y-2">
                        <h2 className="text-2xl font-black text-slate-800">Booking Confirmed!</h2>
                        <p className="text-xs text-slate-400 font-bold">Your booking has been successfully placed.</p>
                    </div>

                    <div className="bg-slate-50 rounded-2xl p-5 text-left space-y-3.5 border border-slate-100">
                        <div className="flex justify-between items-center text-xs">
                            <span className="text-slate-400 font-bold">Venue Name</span>
                            <span className="text-slate-800 font-black text-right max-w-[200px] truncate">{bookingResult.venueName}</span>
                        </div>
                        <div className="flex justify-between items-center text-xs">
                            <span className="text-slate-400 font-bold">Preferred Date</span>
                            <span className="text-slate-800 font-black">{bookingResult.bookingDate}</span>
                        </div>
                        <div className="flex justify-between items-center text-xs">
                            <span className="text-slate-400 font-bold">Time Slot</span>
                            <span className="text-slate-800 font-black">{bookingResult.timeSlot}</span>
                        </div>
                        <div className="flex justify-between items-center text-xs">
                            <span className="text-slate-400 font-bold">Total Members</span>
                            <span className="text-slate-800 font-black">{bookingResult.membersCount} Member(s)</span>
                        </div>
                        {bookingResult.members && bookingResult.members.length > 0 && (
                            <div className="border-t border-slate-100 pt-3 mt-2 space-y-1.5">
                                <span className="text-[10px] text-slate-400 font-black uppercase block mb-1">Booked Members</span>
                                {bookingResult.members.map((m, idx) => (
                                    <div key={idx} className="flex justify-between text-xs font-semibold text-slate-700">
                                        <span>{idx + 1}. {m.name}</span>
                                        <span className="text-slate-500">{m.age} Yrs ({m.gender})</span>
                                    </div>
                                ))}
                            </div>
                        )}
                        <div className="flex justify-between items-center text-xs border-t border-slate-200/60 pt-3">
                            <span className="text-slate-500 font-black">{bookingResult.paymentMethod === 'Physical' ? 'QR Payment (Verification Pending)' : `Amount Paid (${bookingResult.paymentMethod})`}</span>
                            <span className="text-purple-600 font-black text-sm">₹{bookingResult.totalAmount}</span>
                        </div>
                    </div>

                    <button 
                        onClick={() => navigate('/profile/tickets', { replace: true })}
                        className="w-full py-4 bg-purple-600 hover:bg-purple-700 text-white font-black text-xs rounded-2xl shadow-lg shadow-purple-600/20 transition-all uppercase tracking-wider"
                    >
                        Go to Ticket Wallet
                    </button>
                </motion.div>
            </div>
        );
    }

    return (
        <div className="h-full w-full bg-slate-50 flex flex-col font-sans overflow-y-auto">
            {/* Header */}
            <div className="sticky top-0 bg-white z-40 border-b border-slate-100 px-4 py-3 flex items-center shadow-sm">
                <button onClick={() => navigate(-1)} className="p-2 rounded-full hover:bg-slate-100 transition-colors mr-2">
                    <ArrowBackIcon />
                </button>
                <div>
                    <h1 className="text-base font-black text-slate-800">Event / Venue Booking</h1>
                    <p className="text-[11px] text-slate-500 font-bold">{venue.name}</p>
                </div>
            </div>

            <div className="flex-1 max-w-2xl mx-auto w-full px-4 py-6 pb-24">
                <form onSubmit={handleSubmit} className="space-y-6">
                    {/* Booking Details Card */}
                    <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm space-y-4">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <h3 className="text-sm font-black text-slate-800 flex items-center gap-1.5">
                                <EventIcon className="text-purple-600" fontSize="small" />
                                Booking Schedule & Details
                            </h3>
                            <div className="flex flex-wrap items-center gap-2">
                                {/* Hours = this seller's own saved times only (no default times) */}
                                {activeVenue?.sellerId?.shopTimingsEnabled && activeVenue.sellerId.shopOpeningTime && activeVenue.sellerId.shopClosingTime && (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-purple-50 text-[10px] font-bold text-purple-700 border border-purple-100">
                                        ⏰ Hours: {activeVenue.sellerId.shopOpeningTime} - {activeVenue.sellerId.shopClosingTime}
                                    </span>
                                )}
                                {activeVenue?.sellerId?.shopTimingsEnabled && activeVenue?.sellerId?.childTicketPolicyEnabled && (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 text-[10px] font-bold text-emerald-700 border border-emerald-100">
                                        🧒 Child Policy: Free till {activeVenue.sellerId.childFreeAgeLimit ?? 5} yrs
                                    </span>
                                )}
                                {Boolean(activeVenue?.sellerId?.ticketCancellationBufferEnabled || venue?.sellerId?.ticketCancellationBufferEnabled) && (
                                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-blue-50 text-[10px] font-bold text-blue-700 border border-blue-100">
                                        🛡️ Cancel allowed up to {activeVenue?.sellerId?.ticketCancellationBuffer ?? venue?.sellerId?.ticketCancellationBuffer ?? 1} {activeVenue?.sellerId?.ticketCancellationBufferUnit || venue?.sellerId?.ticketCancellationBufferUnit || 'days'} before
                                    </span>
                                )}
                            </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            <div>
                                <label className="block text-xs font-black uppercase text-slate-500 mb-1.5">Booking Type</label>
                                <select 
                                    value={bookingType}
                                    onChange={(e) => setBookingType(e.target.value)}
                                    className="w-full border border-slate-200 rounded-xl p-2.5 text-sm outline-none focus:ring-2 focus:ring-purple-600 bg-white"
                                >
                                    <option value="Individual">Individual</option>
                                    <option value="Family">Family</option>
                                    <option value="Group">Group</option>
                                    <option value="Corporate">Corporate</option>
                                    <option value="School">School</option>
                                    <option value="Others">Others</option>
                                </select>
                            </div>

                            <div>
                                <label className="block text-xs font-black uppercase text-slate-500 mb-1.5">Preferred Date</label>
                                <div className="relative">
                                    <CalendarMonthIcon className="absolute left-3 top-3 text-slate-400" fontSize="small" />
                                    <input 
                                        type="date"
                                        required
                                        min={new Date().toISOString().split('T')[0]}
                                        value={bookingDate}
                                        onChange={(e) => setBookingDate(e.target.value)}
                                        className="w-full pl-10 pr-4 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-purple-600 text-slate-700 bg-white"
                                    />
                                </div>
                                {bookingDate && (activeVenue?.sellerId?.shopClosedDates || []).includes(bookingDate) && (
                                    <p className="text-[11px] font-bold text-rose-600 mt-1 flex items-center gap-1">
                                        ⚠️ This venue is closed on {bookingDate}. Please pick another date.
                                    </p>
                                )}
                            </div>

                            <div className="sm:col-span-2">
                                <label className="block text-xs font-black uppercase text-slate-500 mb-1.5">Time Slot</label>
                                <div className="relative">
                                    <AccessTimeIcon className="absolute left-3 top-3 text-slate-400" fontSize="small" />
                                    <select 
                                        required
                                        value={timeSlot}
                                        onChange={(e) => setTimeSlot(e.target.value)}
                                        className="w-full pl-10 pr-4 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-purple-600 text-slate-700 bg-white"
                                    >
                                        <option value="">Select Time Slot</option>
                                        {availableSlots.map((slot, sIdx) => (
                                            <option key={sIdx} value={slot}>{slot}</option>
                                        ))}
                                    </select>
                                </div>
                                {/* Info: till when this date can be booked (seller's buffer, from DB) - only when there is no error below */}
                                {!getAdvanceBufferMessage() && !getShopClosedNowMessage() && getAdvanceBufferMessage(true) && (
                                    <p className="text-[11px] font-semibold text-purple-700 mt-1 flex items-center gap-1">
                                        ⏰ {getAdvanceBufferMessage(true)}
                                    </p>
                                )}
                                {/* Buffer time (seller profile) message has priority; else shop closed-now. */}
                                {getAdvanceBufferMessage() ? (
                                    <p className="text-[11px] font-bold text-rose-600 mt-1 flex items-center gap-1">
                                        ⚠️ {getAdvanceBufferMessage()}
                                    </p>
                                ) : getShopClosedNowMessage() ? (
                                    <p className="text-[11px] font-bold text-rose-600 mt-1 flex items-center gap-1">
                                        ⚠️ {getShopClosedNowMessage()}
                                    </p>
                                ) : null}
                            </div>
                        </div>
                    </div>

                    {/* Member Details list */}
                    <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm space-y-4">
                        <div className="flex items-center justify-between">
                            <h3 className="text-sm font-black text-slate-800 flex items-center gap-1.5">
                                <PeopleIcon className="text-purple-600" fontSize="small" />
                                Member Profiles
                            </h3>
                            <button 
                                type="button"
                                onClick={handleAddMember}
                                className="text-xs font-black text-purple-600 hover:text-purple-700 bg-purple-50 px-3 py-1.5 rounded-lg"
                            >
                                + Add Member
                            </button>
                        </div>

                        <div className="space-y-4">
                            {members.map((member, index) => (
                                <div key={index} className="p-4 border border-slate-100 rounded-2xl relative bg-slate-50/50 space-y-3">
                                    {members.length > 1 && (
                                        <button 
                                            type="button"
                                            onClick={() => handleRemoveMember(index)}
                                            className="absolute top-3 right-4 p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-xl transition-colors"
                                            title="Remove Member"
                                        >
                                            <DeleteIcon sx={{ fontSize: 16 }} />
                                        </button>
                                    )}
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <p className="text-[10px] font-black uppercase text-slate-400">Member #{index + 1}</p>
                                        
                                        {/* Member Profile Category: Adult vs Child Radio Buttons */}
                                        <div className="flex items-center gap-3 bg-white px-3 py-1 rounded-xl border border-slate-200">
                                            <label className="flex items-center gap-1.5 cursor-pointer text-xs font-bold text-slate-700">
                                                <input 
                                                    type="radio"
                                                    name={`memberCategory-${index}`}
                                                    value="Adult"
                                                    checked={(member.category || 'Adult') === 'Adult'}
                                                    onChange={() => handleMemberChange(index, 'category', 'Adult')}
                                                    className="w-3.5 h-3.5 text-purple-600 focus:ring-purple-500"
                                                />
                                                🧑 Adult
                                            </label>
                                            <label className="flex items-center gap-1.5 cursor-pointer text-xs font-bold text-slate-700">
                                                <input 
                                                    type="radio"
                                                    name={`memberCategory-${index}`}
                                                    value="Child"
                                                    checked={member.category === 'Child'}
                                                    onChange={() => handleMemberChange(index, 'category', 'Child')}
                                                    className="w-3.5 h-3.5 text-purple-600 focus:ring-purple-500"
                                                />
                                                🧒 Child
                                            </label>
                                        </div>

                                        {/* Child Policy Pricing Badge for this member */}
                                        {isChildPolicyEnabled && (() => {
                                            const ageNum = Number(member.age);
                                            const hasValidAge = member.age !== '' && !isNaN(ageNum) && ageNum > 0;
                                            
                                            if (member.category === 'Child' && hasValidAge && ageNum > childMaxLimit) {
                                                return (
                                                    <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                                                        ⚠️ Age &gt; {childMaxLimit} yrs: Charged as Adult
                                                    </span>
                                                );
                                            }

                                            if (member.category === 'Child' || (hasValidAge && ageNum <= childMaxLimit)) {
                                                if (!hasValidAge) {
                                                    return (
                                                        <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-purple-100 text-purple-700 border border-purple-200">
                                                            🧒 Child Ticket (≤ {childMaxLimit} yrs)
                                                        </span>
                                                    );
                                                }

                                                return (
                                                    <span className={`text-[10px] font-black px-2 py-0.5 rounded-full ${
                                                        ageNum <= childFreeLimit
                                                            ? 'bg-emerald-100 text-emerald-700 border border-emerald-200'
                                                            : 'bg-purple-100 text-purple-700 border border-purple-200'
                                                    }`}>
                                                        {ageNum <= childFreeLimit 
                                                            ? `🎉 FREE Ticket (Age ≤ ${childFreeLimit})`
                                                            : `🎟️ Child Ticket: ₹${childPriceSetting > 0 ? childPriceSetting : adultPricePerMember}`}
                                                    </span>
                                                );
                                            }

                                            return null;
                                        })()}
                                    </div>
                                    
                                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                                        <div className="sm:col-span-2">
                                            <input 
                                                type="text"
                                                placeholder="Full Name"
                                                required
                                                value={member.name}
                                                onChange={(e) => handleMemberChange(index, 'name', e.target.value)}
                                                className="w-full border border-slate-200 rounded-xl p-2.5 text-xs outline-none focus:ring-2 focus:ring-purple-600 bg-white"
                                            />
                                        </div>
                                        <div>
                                            <input 
                                                type="number"
                                                placeholder="Age"
                                                required
                                                min="1"
                                                value={member.age}
                                                onChange={(e) => handleMemberChange(index, 'age', e.target.value)}
                                                className="w-full border border-slate-200 rounded-xl p-2.5 text-xs outline-none focus:ring-2 focus:ring-purple-600 bg-white"
                                            />
                                        </div>
                                        <div>
                                            <select 
                                                value={member.gender}
                                                onChange={(e) => handleMemberChange(index, 'gender', e.target.value)}
                                                className="w-full border border-slate-200 rounded-xl p-2.5 text-xs outline-none focus:ring-2 focus:ring-purple-600 bg-white text-slate-700"
                                            >
                                                <option value="Male">Male</option>
                                                <option value="Female">Female</option>
                                                <option value="Other">Other</option>
                                            </select>
                                        </div>
                                        <div className="sm:col-span-2 relative">
                                            <WhatsAppIcon className="absolute left-3 top-3 text-slate-400" fontSize="small" />
                                            <input 
                                                type="tel"
                                                placeholder="WhatsApp / Mobile Number"
                                                required
                                                value={member.mobileNumber}
                                                onChange={(e) => {
                                                    const val = e.target.value.replace(/\D/g, '').slice(0, 10);
                                                    handleMemberChange(index, 'mobileNumber', val);
                                                }}
                                                className="w-full pl-10 pr-4 py-2.5 border border-slate-200 rounded-xl text-xs outline-none focus:ring-2 focus:ring-purple-600 bg-white"
                                            />
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Optional Add-on Services */}
                    {(venue.sellerId?.addonDecorationEnabled || venue.sellerId?.addonBridalEnabled || venue.sellerId?.addonCateringEnabled) && (
                        <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm space-y-4">
                            <h3 className="text-sm font-black text-slate-800 flex items-center gap-1.5">
                                <InfoIcon className="text-purple-600" fontSize="small" />
                                Customize Booking with Add-ons
                            </h3>
                            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Select optional services to enhance your experience</p>

                            <div className="space-y-3">
                                {venue.sellerId?.addonDecorationEnabled && (
                                    <div 
                                        onClick={() => setAddonDecoration(!addonDecoration)}
                                        className={`p-4 border-2 rounded-2xl cursor-pointer flex items-center justify-between transition-all ${addonDecoration ? 'border-purple-600 bg-purple-50/20' : 'border-slate-100 hover:bg-slate-50'}`}
                                    >
                                        <div>
                                            <p className="text-xs font-black text-slate-800">Decoration Service</p>
                                            <p className="text-[10px] text-slate-500 font-medium">Beautiful customized decoration at the venue</p>
                                        </div>
                                        <div className="text-right flex flex-col items-end justify-center">
                                            <span className="text-xs font-black text-purple-600">+₹{venue.sellerId.addonDecorationPrice || 0}</span>
                                            <div className={`w-5 h-5 rounded-md border-2 mt-1.5 flex items-center justify-center transition-all ${addonDecoration ? 'bg-purple-600 border-purple-600' : 'border-slate-300'}`}>
                                                {addonDecoration && <span className="text-white text-[10px]">✓</span>}
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {venue.sellerId?.addonBridalEnabled && (
                                    <div 
                                        onClick={() => setAddonBridal(!addonBridal)}
                                        className={`p-4 border-2 rounded-2xl cursor-pointer flex items-center justify-between transition-all ${addonBridal ? 'border-purple-600 bg-purple-50/20' : 'border-slate-100 hover:bg-slate-50'}`}
                                    >
                                        <div>
                                            <p className="text-xs font-black text-slate-800">Bridal Room / Package</p>
                                            <p className="text-[10px] text-slate-500 font-medium">Exclusive room and facilities for bride/groom</p>
                                        </div>
                                        <div className="text-right flex flex-col items-end justify-center">
                                            <span className="text-xs font-black text-purple-600">+₹{venue.sellerId.addonBridalPrice || 0}</span>
                                            <div className={`w-5 h-5 rounded-md border-2 mt-1.5 flex items-center justify-center transition-all ${addonBridal ? 'bg-purple-600 border-purple-600' : 'border-slate-300'}`}>
                                                {addonBridal && <span className="text-white text-[10px]">✓</span>}
                                            </div>
                                        </div>
                                    </div>
                                )}

                                {venue.sellerId?.addonCateringEnabled && (
                                    <div 
                                        onClick={() => setAddonCatering(!addonCatering)}
                                        className={`p-4 border-2 rounded-2xl cursor-pointer flex items-center justify-between transition-all ${addonCatering ? 'border-purple-600 bg-purple-50/20' : 'border-slate-100 hover:bg-slate-50'}`}
                                    >
                                        <div>
                                            <p className="text-xs font-black text-slate-800">Catering Service</p>
                                            <p className="text-[10px] text-slate-500 font-medium">Premium food and catering service for all members</p>
                                        </div>
                                        <div className="text-right flex flex-col items-end justify-center">
                                            <span className="text-xs font-black text-purple-600">+₹{venue.sellerId.addonCateringPrice || 0}</span>
                                            <div className={`w-5 h-5 rounded-md border-2 mt-1.5 flex items-center justify-center transition-all ${addonCatering ? 'bg-purple-600 border-purple-600' : 'border-slate-300'}`}>
                                                {addonCatering && <span className="text-white text-[10px]">✓</span>}
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Payment Option Selection (seller settings from the fresh venue data, not the list copy) */}
                    <div className="bg-white rounded-3xl p-6 border border-slate-100 shadow-sm space-y-4">
                        <h3 className="text-sm font-black text-slate-800 flex items-center gap-1.5">
                            <CurrencyRupeeIcon className="text-purple-600" fontSize="small" />
                            Payment Method
                        </h3>
                        <div className={`grid gap-4 ${[
                            activeVenue?.sellerId?.acceptsCOD !== false,
                            activeVenue?.sellerId?.acceptsRazorpay !== false,
                            activeVenue?.sellerId?.physicalPaymentEnabled
                        ].filter(Boolean).length === 3 ? 'grid-cols-3' : [
                            activeVenue?.sellerId?.acceptsCOD !== false,
                            activeVenue?.sellerId?.acceptsRazorpay !== false,
                            activeVenue?.sellerId?.physicalPaymentEnabled
                        ].filter(Boolean).length === 2 ? 'grid-cols-2' : 'grid-cols-1'}`}>
                            {activeVenue?.sellerId?.acceptsCOD !== false && (
                                <div 
                                    onClick={() => setPaymentMethod('COD')}
                                    className={`p-4 border-2 rounded-2xl cursor-pointer text-center transition-all ${paymentMethod === 'COD' ? 'border-purple-600 bg-purple-50/30' : 'border-slate-100 hover:bg-slate-50'}`}
                                >
                                    <p className="text-sm font-black text-slate-800">COD</p>
                                    <p className="text-[10px] text-slate-500 font-bold mt-1">Cash on Delivery</p>
                                </div>
                            )}
                            {activeVenue?.sellerId?.acceptsRazorpay !== false && (
                                <div 
                                    onClick={() => setPaymentMethod('Razorpay')}
                                    className={`p-4 border-2 rounded-2xl cursor-pointer text-center transition-all ${paymentMethod === 'Razorpay' ? 'border-purple-600 bg-purple-50/30' : 'border-slate-100 hover:bg-slate-50'}`}
                                >
                                    <p className="text-sm font-black text-slate-800">Online Pay</p>
                                    <p className="text-[10px] text-slate-500 font-bold mt-1">Razorpay / UPI / Cards</p>
                                </div>
                            )}
                            {activeVenue?.sellerId?.physicalPaymentEnabled && (
                                <div 
                                    onClick={() => setPaymentMethod('Physical')}
                                    className={`p-4 border-2 rounded-2xl cursor-pointer text-center transition-all ${paymentMethod === 'Physical' ? 'border-purple-600 bg-purple-50/30' : 'border-slate-100 hover:bg-slate-50'}`}
                                >
                                    <p className="text-sm font-black text-slate-800">Physical / QR</p>
                                    <p className="text-[10px] text-slate-500 font-bold mt-1">Scan Code at Venue</p>
                                </div>
                            )}
                        </div>

                        {paymentMethod === 'Physical' && activeVenue?.sellerId?.paymentQrCode && (
                            <div className="mt-4 border border-dashed border-purple-200 rounded-2xl p-4 bg-purple-50/10 text-center space-y-2">
                                <p className="text-xs font-black text-slate-700">Scan QR Code to Pay</p>
                                <img src={activeVenue.sellerId.paymentQrCode} alt="Seller Payment QR" className="mx-auto h-48 w-48 object-contain rounded-xl border border-slate-100 bg-white p-2 shadow-sm" />
                                <p className="text-[10px] text-slate-500 font-medium">Please scan the QR code using any UPI app and confirm booking.</p>
                            </div>
                        )}

                        {paymentMethod === 'Physical' && activeVenue?.sellerId?.paymentUpiId && (
                            <div className="mt-3 text-center space-y-1.5">
                                <a
                                    href={`upi://pay?pa=${encodeURIComponent(activeVenue.sellerId.paymentUpiId)}&pn=${encodeURIComponent(activeVenue.sellerId.shopName || activeVenue.sellerId.name || 'Seller')}&am=${Number(totalAmount || 0).toFixed(2)}&cu=INR&tn=${encodeURIComponent(`Ticket ${venue?.name || ''}`.trim())}`}
                                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
                                >
                                    Pay ₹{Number(totalAmount || 0).toLocaleString('en-IN')} with UPI App
                                </a>
                                <p className="text-[10px] text-slate-500">Opens PhonePe / GPay / Paytm on your phone. UPI ID: <b>{activeVenue.sellerId.paymentUpiId}</b>. After paying, enter the UTR below.</p>
                                <p className="text-[10px] text-amber-700">If your UPI app declines the payment, scan the QR code above or enter this UPI ID manually in your UPI app.</p>
                            </div>
                        )}

                        {paymentMethod === 'Physical' && (
                            <div className="mt-3 space-y-1.5">
                                <label className="block text-xs font-black uppercase text-slate-500">UTR / Transaction ID *</label>
                                <input
                                    type="text"
                                    value={physicalPaymentRef}
                                    onChange={(e) => setPhysicalPaymentRef(e.target.value)}
                                    placeholder="e.g. 412345678901 (from your UPI app after paying)"
                                    className="w-full px-4 py-2.5 border border-slate-200 rounded-xl text-sm outline-none focus:ring-2 focus:ring-purple-600 text-slate-700 bg-white"
                                />
                                <p className="text-[10px] text-slate-500 font-medium">Pay ₹{totalAmount} using the seller's QR, then enter the UTR. The seller will verify it and confirm your tickets.</p>
                            </div>
                        )}

                        {/* Invoice details */}
                        <div className="border-t border-slate-100 pt-4 space-y-2">
                            {isChildPolicyEnabled ? (
                                <>
                                    <div className="flex justify-between items-center text-xs text-slate-500 font-bold">
                                        <span>Adult Tickets ({paidAdultsCount} x ₹{adultPricePerMember})</span>
                                        <span>₹{paidAdultsCount * adultPricePerMember}</span>
                                    </div>
                                    {paidChildrenCount > 0 && (
                                        <div className="flex justify-between items-center text-xs text-slate-500 font-bold">
                                            <span>Child Tickets ({paidChildrenCount} x ₹{childPriceSetting > 0 ? childPriceSetting : adultPricePerMember})</span>
                                            <span>₹{paidChildrenCount * (childPriceSetting > 0 ? childPriceSetting : adultPricePerMember)}</span>
                                        </div>
                                    )}
                                    {freeChildrenCount > 0 && (
                                        <div className="flex justify-between items-center text-xs text-emerald-600 font-bold">
                                            <span>Child Tickets (Free, Age ≤ {childFreeLimit}) x {freeChildrenCount}</span>
                                            <span className="uppercase text-[10px] bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">FREE</span>
                                        </div>
                                    )}
                                </>
                            ) : (
                                <div className="flex justify-between items-center text-xs text-slate-500 font-bold">
                                    <span>Ticket Price ({members.length} x ₹{pricePerMember})</span>
                                    <span>₹{baseAmount}</span>
                                </div>
                            )}
                            {addonDecoration && (
                                <div className="flex justify-between items-center text-xs text-slate-500 font-bold">
                                    <span>Decoration Service Add-on</span>
                                    <span>+₹{venue.sellerId.addonDecorationPrice}</span>
                                </div>
                            )}
                            {addonBridal && (
                                <div className="flex justify-between items-center text-xs text-slate-500 font-bold">
                                    <span>Bridal Room Add-on</span>
                                    <span>+₹{venue.sellerId.addonBridalPrice}</span>
                                </div>
                            )}
                            {addonCatering && (
                                <div className="flex justify-between items-center text-xs text-slate-500 font-bold">
                                    <span>Catering Service Add-on</span>
                                    <span>+₹{venue.sellerId.addonCateringPrice}</span>
                                </div>
                            )}
                            <div className="flex justify-between items-center border-t border-slate-100 pt-2 text-sm font-black text-slate-800">
                                <span>Total Payable</span>
                                <span className="text-lg font-black text-slate-900">{noPrice ? 'Price not available' : `₹${totalAmount}`}</span>
                            </div>
                        </div>
                    </div>

                    {/* Submit Booking Button */}
                    <button 
                        type="submit"
                        disabled={isLoading || noPrice}
                        className="w-full bg-slate-900 text-white font-bold rounded-2xl py-4 hover:bg-black transition-all active:scale-[0.98] disabled:opacity-60 text-sm shadow-md"
                    >
                        {isLoading ? 'Processing Booking...' : noPrice ? 'Price not available' : `Confirm & Pay ₹${totalAmount}`}
                    </button>
                </form>
            </div>
        </div>
    );
};

export default GeneralBookingForm;
