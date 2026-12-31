import React, { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import StorefrontIcon from '@mui/icons-material/Storefront';
import SendIcon from '@mui/icons-material/Send';
import CircularProgress from '@mui/material/CircularProgress';
import { eventConfigApi } from '../../services/eventConfigApi';
import MainLocationHeader from '../../components/shared/MainLocationHeader';
import { resolveImageUrl } from '@/core/utils/imageUtils';
import axiosInstance from '@core/api/axios';
import axios from 'axios';
import { STORAGE_KEYS } from '@core/utils/storage';
import { getOrderSocket } from '@/core/services/orderSocket';
import { getStoredAuthToken } from '@core/utils/authStorage';
import { useAuth } from '@/core/context/AuthContext';
import AddIcon from '@mui/icons-material/Add';
import RemoveIcon from '@mui/icons-material/Remove';
import EventIcon from '@mui/icons-material/Event';
import { customerApi } from '../../services/customerApi';
import { toast } from 'sonner';
import { ArrowLeft, Heart, ShoppingBag, Clock, Search, Star, MessageSquare } from 'lucide-react';
import { getColorName } from '@/shared/utils/colorName';
import { readBookingEdit } from './OfflineQuotationList';
import CustomizationRequestsList from '../../components/events/CustomizationRequestsList';

const resolveProductImageUrl = (path) => (
    typeof path === 'string' && path.startsWith('data:') ? path : resolveImageUrl(path)
);

const formatLocalDate = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

const parseSlotStartMinutes = (value) => {
    const raw = String(value || '').split('-')[0].trim();
    const match = raw.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
    if (!match) return null;
    let hours = Number(match[1]);
    const minutes = Number(match[2] || 0);
    const period = match[3]?.toUpperCase();
    if (minutes > 59) return null;
    if (period) {
        if (hours < 1 || hours > 12) return null;
        if (hours === 12) hours = period === 'AM' ? 0 : 12;
        else if (period === 'PM') hours += 12;
    }
    return hours * 60 + minutes;
};

const getProductPricing = (product) => {
    // If unitPrice or price was directly calculated and stored with add-on
    let basePrice = product?.selectedVariant?.price ?? product?.price;
    let baseSalePrice = product?.selectedVariant?.salePrice ?? product?.salePrice;
    let originalPrice = Number(basePrice) || 0;
    let salePrice = Number(baseSalePrice) || 0;

    // Check add-ons
    const activeVariant = product?.selectedVariant || product?.variants?.[0];
    const hasAddOn = Boolean(activeVariant?.hasAddOn || product?.hasAddOn);
    const addOnType = activeVariant?.addOnType || product?.addOnType || 'fixed';

    // 1. Fixed add-ons (TOGAL 1: Price fixed - automatically included if hasAddOn is true)
    let fixedList = [];
    if (Array.isArray(activeVariant?.fixedAddOns)) {
        fixedList = activeVariant.fixedAddOns;
    } else if (Array.isArray(product?.fixedAddOns)) {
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
        // Only sum items from selectedAddOns that are not already counted in fixedExtra
        const fixedNames = new Set(validFixedList.map(f => f.name?.trim().toLowerCase()));
        clickBoxList = product.selectedAddOns.filter(item => !fixedNames.has(item.name?.trim().toLowerCase()));
        selectedClickBoxExtra = clickBoxList
            .reduce((sum, item) => sum + (Number(item.price) || 0), 0);
    }

    const totalAddOnExtra = fixedExtra + selectedClickBoxExtra;
    const addOnList = [...(hasAddOn ? validFixedList : []), ...clickBoxList];

    const hasSalePrice = salePrice > 0 && salePrice < originalPrice;
    const baseUnitPrice = hasSalePrice ? salePrice : originalPrice;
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

// "Your Event Details" as [label, value] rows, ONLY for fields the customer filled.
// Same rows are shown in Plan Summary, Checkout, My Orders and the seller's reservation.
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

const EventSellerDetailPage = ({ embeddedState, onBack }) => {
    const navigate = useNavigate();
    const { state: routerState } = useLocation();
    const currentState = embeddedState || routerState || {};
    const { eventData, preferences, selectedCategories, selectedSeller } = currentState;
    const { user } = useAuth();
    // Seller panel "Offline Booking": the same page, opened by the seller for a walk-in customer.
    // (Only when the seller panel passes offlineMode; online booking never sets it.)
    const isOfflineBooking = Boolean(currentState.offlineMode);
    // Walk-in customer details are entered above (Plan My Event offline header).
    const offlineCustomer = currentState.offlineCustomer || {};
    // Offline booking opened to update a saved booking: the "Update" button below View Details.
    // Online booking opened from Orders "Edit": same Update button; date & time slot locked only after advance payment.
    // (Also opened by the seller from Reservations "Update Bill": bySeller -> updated at once with the seller's login.)
    const onlineBookingEdit = !isOfflineBooking && currentState.onlineBookingEdit?._id ? currentState.onlineBookingEdit : null;
    const [isBookingUpdate] = useState(() => (isOfflineBooking && Boolean(readBookingEdit()?._id)) || Boolean(onlineBookingEdit?.dateTimeLocked));
    // Its advance is already received: the "Advance Payment" box in the Plan Summary is not shown.
    const [isAdvanceReceived] = useState(() => isBookingUpdate && (onlineBookingEdit ? Number(onlineBookingEdit.amountPaid) > 0 : Object.values(readBookingEdit()?.paid || {}).some(v => Number(v) > 0)));
    // Offline Booking Mode OFF: event type/date/time + event details boxes are hidden, so their checks are skipped.
    const offlineEventDetailsOff = isOfflineBooking && Boolean(currentState.offlineEventDetailsOff);

    // Derived from selected categories (category toggles from admin)
    const relevantCats = selectedCategories && selectedCategories.length > 0 ? selectedCategories : [];

    // Category and Permission Resolution (supports Admin Store Info ON seller AND Service Category in Event Commerce)
    const activeCat = currentState.activeCategory || (
        Array.isArray(selectedSeller?.serviceCategories)
            ? selectedSeller.serviceCategories.find(c => c && (c.name === selectedCategories?.[0] || c._id === selectedCategories?.[0])) || selectedSeller.serviceCategories[0]
            : null
    );

    // When viewing a specific seller, prioritize the seller's specific store permissions configured by Admin.
    // Fall back to category permissions only if seller fields are not defined.
    const isEventDetailsEnabled = Boolean(
        selectedSeller?.eventDetailsEnabled !== undefined
            ? selectedSeller.eventDetailsEnabled
            : (activeCat?.showEventDetailsForm || activeCat?.eventDetailsEnabled)
    );

    const isPrimaryContactEnabled = Boolean(
        selectedSeller?.primaryContactEnabled !== undefined
            ? selectedSeller.primaryContactEnabled
            : activeCat?.primaryContactEnabled
    );

    const isCoupleContactEnabled = Boolean(
        selectedSeller?.coupleContactEnabled !== undefined
            ? selectedSeller.coupleContactEnabled
            : activeCat?.coupleContactEnabled
    );

    const isCorporateContactEnabled = Boolean(
        selectedSeller?.corporateContactEnabled !== undefined
            ? selectedSeller.corporateContactEnabled
            : activeCat?.corporateContactEnabled
    );

    const isNoOfGuestsEnabled = Boolean(
        selectedSeller?.noOfGuestsEnabled !== undefined
            ? selectedSeller.noOfGuestsEnabled
            : (activeCat?.showNoOfGuestsBox || activeCat?.noOfGuestsEnabled)
    );

    const isFunctionLocationEnabled = Boolean(
        selectedSeller?.functionLocationEnabled !== undefined
            ? selectedSeller.functionLocationEnabled
            : activeCat?.functionLocationEnabled
    );

    const isSellerLocationEnabled = Boolean(
        selectedSeller?.sellerLocationEnabled !== undefined
            ? selectedSeller.sellerLocationEnabled
            : activeCat?.sellerLocationEnabled
    );

    // Determine the default active booking tab based on enabled permissions
    const defaultBookingType = isCorporateContactEnabled && !isPrimaryContactEnabled && !isCoupleContactEnabled
        ? 'corporate'
        : isCoupleContactEnabled && !isPrimaryContactEnabled
            ? 'couple'
            : 'individual';

    // Date & Time Filter toggles
    const showStandardDateFilter = Boolean(selectedSeller?.showStandardDateTime !== undefined ? selectedSeller.showStandardDateTime : activeCat?.showStandardDateTime);
    const showStandardDateSlotFilter = Boolean(selectedSeller?.showStandardDateTimeSlot !== undefined ? selectedSeller.showStandardDateTimeSlot : activeCat?.showStandardDateTimeSlot);
    const showAdvancedDateFilter = Boolean(selectedSeller?.showAdvancedDateTime !== undefined ? selectedSeller.showAdvancedDateTime : activeCat?.showAdvancedDateTime);
    const showAdvancedDateSlotFilter = Boolean(selectedSeller?.showAdvancedDateTimeSlot !== undefined ? selectedSeller.showAdvancedDateTimeSlot : activeCat?.showAdvancedDateTimeSlot);
    const showMultipleDateFilter = Boolean(selectedSeller?.showMultipleDateTime !== undefined ? selectedSeller.showMultipleDateTime : activeCat?.showMultipleDateTime);
    const sellerDateFlags = [
        'showStandardDateTime',
        'showStandardDateTimeSlot',
        'showAdvancedDateTime',
        'showAdvancedDateTimeSlot',
        'showMultipleDateTime',
    ];
    const hasSellerDateSettings = sellerDateFlags.some(flag => selectedSeller?.[flag] !== undefined);
    const showAnyDateFilter = hasSellerDateSettings
        ? (showStandardDateFilter || showStandardDateSlotFilter || showAdvancedDateFilter || showAdvancedDateSlotFilter || showMultipleDateFilter)
        : (activeCat?.showDateFilters !== false && (showStandardDateFilter || showStandardDateSlotFilter || showAdvancedDateFilter || showAdvancedDateSlotFilter || showMultipleDateFilter));

    const dateMode = showMultipleDateFilter ? 'multiple'
        : showAdvancedDateSlotFilter ? 'advancedSlot'
            : showAdvancedDateFilter ? 'advanced'
                : showStandardDateSlotFilter ? 'standardSlot'
                    : showStandardDateFilter ? 'standard'
                        : null;

    // Local / fallback states
    const [localEventTypes, setLocalEventTypes] = useState(currentState.eventTypes || []);
    const [localSelectedType, setLocalSelectedType] = useState(currentState.selectedType || eventData?.eventType || '');
    const [localFilterDate, setLocalFilterDate] = useState(currentState.filterDate || eventData?.date || '');
    const [localFilterEndDate, setLocalFilterEndDate] = useState(currentState.filterEndDate || '');
    const [localFilterTime, setLocalFilterTime] = useState(currentState.filterTime || eventData?.time || '');
    const [localFilterMultipleDates, setLocalFilterMultipleDates] = useState(currentState.filterMultipleDates || eventData?.multipleEvents || []);
    const [localFilterRemarks, setLocalFilterRemarks] = useState(currentState.filterRemarks || (onlineBookingEdit ? eventData?.remarks : '') || '');

    const [multiInputDate, setMultiInputDate] = useState('');
    const [multiInputTime, setMultiInputTime] = useState('');
    const [multiInputRemarks, setMultiInputRemarks] = useState('');

    const [localEventInfo, setLocalEventInfo] = useState({
        bookingType: defaultBookingType,
        primaryContactName: '',
        coupleNames: '',
        corporateCompanyName: '',
        corporateContactPerson: '',
        corporateMobile: '',
        corporateGstNumber: '',
        gender: '',
        dateOfBirth: '',
        anniversaryDate: '',
        primaryPhone: '',
        noOfGuests: eventData?.guestCount || '',
        functionLocation: eventData?.location || '',
        sellerLocation: '',
        ...(currentState.eventInfo || eventData?.eventInfo || {})
    });
    const [localSavingInfo, setLocalSavingInfo] = useState(false);
    const [localSavedInfo, setLocalSavedInfo] = useState(false);
    const saveTimerRef = useRef(null);
    const [bookingClock, setBookingClock] = useState(() => Date.now());

    useEffect(() => {
        const timer = setInterval(() => setBookingClock(Date.now()), 30 * 1000);
        return () => clearInterval(timer);
    }, []);

    // Active state values: prefer currentState if passed from PlanMyEventPage, else local
    const allEventTypes = (currentState.eventTypes && currentState.eventTypes.length > 0) ? currentState.eventTypes : localEventTypes;
    const activeEventType = currentState.selectedType !== undefined ? currentState.selectedType : localSelectedType;
    const activeDate = currentState.filterDate !== undefined ? currentState.filterDate : localFilterDate;
    const activeEndDate = currentState.filterEndDate !== undefined ? currentState.filterEndDate : localFilterEndDate;
    const activeTime = currentState.filterTime !== undefined ? currentState.filterTime : localFilterTime;
    const activeMultipleDates = currentState.filterMultipleDates !== undefined ? currentState.filterMultipleDates : localFilterMultipleDates;
    const activeRemarks = currentState.filterRemarks !== undefined ? currentState.filterRemarks : localFilterRemarks;
    const rawActiveEventInfo = currentState.eventInfo !== undefined ? currentState.eventInfo : localEventInfo;
    // "Service at Seller Location" selected -> Seller Location = this seller's shop address (DB),
    // so Plan Summary, Checkout, Orders and the seller all show the same address.
    const activeEventInfo = rawActiveEventInfo?.serviceLocationType === 'seller'
        ? { ...rawActiveEventInfo, sellerLocation: currentState.selectedSeller?.address || rawActiveEventInfo.sellerLocation || currentState.selectedSeller?.shopName || 'Seller Location' }
        : rawActiveEventInfo;
    const isSavingInfo = currentState.savingInfo !== undefined ? currentState.savingInfo : localSavingInfo;
    const isSavedInfo = currentState.savedInfo !== undefined ? currentState.savedInfo : localSavedInfo;

    // Calculate the live minimum booking timestamp from this seller's settings.
    const advanceBookingCutoff = React.useMemo(() => {
        if (!selectedSeller?.advanceBookingBufferEnabled) return new Date(bookingClock);
        const buffer = Number(selectedSeller.advanceBookingBuffer) || 0;
        if (buffer <= 0) return new Date(bookingClock);
        const extraHours = selectedSeller.advanceBookingBufferUnit === 'days'
            ? (Number.parseFloat(String(selectedSeller.advanceBookingBufferTime ?? 0)) || 0)
            : 0;
        const totalHours = selectedSeller.advanceBookingBufferUnit === 'hours'
            ? buffer
            : (buffer * 24) + Math.max(0, extraHours);
        return new Date(bookingClock + Math.max(0, totalHours) * 60 * 60 * 1000);
    }, [bookingClock, selectedSeller?.advanceBookingBufferEnabled, selectedSeller?.advanceBookingBuffer, selectedSeller?.advanceBookingBufferUnit, selectedSeller?.advanceBookingBufferTime]);

    // Calculate minimum allowed booking date without UTC conversion. Date inputs
    // are local-calendar values, so using toISOString() can shift the date.
    const minBookingDate = React.useMemo(() => {
        // Shop timing ON: if the notice ends after closing time, that day has no
        // bookable time left, so the earliest date is the next day.
        const openMin = selectedSeller?.shopTimingsEnabled ? parseSlotStartMinutes(selectedSeller.shopOpeningTime) : null;
        const closeMin = selectedSeller?.shopTimingsEnabled ? parseSlotStartMinutes(selectedSeller.shopClosingTime) : null;
        if (openMin !== null && closeMin !== null && openMin < closeMin) {
            const cutoffMin = advanceBookingCutoff.getHours() * 60 + advanceBookingCutoff.getMinutes();
            if (cutoffMin > closeMin) {
                const nextDay = new Date(advanceBookingCutoff);
                nextDay.setDate(nextDay.getDate() + 1);
                return formatLocalDate(nextDay);
            }
        }
        return formatLocalDate(advanceBookingCutoff);
    }, [advanceBookingCutoff, selectedSeller?.shopTimingsEnabled, selectedSeller?.shopOpeningTime, selectedSeller?.shopClosingTime]);

    const advanceNoticeLabel = React.useMemo(() => {
        const buffer = Number(selectedSeller?.advanceBookingBuffer) || 0;
        if (!selectedSeller?.advanceBookingBufferEnabled || buffer <= 0) return '';
        if (selectedSeller.advanceBookingBufferUnit === 'hours') {
            return `${buffer} hour${buffer === 1 ? '' : 's'}`;
        }
        const extraHours = Number.parseFloat(String(selectedSeller.advanceBookingBufferTime ?? 0)) || 0;
        return `${buffer} day${buffer === 1 ? '' : 's'}${extraHours > 0 ? ` + ${extraHours} hour${extraHours === 1 ? '' : 's'}` : ''}`;
    }, [selectedSeller?.advanceBookingBufferEnabled, selectedSeller?.advanceBookingBuffer, selectedSeller?.advanceBookingBufferUnit, selectedSeller?.advanceBookingBufferTime]);

    // Calculate maximum allowed booking date based on seller's advanceBookingBufferAfter (Days)
    const maxBookingDate = React.useMemo(() => {
        if (!selectedSeller?.advanceBookingBufferEnabled || !selectedSeller?.advanceBookingBufferAfter || Number(selectedSeller.advanceBookingBufferAfter) <= 0) {
            return undefined;
        }
        const maxDays = Number(selectedSeller.advanceBookingBufferAfter);
        const maxTime = new Date(bookingClock + maxDays * 24 * 60 * 60 * 1000);
        return formatLocalDate(maxTime);
    }, [bookingClock, selectedSeller?.advanceBookingBufferEnabled, selectedSeller?.advanceBookingBufferAfter]);

    // Check if a date is marked as shop closed / holiday (only if enabled on this seller)
    // Dates the seller blocked in the seller calendar (live from DB per date).
    const [sellerBlockedDates, setSellerBlockedDates] = useState({});
    useEffect(() => {
        const sellerId = selectedSeller?._id;
        const dates = [activeDate, multiInputDate].filter(d => d && sellerBlockedDates[d] === undefined);
        if (!sellerId || dates.length === 0) return;
        let cancelled = false;
        Promise.all(dates.map(d => axiosInstance.get(`/events/sellers/${sellerId}/booked-dates?date=${d}`)
            .then(res => [d, Boolean(res.data?.isBlocked)])
            .catch(() => [d, false])))
            .then(pairs => { if (!cancelled) setSellerBlockedDates(prev => ({ ...prev, ...Object.fromEntries(pairs) })); });
        return () => { cancelled = true; };
    }, [selectedSeller?._id, activeDate, multiInputDate, sellerBlockedDates]);

    // Live: seller blocks / unblocks a date -> update this screen right away.
    useEffect(() => {
        const sellerId = selectedSeller?._id;
        const token = getStoredAuthToken('auth_customer');
        if (!sellerId || !token) return undefined;
        const socket = getOrderSocket(token);
        if (!socket) return undefined;
        const onCalendarUpdated = (payload) => {
            if (String(payload?.sellerId) !== String(sellerId)) return;
            const list = Array.isArray(payload.blockedDates) ? payload.blockedDates : [];
            setSellerBlockedDates(prev => ({
                ...Object.fromEntries(Object.keys(prev).map(d => [d, list.includes(d)])),
                ...Object.fromEntries(list.map(d => [d, true])),
            }));
        };
        socket.on('seller_calendar_updated', onCalendarUpdated);
        return () => socket.off('seller_calendar_updated', onCalendarUpdated);
    }, [selectedSeller?._id]);

    const isDateClosed = React.useCallback((dateStr) => {
        if (!dateStr || !selectedSeller) return false;
        if (sellerBlockedDates[dateStr]) return true;
        if (!selectedSeller.shopHolidaysEnabled) return false;
        const closedDates = Array.isArray(selectedSeller.shopClosedDates) ? selectedSeller.shopClosedDates : [];
        return closedDates.includes(dateStr);
    }, [selectedSeller, sellerBlockedDates]);

    const isCurrentDateClosed = React.useMemo(() => {
        return Boolean(activeDate && isDateClosed(activeDate));
    }, [activeDate, isDateClosed]);

    // Seller's shop timing (Strict Operating Hours ON): shown to the customer and
    // booking time can only be picked between opening and closing time.
    const shopHours = React.useMemo(() => {
        if (!selectedSeller?.shopTimingsEnabled) return null;
        const openMin = parseSlotStartMinutes(selectedSeller.shopOpeningTime);
        const closeMin = parseSlotStartMinutes(selectedSeller.shopClosingTime);
        if (openMin === null || closeMin === null || openMin >= closeMin) return null;
        const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        return {
            openMin,
            closeMin,
            min: hhmm(openMin),
            max: hhmm(closeMin),
            label: `${selectedSeller.shopOpeningTime} - ${selectedSeller.shopClosingTime}`,
        };
    }, [selectedSeller?.shopTimingsEnabled, selectedSeller?.shopOpeningTime, selectedSeller?.shopClosingTime]);

    const isTimeWithinShopHours = React.useCallback((value) => {
        if (!shopHours || !value) return true;
        const startMin = parseSlotStartMinutes(value);
        if (startMin === null) return true;
        if (startMin < shopHours.openMin || startMin > shopHours.closeMin) return false;
        const endPart = String(value).split('-')[1];
        const endMin = endPart ? parseSlotStartMinutes(endPart) : null;
        return endMin === null || endMin <= shopHours.closeMin;
    }, [shopHours]);

    // Buffer check point: with shop timing ON a slot counts by its END time
    // ("10:30 AM - 10:40 PM" -> 10:40 PM); otherwise by its start (unchanged).
    const getBufferCheckMinutes = React.useCallback((value) => {
        const endPart = String(value || '').split('-')[1];
        if (shopHours && endPart) {
            const endMin = parseSlotStartMinutes(endPart);
            if (endMin !== null) return endMin;
        }
        return parseSlotStartMinutes(value);
    }, [shopHours]);

    const shopHoursError = shopHours ? `Please select a time within shop timing (${shopHours.label}).` : '';

    // Available time slots based on the specific seller's configured slots or opening & closing hours
    const sellerTimeSlots = React.useMemo(() => {
        if (Array.isArray(selectedSeller?.customTimeSlots) && selectedSeller.customTimeSlots.length > 0) {
            if (!shopHours) return selectedSeller.customTimeSlots;
            const insideShopHours = selectedSeller.customTimeSlots.filter(isTimeWithinShopHours);
            return insideShopHours.length > 0 ? insideShopHours : [shopHours.label];
        }

        const defaultSlots = [
            "07:00 AM - 08:00 AM", "08:00 AM - 09:00 AM", "09:00 AM - 10:00 AM",
            "10:00 AM - 11:00 AM", "11:00 AM - 12:00 PM", "12:00 PM - 01:00 PM",
            "01:00 PM - 02:00 PM", "02:00 PM - 03:00 PM", "03:00 PM - 04:00 PM",
            "04:00 PM - 05:00 PM", "05:00 PM - 06:00 PM", "06:00 PM - 07:00 PM",
            "07:00 PM - 08:00 PM", "08:00 PM - 09:00 PM", "09:00 PM - 10:00 PM",
            "10:00 PM - 11:00 PM"
        ];

        const openTime = selectedSeller?.shopOpeningTime;
        const closeTime = selectedSeller?.shopClosingTime;
        if (!openTime || !closeTime) return defaultSlots;

        const parseTimeToMinutes = (tStr) => {
            if (!tStr) return null;
            const parts = tStr.trim().split(' ');
            if (parts.length < 2) return null;
            const [time, modifier] = parts;
            const [h, m] = time.split(':');
            let hours = parseInt(h, 10);
            const minutes = parseInt(m, 10) || 0;
            if (hours === 12) {
                hours = modifier.toUpperCase() === 'PM' ? 12 : 0;
            } else if (modifier.toUpperCase() === 'PM') {
                hours += 12;
            }
            return hours * 60 + minutes;
        };

        const formatTime12h = (minutes) => {
            let h = Math.floor(minutes / 60);
            const m = minutes % 60;
            const period = h >= 12 ? 'PM' : 'AM';
            h = h % 12 || 12;
            return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
        };

        const openMin = parseTimeToMinutes(openTime);
        const closeMin = parseTimeToMinutes(closeTime);
        if (openMin === null || closeMin === null || openMin >= closeMin) return defaultSlots;

        return [`${formatTime12h(openMin)} - ${formatTime12h(closeMin)}`];
    }, [selectedSeller?.customTimeSlots, selectedSeller?.shopOpeningTime, selectedSeller?.shopClosingTime, shopHours, isTimeWithinShopHours]);

    // When the selected date is today, hide only slots whose start time is
    // inside the live advance-booking window. Future dates keep all slots.
    const bookableSellerTimeSlots = React.useMemo(() => {
        if (isBookingUpdate || !activeDate || !selectedSeller?.advanceBookingBufferEnabled || !(Number(selectedSeller.advanceBookingBuffer) > 0)) {
            return sellerTimeSlots;
        }
        if (activeDate > formatLocalDate(advanceBookingCutoff)) return sellerTimeSlots;

        return sellerTimeSlots.filter(slot => {
            const checkMinutes = getBufferCheckMinutes(slot);
            if (checkMinutes === null) return true;
            const slotAt = new Date(`${activeDate}T00:00:00`);
            slotAt.setHours(Math.floor(checkMinutes / 60), checkMinutes % 60, 0, 0);
            return slotAt.getTime() >= advanceBookingCutoff.getTime();
        });
    }, [isBookingUpdate, activeDate, advanceBookingCutoff, selectedSeller?.advanceBookingBuffer, selectedSeller?.advanceBookingBufferEnabled, sellerTimeSlots, getBufferCheckMinutes]);

    // Ensure the current booking type is valid for active permissions, else fallback to defaultBookingType
    const effectiveBookingType = (
        (activeEventInfo.bookingType === 'corporate' && isCorporateContactEnabled) ||
        (activeEventInfo.bookingType === 'couple' && isCoupleContactEnabled) ||
        (activeEventInfo.bookingType === 'individual' && isPrimaryContactEnabled)
    ) ? activeEventInfo.bookingType : defaultBookingType;

    const handleEventTypeChange = (val) => {
        if (currentState.setSelectedType) currentState.setSelectedType(val);
        setLocalSelectedType(val);
    };

    const handleDateChange = (val) => {
        if (currentState.setFilterDate) currentState.setFilterDate(val);
        setLocalFilterDate(val);
    };

    const handleEndDateChange = (val) => {
        if (currentState.setFilterEndDate) currentState.setFilterEndDate(val);
        setLocalFilterEndDate(val);
    };

    const handleTimeChange = (val) => {
        if (currentState.setFilterTime) currentState.setFilterTime(val);
        setLocalFilterTime(val);
    };

    const handleMultipleDatesChange = (updater) => {
        if (currentState.setFilterMultipleDates) currentState.setFilterMultipleDates(updater);
        setLocalFilterMultipleDates(updater);
    };

    const handleRemarksChange = (val) => {
        if (currentState.setFilterRemarks) currentState.setFilterRemarks(val);
        setLocalFilterRemarks(val);
    };

    const handleEventInfoFieldChange = (field, val) => {
        if (currentState.handleEventInfoChange) {
            currentState.handleEventInfoChange(field, val);
        }
        setLocalEventInfo(prev => ({ ...prev, [field]: val }));
        setLocalSavedInfo(false);
        if (isOfflineBooking) return; // offline: details are for the walk-in customer, not the logged-in profile
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(async () => {
            try {
                setLocalSavingInfo(true);
                await customerApi.updateProfile({ [field]: val || null });
                setLocalSavedInfo(true);
            } catch (err) {
                console.error("Failed to update profile", err);
            } finally {
                setLocalSavingInfo(false);
            }
        }, 800);
    };

    // Load event types if not already provided
    useEffect(() => {
        if (!currentState.eventTypes || currentState.eventTypes.length === 0) {
            eventConfigApi.getEventTypes()
                .then(res => setLocalEventTypes(Array.isArray(res) ? res : []))
                .catch(err => console.error("Error fetching event types", err));
        }
    }, [currentState.eventTypes]);

    // Load customer profile into eventInfo if not already populated
    useEffect(() => {
        if (!currentState.eventInfo && !isOfflineBooking) {
            customerApi.getProfile()
                .then(res => {
                    const p = res?.data?.result || {};
                    setLocalEventInfo(prev => ({
                        ...prev,
                        bookingType: p.bookingType || prev.bookingType || 'individual',
                        primaryContactName: p.name || prev.primaryContactName || '',
                        gender: p.gender || prev.gender || '',
                        dateOfBirth: p.dateOfBirth ? p.dateOfBirth.split('T')[0] : prev.dateOfBirth || '',
                        anniversaryDate: p.anniversaryDate ? p.anniversaryDate.split('T')[0] : prev.anniversaryDate || '',
                        functionLocation: p.functionLocation || prev.functionLocation || '',
                    }));
                })
                .catch(err => console.error("Error fetching profile", err));
        }
    }, [currentState.eventInfo]);

    const [products, setProducts] = useState([]);
    // This customer's customization products for this seller (private, made by the seller
    // after the quotation was approved). Shown below "Send Customization Request to Seller".
    const [customizationProducts, setCustomizationProducts] = useState([]);
    const [customizationReloadKey, setCustomizationReloadKey] = useState(0);

    // Plan My Event wishlist (separate from retail) - ids of saved products, from DB.
    const [eventWishIds, setEventWishIds] = useState(() => new Set());
    useEffect(() => {
        if (!getStoredAuthToken('auth_customer') || isOfflineBooking) return;
        axiosInstance.get('/wishlist/events', { params: { idsOnly: 'true' } })
            .then((res) => setEventWishIds(new Set((res.data?.result?.products || []).map(String))))
            .catch(() => {});
    }, []);
    const toggleEventWish = async (product) => {
        if (!getStoredAuthToken('auth_customer')) {
            toast.error('Please login to save to your wishlist');
            return;
        }
        try {
            const res = await axiosInstance.post('/wishlist/events/toggle', { productId: product._id });
            const result = res.data?.result || {};
            setEventWishIds(new Set((result.products || []).map(String)));
            toast.success(result.added ? 'Added to Plan My Event wishlist' : 'Removed from Plan My Event wishlist');
        } catch (error) {
            toast.error(error?.response?.data?.message || 'Could not update wishlist');
        }
    };
    const [isLoadingProducts, setIsLoadingProducts] = useState(true);
    const [selectedProducts, setSelectedProducts] = useState([]);
    const [imagePreview, setImagePreview] = useState(null);
    const [zoomLevel, setZoomLevel] = useState(1);
    const selectedProductsStorageKey = onlineBookingEdit ? `jalapino_online_booking_edit_products_${onlineBookingEdit._id}` : `${isOfflineBooking ? 'jalapino_offline_event_products_' : 'jalapino_plan_event_products_'}${selectedSeller?._id || 'seller'}`;

    useEffect(() => { selectedProductsRef.current = selectedProducts; }, [selectedProducts]);
    useEffect(() => { if (!imagePreview) stopQtyHold(); }, [imagePreview]);
    useEffect(() => () => stopQtyHold(), []);

    const [failedImages, setFailedImages] = useState(new Set());
    const [isFullScreenImage, setIsFullScreenImage] = useState(false);
    // Full-screen photo: swipe / mouse drag / side-scroll to change photo (like retail).
    const swipeStartXRef = useRef(null);
    const wheelLockRef = useRef(0);
    // Product popup +/-: mouse ko button par rakhne se qty apne aap badhti/ghatti hai, hatane par ruk jaati hai.
    const qtyHoldTimerRef = useRef(null);
    const selectedProductsRef = useRef([]);
    // Mobile auto mode: which button (+1 / -1) is running after a tap (null = stopped).
    const qtyAutoDirRef = useRef(null);
    const [qtyAutoDir, setQtyAutoDir] = useState(null);
    const stopQtyHold = () => {
        if (qtyHoldTimerRef.current) {
            clearTimeout(qtyHoldTimerRef.current);
            qtyHoldTimerRef.current = null;
        }
        if (qtyAutoDirRef.current !== null) {
            qtyAutoDirRef.current = null;
            setQtyAutoDir(null);
        }
    };
    // Mobile: no mouse -> 1 tap starts auto increase / decrease, next tap stops (skips the extra click).
    const qtyTouchFiredRef = useRef(false);
    const startQtyHold = (product, change, fromTouch = false) => {
        stopQtyHold();
        const variantKey = product.selectedVariant?.sku || product.selectedVariant?.name || 'default';
        const getQty = () => {
            const entry = selectedProductsRef.current.find(p => p._id === product._id && (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === variantKey);
            return Number(entry?.quantity) || 0;
        };
        let lastQty = null;
        const tick = (delay) => {
            qtyHoldTimerRef.current = setTimeout(() => {
                const qty = getQty();
                // Item hat gaya, ya qty change nahi hui (limit aa gayi) -> ruk jao
                if (qty <= 0 || qty === lastQty) { stopQtyHold(); return; }
                if (change > 0) {
                    const capConfig = getProductCapacityConfig(product, product.selectedVariant);
                    if (capConfig && capConfig.maximum > 0 && getBookedVariantUsage(product, product.selectedVariant) + qty >= capConfig.maximum) { stopQtyHold(); return; }
                }
                lastQty = qty;
                if (fromTouch) qtyTouchFiredRef.current = true;
                handleProductQuantityChange(product, change);
                tick(150);
            }, delay);
        };
        tick(400);
    };
    const [modalSelectedVariant, setModalSelectedVariant] = useState(null);
    const [ticketSoldMap, setTicketSoldMap] = useState({});
    const [selectedShop, setSelectedShop] = useState(null);
    const [productVariantUsageBySlot, setProductVariantUsageBySlot] = useState({});
    const [productVariantUsageByDate, setProductVariantUsageByDate] = useState({});
    const [shopUsageBySlot, setShopUsageBySlot] = useState({});
    const [selectedAddOns, setSelectedAddOns] = useState({});

    // From a Plan My Event reel "Details": open that product's popup (same as clicking the product).
    useEffect(() => {
        const wantId = currentState.openProductId;
        if (!wantId || products.length === 0) return;
        const target = products.find(p => String(p._id) === String(wantId));
        if (target) openProductGallery(target);
        if (typeof currentState.clearOpenProductId === 'function') currentState.clearOpenProductId();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentState.openProductId, products]);

    const openProductGallery = (product) => {
        const imagesSet = new Set();
        const images = [];

        const addImage = (img) => {
            if (typeof img === 'string') {
                const cleanedImg = img.trim();
                if (cleanedImg && !cleanedImg.includes('undefined') && !cleanedImg.includes('null') && cleanedImg !== '[]') {
                    const resolved = resolveProductImageUrl(cleanedImg);
                    const baseUrl = import.meta.env.VITE_API_URL ? import.meta.env.VITE_API_URL.replace(/\/$/, "") : "";
                    if (resolved && resolved !== baseUrl && resolved !== `${baseUrl}/`) {
                        if (!imagesSet.has(resolved)) {
                            imagesSet.add(resolved);
                            images.push(resolved);
                        }
                    }
                }
            }
        };

        addImage(product.mainImage);
        if (Array.isArray(product.galleryImages)) {
            product.galleryImages.forEach(addImage);
        }

        if (images.length > 0) {
            const currentlySelected = selectedProducts.find(p => p._id === product._id);
            const initialVariant = currentlySelected?.selectedVariant
                || (product.variants && product.variants.length > 0 ? product.variants[0] : null);

            if (currentlySelected?.selectedAddOns && Array.isArray(currentlySelected.selectedAddOns)) {
                const key = `${product._id}_${initialVariant?.sku || initialVariant?.name || 'default'}`;
                // Only load optional/click-box add-ons that actually still exist on the variant
                const availableClickBoxNames = new Set((initialVariant?.clickBoxAddOns || product.clickBoxAddOns || []).map(a => a.name?.trim().toLowerCase()));
                const optionalAddOns = currentlySelected.selectedAddOns.filter(a => !a.isFixed && availableClickBoxNames.has(a.name?.trim().toLowerCase()));
                setSelectedAddOns(prev => ({
                    ...prev,
                    [key]: optionalAddOns
                }));
            } else {
                const key = `${product._id}_${initialVariant?.sku || initialVariant?.name || 'default'}`;
                setSelectedAddOns(prev => ({
                    ...prev,
                    [key]: []
                }));
            }

            setImagePreview({ images, activeIndex: 0, name: product.name, product: product });
            setModalSelectedVariant(initialVariant);
            setZoomLevel(1);
            setFailedImages(new Set());
            setIsFullScreenImage(false);
        }
    };






    useEffect(() => {
        if (!imagePreview) return undefined;
        const handleGalleryKeyDown = (event) => {
            if (event.key === 'Escape') setImagePreview(null);
            if (event.key === 'ArrowRight') {
                setImagePreview(current => ({
                    ...current,
                    activeIndex: (current.activeIndex + 1) % current.images.length,
                }));
            }
            if (event.key === 'ArrowLeft') {
                setImagePreview(current => ({
                    ...current,
                    activeIndex: (current.activeIndex - 1 + current.images.length) % current.images.length,
                }));
            }
        };
        window.addEventListener('keydown', handleGalleryKeyDown);
        return () => window.removeEventListener('keydown', handleGalleryKeyDown);
    }, [imagePreview]);

    // Customization States
    const [themePreference, setThemePreference] = useState('');
    const [colorPreferences, setColorPreferences] = useState([]);
    const [colorInput, setColorInput] = useState('');
    const [materialPreference, setMaterialPreference] = useState('');
    const [isCustomizationRequested, setIsCustomizationRequested] = useState(false);
    const [referencePhoto, setReferencePhoto] = useState(null);
    const [isUploadingReferencePhoto, setIsUploadingReferencePhoto] = useState(false);
    const [formDate, setFormDate] = useState(eventData?.date || '');
    const [formTime, setFormTime] = useState(eventData?.time || '');
    const [isDateBooked, setIsDateBooked] = useState(false);
    const [isCheckingDate, setIsCheckingDate] = useState(false);

    const [customNotes, setCustomNotes] = useState('');
    const [customBudget, setCustomBudget] = useState('');
    const [productPage, setProductPage] = useState(1);
    const PRODUCTS_PER_PAGE = 10;
    // Seller's products: subcategory filter + search (on the products loaded from DB).
    const [productSubFilter, setProductSubFilter] = useState('all');
    const [productSearch, setProductSearch] = useState('');
    const [productSubOpen, setProductSubOpen] = useState(false);

    // Customization options enabled by admin for this seller, read fresh from DB
    // (so a toggle change in admin shows up without searching again).
    const [liveSellerSettings, setLiveSellerSettings] = useState(null);
    const sellerCfg = React.useMemo(() => ({ ...(selectedSeller || {}), ...(liveSellerSettings || {}) }), [selectedSeller, liveSellerSettings]);
    const [isSendingCustomization, setIsSendingCustomization] = useState(false);

    // Chat States
    const [messages, setMessages] = useState([]);
    const [chatSessionId, setChatSessionId] = useState(null);
    const [chatInput, setChatInput] = useState('');
    const chatContainerRef = useRef(null);
    const socketRef = useRef(null);

    useEffect(() => {
        if (!eventData || !selectedSeller) {
            if (!embeddedState) navigate('/plan-my-event');
            return;
        }

        // Fetch products
        const fetchSellerProducts = async () => {
            setIsLoadingProducts(true);
            try {
                // Fetch catalog products filtered by this seller
                const productParams = new URLSearchParams({ sellerId: selectedSeller._id, limit: '100', module: 'plan_my_event' });
                if (eventData?.lat && eventData?.lng) {
                    productParams.set('lat', eventData.lat);
                    productParams.set('lng', eventData.lng);
                }
                if (eventData?.location) productParams.set('location', eventData.location);
                // Offline booking: the seller's own shop address (zone-wise products of this seller).
                else if (isOfflineBooking && selectedSeller?.address) productParams.set('location', selectedSeller.address);
                const response = await axiosInstance.get(`/products?${productParams.toString()}`);
                const responseData = response.data?.result || response.data?.results || response.data?.data || [];
                const sellerProducts = Array.isArray(responseData) ? responseData : (responseData.items || []);
                setProducts(sellerProducts);
                setProductSubFilter('all');
                setProductSearch('');
                let myCustomizationProducts = [];
                if (user?._id && !isOfflineBooking) {
                    try {
                        const cr = await axiosInstance.get('/customizations/my', { params: { sellerId: selectedSeller._id } });
                        const crList = cr.data?.results || cr.data?.result || [];
                        const todayStr = new Date().toLocaleDateString('en-CA');
                        myCustomizationProducts = (Array.isArray(crList) ? crList : [])
                            .filter(r => !(r.eventDate && String(r.eventDate).slice(0, 10) < todayStr && !r.paymentMode && !(Number(r.amountPaid) > 0)))
                            .flatMap(r => r.customizationProducts || []);
                    } catch { /* not logged in / network */ }
                }
                setCustomizationProducts(myCustomizationProducts);

                // Fetch dynamic booked ticket capacity for ticket products
                const ticketProducts = sellerProducts.filter(p => p.tickets?.length > 0);
                if (ticketProducts.length > 0) {
                    Promise.all(ticketProducts.map(p =>
                        axiosInstance.get(`/general-booking/capacity/${p._id}${activeDate ? `?date=${activeDate}` : ''}`)
                            .then(res => ({ id: p._id, count: res.data?.result?.bookedCount || 0 }))
                            .catch(() => ({ id: p._id, count: 0 }))
                    )).then(results => {
                        const mapping = {};
                        results.forEach(r => { mapping[r.id] = r.count; });
                        setTicketSoldMap(mapping);
                    }).catch(() => { });
                }
                try {
                    const savedSelection = JSON.parse(sessionStorage.getItem(selectedProductsStorageKey) || '[]');
                    const productsMap = new Map([...sellerProducts, ...myCustomizationProducts].map(p => [String(p._id), p]));
                    const restored = [];
                    for (const item of savedSelection) {
                        const baseProduct = productsMap.get(String(item.productId));
                        if (baseProduct) {
                            const activeVariant = item.selectedVariant
                                ? baseProduct.variants?.find(v => (v.sku || v.name) === (item.selectedVariant.sku || item.selectedVariant.name)) || item.selectedVariant
                                : baseProduct.variants?.[0];
                            const availableAddOnNames = new Set([
                                ...(activeVariant?.fixedAddOns || baseProduct.fixedAddOns || []).map(a => a.name?.trim().toLowerCase()),
                                ...(activeVariant?.clickBoxAddOns || baseProduct.clickBoxAddOns || []).map(a => a.name?.trim().toLowerCase())
                            ]);
                            const sanitizedAddOns = Array.isArray(item.selectedAddOns)
                                ? item.selectedAddOns.filter(a => availableAddOnNames.has(a.name?.trim().toLowerCase()))
                                : [];

                            restored.push({
                                ...baseProduct,
                                quantity: Number(item.quantity) || 1,
                                selectedColors: item.selectedColors || [],
                                ...(activeVariant ? { selectedVariant: activeVariant } : {}),
                                ...(item.price !== undefined ? { price: item.price } : {}),
                                ...(item.salePrice !== undefined ? { salePrice: item.salePrice } : {}),
                                selectedAddOns: sanitizedAddOns
                            });
                        }
                    }
                    setSelectedProducts(restored);
                } catch {
                    setSelectedProducts([]);
                }
            } catch (error) {
                console.error("Failed to fetch seller products:", error);
            } finally {
                setIsLoadingProducts(false);
            }
        };

        fetchSellerProducts();

        // Connect Socket Chat
        const token = getStoredAuthToken('auth_customer');
        let currentSocket = null;
        let currentRoom = null;

        if (token && user?._id && !isOfflineBooking) {
            currentRoom = `seller_chat_${selectedSeller._id}_${user._id}`;
            const socket = getOrderSocket(token);
            if (socket) {
                socketRef.current = socket;
                currentSocket = socket;
                socket.emit('join_room', currentRoom);

                socket.on('chat_message', (msg) => {
                    if (msg?.room && msg.room !== currentRoom) return;
                    if (msg?.sessionId) setChatSessionId(msg.sessionId);
                    // Own messages are already shown when sent: just attach the saved id.
                    if (msg?.sender === 'customer') {
                        setMessages(prev => {
                            const idx = [...prev].reverse().findIndex(m => m.sender === 'customer' && !m._id && m.text === msg.text);
                            if (idx === -1) {
                                if (prev.some(m => String(m._id || m.id) === String(msg.id))) return prev;
                                return [...prev, { ...msg, _id: msg.id }];
                            }
                            const realIdx = prev.length - 1 - idx;
                            const next = [...prev];
                            next[realIdx] = { ...next[realIdx], _id: msg.id };
                            return next;
                        });
                        return;
                    }
                    setMessages(prev => [...prev, {
                        ...msg,
                        time: msg.time || new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    }]);
                });
            }
        }

        // Fetch chat history
        const fetchChatHistory = async () => {
            try {
                const res = await axiosInstance.get(`/chats/session?sellerId=${selectedSeller._id}`);
                if (res.data?.sellerSettings) setLiveSellerSettings(res.data.sellerSettings);
                if (res.data?.status && res.data.result) {
                    setChatSessionId(res.data.result._id || null);
                    setMessages(res.data.result.messages || []);
                } else {
                    // Default welcome message if no history
                    setMessages([{ id: 1, sender: 'seller', text: `Hello! Thanks for choosing ${selectedSeller?.shopName || selectedSeller?.name}. Let us know if you have any custom requests for your ${eventData?.eventType || 'event'}!`, time: 'Just now' }]);
                }
            } catch (err) {
                console.error("Failed to fetch chat history:", err);
            }
        };

        if (user?._id && !isOfflineBooking) {
            fetchChatHistory();
        }

        return () => {
            if (currentSocket && currentRoom) {
                currentSocket.emit('leave_room', currentRoom);
                currentSocket.off('chat_message');
            }
        };
    }, [eventData, selectedSeller, navigate, user, selectedProductsStorageKey]);

    // Fetch booking usage for the selected date. Time slots remain selectable;
    // availability is resolved when a product variant is selected.
    useEffect(() => {
        if (!selectedSeller?._id || !activeDate) {
            setProductVariantUsageBySlot({});
            setProductVariantUsageByDate({});
            setShopUsageBySlot({});
            return;
        }
        let cancelled = false;
        const fetchVariantUsage = async () => {
            try {
                // Offline booking opened with invoice "Edit": its own slot must not show as booked.
                let editId = '';
                if (isOfflineBooking) { try { editId = JSON.parse(sessionStorage.getItem('jalapino_offline_booking_edit') || 'null')?._id || ''; } catch { editId = ''; } }
                else if (onlineBookingEdit) editId = onlineBookingEdit._id; // online booking opened from Orders "Edit" / seller "Update Bill"
                const res = await axiosInstance.get(`/events/slots/${selectedSeller._id}?date=${encodeURIComponent(activeDate)}${editId ? `&editBookingId=${editId}` : ''}`);
                if (!cancelled) {
                    setProductVariantUsageBySlot(res.data?.result?.productVariantUsageBySlot || {});
                    setProductVariantUsageByDate(res.data?.result?.productVariantUsageByDate || {});
                    setShopUsageBySlot(res.data?.result?.shopUsageBySlot || {});
                }
            } catch {
                if (!cancelled) {
                    setProductVariantUsageBySlot({});
                    setProductVariantUsageByDate({});
                    setShopUsageBySlot({});
                }
            }
        };
        fetchVariantUsage();
        const refreshTimer = setInterval(fetchVariantUsage, 30 * 1000);
        return () => {
            cancelled = true;
            clearInterval(refreshTimer);
        };
    }, [selectedSeller?._id, activeDate]);

    useEffect(() => {
        if (isLoadingProducts) return;
        try {
            if (selectedProducts.length === 0) {
                sessionStorage.removeItem(selectedProductsStorageKey);
            } else {
                sessionStorage.setItem(selectedProductsStorageKey, JSON.stringify(
                    selectedProducts.map(({ _id, quantity, selectedColors = [], selectedVariant, price, salePrice, selectedAddOns = [] }) => ({
                        productId: _id,
                        quantity,
                        selectedColors,
                        selectedVariant,
                        price,
                        salePrice,
                        selectedAddOns
                    }))
                ));
            }
        } catch (error) {
            console.warn('Could not preserve selected event products:', error);
        }
    }, [selectedProducts, selectedProductsStorageKey, isLoadingProducts]);

    // Check date availability
    useEffect(() => {
        const checkAvailability = async () => {
            if (!formDate || !selectedCategories || selectedCategories.length === 0) {
                setIsDateBooked(false);
                return;
            }

            setIsCheckingDate(true);
            try {
                // If the backend has a specific endpoint we'd use it, 
                // for now we can check the search API if this seller shows up for this date
                const catId = selectedCategories[0]._id;
                const res = await axiosInstance.get(`/events/sellers/search?categoryId=${catId}&date=${formDate}`);
                const availableSellers = res.data?.result || [];

                // If seller is not in available sellers list, they are booked
                const isAvailable = availableSellers.some(s => s._id === selectedSeller._id);
                setIsDateBooked(!isAvailable);
            } catch (err) {
                console.error("Failed to check date availability", err);
                setIsDateBooked(false); // Default to false on error so we don't block
            } finally {
                setIsCheckingDate(false);
            }
        };

        const timeoutId = setTimeout(() => {
            checkAvailability();
        }, 500);

        return () => clearTimeout(timeoutId);
    }, [formDate, selectedCategories, selectedSeller._id]);

    useEffect(() => {
        if (chatContainerRef.current) {
            chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
        }
    }, [messages]);

    // Customization request goes to the seller's Messages (existing chat, saved in DB),
    // separate from the booking.
    const handleSendCustomization = async () => {
        const lines = [
            sellerCfg?.quoteThemeSelection && materialPreference ? `Decoration Type: ${materialPreference}` : '',
            sellerCfg?.quoteColorCombination && colorPreferences.length > 0 ? `Colors: ${colorPreferences.join(', ')}` : '',
            sellerCfg?.quoteThemeSelection && themePreference.trim() ? `Theme: ${themePreference.trim()}` : '',
            sellerCfg?.quoteBudgetSelection && Number(customBudget) > 0 ? `Budget: ₹${Number(customBudget).toLocaleString('en-IN')}` : '',
            sellerCfg?.quoteReferencePhotoUpload && referencePhoto?.url ? `Reference Photo: ${referencePhoto.url}` : '',
            sellerCfg?.quoteCustomerNotes && customNotes.trim() ? `Notes: ${customNotes.trim()}` : '',
        ].filter(Boolean);
        if (lines.length === 0) {
            toast.error('Please fill at least one customization detail.');
            return;
        }
        if (!user?._id) {
            toast.error('Please login to send your customization request.');
            return;
        }
        if (isUploadingReferencePhoto) {
            toast.error('Please wait, reference image is still uploading.');
            return;
        }
        // Booking Date & Time Slot chosen at the top (same as a booking) go with the request.
        // Date & time slot are chosen when the customization product is booked (normal booking
        // flow); if already selected at the top they are sent only as the customer's preference.
        const customizationDate = activeDate || activeMultipleDates?.[0]?.date || '';
        const customizationTime = activeTime || activeMultipleDates?.[0]?.time || '';
        setIsSendingCustomization(true);
        // Saved as a separate Customization request (not a booking); the server also
        // posts it in the chat with the reference photo.
        try {
            await axiosInstance.post('/customizations', {
                sellerId: selectedSeller._id,
                eventDate: customizationDate,
                eventTime: customizationTime,
                details: {
                    decorationType: sellerCfg?.quoteThemeSelection ? materialPreference : '',
                    colors: sellerCfg?.quoteColorCombination ? colorPreferences : [],
                    theme: sellerCfg?.quoteThemeSelection ? themePreference : '',
                    budget: sellerCfg?.quoteBudgetSelection ? customBudget : '',
                    referencePhotoUrl: sellerCfg?.quoteReferencePhotoUpload ? (referencePhoto?.url || '') : '',
                    notes: sellerCfg?.quoteCustomerNotes ? customNotes : '',
                },
            });
        } catch (error) {
            toast.error(error?.response?.data?.message || 'Could not send customization request');
            setIsSendingCustomization(false);
            return;
        }
        toast.success('Customization request sent. The seller\'s quotation will show below.');
        setCustomizationReloadKey(k => k + 1);
        setMaterialPreference('');
        setColorPreferences([]);
        setThemePreference('');
        setCustomBudget('');
        setReferencePhoto(null);
        setCustomNotes('');
        setIsSendingCustomization(false);
    };

    const handleSendMessage = () => {
        if (!chatInput.trim()) return;

        const newMsg = {
            id: Date.now(),
            sender: 'customer',
            text: chatInput,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        };

        setMessages(prev => [...prev, newMsg]);

        // Emit through socket
        if (socketRef.current && user?._id) {
            socketRef.current.emit('send_chat_message', {
                room: `seller_chat_${selectedSeller._id}_${user._id}`,
                text: chatInput,
                senderId: 'customer',
                customerId: user._id,
                sellerId: selectedSeller._id
            });
        }

        setChatInput('');
    };

    const getProductCapacityConfig = (product, variant) => {
        if (!selectedSeller?.capacityEnabled) return null;
        const variantCode = (variant?.uniqueCode || product?.uniqueCode || '').trim();
        const variantShopNo = variant?.shopNo || product?.shopNo;

        // Capacity belongs to the product variant. Seller shop settings are only
        // used when the product is created; they are never used as a runtime fallback.
        if (!variantCode) {
            return null;
        }

        // Shop/Hall variants read Min/Max/type from the seller's CURRENT shop row
        // (same source the shop lock uses), so limits set later in the seller
        // profile still apply even if the product variant copy is empty/old.
        const isShopVariant = String(variant?.capacityType || product?.capacityType || '').toUpperCase().includes('SHOP');
        const shopRow = isShopVariant ? (selectedSeller?.shopsAtLocation || []).find(s =>
            String(s.uniqueCode || '').trim().toUpperCase() === variantCode.toUpperCase()) : null;
        const src = shopRow || variant;
        const minimum = Number(src?.minimum || variant?.minimum || product?.minimum || 0);
        const maximum = Number(src?.maximum || variant?.maximum || product?.maximum || 0);
        const totalCap = Number(src?.totalCapacity || variant?.totalCapacity || product?.totalCapacity || 0);
        const maxLimit = maximum > 0 ? maximum : (totalCap > 0 ? totalCap : 0);
        const bookingType = String(src?.bookingType || variant?.bookingType || product?.bookingType || 'MULTIPLE').toUpperCase();
        const capacityType = String(variant?.capacityType || product?.capacityType || 'PRODUCT CAPACITY').toUpperCase();

        // Shop-capacity variants: date/slot locking is handled only by the shop
        // check (isShopSlotBooked). Here we only expose the shop row's Min/Max so
        // the quantity is shown and bounded. Shop codes never appear in product
        // date usage, so this never mixes with product capacity.
        if (capacityType.includes('SHOP') && minimum === 0 && maxLimit === 0) return null;

        // SINGLE product capacity must stay active even when Min/Max are left empty,
        // so the variant shows "already booked" after one booking on the date.
        if (minimum === 0 && maxLimit === 0 && bookingType !== 'SINGLE') {
            return null;
        }

        return {
            enabled: true,
            minimum: minimum > 0 ? minimum : 1,
            maximum: maxLimit,
            bookingType,
            capacityType,
            uniqueCode: variantCode,
            shopNo: variantShopNo || ''
        };
    };

    // Product capacity usage is counted per UNIQUE CODE for the selected date.
    const getBookedVariantUsage = (product, variant) => {
        const code = String(variant?.uniqueCode || product?.uniqueCode || '').trim().toUpperCase();
        if (!code) return 0;
        return Number(productVariantUsageByDate?.[code] || 0);
    };

    const isShopCapacityVariant = (product, variant) => {
        const capacityType = String(variant?.capacityType || product?.capacityType || '').trim().toUpperCase();
        return capacityType.includes('SHOP');
    };

    const getShopForProductVariant = (product, variant) => {
        const shops = Array.isArray(selectedSeller?.shopsAtLocation) ? selectedSeller.shopsAtLocation : [];
        const code = String(variant?.uniqueCode || product?.uniqueCode || '').trim().toUpperCase();
        const shopNo = String(variant?.shopNo || product?.shopNo || '').trim();
        return shops.find(shop =>
            (code && String(shop.uniqueCode || '').trim().toUpperCase() === code) ||
            (shopNo && String(shop.shopNo || '').trim() === shopNo)
        ) || null;
    };

    const isShopSlotBooked = (product, variant) => {
        if (!selectedSeller?.capacityEnabled || !isShopCapacityVariant(product, variant) || !activeDate || !activeTime) return false;
        const shop = getShopForProductVariant(product, variant) || selectedShop;
        if (!shop) return false;
        const shopKey = String(shop.uniqueCode || '').trim().toUpperCase() || `SHOP_NO:${String(shop.shopNo || '').trim()}`;
        const type = String(shop.bookingType || 'MULTIPLE').toUpperCase();
        const shopUsage = shopUsageBySlot?.[shopKey] || {};
        const used = Number(shopUsage?.[String(activeTime).trim()] || 0);
        const usedOnDate = Object.values(shopUsage).some(count => Number(count) > 0);
        return type === 'SINGLE' ? usedOnDate : used > 0;
    };

    const isVariantBooked = (product, variant) => {
        if (isShopSlotBooked(product, variant)) return true;
        const capacity = getProductCapacityConfig(product, variant);
        const used = getBookedVariantUsage(product, variant);
        if (used <= 0) return false;
        if (String(capacity?.bookingType || '').toUpperCase() === 'SINGLE') return true;

        // Multiple shops can accept bookings until their configured maximum;
        // the next booking must still be able to satisfy the configured minimum.
        const remaining = Number(capacity?.maximum || 0) - used;
        return Number(capacity?.maximum || 0) > 0 && remaining < Number(capacity?.minimum || 1);
    };

    const getVariantUnavailableMessage = (product, variant) => {
        if (isShopSlotBooked(product, variant)) {
            return 'This variant is already booked on this date and time slot.';
        }
        const capacity = getProductCapacityConfig(product, variant);
        return String(capacity?.bookingType || '').toUpperCase() === 'SINGLE'
            ? 'This variant is already booked on this date.'
            : 'This product is already fully booked on this date.';
    };

    // Automatically derive selectedShop from selectedProducts that have a shop attached
    const activeSelectedShop = React.useMemo(() => {
        if (!selectedSeller?.capacityEnabled) return null;
        const shops = Array.isArray(selectedSeller?.shopsAtLocation) ? selectedSeller.shopsAtLocation : [];
        if (shops.length === 0) return null;

        for (const p of selectedProducts) {
            const variant = p.selectedVariant || p.variants?.[0];
            if (!isShopCapacityVariant(p, variant)) continue;
            const code = String(variant?.uniqueCode || p?.uniqueCode || '').trim().toUpperCase();
            const shopNo = String(variant?.shopNo || p?.shopNo || '').trim();
            const found = shops.find(s =>
                (code && String(s.uniqueCode || '').trim().toUpperCase() === code) ||
                (shopNo && String(s.shopNo || '').trim() === shopNo)
            );
            if (found) return found;
        }
        return selectedShop || null;
    }, [selectedProducts, selectedSeller?.capacityEnabled, selectedSeller?.shopsAtLocation, selectedShop]);

    const getFixedAddOnsForProduct = (product, variant) => {
        const activeVariant = variant || product?.selectedVariant || product?.variants?.[0];
        const hasAddOn = Boolean(activeVariant?.hasAddOn || product?.hasAddOn);
        if (!hasAddOn) return [];

        let fixedList = [];
        if (Array.isArray(activeVariant?.fixedAddOns)) {
            fixedList = activeVariant.fixedAddOns;
        } else if (Array.isArray(product?.fixedAddOns)) {
            fixedList = product.fixedAddOns;
        } else if ((activeVariant?.addOnType || product?.addOnType) === 'fixed') {
            fixedList = activeVariant?.addOns || product?.addOns || [];
        }
        return fixedList
            .filter(item => item && (item.name?.trim() || item.price > 0))
            .map(a => ({ ...a, isFixed: true }));
    };

    const handleProductQuantityChange = (product, change) => {
        // Products added from the catalog card may not carry selectedVariant yet;
        // fall back to the first variant so its unique code / capacity always apply.
        const activeVariant = product.selectedVariant || product.variants?.[0];
        const capConfig = getProductCapacityConfig(product, activeVariant);

        // Strong lock: never allow adding/increasing a variant that is already booked.
        if (change > 0 && isVariantBooked(product, activeVariant)) {
            toast.error(getVariantUnavailableMessage(product, activeVariant));
            return;
        }

        setSelectedProducts(prev => {
            const variantKey = product.selectedVariant?.sku || product.selectedVariant?.name || 'default';
            const selectedProduct = prev.find(p => p._id === product._id && (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === variantKey);
            const currentQty = selectedProduct?.quantity || 0;
            // Other cart lines (any product/variant) with the same unique code share
            // the same date capacity (backend sums them the same way).
            const thisCode = String(activeVariant?.uniqueCode || product.uniqueCode || '').trim().toUpperCase();
            const otherCartQty = !thisCode ? 0 : prev
                .filter(p => String((p.selectedVariant || p.variants?.[0])?.uniqueCode || p.uniqueCode || '').trim().toUpperCase() === thisCode
                    && !(p._id === product._id && (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === variantKey))
                .reduce((sum, p) => sum + (Number(p.quantity) || 0), 0);

            if (currentQty === 0 && change > 0) {
                const initialQty = (capConfig && capConfig.minimum > 0) ? capConfig.minimum : 1;
                const used = getBookedVariantUsage(product, activeVariant) + otherCartQty;
                if (capConfig?.maximum > 0 && used + initialQty > capConfig.maximum) {
                    toast.error(`Only ${Math.max(0, capConfig.maximum - used)} capacity left for this variant`);
                    return prev;
                }
                const autoFixedAddOns = getFixedAddOnsForProduct(product, activeVariant);
                const existingAddOns = Array.isArray(product.selectedAddOns) ? product.selectedAddOns : [];
                // Merge if not already present
                const fixedNames = new Set(existingAddOns.map(a => a.name?.trim().toLowerCase()));
                const mergedAddOns = [
                    ...existingAddOns,
                    ...autoFixedAddOns.filter(f => !fixedNames.has(f.name?.trim().toLowerCase()))
                ];
                return [...prev, { ...product, selectedVariant: activeVariant, quantity: initialQty, selectedAddOns: mergedAddOns }];
            }

            if (change > 0) {
                const used = getBookedVariantUsage(product, activeVariant) + otherCartQty;
                if (capConfig && capConfig.maximum > 0 && (used + currentQty + change) > capConfig.maximum) {
                    toast.error(`Maximum allowed capacity is ${capConfig.maximum}`);
                    return prev;
                }
                const nextQuantity = currentQty + change;
                return prev.map(p => {
                    const pVariantKey = p.selectedVariant?.sku || p.selectedVariant?.name || 'default';
                    if (p._id === product._id && pVariantKey === variantKey) {
                        return {
                            ...p,
                            quantity: nextQuantity,
                            selectedAddOns: product.selectedAddOns !== undefined ? product.selectedAddOns : p.selectedAddOns,
                            price: product.price !== undefined ? product.price : p.price
                        };
                    }
                    return p;
                });
            } else if (change < 0) {
                if (capConfig && capConfig.minimum > 1 && currentQty <= capConfig.minimum) {
                    // Clicking minus at minimum removes the item
                    return prev.filter(p => !(p._id === product._id && (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === variantKey));
                }
                const nextQuantity = currentQty + change;
                if (nextQuantity <= 0) {
                    return prev.filter(p => !(p._id === product._id && (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === variantKey));
                }
                return prev.map(p => {
                    const pVariantKey = p.selectedVariant?.sku || p.selectedVariant?.name || 'default';
                    if (p._id === product._id && pVariantKey === variantKey) {
                        return { ...p, quantity: nextQuantity };
                    }
                    return p;
                });
            }

            return prev;
        });
    };

    const handleProductSelection = (product) => {
        const activeVariant = product.selectedVariant || product.variants?.[0];
        const capConfig = getProductCapacityConfig(product, activeVariant);
        const initialQty = (capConfig && capConfig.minimum > 0) ? capConfig.minimum : 1;
        const autoFixedAddOns = getFixedAddOnsForProduct(product, activeVariant);
        const existingAddOns = Array.isArray(product.selectedAddOns) ? product.selectedAddOns : [];
        const fixedNames = new Set(existingAddOns.map(a => a.name?.trim().toLowerCase()));
        const mergedAddOns = [
            ...existingAddOns,
            ...autoFixedAddOns.filter(f => !fixedNames.has(f.name?.trim().toLowerCase()))
        ];

        const variantKey = activeVariant?.sku || activeVariant?.name || 'default';
        setSelectedProducts(prev => prev.some(p => p._id === product._id && (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === variantKey)
            ? prev.filter(p => !(p._id === product._id && (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === variantKey))
            : [...prev, { ...product, selectedVariant: activeVariant, quantity: initialQty, selectedColors: [], selectedAddOns: mergedAddOns }]);
    };

    const handleProductColorToggle = (productId, color) => {
        setSelectedProducts(prev => prev.map(product => {
            if (product._id !== productId) return product;
            const selectedColors = product.selectedColors || [];
            return {
                ...product,
                selectedColors: selectedColors.includes(color)
                    ? selectedColors.filter(selectedColor => selectedColor !== color)
                    : [...selectedColors, color],
            };
        }));
    };

    const handleProductColorAdd = (productId, color) => {
        setSelectedProducts(prev => prev.map(product => {
            if (product._id !== productId) return product;
            const selectedColors = product.selectedColors || [];
            return selectedColors.includes(color)
                ? product
                : { ...product, selectedColors: [...selectedColors, color] };
        }));
    };

    const handlePhotoUpload = async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            toast.error('Please choose an image file.');
            e.target.value = '';
            return;
        }
        if (file.size > 5 * 1024 * 1024) {
            toast.error('Image must be 5 MB or smaller.');
            e.target.value = '';
            return;
        }

        const formData = new FormData();
        formData.append('file', file);
        formData.append('folder', 'misc');
        setIsUploadingReferencePhoto(true);
        try {
            const response = await customerApi.uploadMedia(formData);
            const url = response?.data?.result?.url || response?.data?.result?.secureUrl;
            if (!url) throw new Error('Upload did not return an image URL');
            setReferencePhoto({ url, name: file.name });
            toast.success('Reference image uploaded');
        } catch (error) {
            toast.error(error?.response?.data?.message || error.message || 'Reference image upload failed');
            e.target.value = '';
        } finally {
            setIsUploadingReferencePhoto(false);
        }
    };

    // skipNotice: "Update" of a saved offline booking works also after the advance booking notice time is over.
    const sellerUpdatingRef = useRef(false); // seller "Update Bill" (online booking): one update at a time
    const handleProceed = (skipNotice = false) => {
        const bookedVariant = selectedProducts.find(product => isVariantBooked(product, product.selectedVariant || product.variants?.[0]));
        if (bookedVariant) {
            toast.error(getVariantUnavailableMessage(bookedVariant, bookedVariant.selectedVariant || bookedVariant.variants?.[0]));
            return;
        }
        if (isUploadingReferencePhoto) {
            toast.error('Please wait for the reference image upload to finish.');
            return;
        }
        // Offline booking: the walk-in customer's name & mobile are required.
        if (isOfflineBooking) {
            const customerEl = document.getElementById('offline-customer-section');
            if (!String(offlineCustomer.name || '').trim()) {
                toast.error('Please enter Customer Name.');
                if (customerEl) customerEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            if (!/^\d{10}$/.test(String(offlineCustomer.mobile || '').trim())) {
                toast.error('Please enter a valid 10-digit Customer Mobile No.');
                if (customerEl) customerEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
        }
        // 1. Mandatory check: At least one product or service must be selected
        const selectedProductItems = (selectedProducts || []).filter(p => !p.tickets || p.tickets.length === 0);
        const totalItemsCount = selectedProductItems.reduce((acc, p) => acc + (Number(p.quantity) || 0), 0);
        const hasSelectedProducts = totalItemsCount > 0 || (selectedProducts && selectedProducts.length > 0) || selectedProductsSubtotal > 0;

        if (!hasSelectedProducts) {
            toast.error("Please select at least one product or service.");
            const productsEl = document.getElementById('products-section') || document.getElementById('plan-summary-section');
            if (productsEl) {
                productsEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
            return;
        }

        // Resolved here (outside the check block) because they are also used for the checkout data below.
        const resolvedEventType = allEventTypes?.find(t => (t.value || t._id) === activeEventType)?.name || activeEventType || eventData?.eventType;
        const resolvedDate = activeDate || eventData?.date || (activeMultipleDates?.[0]?.date) || '';
        const resolvedTime = activeTime || eventData?.time || (activeMultipleDates?.[0]?.time) || '';
        if (!offlineEventDetailsOff) {
        // 2. Mandatory check: Event Type must be selected
        if (!resolvedEventType || resolvedEventType === 'Not selected' || !String(resolvedEventType).trim()) {
            toast.error("Please select an Event Type.");
            const el = document.getElementById('event-filter-section') || document.querySelector('select');
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }

        // 3. Mandatory check: Event Date must be selected
        if (!resolvedDate && (!activeMultipleDates || activeMultipleDates.length === 0)) {
            toast.error("Please select an Event Date.");
            const el = document.getElementById('event-filter-section');
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }

        // 4. Mandatory check: Event Time must be selected
        if (!resolvedTime && (!activeMultipleDates || activeMultipleDates.length === 0)) {
            toast.error("Please select an Event Time.");
            const el = document.getElementById('event-filter-section');
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }

        // 5. Seller closed & advance booking notice rules
        const timesToCheck = [activeTime, ...(activeMultipleDates || []).map(item => item.time)].filter(Boolean);
        if (timesToCheck.some(t => !isTimeWithinShopHours(t))) {
            toast.error(shopHoursError);
            const el = document.getElementById('event-filter-section');
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }
        if (isCurrentDateClosed) {
            toast.error(`Shop is closed on ${activeDate}. Please select another date.`);
            return;
        }
        if (!skipNotice && activeDate && minBookingDate && activeDate < minBookingDate) {
            toast.error(`Event date must be on or after ${minBookingDate} due to seller's advance booking notice.`);
            return;
        }
        if (!skipNotice && activeDate && resolvedTime && selectedSeller?.advanceBookingBufferEnabled && Number(selectedSeller.advanceBookingBuffer) > 0) {
            const startMinutes = getBufferCheckMinutes(resolvedTime);
            if (startMinutes !== null) {
                const selectedStart = new Date(`${activeDate}T00:00:00`);
                selectedStart.setHours(Math.floor(startMinutes / 60), startMinutes % 60, 0, 0);
                if (selectedStart.getTime() < advanceBookingCutoff.getTime()) {
                    toast.error('This time slot is inside the seller\'s advance booking notice. Please choose a later slot.');
                    return;
                }
            }
        }
        if (activeDate && maxBookingDate && activeDate > maxBookingDate) {
            toast.error(`Event date cannot be after ${maxBookingDate} for this seller.`);
            return;
        }

        // 6. Mandatory checks for Event Details (Contact Person, Gender, DOB / Anniversary / Corporate)
        if (effectiveBookingType === 'individual') {
            const contactName = activeEventInfo?.primaryContactName?.trim() || activeEventInfo?.name?.trim() || eventData?.eventInfo?.primaryContactName?.trim() || eventData?.eventInfo?.name?.trim();
            if (!contactName) {
                toast.error("Please enter Event Person Name.");
                const el = document.getElementById('event-details-section');
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            const gender = activeEventInfo?.gender || eventData?.eventInfo?.gender;
            if (!gender) {
                toast.error("Please select Gender.");
                const el = document.getElementById('event-details-section');
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            const dob = activeEventInfo?.dateOfBirth || eventData?.eventInfo?.dateOfBirth;
            if (!dob) {
                toast.error("Please select Date of Birth.");
                const el = document.getElementById('event-details-section');
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
        } else if (effectiveBookingType === 'couple') {
            const coupleNames = activeEventInfo?.groomName?.trim() || activeEventInfo?.partner1Name?.trim() || activeEventInfo?.coupleNames?.trim() || eventData?.eventInfo?.coupleNames?.trim();
            if (!coupleNames) {
                toast.error("Please enter Couple / Partner name.");
                const el = document.getElementById('event-details-section');
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            const annivDate = activeEventInfo?.anniversaryDate || eventData?.eventInfo?.anniversaryDate;
            if (!annivDate) {
                toast.error("Please select Marriage Anniversary Date.");
                const el = document.getElementById('event-details-section');
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
        } else if (effectiveBookingType === 'corporate') {
            const companyName = activeEventInfo?.companyName?.trim() || activeEventInfo?.corporateCompanyName?.trim() || eventData?.eventInfo?.corporateCompanyName?.trim();
            if (!companyName) {
                toast.error("Please enter Company Name.");
                const el = document.getElementById('event-details-section');
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            const person = activeEventInfo?.corporateContactPerson?.trim() || eventData?.eventInfo?.corporateContactPerson?.trim();
            if (!person) {
                toast.error("Please enter Contact Person name.");
                const el = document.getElementById('event-details-section');
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            const mobile = activeEventInfo?.corporateMobile?.trim() || eventData?.eventInfo?.corporateMobile?.trim();
            if (!mobile) {
                toast.error("Please enter Mobile Number.");
                const el = document.getElementById('event-details-section');
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
        }

        // 7. Location check (Function Location or Seller Location)
        const chosenType = activeEventInfo?.serviceLocationType || 'function';
        const funcLoc = activeEventInfo?.functionLocation?.trim() || eventData?.location?.trim();
        const sellerLoc = activeEventInfo?.sellerLocation?.trim();

        if (isFunctionLocationEnabled && isSellerLocationEnabled) {
            if (chosenType === 'function' && !funcLoc) {
                toast.error("Please enter Function Location.");
                const el = document.getElementById('event-details-section');
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
            if (chosenType === 'seller' && !sellerLoc) {
                toast.error("Please enter Seller Location.");
                const el = document.getElementById('event-details-section');
                if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return;
            }
        } else if (isFunctionLocationEnabled && !funcLoc) {
            toast.error("Please enter Function Location.");
            const el = document.getElementById('event-details-section');
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        } else if (isSellerLocationEnabled && !isFunctionLocationEnabled && (chosenType !== 'seller' || !sellerLoc)) {
            toast.error("Please select Seller Location.");
            const el = document.getElementById('event-details-section');
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }

        // 8. Number of Guests & Capacity check
        const guestVal = Number(activeEventInfo?.noOfGuests || eventData?.guestCount || 0);
        if (!guestVal || isNaN(guestVal) || guestVal <= 0) {
            toast.error("Please enter Number of Guests.");
            const el = document.getElementById('event-details-section');
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }

        const currentShop = activeSelectedShop || selectedShop;
        let minCap = currentShop ? Number(currentShop.minimum) : null;
        let maxCap = currentShop ? Number(currentShop.maximum || currentShop.totalCapacity) : null;

        if (!minCap && !maxCap && selectedSeller?.capacityEnabled) {
            const shops = Array.isArray(selectedSeller?.shopsAtLocation) ? selectedSeller.shopsAtLocation : [];
            if (shops.length > 0) {
                const validMins = shops.map(s => Number(s.minimum)).filter(n => !isNaN(n) && n > 0);
                const validMaxs = shops.map(s => Number(s.maximum || s.totalCapacity)).filter(n => !isNaN(n) && n > 0);
                if (validMins.length > 0) minCap = Math.min(...validMins);
                if (validMaxs.length > 0) maxCap = Math.max(...validMaxs);
            }
        }

        if (minCap && guestVal < Number(minCap)) {
            toast.error(`Number of guests must be at least ${minCap} (Limit: ${minCap}-${maxCap || 'Max'}).`);
            const el = document.getElementById('event-details-section');
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }
        if (maxCap && guestVal > Number(maxCap)) {
            toast.error(`Number of guests cannot exceed ${maxCap} (Limit: ${minCap || 1}-${maxCap}).`);
            const el = document.getElementById('event-details-section');
            if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return;
        }
        } // end: checks skipped when offline Booking Mode is OFF

        // Collect preferences
        const collectedPreferences = {
            ...preferences,
            [selectedCategories[0]]: {
                // Customization is sent to the seller separately (chat), not with the booking.
                selectedProducts: selectedProducts.map(p => p._id),
                selectedProductQuantities: selectedProducts.map(({ _id, quantity, selectedVariant, selectedAddOns }) => ({ productId: _id, quantity, selectedVariant, selectedAddOns })),
                selectedProductColors: selectedProducts
                    .filter(product => product.selectedColors?.length)
                    .map(({ _id, name, selectedColors }) => ({ productId: _id, productName: name, colors: selectedColors }))
            }
        };

        const resolvedRemarks = activeRemarks || eventData?.remarks || (activeMultipleDates?.[0]?.remarks) || '';

        const updatedEventData = {
            ...eventData,
            eventType: resolvedEventType,
            date: resolvedDate,
            time: resolvedTime,
            remarks: resolvedRemarks,
            multipleEvents: activeMultipleDates.length > 0 ? activeMultipleDates : eventData?.multipleEvents || [],
            guestCount: Number(activeEventInfo.noOfGuests || eventData?.guestCount || 1),
            location: (activeEventInfo.serviceLocationType === 'seller' ? activeEventInfo.sellerLocation : activeEventInfo.functionLocation) || activeEventInfo.functionLocation || activeEventInfo.sellerLocation || eventData?.location || '',
            eventInfo: activeEventInfo,
        };

        // Keep the selected products and quantities available after refresh/back navigation.
        const checkoutState = {
            eventData: updatedEventData,
            preferences: collectedPreferences,
            selectedCategories,
            selectedSeller,
            selectedShop: activeSelectedShop || selectedShop,
            selectedProducts: selectedProducts.filter(p => !p.tickets || p.tickets.length === 0),
            // Orders "Edit": checkout Back opens this page again with the same values.
            ...(onlineBookingEdit ? { onlineBookingEdit, onlineEditView: { selectedType: activeEventType || '', filterDate: activeDate || '', filterEndDate: activeEndDate || '', filterTime: activeTime || '', filterMultipleDates: Array.isArray(activeMultipleDates) ? activeMultipleDates : [], filterRemarks: activeRemarks || '', eventInfo: activeEventInfo || {} } } : {}),
        };
        // Seller panel "Update Bill" on an online booking: the same booking is updated at once (no checkout), then back to Reservations.
        if (onlineBookingEdit?.bySeller) {
            if (sellerUpdatingRef.current) return;
            sellerUpdatingRef.current = true;
            toast.loading('Updating booking...', { id: 'seller-online-update' });
            const shop = activeSelectedShop || selectedShop;
            // Seller's own login (this page is in the user app, where the customer login may also be active).
            axios.put(`${axiosInstance.defaults.baseURL}/seller/event-bookings/${onlineBookingEdit._id}/online-update`, {
                eventData: updatedEventData,
                preferences: collectedPreferences,
                selectedCategories,
                selectedShop: shop ? {
                    uniqueCode: shop.uniqueCode || '',
                    shopNo: shop.shopNo || '',
                    bookingType: shop.bookingType || 'MULTIPLE',
                    capacityType: shop.capacityType || '',
                    minimum: Number(shop.minimum || 0),
                    maximum: Number(shop.maximum || shop.totalCapacity || 0),
                    totalCapacity: Number(shop.totalCapacity || 0)
                } : null,
                paymentMethod: 'ONLINE',
                amount: 0,
                selectedProducts: checkoutState.selectedProducts.map(product => {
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
                }),
            }, { headers: { Authorization: `Bearer ${getStoredAuthToken(STORAGE_KEYS.AUTH_SELLER) || ''}` } }).then(() => {
                sessionStorage.removeItem(selectedProductsStorageKey);
                toast.success(`Booking ${onlineBookingEdit.bookingId || ''} updated`, { id: 'seller-online-update' });
                // Full load: the seller panel starts in seller mode (an in-app navigate from this customer page opens the seller login).
                window.location.replace(`/seller/reservations?id=${onlineBookingEdit._id}`);
            }).catch((error) => {
                toast.error(error?.response?.data?.message || 'Failed to update booking.', { id: 'seller-online-update' });
            }).finally(() => { sellerUpdatingRef.current = false; });
            return;
        }
        // Offline booking: same checkout page inside the seller panel (kept apart from the customer checkout).
        if (isOfflineBooking) {
            const offlineCheckoutState = { ...checkoutState, offlineMode: true, offlineEventDetailsOff, offlineCustomer: { name: String(offlineCustomer.name || '').trim(), mobile: String(offlineCustomer.mobile || '').trim(), address: String(offlineCustomer.address || '').trim() },
                // Quotation "Edit": the offline booking page fills these back exactly as the seller entered them.
                offlineEditView: { selectedType: activeEventType || '', filterDate: activeDate || '', filterEndDate: activeEndDate || '', filterTime: activeTime || '', filterMultipleDates: Array.isArray(activeMultipleDates) ? activeMultipleDates : [], filterRemarks: activeRemarks || '', eventInfo: activeEventInfo || {} } };
            // Save this walk-in customer for the seller (DB), so next time 4 digits of the mobile find them.
            axiosInstance.post('/seller/offline-customers', offlineCheckoutState.offlineCustomer).catch(() => {});
            try {
                sessionStorage.setItem('jalapino_offline_event_checkout', JSON.stringify(offlineCheckoutState));
            } catch (error) {
                console.warn('Could not preserve offline checkout details:', error);
            }
            navigate('/seller/offline-booking/checkout', { state: offlineCheckoutState });
            return;
        }
        try {
            sessionStorage.setItem('jalapino_plan_event_checkout', JSON.stringify(checkoutState));
        } catch (error) {
            console.warn('Could not preserve event checkout details:', error);
        }

        // Go to Event Checkout/Summary Page
        navigate('/plan-my-event/checkout', {
            state: checkoutState
        });
    };

    const handleBackClick = () => {
        if (onBack) {
            onBack();
        } else {
            navigate(-1);
        }
    };

    const selectedProductsSubtotal = Math.round(selectedProducts
        .filter(product => !product.tickets || product.tickets.length === 0)
        .reduce((total, product) => {
            const pr = getProductPricing(product);
            const qty = Number(product.quantity) || 1;
            const lineBase = (pr.baseUnitPrice * qty) + pr.totalAddOnExtra;
            return total + lineBase + getProductGst(product, lineBase).gstAmount; // + GST when 'exclusive'
        }, 0) * 100) / 100;

    // Subcategories of this seller's products (DB) + products after filter / search (any case).
    const productSubcategories = [...new Map(products
        .filter(p => p?.subcategoryId?._id && p?.subcategoryId?.name)
        .map(p => [String(p.subcategoryId._id), p.subcategoryId.name])).entries()];
    const activeSubFilter = productSubcategories.some(([id]) => id === productSubFilter) ? productSubFilter : 'all';
    const productSearchText = productSearch.trim().toLowerCase();
    const filteredProducts = products.filter(p => (activeSubFilter === 'all' || String(p?.subcategoryId?._id || p?.subcategoryId || '') === activeSubFilter)
        && (!productSearchText || [p?.name, p?.brand].some(v => String(v || '').toLowerCase().includes(productSearchText))));

    const content = (
        <div className="max-w-5xl mx-auto px-4 pt-4 pb-24">
            {/* Header Strip with Back Action (offline booking shows its own header above) */}
            <div className={`${isOfflineBooking ? 'hidden' : 'flex'} items-center gap-3 mb-6 bg-gradient-to-r from-purple-50 via-pink-50 to-amber-50 p-4 rounded-2xl border border-white ring-1 ring-purple-100 shadow-[0_6px_0_0_rgba(196,181,253,0.45),0_10px_24px_-8px_rgba(147,51,234,0.25)]`}>
                <button onClick={handleBackClick} className="p-2 rounded-full bg-white text-purple-700 shadow-[0_3px_0_0_rgba(196,181,253,0.7),0_4px_10px_-2px_rgba(147,51,234,0.25)] hover:bg-purple-50 active:translate-y-0.5 active:shadow-[0_1px_0_0_rgba(196,181,253,0.7)] transition-all">
                    <ArrowBackIcon />
                </button>
                <div>
                    <h1 className="text-lg font-bold text-purple-900 leading-tight">Back to Sellers</h1>
                    <p className="text-[10px] text-purple-700/80 font-medium">Select items & options offered by {selectedSeller?.shopName || selectedSeller?.name}</p>
                </div>
            </div>

            {/* Colorful Poster Description Banner */}
            {!isOfflineBooking && (
            <div className="relative overflow-hidden rounded-3xl p-5 sm:p-8 mb-6 text-white shadow-lg bg-gradient-to-r from-pink-500 via-purple-600 to-indigo-700">
                <div className="absolute inset-0 bg-black/10 backdrop-blur-[1px]" />
                <div className="relative z-10">
                    <span className="text-[10px] bg-white/20 text-white font-black uppercase tracking-wider px-2.5 py-1 rounded-full backdrop-blur-sm border border-white/20">
                        {selectedSeller?.category || 'Provider'}
                    </span>
                    <h2 className="text-2xl sm:text-3xl font-black mt-3 leading-tight drop-shadow-md break-words">
                        {selectedSeller?.shopName || selectedSeller?.name}
                    </h2>
                    <a
                        href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(selectedSeller?.address || 'Indore, Madhya Pradesh')}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs text-white/90 mt-1 font-semibold flex items-start sm:items-center gap-1.5 hover:text-white hover:underline w-fit max-w-full cursor-pointer"
                    >
                        <span className="shrink-0">📍</span>
                        <span className="min-w-0 break-words">{selectedSeller?.address || 'Indore, Madhya Pradesh'}</span>
                    </a>
                    {String(selectedSeller?.gstNumber || '').trim() && (
                        <p className="text-xs text-white/90 mt-1 font-semibold flex items-center gap-1.5">
                            🧾 GST No: {String(selectedSeller.gstNumber).trim()}
                        </p>
                    )}
                    {selectedSeller?.capacityEnabled && (
                        <div className="flex flex-col gap-0.5 mt-1">
                            <p className="text-xs text-white/90 font-semibold flex items-center gap-1.5">
                                👥 Total Capacity: {selectedSeller?.totalCapacity || 100}
                            </p>
                            <p className="text-[10px] text-white/70 flex items-center gap-1.5 pl-5">
                                └ Booking Range: {selectedSeller?.minGuestCapacity || 1} - {selectedSeller?.maxGuestCapacity || 'Max'} Guests
                            </p>
                        </div>
                    )}

                    {/* Admin Enabled Features (Physical Payment & Add-on Badges) */}
                    {(selectedSeller?.physicalPaymentEnabled || selectedSeller?.addonDecorationEnabled || selectedSeller?.addonBridalEnabled || selectedSeller?.addonCateringEnabled) && (
                        <div className="flex items-center gap-2 flex-wrap mt-2.5">
                            {selectedSeller?.physicalPaymentEnabled && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-emerald-500/25 text-emerald-100 border border-emerald-400/30 px-2.5 py-1 rounded-full backdrop-blur-sm">
                                    💳 Physical / QR Payment Available
                                </span>
                            )}
                            {selectedSeller?.addonDecorationEnabled && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-purple-500/25 text-purple-100 border border-purple-400/30 px-2.5 py-1 rounded-full backdrop-blur-sm">
                                    ✨ Decoration Add-on (+₹{selectedSeller.addonDecorationPrice || 0})
                                </span>
                            )}
                            {selectedSeller?.addonBridalEnabled && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-pink-500/25 text-pink-100 border border-pink-400/30 px-2.5 py-1 rounded-full backdrop-blur-sm">
                                    👰 Bridal Add-on (+₹{selectedSeller.addonBridalPrice || 0})
                                </span>
                            )}
                            {selectedSeller?.addonCateringEnabled && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-amber-500/25 text-amber-100 border border-amber-400/30 px-2.5 py-1 rounded-full backdrop-blur-sm">
                                    🍽️ Catering Add-on (+₹{selectedSeller.addonCateringPrice || 0})
                                </span>
                            )}
                        </div>
                    )}

                    <div className="mt-5 p-4 rounded-2xl bg-white/10 backdrop-blur-md border border-white/20 max-w-2xl">
                        <h3 className="text-[10px] font-black uppercase tracking-widest text-amber-300">About Us / Description</h3>
                        <p className="text-sm mt-1 leading-relaxed text-white/95 font-medium">
                            {(selectedSeller?.sellerDescriptionEnabled && selectedSeller?.description) || 'Welcome to our shop! We offer customized catering, premium decorations, DJ, and total venue solutions. Contact us for custom package adjustments.'}
                        </p>
                    </div>
                </div>
            </div>
            )}

            {/* Main Layout Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">

                {/* Left/Main Column: Products and Customization */}
                <div className="lg:col-span-12 space-y-6">

                    {/* ─── DATE & TIME FILTERS (Seller & Service Category Driven) ─── */}
                    {showAnyDateFilter && !offlineEventDetailsOff && (
                        <div id="event-filter-section" className="bg-amber-50/80 border border-amber-200 rounded-3xl p-5 shadow-sm space-y-3">
                            {selectedSeller?.advanceBookingBufferEnabled && (selectedSeller?.advanceBookingBuffer > 0 || selectedSeller?.advanceBookingBufferAfter > 0) && (
                                <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-100/70 border border-amber-300/80 px-3.5 py-2 rounded-2xl">
                                    <span className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                                        ⏳ Advance Booking Notice: Requires minimum {advanceNoticeLabel} notice.
                                        {selectedSeller.advanceBookingBufferAfter > 0 ? ` (Max ${selectedSeller.advanceBookingBufferAfter} days in advance)` : ''}
                                    </span>
                                    {isCurrentDateClosed ? (
                                        <span className="text-xs font-black text-red-600 bg-red-100 px-2.5 py-1 rounded-xl">
                                            🚫 Shop Closed / Holiday on {activeDate}
                                        </span>
                                    ) : activeDate && minBookingDate && activeDate < minBookingDate ? !isBookingUpdate && (
                                        <span className="text-xs font-black text-red-600 bg-red-100 px-2.5 py-1 rounded-xl">
                                            ⚠️ Not Available for {activeDate} (Earliest: {minBookingDate})
                                        </span>
                                    ) : activeDate && maxBookingDate && activeDate > maxBookingDate ? (
                                        <span className="text-xs font-black text-red-600 bg-red-100 px-2.5 py-1 rounded-xl">
                                            ⚠️ Too far in advance (Latest: {maxBookingDate})
                                        </span>
                                    ) : activeDate ? (
                                        <span className="text-xs font-bold text-emerald-700 bg-emerald-100/80 px-2.5 py-1 rounded-xl">
                                            ✅ Available for booking
                                        </span>
                                    ) : null}
                                </div>
                            )}
                            {/* Seller profile closed-date message must also appear when
                                advance booking settings are disabled. */}
                            {isCurrentDateClosed && !(selectedSeller?.advanceBookingBufferEnabled && (selectedSeller?.advanceBookingBuffer > 0 || selectedSeller?.advanceBookingBufferAfter > 0)) && (
                                <div className="flex flex-wrap items-center justify-between gap-2 bg-red-100 border border-red-200 px-3.5 py-2 rounded-2xl">
                                    <span className="text-xs font-black text-red-700">
                                        🚫 Shop Closed / Holiday on {activeDate}
                                    </span>
                                    <span className="text-xs font-semibold text-red-600">
                                        Please select another date.
                                    </span>
                                </div>
                            )}
                            {shopHours && (
                                <div className="flex flex-wrap items-center justify-between gap-2 bg-white/80 border border-amber-200 px-3.5 py-2 rounded-2xl">
                                    <span className="text-xs font-black text-amber-900">🏪 Shop Timing: {shopHours.label}</span>
                                    <span className="text-[11px] font-semibold text-amber-700">Booking time can be selected only within shop timing</span>
                                </div>
                            )}
                            <div className="flex flex-wrap gap-3 items-end">
                                {/* Event Type */}
                                <div className="flex flex-col gap-1 min-w-[170px] flex-1 sm:flex-initial">
                                    <label className="text-[10px] font-black text-amber-800 uppercase tracking-wider flex items-center gap-1">
                                        <EventIcon sx={{ fontSize: 13 }} /> Event Type
                                    </label>
                                    <select
                                        value={activeEventType}
                                        onChange={e => handleEventTypeChange(e.target.value)}
                                        className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400 cursor-pointer"
                                    >
                                        <option value="">-- Select Type --</option>
                                        {allEventTypes.map(t => (
                                            <option key={t.value || t._id} value={t.value || t.name}>{t.name}</option>
                                        ))}
                                    </select>
                                </div>

                                {dateMode === 'multiple' && (
                                    <>
                                        <div className="flex flex-col gap-1 min-w-[150px]">
                                            <label className="text-[10px] font-black text-amber-800 uppercase tracking-wider">📅 Booking Date</label>
                                            <input
                                                type="date"
                                                disabled={isBookingUpdate}
                                                value={multiInputDate}
                                                onChange={e => setMultiInputDate(e.target.value)}
                                                min={minBookingDate}
                                                className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                                            />
                                        </div>
                                        <div className="flex flex-col gap-1 min-w-[130px]">
                                            <label className="text-[10px] font-black text-amber-800 uppercase tracking-wider">🕐 Booking Time Slot</label>
                                            <input
                                                type="time"
                                                disabled={isBookingUpdate}
                                                value={multiInputTime}
                                                min={shopHours?.min}
                                                max={shopHours?.max}
                                                onChange={e => {
                                                    if (e.target.value && !isTimeWithinShopHours(e.target.value)) {
                                                        toast.error(shopHoursError);
                                                        return;
                                                    }
                                                    setMultiInputTime(e.target.value);
                                                }}
                                                className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                                            />
                                        </div>
                                        <div className="flex flex-col gap-1 flex-1 min-w-[160px]">
                                            <label className="text-[10px] font-black text-amber-800 uppercase tracking-wider">📝 Remarks / Occasion</label>
                                            <input
                                                type="text"
                                                placeholder="e.g. Haldi, Sangeet, Reception"
                                                value={multiInputRemarks}
                                                onChange={e => setMultiInputRemarks(e.target.value)}
                                                className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400"
                                            />
                                        </div>
                                        <button
                                            type="button"
                                            disabled={isBookingUpdate}
                                            onClick={() => {
                                                if (!multiInputDate) return;
                                                if (multiInputTime && !isTimeWithinShopHours(multiInputTime)) {
                                                    toast.error(shopHoursError);
                                                    return;
                                                }
                                                if (isDateClosed(multiInputDate)) {
                                                    toast.error(`Shop is closed on ${multiInputDate}. Please select another date.`);
                                                    return;
                                                }
                                                const newEntry = {
                                                    id: Date.now(),
                                                    typeId: activeEventType,
                                                    typeName: allEventTypes.find(t => (t.value || t._id) === activeEventType)?.name || activeEventType || 'Event',
                                                    date: multiInputDate,
                                                    time: multiInputTime,
                                                    remarks: multiInputRemarks
                                                };
                                                handleMultipleDatesChange(prev => [...(prev || []), newEntry]);
                                                setMultiInputDate('');
                                                setMultiInputTime('');
                                                setMultiInputRemarks('');
                                            }}
                                            className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow-sm transition-all"
                                        >
                                            + Add Date
                                        </button>
                                        {activeMultipleDates && activeMultipleDates.length > 0 && (
                                            <div className="w-full mt-2">
                                                <div className="flex flex-col gap-2">
                                                    {activeMultipleDates.map((item, idx) => (
                                                        <div key={item.id || idx} className="flex flex-wrap items-center justify-between gap-3 bg-white p-2.5 rounded-xl border border-amber-200">
                                                            <div className="flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-1 text-xs font-semibold text-slate-700 items-center">
                                                                <span className="text-purple-700 font-bold bg-purple-50 px-2 py-1 rounded-md">🎉 {item.typeName || item.typeId}</span>
                                                                <span className="flex items-center gap-1">📅 {item.date}</span>
                                                                {item.time && <span className="flex items-center gap-1">🕐 {item.time}</span>}
                                                                {item.remarks && <span className="w-full sm:w-auto min-w-0 break-words text-slate-500 font-normal italic">📝 {item.remarks}</span>}
                                                            </div>
                                                            <button
                                                                type="button"
                                                                disabled={isBookingUpdate}
                                                                onClick={() => handleMultipleDatesChange(prev => prev.filter(x => x.id !== item.id))}
                                                                className="text-red-500 hover:bg-red-50 px-2 py-1 rounded font-black text-[10px] uppercase transition-colors"
                                                            >
                                                                ✕ Remove
                                                            </button>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        )}
                                    </>
                                )}

                                {(dateMode === 'advancedSlot' || dateMode === 'advanced') && (
                                    <>
                                        <div className="flex flex-col gap-1 min-w-[150px]">
                                            <label className="text-[10px] font-black text-amber-800 uppercase tracking-wider">📅 Booking Start Date</label>
                                            <input
                                                type="date"
                                                disabled={isBookingUpdate}
                                                value={activeDate}
                                                onChange={e => handleDateChange(e.target.value)}
                                                min={minBookingDate}
                                                className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                                            />
                                        </div>
                                        <div className="flex flex-col gap-1 min-w-[150px]">
                                            <label className="text-[10px] font-black text-amber-800 uppercase tracking-wider">📅 Booking End Date</label>
                                            <input
                                                type="date"
                                                disabled={isBookingUpdate}
                                                value={activeEndDate}
                                                onChange={e => handleEndDateChange(e.target.value)}
                                                min={activeDate || minBookingDate}
                                                className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                                            />
                                        </div>
                                        {dateMode === 'advancedSlot' && (
                                            <div className="flex flex-col gap-1 min-w-[170px]">
                                                <label className="text-[10px] font-black text-amber-800 uppercase tracking-wider">🕐 Booking Time Slot</label>
                                                <select
                                                    value={activeTime}
                                                    disabled={isBookingUpdate}
                                                    onChange={e => handleTimeChange(e.target.value)}
                                                    className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400 cursor-pointer disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                                                >
                                                    <option value="">-- Select Slot --</option>
                                                    {bookableSellerTimeSlots.map(slot => (
                                                        <option key={slot} value={slot}>{slot}</option>
                                                    ))}
                                                </select>
                                            </div>
                                        )}
                                        {dateMode === 'advanced' && (
                                            <div className="flex flex-col gap-1 min-w-[140px]">
                                                <label className="text-[10px] font-black text-amber-800 uppercase tracking-wider">🕐 Booking Time Slot</label>
                                                <input
                                                    type="time"
                                                    disabled={isBookingUpdate}
                                                    value={activeTime}
                                                    min={shopHours?.min}
                                                    max={shopHours?.max}
                                                    onChange={e => {
                                                        if (e.target.value && !isTimeWithinShopHours(e.target.value)) {
                                                            toast.error(shopHoursError);
                                                            return;
                                                        }
                                                        handleTimeChange(e.target.value);
                                                    }}
                                                    className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                                                />
                                            </div>
                                        )}
                                    </>
                                )}

                                {(dateMode === 'standardSlot' || dateMode === 'standard') && (
                                    <>
                                        <div className="flex flex-col gap-1 min-w-[150px]">
                                            <label className="text-[10px] font-black text-amber-800 uppercase tracking-wider">📅 Booking Date</label>
                                            <input
                                                type="date"
                                                disabled={isBookingUpdate}
                                                value={activeDate}
                                                onChange={e => handleDateChange(e.target.value)}
                                                min={minBookingDate}
                                                max={maxBookingDate}
                                                className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                                            />
                                        </div>
                                        {dateMode === 'standardSlot' && (
                                            <div className="flex flex-col gap-1 min-w-[170px]">
                                                <label className="text-[10px] font-black text-amber-800 uppercase tracking-wider">🕐 Booking Time Slot</label>
                                                <select
                                                    value={activeTime}
                                                    disabled={isBookingUpdate}
                                                    onChange={e => handleTimeChange(e.target.value)}
                                                    className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400 cursor-pointer disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                                                >
                                                    <option value="">-- Select Slot --</option>
                                                    {bookableSellerTimeSlots.map(slot => (
                                                        <option key={slot} value={slot}>{slot}</option>
                                                    ))}
                                                </select>
                                            </div>
                                        )}
                                        {dateMode === 'standard' && (
                                            <div className="flex flex-col gap-1 min-w-[140px]">
                                                <label className="text-[10px] font-black text-amber-800 uppercase tracking-wider">🕐 Booking Time Slot</label>
                                                <input
                                                    type="time"
                                                    disabled={isBookingUpdate}
                                                    value={activeTime}
                                                    min={shopHours?.min}
                                                    max={shopHours?.max}
                                                    onChange={e => {
                                                        if (e.target.value && !isTimeWithinShopHours(e.target.value)) {
                                                            toast.error(shopHoursError);
                                                            return;
                                                        }
                                                        handleTimeChange(e.target.value);
                                                    }}
                                                    className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
                                                />
                                            </div>
                                        )}
                                    </>
                                )}

                                {!isBookingUpdate && (activeDate || activeEndDate || activeTime || (activeMultipleDates && activeMultipleDates.length > 0)) && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            handleDateChange('');
                                            handleEndDateChange('');
                                            handleTimeChange('');
                                            handleMultipleDatesChange([]);
                                            handleRemarksChange('');
                                            setMultiInputDate('');
                                            setMultiInputTime('');
                                            setMultiInputRemarks('');
                                        }}
                                        className="text-xs text-red-500 font-bold hover:underline self-end pb-2 ml-auto"
                                    >
                                        ✕ Clear
                                    </button>
                                )}
                            </div>
                            {isBookingUpdate && <p className="mt-2 text-[11px] font-bold text-amber-800">Date and time slot can't be changed after booking.</p>}
                        </div>
                    )}

                    {/* ─── EVENT DETAILS FORM (Seller & Service Category Driven) ─── */}
                    {isEventDetailsEnabled && !offlineEventDetailsOff && (
                        <div id="event-details-section" className="bg-white rounded-3xl border border-purple-100 shadow-sm p-6">
                            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                                <div className="flex flex-wrap items-center gap-3">
                                    <h3 className="text-xs font-black text-purple-700 uppercase tracking-wider flex items-center gap-1.5">
                                        <span>🎉</span> Your Event Details
                                    </h3>
                                    {/* Booking Type Tabs: only show types enabled in seller / category */}
                                    {(isPrimaryContactEnabled || isCoupleContactEnabled || isCorporateContactEnabled) && (
                                        <div className="flex bg-purple-50 rounded-lg p-0.5">
                                            {isPrimaryContactEnabled && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleEventInfoFieldChange('bookingType', 'individual')}
                                                    className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${effectiveBookingType === 'individual' ? 'bg-purple-600 text-white shadow-sm' : 'text-purple-600 hover:bg-purple-100'}`}
                                                >
                                                    Individual
                                                </button>
                                            )}
                                            {isCoupleContactEnabled && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleEventInfoFieldChange('bookingType', 'couple')}
                                                    className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${effectiveBookingType === 'couple' ? 'bg-purple-600 text-white shadow-sm' : 'text-purple-600 hover:bg-purple-100'}`}
                                                >
                                                    Couple
                                                </button>
                                            )}
                                            {isCorporateContactEnabled && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleEventInfoFieldChange('bookingType', 'corporate')}
                                                    className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${effectiveBookingType === 'corporate' ? 'bg-purple-600 text-white shadow-sm' : 'text-purple-600 hover:bg-purple-100'}`}
                                                >
                                                    Corporate
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </div>

                                <div className="flex items-center gap-2">
                                    {isSavingInfo && <span className="text-[10px] text-slate-400 font-medium">Saving...</span>}
                                    {isSavedInfo && <span className="text-[10px] text-green-500 font-bold">✓ Saved</span>}
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                {/* Contact Name Field */}
                                {(effectiveBookingType === 'corporate' ? isCorporateContactEnabled : effectiveBookingType === 'couple' ? isCoupleContactEnabled : isPrimaryContactEnabled) && (
                                    <div className="flex flex-col gap-1">
                                        <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                                            {effectiveBookingType === 'corporate' ? '🏢 Company Name' : effectiveBookingType === 'couple' ? '💑 Couple Names' : '👤 Event Person Name'}
                                        </label>
                                        <input
                                            type="text"
                                            value={effectiveBookingType === 'corporate' ? (activeEventInfo.corporateCompanyName || '') : effectiveBookingType === 'couple' ? (activeEventInfo.coupleNames || activeEventInfo.primaryContactName || '') : (activeEventInfo.primaryContactName || '')}
                                            onChange={e => handleEventInfoFieldChange(effectiveBookingType === 'corporate' ? 'corporateCompanyName' : effectiveBookingType === 'couple' ? 'coupleNames' : 'primaryContactName', e.target.value)}
                                            placeholder={effectiveBookingType === 'corporate' ? 'e.g. Acme Corp' : effectiveBookingType === 'couple' ? 'e.g. Rahul & Priya' : 'Your full name'}
                                            className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400 placeholder:text-slate-300"
                                        />
                                    </div>
                                )}

                                {/* Corporate Fields */}
                                {effectiveBookingType === 'corporate' && isCorporateContactEnabled && (
                                    <>
                                        <div className="flex flex-col gap-1">
                                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">👤 Contact Person</label>
                                            <input
                                                type="text"
                                                value={activeEventInfo.corporateContactPerson || ''}
                                                onChange={e => handleEventInfoFieldChange('corporateContactPerson', e.target.value)}
                                                placeholder="Contact person name"
                                                className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400 placeholder:text-slate-300"
                                            />
                                        </div>
                                        <div className="flex flex-col gap-1">
                                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">📞 Mobile Number</label>
                                            <input
                                                type="tel"
                                                value={activeEventInfo.corporateMobile || ''}
                                                onChange={e => {
                                                    const val = e.target.value.replace(/\D/g, '');
                                                    if (val.length <= 10) handleEventInfoFieldChange('corporateMobile', val);
                                                }}
                                                maxLength="10"
                                                placeholder="10-digit mobile number"
                                                className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400 placeholder:text-slate-300"
                                            />
                                        </div>
                                        <div className="flex flex-col gap-1">
                                            <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">📄 GST Number (Optional)</label>
                                            <input
                                                type="text"
                                                value={activeEventInfo.corporateGstNumber || ''}
                                                onChange={e => handleEventInfoFieldChange('corporateGstNumber', e.target.value)}
                                                placeholder="GSTIN"
                                                className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400 placeholder:text-slate-300"
                                            />
                                        </div>
                                    </>
                                )}

                                {/* Individual Gender */}
                                {effectiveBookingType === 'individual' && isPrimaryContactEnabled && (
                                    <div className="flex flex-col gap-1">
                                        <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">⚧ Gender</label>
                                        <div className="flex gap-2 h-[38px] items-center">
                                            {['Male', 'Female', 'Other'].map(g => (
                                                <label key={g} className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 cursor-pointer">
                                                    <input
                                                        type="radio"
                                                        name="sellerDetailGender"
                                                        value={g}
                                                        checked={String(activeEventInfo.gender || '').toLowerCase() === g.toLowerCase()}
                                                        onChange={e => handleEventInfoFieldChange('gender', e.target.value)}
                                                        className="accent-purple-600 w-4 h-4"
                                                    />
                                                    {g}
                                                </label>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                {/* Date of Birth / Anniversary Date */}
                                {(effectiveBookingType === 'couple' ? isCoupleContactEnabled : effectiveBookingType === 'individual' ? isPrimaryContactEnabled : false) && (
                                    <div className="flex flex-col gap-1">
                                        <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                                            {effectiveBookingType === 'couple' ? '💍 Marriage Anniversary Date' : '🎂 Date of Birth'}
                                        </label>
                                        <input
                                            type="date"
                                            value={effectiveBookingType === 'couple' ? (activeEventInfo.anniversaryDate || '') : (activeEventInfo.dateOfBirth || '')}
                                            onChange={e => handleEventInfoFieldChange(effectiveBookingType === 'couple' ? 'anniversaryDate' : 'dateOfBirth', e.target.value)}
                                            className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400"
                                        />
                                    </div>
                                )}

                                {/* No of Guests */}
                                {isNoOfGuestsEnabled && (
                                    <div className="flex flex-col gap-1">
                                        <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">👥 No of Guests</label>
                                        <input
                                            type="number"
                                            min="1"
                                            value={activeEventInfo.noOfGuests || ''}
                                            onChange={e => handleEventInfoFieldChange('noOfGuests', e.target.value)}
                                            placeholder="e.g. 150"
                                            className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400 placeholder:text-slate-300"
                                        />
                                    </div>
                                )}

                                {/* Function Location */}
                                {isFunctionLocationEnabled && (
                                    <div className="flex flex-col gap-1">
                                        <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">📍 Function Location</label>
                                        <input
                                            type="text"
                                            value={activeEventInfo.functionLocation || ''}
                                            onChange={e => handleEventInfoFieldChange('functionLocation', e.target.value)}
                                            placeholder="City / Venue area"
                                            className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400 placeholder:text-slate-300"
                                        />
                                    </div>
                                )}

                                {/* Seller Location */}
                                {isSellerLocationEnabled && (
                                    <div className="flex flex-col gap-1">
                                        <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">📍 Seller Location</label>
                                        {/* No box: only select. This seller's shop address (DB) is used everywhere. */}
                                        <label className="flex items-center gap-2 py-2 text-sm font-semibold text-slate-700 cursor-pointer select-none">
                                            <input
                                                type="radio"
                                                checked={activeEventInfo.serviceLocationType === 'seller'}
                                                onChange={() => {}}
                                                onClick={() => handleEventInfoFieldChange('serviceLocationType', activeEventInfo.serviceLocationType === 'seller' ? 'function' : 'seller')}
                                                className="accent-purple-600 w-4 h-4"
                                            />
                                            🏢 Service at Seller Location
                                        </label>
                                        {activeEventInfo.serviceLocationType === 'seller' && selectedSeller?.address && (
                                            <span className="text-[11px] font-semibold text-slate-500 break-words">{selectedSeller.address}</span>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Products Grid */}
                    <div id="products-section" className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-6">


                        <h3 className="text-sm font-black text-slate-800 uppercase tracking-wider mb-4">
                            Select Products & Services
                        </h3>

                        {/* Subcategories of this seller (DB) + product search */}
                        {!isLoadingProducts && products.length > 0 && (
                            <div className="flex flex-col gap-3 -mt-2 sm:flex-row">
                                {productSubcategories.length > 0 && (
                                    <div className="relative sm:w-64 sm:shrink-0">
                                        <button
                                            type="button"
                                            aria-haspopup="listbox"
                                            aria-expanded={productSubOpen}
                                            onClick={() => setProductSubOpen(open => !open)}
                                            className={`flex w-full items-center justify-between gap-2 rounded-xl border bg-slate-50 py-2.5 pl-3 pr-3 text-left text-sm font-semibold text-slate-700 outline-none transition-all ${productSubOpen ? 'border-purple-400 bg-white ring-2 ring-purple-100' : 'border-slate-200'}`}
                                        >
                                            <span className="truncate">{activeSubFilter === 'all' ? 'All Subcategories' : (productSubcategories.find(([id]) => id === activeSubFilter)?.[1] || 'All Subcategories')}</span>
                                            <span className={`shrink-0 text-xs text-slate-500 transition-transform ${productSubOpen ? 'rotate-180' : ''}`}>▾</span>
                                        </button>
                                        {productSubOpen && (
                                            <>
                                                {/* Click outside closes the list */}
                                                <div className="fixed inset-0 z-30" onClick={() => setProductSubOpen(false)} />
                                                <ul role="listbox" className="absolute left-0 right-0 top-full z-40 mt-1 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg" data-lenis-prevent>
                                                    {[['all', 'All Subcategories'], ...productSubcategories].map(([id, name]) => (
                                                        <li key={id}>
                                                            <button
                                                                type="button"
                                                                role="option"
                                                                aria-selected={activeSubFilter === id}
                                                                onClick={() => { setProductSubFilter(id); setProductPage(1); setProductSubOpen(false); }}
                                                                className={`block w-full px-3 py-2 text-left text-sm break-words transition-colors ${activeSubFilter === id ? 'bg-purple-50 font-bold text-purple-700' : 'text-slate-700 hover:bg-slate-50'}`}
                                                            >
                                                                {name}
                                                            </button>
                                                        </li>
                                                    ))}
                                                </ul>
                                            </>
                                        )}
                                    </div>
                                )}
                                <div className="relative flex-1">
                                    <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                                    <input
                                        type="text"
                                        value={productSearch}
                                        onChange={(e) => { setProductSearch(e.target.value); setProductPage(1); }}
                                        placeholder={`Search products in ${selectedSeller?.shopName || selectedSeller?.name || 'this shop'}...`}
                                        className="w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-9 text-sm text-slate-700 outline-none transition-all placeholder:text-slate-400 focus:border-purple-400 focus:bg-white focus:ring-2 focus:ring-purple-100"
                                    />
                                    {productSearch && (
                                        <button
                                            type="button"
                                            aria-label="Clear search"
                                            onClick={() => { setProductSearch(''); setProductPage(1); }}
                                            className="absolute right-2 top-1/2 -translate-y-1/2 flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                                        >
                                            ✕
                                        </button>
                                    )}
                                </div>
                            </div>
                        )}

                        {isLoadingProducts ? (
                            <div className="flex flex-col items-center justify-center py-12">
                                <CircularProgress sx={{ color: '#8b5cf6' }} />
                                <p className="text-slate-500 text-xs mt-3">Loading catalog...</p>
                            </div>
                        ) : products.length === 0 ? (
                            <div className="text-center py-10 bg-slate-50 rounded-2xl">
                                <StorefrontIcon sx={{ color: '#cbd5e1', fontSize: 36 }} />
                                <p className="text-slate-500 text-xs mt-2">No individual catalog items found.</p>
                            </div>
                        ) : (
                            <>
                                {filteredProducts.length === 0 && (
                                    <div className="text-center py-8 bg-slate-50 rounded-2xl">
                                        <p className="text-slate-500 text-xs">No products match your search.</p>
                                    </div>
                                )}
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    {filteredProducts.slice((productPage - 1) * PRODUCTS_PER_PAGE, productPage * PRODUCTS_PER_PAGE).map(product => {
                                        const matchingSelected = selectedProducts.filter(p => p._id === product._id);
                                        const isSelected = matchingSelected.length > 0;
                                        const totalQuantity = matchingSelected.reduce((sum, p) => sum + (Number(p.quantity) || 0), 0);
                                        const totalPrice = Math.round(matchingSelected.reduce((sum, p) => {
                                            const pr = getProductPricing(p);
                                            const qty = Number(p.quantity) || 1;
                                            const lineBase = (pr.baseUnitPrice * qty) + pr.totalAddOnExtra;
                                            return sum + lineBase + getProductGst(p, lineBase).gstAmount;
                                        }, 0) * 100) / 100;
                                        const totalOriginalPrice = matchingSelected.reduce((sum, p) => {
                                            const pr = getProductPricing(p);
                                            const qty = Number(p.quantity) || 1;
                                            return sum + (pr.originalPrice * qty) + pr.totalAddOnExtra;
                                        }, 0);
                                        const hasAnySalePrice = matchingSelected.some(p => getProductPricing(p).hasSalePrice);
                                        const defaultPricing = getProductPricing(product);
                                        const productImage = resolveProductImageUrl(product.mainImage || product.galleryImages?.[0]);
                                        return (
                                            <div
                                                key={product._id}
                                                onClick={(event) => {
                                                    if (!event.target.closest('button, input, label, select, textarea, a')) {
                                                        openProductGallery(product);
                                                    }
                                                }}
                                                className={`border-2 rounded-2xl p-4 transition-all flex flex-col justify-between cursor-pointer
                                                        ${isSelected
                                                        ? 'border-purple-500 bg-purple-50/40 shadow-sm'
                                                        : 'border-slate-100 hover:border-purple-200'
                                                    }`}
                                            >
                                                {/* Image on top (full width, like the seller card), name & details below */}
                                                <div className="flex flex-col gap-3">
                                                    <div className="relative">
                                                    <button
                                                        type="button"
                                                        onClick={() => openProductGallery(product)}
                                                        aria-label={`View product gallery for ${product.name}`}
                                                        className="w-full h-48 rounded-xl overflow-hidden bg-slate-100 border border-slate-200/80 cursor-zoom-in shadow-sm hover:opacity-95 transition-all"
                                                    >
                                                        <img
                                                            src={productImage}
                                                            alt={product.name}
                                                            className="w-full h-full object-cover"
                                                            onError={(e) => { e.target.src = 'https://cdn-icons-png.flaticon.com/128/2321/2321801.png' }}
                                                        />
                                                    </button>
                                                    {/* Save to Plan My Event wishlist (customer only, not in offline booking) */}
                                                    {!isOfflineBooking && (
                                                    <button
                                                        type="button"
                                                        onClick={(e) => { e.stopPropagation(); toggleEventWish(product); }}
                                                        aria-label={eventWishIds.has(String(product._id)) ? 'Remove from wishlist' : 'Add to wishlist'}
                                                        className="absolute top-2 right-2 w-9 h-9 rounded-full bg-white/95 shadow-md flex items-center justify-center hover:scale-105 transition-transform"
                                                    >
                                                        <Heart
                                                            size={18}
                                                            className={eventWishIds.has(String(product._id)) ? 'text-rose-500 fill-rose-500' : 'text-slate-500'}
                                                        />
                                                    </button>
                                                    )}
                                                    </div>
                                                    <div className="min-w-0 flex-1">
                                                        <h4 className="font-bold text-sm text-slate-800 truncate">
                                                            {product.name}
                                                        </h4>
                                                        {matchingSelected.length > 0 && matchingSelected.some(p => p.selectedVariant?.name) && (
                                                            <div className="flex flex-wrap gap-1 mt-1">
                                                                {matchingSelected.map((item, idx) => item.selectedVariant?.name ? (
                                                                    <span key={item.selectedVariant?.sku || item.selectedVariant?.name || idx} className="text-[10px] font-semibold text-purple-700 bg-purple-100/70 px-1.5 py-0.5 rounded border border-purple-200">
                                                                        {item.selectedVariant.name} × {item.quantity}
                                                                    </span>
                                                                ) : null)}
                                                            </div>
                                                        )}
                                                        {matchingSelected.length > 0 && matchingSelected.some(p => p.selectedAddOns?.length > 0) ? (
                                                            <div className="flex flex-wrap gap-1 mt-1">
                                                                {matchingSelected.flatMap(p => p.selectedAddOns || []).map((addon, aIdx) => (
                                                                    <span key={aIdx} className="text-[9px] font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">
                                                                        + {addon.name} (₹{addon.price})
                                                                    </span>
                                                                ))}
                                                            </div>
                                                        ) : (() => {
                                                            const autoFixed = getFixedAddOnsForProduct(product);
                                                            if (autoFixed.length > 0) {
                                                                return (
                                                                    <div className="flex flex-wrap gap-1 mt-1">
                                                                        {autoFixed.map((addon, aIdx) => (
                                                                            <span key={aIdx} className="text-[9px] font-bold text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded border border-purple-200">
                                                                                ✨ Incl: {addon.name} (+₹{addon.price})
                                                                            </span>
                                                                        ))}
                                                                    </div>
                                                                );
                                                            }
                                                            return null;
                                                        })()}
                                                        <p className="text-[11px] text-slate-400 line-clamp-2 mt-0.5">{product.description}</p>
                                                        {product.tickets?.length > 0 && (
                                                            <div className="mt-2 space-y-1.5">
                                                                {product.tickets.map((ticket, ticketIndex) => {
                                                                    const soldCount = ticketSoldMap[product._id] || 0;
                                                                    const totalCap = Number(ticket.capacity ?? 0);
                                                                    const remainingCap = Math.max(0, totalCap - soldCount);
                                                                    const isSoldOut = totalCap > 0 && remainingCap <= 0;

                                                                    return (
                                                                        <div key={ticket._id || ticketIndex} className="rounded-lg bg-purple-50/70 border border-purple-100 px-2.5 py-2">
                                                                            <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                                                                                <span className="font-bold text-slate-800">{ticket.name}</span>
                                                                                {ticket.capacity !== undefined && ticket.capacity !== null && (
                                                                                    <span className={`px-2 py-0.5 rounded-md font-bold text-[10px] ${isSoldOut
                                                                                        ? 'bg-red-100 text-red-600 border border-red-200'
                                                                                        : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                                                        }`}>
                                                                                        {isSoldOut ? 'Sold Out' : `Capacity: ${remainingCap} Left`}
                                                                                    </span>
                                                                                )}
                                                                            </div>
                                                                            {ticket.instructions && (
                                                                                // Card shows only 2 lines (like product description); full text is in the popup.
                                                                                // Clamp is on the inner span so no half line peeks through the box padding.
                                                                                <div className="mt-1 bg-white/70 p-1.5 rounded border border-purple-100/60">
                                                                                    <p className="text-[11px] text-slate-500 font-medium line-clamp-2 break-words">
                                                                                        📋 {ticket.instructions}
                                                                                    </p>
                                                                                </div>
                                                                            )}
                                                                            {ticket.timeSlotsEnabled && ticket.timeSlots?.length > 0 && (
                                                                                <p className="text-[10px] text-slate-500 mt-1">
                                                                                    {ticket.timeSlots.map((slot) => [slot.date, slot.startTime && slot.endTime ? `${slot.startTime}–${slot.endTime}` : slot.startTime || slot.endTime].filter(Boolean).join(' ')).filter(Boolean).join(' · ')}
                                                                                </p>
                                                                            )}
                                                                        </div>
                                                                    );
                                                                })}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                                {isSelected && Array.isArray(product.colors) && product.colors.length > 0 && (
                                                    <div className="mt-3 rounded-xl border border-purple-100 bg-white p-3">
                                                        <p className="mb-2 text-[10px] font-black uppercase tracking-wider text-slate-500">Choose colors for {product.name}</p>
                                                        <div className="flex flex-wrap gap-2">
                                                            {[...new Set([...product.colors, ...(matchingSelected[0]?.selectedColors || [])])].map((color, colorIndex) => {
                                                                const isColorSelected = (matchingSelected[0]?.selectedColors || []).includes(color);
                                                                return (
                                                                    <button
                                                                        key={`${color}-${colorIndex}`}
                                                                        type="button"
                                                                        aria-pressed={isColorSelected}
                                                                        onClick={() => handleProductColorToggle(product._id, color)}
                                                                        className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${isColorSelected ? 'border-purple-500 bg-purple-50 text-purple-700' : 'border-slate-200 bg-white text-slate-600 hover:border-purple-300'}`}
                                                                    >
                                                                        <span className="h-3.5 w-3.5 rounded-full border border-slate-200" style={{ backgroundColor: color }} />
                                                                        <span title={color}>{getColorName(color)}</span>
                                                                    </button>
                                                                );
                                                            })}
                                                            <label className="flex items-center gap-2 rounded-lg border border-dashed border-purple-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600 cursor-pointer hover:border-purple-500">
                                                                <input
                                                                    type="color"
                                                                    aria-label={`Choose a custom color for ${product.name}`}
                                                                    value={[...(matchingSelected[0]?.selectedColors || [])].reverse().find(color => /^#[0-9a-f]{6}$/i.test(color)) || '#8b5cf6'}
                                                                    onChange={(e) => handleProductColorAdd(product._id, e.target.value)}
                                                                    className="h-5 w-5 cursor-pointer rounded border-0 bg-transparent p-0"
                                                                />
                                                                Pick color
                                                            </label>
                                                        </div>
                                                    </div>
                                                )}
                                                <div className="mt-4 flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
                                                    <div className="flex flex-col min-w-0">
                                                        <span className="flex flex-wrap items-center gap-x-2 font-extrabold text-sm text-purple-600">
                                                            {isSelected ? (
                                                                <>
                                                                    {hasAnySalePrice && totalOriginalPrice > totalPrice && (
                                                                        <span className="text-xs font-semibold text-slate-400 line-through">
                                                                            ₹{totalOriginalPrice.toLocaleString('en-IN')}
                                                                        </span>
                                                                    )}
                                                                    <span>₹{totalPrice.toLocaleString('en-IN')}</span>
                                                                    {/* Offer % (from the seller's price & sale price in DB) */}
                                                                    {hasAnySalePrice && totalOriginalPrice > totalPrice && (
                                                                        <span className="rounded-md bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-black text-emerald-700">
                                                                            {Math.round(((totalOriginalPrice - totalPrice) / totalOriginalPrice) * 100)}% OFF
                                                                        </span>
                                                                    )}
                                                                    {totalQuantity > 1 && (
                                                                        <span className="text-[10px] font-semibold text-slate-400">({totalQuantity} items)</span>
                                                                    )}
                                                                </>
                                                            ) : (
                                                                <>
                                                                    {defaultPricing.hasSalePrice && (
                                                                        <span className="text-xs font-semibold text-slate-400 line-through">
                                                                            ₹{defaultPricing.originalPrice.toLocaleString('en-IN')}
                                                                        </span>
                                                                    )}
                                                                    <span>₹{defaultPricing.baseUnitPrice.toLocaleString('en-IN')}</span>
                                                                    {/* Offer % (from the seller's price & sale price in DB) */}
                                                                    {defaultPricing.hasSalePrice && Number(defaultPricing.originalPrice) > Number(defaultPricing.baseUnitPrice) && (
                                                                        <span className="rounded-md bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-black text-emerald-700">
                                                                            {Math.round(((Number(defaultPricing.originalPrice) - Number(defaultPricing.baseUnitPrice)) / Number(defaultPricing.originalPrice)) * 100)}% OFF
                                                                        </span>
                                                                    )}
                                                                </>
                                                            )}
                                                            {getProductGst(product).gstType === 'exclusive' && getProductGst(product).gstPercentage > 0 && (
                                                                <span className="text-[10px] font-bold text-slate-500">+ {getProductGst(product).gstPercentage}% GST</span>
                                                            )}
                                                        </span>
                                                        {/* Capacity shown below the price */}
                                                        {(() => {
                                                            const cap = getProductCapacityConfig(product, product.variants?.[0]);
                                                            if (!cap || !selectedSeller?.capacityEnabled) return null;
                                                            return (
                                                                <span className="mt-1 text-[10px] font-bold text-purple-700">
                                                                    Capacity: Min = {cap.minimum}, Max = {cap.maximum > 0 ? cap.maximum : 'No limit'}
                                                                </span>
                                                            );
                                                        })()}
                                                    </div>
                                                    <div className="flex items-center gap-2 shrink-0">
                                                        {product.tickets?.length > 0 ? (() => {
                                                            const soldCount = ticketSoldMap[product._id] || 0;
                                                            const totalCap = Number(product.tickets[0]?.capacity ?? 0);
                                                            const remainingCap = Math.max(0, totalCap - soldCount);
                                                            const isSoldOut = totalCap > 0 && remainingCap <= 0;
                                                            // Same price as the booking API; no price filled -> booking is stopped.
                                                            const ticketPrice = Number(product.tickets?.[0]?.salePrice || product.tickets?.[0]?.price || product.price) || 0;
                                                            const noPrice = !(ticketPrice > 0);

                                                            return (
                                                                <button
                                                                    type="button"
                                                                    disabled={isSoldOut || noPrice}
                                                                    onClick={() => {
                                                                        if (isSoldOut || noPrice) return;
                                                                        const venueObj = {
                                                                            _id: product._id,
                                                                            name: product.name || selectedSeller?.shopName || selectedSeller?.name,
                                                                            price: ticketPrice,
                                                                            sellerId: selectedSeller,
                                                                            tickets: product.tickets || [],
                                                                        };
                                                                        navigate('/plan-my-event/booking', {
                                                                            state: {
                                                                                venue: venueObj,
                                                                                selectedShop: activeSelectedShop || selectedShop,
                                                                                prefilledDate: activeDate || '',
                                                                                prefilledTimeSlot: activeTime || ''
                                                                            }
                                                                        });
                                                                    }}
                                                                    className={`text-[11px] font-black uppercase tracking-wider px-4 py-2 rounded-xl transition-all flex items-center gap-1.5 ${isSoldOut || noPrice
                                                                        ? 'bg-slate-200 text-slate-400 cursor-not-allowed shadow-none'
                                                                        : 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white shadow-md hover:opacity-95 active:scale-95'
                                                                        }`}
                                                                >
                                                                    {isSoldOut ? 'Sold Out' : noPrice ? 'Price not available' : '🎟️ Book Tickets'}
                                                                </button>
                                                            );
                                                        })() : isSelected ? (
                                                            <div className="flex items-center gap-2 rounded-lg border border-purple-200 bg-purple-50 px-1.5 py-1">
                                                                <button
                                                                    type="button"
                                                                    aria-label={`Remove one ${product.name}`}
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        const targetProduct = matchingSelected[0] || product;
                                                                        handleProductQuantityChange(targetProduct, -1);
                                                                    }}
                                                                    className="flex h-7 w-7 items-center justify-center rounded-md bg-white text-purple-700 hover:bg-purple-100"
                                                                >
                                                                    <RemoveIcon fontSize="small" />
                                                                </button>
                                                                <span className="min-w-5 text-center text-xs font-black text-slate-800">{totalQuantity}</span>
                                                                <button
                                                                    type="button"
                                                                    aria-label={`Add one ${product.name}`}
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        const targetProduct = matchingSelected[0] || product;
                                                                        handleProductQuantityChange(targetProduct, 1);
                                                                    }}
                                                                    className="flex h-7 w-7 items-center justify-center rounded-md bg-purple-600 text-white hover:bg-purple-700"
                                                                >
                                                                    <AddIcon fontSize="small" />
                                                                </button>
                                                            </div>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    if (product.variants?.length > 1 || product.hasAddOn || product.variants?.[0]?.hasAddOn) {
                                                                        openProductGallery(product);
                                                                    } else {
                                                                        handleProductQuantityChange(product, 1);
                                                                    }
                                                                }}
                                                                className="text-[10px] font-black uppercase tracking-wider px-3 py-1.5 rounded-lg border-2 bg-white border-slate-200 text-slate-600 hover:border-purple-500 hover:text-purple-600 transition-all"
                                                            >
                                                                Add Item
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>

                                {/* Dynamic Pagination for Products: 10 items per page */}
                                {filteredProducts.length > PRODUCTS_PER_PAGE && (
                                    <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100">
                                        <p className="text-xs font-semibold text-slate-500">
                                            Showing <span className="font-bold text-slate-800">{(productPage - 1) * PRODUCTS_PER_PAGE + 1}</span> to <span className="font-bold text-slate-800">{Math.min(productPage * PRODUCTS_PER_PAGE, filteredProducts.length)}</span> of <span className="font-bold text-slate-800">{filteredProducts.length}</span> products
                                        </p>
                                        <div className="flex items-center gap-1.5">
                                            <button
                                                type="button"
                                                disabled={productPage === 1}
                                                onClick={() => setProductPage(prev => Math.max(1, prev - 1))}
                                                className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-sm"
                                            >
                                                ‹ Prev
                                            </button>
                                            {Array.from({ length: Math.ceil(filteredProducts.length / PRODUCTS_PER_PAGE) }, (_, i) => i + 1).map(pNum => (
                                                <button
                                                    key={pNum}
                                                    type="button"
                                                    onClick={() => setProductPage(pNum)}
                                                    className={`w-8 h-8 rounded-lg text-xs font-black transition-all shadow-sm flex items-center justify-center ${productPage === pNum
                                                        ? 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white shadow-purple-200'
                                                        : 'border border-slate-200 bg-white text-slate-700 hover:bg-purple-50 hover:text-purple-600'
                                                        }`}
                                                >
                                                    {pNum}
                                                </button>
                                            ))}
                                            <button
                                                type="button"
                                                disabled={productPage === Math.ceil(filteredProducts.length / PRODUCTS_PER_PAGE)}
                                                onClick={() => setProductPage(prev => Math.min(Math.ceil(filteredProducts.length / PRODUCTS_PER_PAGE), prev + 1))}
                                                className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed transition-all shadow-sm"
                                            >
                                                Next ›
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </>
                        )}
                    </div>

                    {/* Customization Options form depending on Seller config (not in the seller's online booking "Update Bill") */}
                    {!isOfflineBooking && !onlineBookingEdit?.bySeller && sellerCfg?.customizationEngineEnabled && (sellerCfg?.quoteThemeSelection || sellerCfg?.quoteBudgetSelection || sellerCfg?.quoteColorCombination || sellerCfg?.quoteReferencePhotoUpload || sellerCfg?.quoteCustomerNotes) && (
                        <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm">
                            <div className="flex items-center justify-between gap-4 mb-4">
                                <h3 className="text-sm font-black text-slate-800 uppercase tracking-wider">
                                    Customization & Quotation
                                </h3>
                                <button
                                    type="button"
                                    role="switch"
                                    aria-checked={isCustomizationRequested}
                                    aria-label="Customization & Quotation"
                                    onClick={() => setIsCustomizationRequested((isOn) => !isOn)}
                                    className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-purple-500 focus:ring-offset-2 ${isCustomizationRequested ? 'bg-purple-600' : 'bg-slate-300'}`}
                                >
                                    <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${isCustomizationRequested ? 'translate-x-5' : 'translate-x-0.5'}`} />
                                </button>
                            </div>

                            {isCustomizationRequested && <div className="space-y-4">
                                {/* Material Preference (Flower/Balloon) - admin "Theme Selection" */}
                                {sellerCfg?.quoteThemeSelection && <div>
                                    <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Theme Selection · Decoration Type</label>
                                    <div className="flex items-center gap-6">
                                        <label className="flex items-center gap-2 cursor-pointer">
                                            <input
                                                type="radio"
                                                name="material"
                                                value="Flower"
                                                checked={materialPreference === 'Flower'}
                                                onChange={(e) => setMaterialPreference(e.target.value)}
                                                className="w-4 h-4 text-purple-600 focus:ring-purple-500 border-slate-300"
                                            />
                                            <span className="text-sm font-semibold text-slate-700">Flower</span>
                                        </label>
                                        <label className="flex items-center gap-2 cursor-pointer">
                                            <input
                                                type="radio"
                                                name="material"
                                                value="Balloon"
                                                checked={materialPreference === 'Balloon'}
                                                onChange={(e) => setMaterialPreference(e.target.value)}
                                                className="w-4 h-4 text-purple-600 focus:ring-purple-500 border-slate-300"
                                            />
                                            <span className="text-sm font-semibold text-slate-700">Balloon</span>
                                        </label>
                                        <label className="flex items-center gap-2 cursor-pointer">
                                            <input
                                                type="radio"
                                                name="material"
                                                value="Both"
                                                checked={materialPreference === 'Both'}
                                                onChange={(e) => setMaterialPreference(e.target.value)}
                                                className="w-4 h-4 text-purple-600 focus:ring-purple-500 border-slate-300"
                                            />
                                            <span className="text-sm font-semibold text-slate-700">Both</span>
                                        </label>
                                    </div>
                                </div>}

                                {/* Color Combination Option (Multiple Colors) */}
                                {sellerCfg?.quoteColorCombination && (
                                    <div>
                                        <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">Color Combination (Select Multiple)</label>

                                        {/* Predefined Colors from Admin */}
                                        {sellerCfg?.availableColors && sellerCfg.availableColors.length > 0 && (
                                            <div className="flex flex-wrap gap-2 mb-3">
                                                {sellerCfg.availableColors.map((color, idx) => {
                                                    const isSelected = colorPreferences.includes(color);
                                                    return (
                                                        <button
                                                            key={idx}
                                                            type="button"
                                                            onClick={() => {
                                                                if (isSelected) {
                                                                    setColorPreferences(prev => prev.filter(c => c !== color));
                                                                } else {
                                                                    setColorPreferences(prev => [...prev, color]);
                                                                }
                                                            }}
                                                            className={`px-4 py-2 rounded-xl text-xs font-bold border transition-all flex items-center gap-2 ${isSelected
                                                                ? "bg-purple-600 text-white border-purple-600 shadow-md shadow-purple-200"
                                                                : "bg-white text-slate-600 border-slate-200 hover:border-purple-300 hover:bg-purple-50"
                                                                }`}
                                                        >
                                                            <div
                                                                className={`w-3.5 h-3.5 rounded-full border ${isSelected ? 'border-white/50' : 'border-slate-200'}`}
                                                                style={{ backgroundColor: color }}
                                                            />
                                                            {getColorName(color) === color ? color : `${getColorName(color)} (${color})`}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        )}

                                        <div className="border border-slate-200 rounded-xl p-2 bg-slate-50 flex flex-wrap gap-2 items-center focus-within:border-purple-500 focus-within:ring-1 focus-within:ring-purple-500 transition-all">
                                            {colorPreferences.map((color, idx) => (
                                                <span key={idx} className="flex items-center gap-1 bg-white border border-slate-200 px-2.5 py-1 rounded-lg text-xs font-bold text-slate-700 shadow-sm">
                                                    {/* Colour swatch next to the colour code */}
                                                    <span
                                                        className="inline-block w-4 h-4 rounded-full border border-slate-300 shrink-0"
                                                        style={{ backgroundColor: color }}
                                                        aria-hidden="true"
                                                    />
                                                    {getColorName(color) === color ? color : `${getColorName(color)} (${color})`}
                                                    <button
                                                        onClick={() => setColorPreferences(prev => prev.filter((_, i) => i !== idx))}
                                                        className="ml-1 text-slate-400 hover:text-red-500 font-bold"
                                                    >
                                                        ×
                                                    </button>
                                                </span>
                                            ))}
                                            <input
                                                type="color"
                                                value={colorInput.startsWith('#') ? colorInput : '#8b5cf6'}
                                                onChange={(e) => setColorInput(e.target.value)}
                                                className="w-8 h-8 rounded-md border-0 p-0 shrink-0 cursor-pointer bg-transparent"
                                            />
                                            <input
                                                type="text"
                                                placeholder={colorPreferences.length === 0 ? "Type custom color (Press Enter)" : "Add another color..."}
                                                value={colorInput}
                                                onChange={(e) => setColorInput(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' && colorInput.trim()) {
                                                        e.preventDefault();
                                                        if (!colorPreferences.includes(colorInput.trim())) {
                                                            setColorPreferences(prev => [...prev, colorInput.trim()]);
                                                        }
                                                        setColorInput('');
                                                    }
                                                }}
                                                className="flex-1 min-w-[150px] outline-none text-sm font-semibold bg-transparent px-1 py-1"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (colorInput.trim() && !colorPreferences.includes(colorInput.trim())) {
                                                        setColorPreferences(prev => [...prev, colorInput.trim()]);
                                                        setColorInput('');
                                                    }
                                                }}
                                                className="bg-purple-600 text-white px-3 py-1 rounded-md text-xs font-bold shrink-0 hover:bg-purple-700 transition-colors"
                                            >
                                                Add
                                            </button>
                                        </div>
                                    </div>
                                )}

                                {/* Theme Selection Option - admin "Theme Selection" */}
                                {sellerCfg?.quoteThemeSelection && <div>
                                    <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">Theme Selection · Theme Name</label>
                                    <input
                                        type="text"
                                        placeholder="e.g. Fairy Tale Theme, Retro Bollywood Night"
                                        value={themePreference}
                                        onChange={(e) => setThemePreference(e.target.value)}
                                        className="w-full border border-slate-200 rounded-xl p-3 outline-none text-sm font-semibold bg-slate-50 focus:border-purple-500 focus:ring-1 focus:ring-purple-500 transition-all"
                                    />
                                </div>}

                                {/* Budget Selection Option - admin "Budget Selection" */}
                                {sellerCfg?.quoteBudgetSelection && <div>
                                    <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">Budget Selection (₹)</label>
                                    <input
                                        type="number"
                                        placeholder="e.g. 50000"
                                        value={customBudget}
                                        onChange={(e) => setCustomBudget(e.target.value)}
                                        className="w-full border border-slate-200 rounded-xl p-3 outline-none text-sm font-semibold bg-slate-50 focus:border-purple-500 focus:ring-1 focus:ring-purple-500 transition-all"
                                    />
                                </div>}

                                {/* Reference Photo Upload Option */}
                                {sellerCfg?.quoteReferencePhotoUpload && (
                                    <div>
                                        <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">Reference Photo Upload</label>
                                        <div className="border-2 border-dashed border-slate-200 rounded-xl p-4 bg-slate-50 flex flex-col items-center justify-center cursor-pointer hover:bg-slate-100 transition-all">
                                            <input
                                                type="file"
                                                accept="image/*"
                                                onChange={handlePhotoUpload}
                                                className="hidden"
                                                id="ref-photo-file"
                                            />
                                            <label htmlFor="ref-photo-file" className="cursor-pointer text-center">
                                                <span className="text-xs font-black text-purple-600 uppercase tracking-wider block">Browse File</span>
                                                <span className="text-[10px] text-slate-400 block mt-0.5">
                                                    {isUploadingReferencePhoto ? 'Uploading reference image…' : (referencePhoto ? referencePhoto.name : 'Upload layout PNG, JPG (Max 5MB)')}
                                                </span>
                                            </label>
                                        </div>
                                    </div>
                                )}

                                {/* Customer Notes Option */}
                                {sellerCfg?.quoteCustomerNotes && (
                                    <div>
                                        <label className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">Customer & Seller Chat · Notes</label>
                                        <textarea
                                            rows={3}
                                            placeholder="Add booking remarks for the seller (e.g. event requirements, guest count, preferred setup or any special request)..."
                                            value={customNotes}
                                            onChange={(e) => setCustomNotes(e.target.value)}
                                            className="w-full border border-slate-200 rounded-xl p-3 outline-none text-sm font-semibold bg-slate-50 focus:border-purple-500 focus:ring-1 focus:ring-purple-500 transition-all"
                                        />
                                    </div>
                                )}

                                <button
                                    type="button"
                                    onClick={handleSendCustomization}
                                    disabled={isSendingCustomization || isUploadingReferencePhoto}
                                    className="w-full rounded-xl bg-purple-600 py-3 text-sm font-bold text-white hover:bg-purple-700 transition-colors disabled:opacity-60"
                                >
                                    Send Customization Request to Seller
                                </button>
                                <p className="text-[10px] text-slate-500 text-center -mt-2">Sent separately to the seller in chat. Your booking is not changed.</p>
                            </div>}

                            {/* Your requests for this seller: quotation -> Approve / Revision (not in My Orders) */}
                            {user?._id && (
                                <div className="mt-4">
                                    <CustomizationRequestsList
                                        sellerId={selectedSeller?._id}
                                        reloadKey={customizationReloadKey}
                                        onProducts={setCustomizationProducts}
                                    />
                                </div>
                            )}

                            {/* Your customization product(s): only you see them; add & book like any product */}
                            {customizationProducts.length > 0 && (
                                <div className="mt-4 space-y-3">
                                    <h4 className="text-sm font-black text-slate-800 uppercase tracking-wider">Your Customization Product</h4>
                                    {customizationProducts.map((product) => {
                                        const matchingSelected = selectedProducts.filter(p => p._id === product._id);
                                        const totalQuantity = matchingSelected.reduce((sum, p) => sum + (Number(p.quantity) || 0), 0);
                                        const pricing = getProductPricing(product);
                                        const image = resolveProductImageUrl(product.mainImage || product.galleryImages?.[0]);
                                        return (
                                            <div
                                                key={product._id}
                                                onClick={(event) => {
                                                    if (!event.target.closest('button, input, label, select, textarea, a')) {
                                                        openProductGallery(product);
                                                    }
                                                }}
                                                className={`rounded-2xl border-2 p-3 cursor-pointer ${totalQuantity > 0 ? 'border-purple-500 bg-purple-50/40' : 'border-purple-100 bg-white'}`}
                                            >
                                            <div className="flex flex-wrap items-center gap-3 sm:flex-nowrap">
                                                <button type="button" onClick={() => openProductGallery(product)} className="h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
                                                    {image ? <img src={image} alt={product.name} className="h-full w-full object-cover" /> : <span className="text-xs text-slate-400">No image</span>}
                                                </button>
                                                <div className="min-w-0 flex-1">
                                                    <p className="truncate text-sm font-bold text-slate-800">{product.name}</p>
                                                    <p className="flex flex-wrap items-center gap-x-2 text-sm font-extrabold text-purple-600">
                                                        {pricing.hasSalePrice && <span className="text-xs font-semibold text-slate-400 line-through">₹{pricing.originalPrice.toLocaleString('en-IN')}</span>}
                                                        <span>₹{pricing.baseUnitPrice.toLocaleString('en-IN')}</span>
                                                        {getProductGst(product).gstType === 'exclusive' && getProductGst(product).gstPercentage > 0 && (
                                                            <span className="text-[10px] font-bold text-slate-500">+ {getProductGst(product).gstPercentage}% GST</span>
                                                        )}
                                                    </p>
                                                    <p className="text-[10px] font-semibold leading-snug text-purple-700">Made for you by the seller</p>
                                                    {(() => {
                                                        const cap = getProductCapacityConfig(product, product.variants?.[0]);
                                                        if (!cap || !selectedSeller?.capacityEnabled) return null;
                                                        return (
                                                            <p className="mt-1 inline-flex whitespace-nowrap rounded-md bg-purple-50 px-1.5 py-0.5 text-[10px] font-bold text-purple-700">
                                                                Capacity: Min = {cap.minimum}, Max = {cap.maximum > 0 ? cap.maximum : 'No limit'}
                                                            </p>
                                                        );
                                                    })()}
                                                </div>
                                                <div className="flex w-full shrink-0 justify-end sm:w-auto">
                                                {totalQuantity > 0 ? (
                                                    <div className="flex items-center gap-2 rounded-lg border border-purple-200 bg-purple-50 px-1.5 py-1">
                                                        <button type="button" aria-label={`Remove one ${product.name}`} onClick={() => handleProductQuantityChange(matchingSelected[0] || product, -1)} className="flex h-7 w-7 items-center justify-center rounded-md bg-white text-purple-700 hover:bg-purple-100"><RemoveIcon fontSize="small" /></button>
                                                        <span className="min-w-5 text-center text-xs font-black text-slate-800">{totalQuantity}</span>
                                                        <button type="button" aria-label={`Add one ${product.name}`} onClick={() => handleProductQuantityChange(matchingSelected[0] || product, 1)} className="flex h-7 w-7 items-center justify-center rounded-md bg-purple-600 text-white hover:bg-purple-700"><AddIcon fontSize="small" /></button>
                                                    </div>
                                                ) : (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            if (product.variants?.length > 1 || product.hasAddOn || product.variants?.[0]?.hasAddOn) openProductGallery(product);
                                                            else handleProductQuantityChange(product, 1);
                                                        }}
                                                        className="shrink-0 rounded-lg border-2 border-slate-200 bg-white px-3 py-1.5 text-[10px] font-black uppercase tracking-wider text-slate-600 hover:border-purple-500 hover:text-purple-600"
                                                    >
                                                        Add Item
                                                    </button>
                                                )}
                                                </div>
                                            </div>
                                                {/* Product colors set by the seller (same chooser as normal products) */}
                                                {Array.isArray(product.colors) && product.colors.length > 0 && (
                                                    <div className="mt-3 rounded-xl border border-purple-100 bg-white p-3">
                                                        <p className="mb-2 text-[10px] font-black uppercase tracking-wider text-slate-500">{totalQuantity > 0 ? `Choose colors for ${product.name}` : 'Available colors'}</p>
                                                        <div className="flex flex-wrap gap-2">
                                                            {[...new Set([...product.colors, ...(matchingSelected[0]?.selectedColors || [])])].map((color, colorIndex) => {
                                                                const isColorSelected = (matchingSelected[0]?.selectedColors || []).includes(color);
                                                                return (
                                                                    <button
                                                                        key={`${color}-${colorIndex}`}
                                                                        type="button"
                                                                        aria-pressed={isColorSelected}
                                                                        disabled={!(totalQuantity > 0)}
                                                                        onClick={() => handleProductColorToggle(product._id, color)}
                                                                        className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${isColorSelected ? 'border-purple-500 bg-purple-50 text-purple-700' : 'border-slate-200 bg-white text-slate-600 hover:border-purple-300'}`}
                                                                    >
                                                                        <span className="h-3.5 w-3.5 rounded-full border border-slate-200" style={{ backgroundColor: color }} />
                                                                        <span title={color}>{getColorName(color)}</span>
                                                                    </button>
                                                                );
                                                            })}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    )}
                    {/* Live Chat with Seller (Socket.io) (not in the seller's online booking "Update Bill") */}
                    {!isOfflineBooking && !onlineBookingEdit?.bySeller && sellerCfg?.customizationEngineEnabled && sellerCfg?.quoteCustomerNotes && (
                        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm flex flex-col h-[380px] overflow-hidden">
                            <div className="bg-slate-50 px-5 py-3 border-b border-slate-150 flex items-center justify-between">
                                <div className="flex items-center gap-2">
                                    <div className="w-2.5 h-2.5 rounded-full bg-green-500 animate-pulse" />
                                    <h4 className="text-xs font-black text-slate-700 uppercase tracking-wider">Customer & Seller Chat</h4>
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className="text-[9px] font-bold text-slate-400 uppercase">Realtime</span>
                                    {/* Delete this chat (only for this customer; seller keeps their copy) */}
                                    <button
                                        type="button"
                                        title="Delete chat"
                                        aria-label="Delete chat"
                                        onClick={async () => {
                                            let sessionId = chatSessionId;
                                            if (!sessionId) {
                                                try {
                                                    const r = await axiosInstance.get(`/chats/session?sellerId=${selectedSeller._id}`);
                                                    sessionId = r.data?.result?._id || null;
                                                } catch (e) { sessionId = null; }
                                            }
                                            if (!sessionId) { toast.info('No chat to delete yet'); return; }
                                            if (!window.confirm('Delete this chat?')) return;
                                            try {
                                                await axiosInstance.delete(`/chats/session/${sessionId}`);
                                                setChatSessionId(null);
                                                setMessages([]);
                                                toast.success('Chat deleted');
                                            } catch (error) {
                                                toast.error(error?.response?.data?.message || 'Could not delete chat');
                                            }
                                        }}
                                        className="w-7 h-7 rounded-lg flex items-center justify-center text-slate-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                                    </button>
                                </div>
                            </div>

                            {/* Messages Board */}
                            <div ref={chatContainerRef} className="flex-1 overflow-y-auto p-4 space-y-3.5 bg-slate-50/50">
                                {messages.map(msg => {
                                    const isCustomer = msg.sender === 'customer';
                                    return (
                                        <div key={msg.id || msg._id} className={`flex flex-col ${isCustomer ? 'items-end' : 'items-start'}`}>
                                            <div
                                                className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-xs font-medium shadow-sm leading-relaxed whitespace-pre-line break-words
                                                        ${isCustomer
                                                        ? 'bg-purple-600 text-white rounded-tr-none'
                                                        : 'bg-white text-slate-700 border border-slate-100 rounded-tl-none'
                                                    }`}
                                            >
                                                {(() => {
                                                    const legacyImg = String(msg.text || '').match(/Reference Photo:\s*(\S+)/);
                                                    const img = resolveImageUrl(msg.imageUrl || legacyImg?.[1] || '');
                                                    const text = legacyImg ? String(msg.text).replace(/\n?Reference Photo:\s*\S+/, '') : msg.text;
                                                    return (
                                                        <>
                                                            {String(text || '').replace(/^Colors:.*$/m, (line) => line.replace(/#[0-9a-f]{6}\b/gi, (c) => `${getColorName(c)} (${c})`))}
                                                            {img && (
                                                                <a href={img} target="_blank" rel="noreferrer" className="block mt-2">
                                                                    <img src={img} alt="Reference" className="max-h-40 rounded-lg border border-white/40 bg-white object-cover" />
                                                                </a>
                                                            )}
                                                        </>
                                                    );
                                                })()}
                                            </div>
                                            <span className="text-[9px] text-slate-400 mt-1 px-1 font-semibold flex items-center gap-1.5">
                                                {msg.time || (msg.createdAt ? new Date(msg.createdAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }) : '')}
                                                {/* Delete this message (only for me) */}
                                                {(msg._id || (msg.id && chatSessionId && typeof msg.id === 'string')) && (
                                                    <button
                                                        type="button"
                                                        title="Delete message"
                                                        aria-label="Delete message"
                                                        onClick={async () => {
                                                            const messageId = msg._id || msg.id;
                                                            const sessionId = chatSessionId || msg.sessionId;
                                                            if (!sessionId || !messageId) return;
                                                            if (!window.confirm('Delete this message?')) return;
                                                            try {
                                                                await axiosInstance.delete(`/chats/session/${sessionId}/messages/${messageId}`);
                                                                setMessages(prev => prev.filter(m => String(m._id || m.id) !== String(messageId)));
                                                            } catch (error) {
                                                                toast.error(error?.response?.data?.message || 'Could not delete message');
                                                            }
                                                        }}
                                                        className="text-slate-300 hover:text-red-600 transition-colors"
                                                    >
                                                        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                                                    </button>
                                                )}
                                            </span>
                                        </div>
                                    );
                                })}
                            </div>

                            {/* Input bar */}
                            <div className="p-3 bg-white border-t border-slate-150 flex gap-2">
                                <input
                                    type="text"
                                    placeholder="Type your message..."
                                    value={chatInput}
                                    onChange={(e) => setChatInput(e.target.value)}
                                    onKeyDown={(e) => e.key === 'Enter' && handleSendMessage()}
                                    className="flex-1 border border-slate-200 rounded-xl px-3 outline-none text-xs bg-slate-50 focus:border-purple-500 transition-all"
                                />
                                <button
                                    onClick={handleSendMessage}
                                    className="w-9 h-9 rounded-xl bg-purple-600 text-white flex items-center justify-center hover:bg-purple-700 transition-colors"
                                >
                                    <SendIcon sx={{ fontSize: 14 }} />
                                </button>
                            </div>
                        </div>
                    )}

                    {/* --- Plan Summary Below Chat --- */}
                    {/* Ticket-only seller (all products are tickets, booked via "Book Tickets") -> no Plan Summary.
                        Product booking sellers keep it as before. */}
                    <div id="plan-summary-section" className={`bg-white rounded-3xl border border-slate-200 shadow-sm p-6 mt-6 ${products.length > 0 && products.every(p => p.tickets?.length > 0) ? 'hidden' : ''}`}>
                        <div className="rounded-2xl border border-purple-100 bg-purple-50/50 p-5">
                            <h3 className="text-xl font-bold text-slate-800">Plan Summary</h3>
                            <div className="mt-3 space-y-2 text-sm">
                                {/* Offline booking: walk-in customer details, only the ones the seller filled. */}
                                {isOfflineBooking && [
                                    ['Customer Name', offlineCustomer.name],
                                    ['Customer Mobile No', offlineCustomer.mobile],
                                    ['Customer Address', offlineCustomer.address],
                                ].filter(([, value]) => String(value || '').trim()).map(([label, value]) => (
                                    <div key={label} className="flex justify-between gap-4 text-slate-600">
                                        <span className="shrink-0">{label}</span>
                                        <span className="min-w-0 break-words text-right font-semibold">{String(value).trim()}</span>
                                    </div>
                                ))}
                                {/* Seller GST number (only when the seller filled it in Profile). */}
                                {String(selectedSeller?.gstNumber || '').trim() && (
                                    <div className="flex justify-between gap-4 text-slate-600">
                                        <span className="shrink-0">Seller GST No</span>
                                        <span className="min-w-0 break-words text-right font-semibold">{String(selectedSeller.gstNumber).trim()}</span>
                                    </div>
                                )}
                                {/* Only details the customer actually filled are shown. */}
                                {(() => {
                                    if (offlineEventDetailsOff) return null; // offline Booking Mode OFF: no event type
                                    const typeName = allEventTypes?.find(t => (t.value || t._id) === activeEventType)?.name || activeEventType || eventData?.eventType || '';
                                    return typeName ? (
                                        <div className="flex justify-between gap-4 text-slate-600">
                                            <span>Event Type</span><span className="font-semibold capitalize">{typeName}</span>
                                        </div>
                                    ) : null;
                                })()}
                                {(() => {
                                    if (offlineEventDetailsOff) return null; // offline Booking Mode OFF: no date / time / remarks
                                    // Multiple dates: show every date with its own time & remarks (remarks only if filled).
                                    if (Array.isArray(activeMultipleDates) && activeMultipleDates.length > 0) {
                                        return (
                                            <div className="text-slate-600">
                                                <span>Dates & Remarks</span>
                                                <div className="mt-1 space-y-1">
                                                    {activeMultipleDates.map((item, idx) => (
                                                        <div key={item.id || idx} className="flex flex-col gap-0.5 rounded-lg bg-white/70 px-2 py-1 sm:flex-row sm:justify-between sm:gap-3">
                                                            <span className="font-semibold">{item.typeName || ''}</span>
                                                            <span className="min-w-0 break-words font-semibold sm:text-right">
                                                                {`${item.date ? new Date(`${String(item.date).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN') : ''}${item.time ? ` · ${item.time}` : ""}`}
                                                                {String(item.remarks || '').trim() && <span className="block text-xs font-medium italic text-slate-500">📝 {item.remarks}</span>}
                                                            </span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        );
                                    }
                                    const dateVal = activeDate || eventData?.date || (activeMultipleDates?.[0]?.date) || '';
                                    const timeVal = activeTime || eventData?.time || (activeMultipleDates?.[0]?.time) || '';
                                    const remarksVal = activeRemarks || eventData?.remarks || (activeMultipleDates?.[0]?.remarks) || '';
                                    if (!dateVal && !timeVal) return null;
                                    const dateText = /^\d{4}-\d{2}-\d{2}/.test(String(dateVal))
                                        ? new Date(`${String(dateVal).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' })
                                        : dateVal;
                                    return (
                                        <>
                                            {dateText && (
                                                <div className="flex justify-between gap-4 text-slate-600">
                                                    <span className="shrink-0">Booking Date</span>
                                                    <span className="font-semibold text-right">{dateText}</span>
                                                </div>
                                            )}
                                            {timeVal && (
                                                <div className="flex justify-between gap-4 text-slate-600">
                                                    <span className="shrink-0">Booking Time Slot</span>
                                                    <span className="font-semibold text-right">{timeVal}</span>
                                                </div>
                                            )}
                                            {String(remarksVal || '').trim() && (
                                                <div className="flex justify-between gap-4 text-slate-600">
                                                    <span className="shrink-0">Remarks / Occasion</span>
                                                    <span className="min-w-0 break-words font-semibold text-right">{remarksVal}</span>
                                                </div>
                                            )}
                                        </>
                                    );
                                })()}
                                {(() => {
                                    const currentShop = activeSelectedShop || selectedShop;
                                    let minCap = currentShop ? Number(currentShop.minimum) : null;
                                    let maxCap = currentShop ? Number(currentShop.maximum || currentShop.totalCapacity) : null;
                                    if (!minCap && !maxCap && Array.isArray(selectedSeller?.shopsAtLocation) && selectedSeller.shopsAtLocation.length > 0) {
                                        const validMins = selectedSeller.shopsAtLocation.map(s => Number(s.minimum)).filter(n => !isNaN(n) && n > 0);
                                        const validMaxs = selectedSeller.shopsAtLocation.map(s => Number(s.maximum || s.totalCapacity)).filter(n => !isNaN(n) && n > 0);
                                        if (validMins.length > 0) minCap = Math.min(...validMins);
                                        if (validMaxs.length > 0) maxCap = Math.max(...validMaxs);
                                    }
                                    // Offline: only when really filled (Booking Type alone is a default) and Booking Mode ON.
                                    const summaryRows = getEventDetailRows(activeEventInfo);
                                    const shownRows = isOfflineBooking && (offlineEventDetailsOff || summaryRows.every(([label]) => label === 'Booking Type')) ? [] : summaryRows;
                                    return shownRows.map(([label, value]) => (
                                        <div key={label} className="flex justify-between gap-4 text-slate-600">
                                            <span className="shrink-0">{label}</span>
                                            <span className="min-w-0 break-words font-semibold text-right">
                                                {value}{label === 'No. of Guests' && (minCap || maxCap) ? ` (Limit: ${minCap || 1}-${maxCap || 'Max'})` : ''}
                                            </span>
                                        </div>
                                    ));
                                })()}
                                {(activeSelectedShop || selectedShop) && (
                                    <div className="flex justify-between gap-4 text-purple-700 bg-purple-100/60 p-2 rounded-xl font-bold">
                                        <span>📍 Selected Shop / Area</span>
                                        <span>{(() => {
                                            // Alag-alag hall wale variants select hon to sabhi hall dikhao (sirf pehla nahi).
                                            const hallNames = [];
                                            selectedProducts.forEach(p => {
                                                const v = p.selectedVariant || p.variants?.[0];
                                                if (!isShopCapacityVariant(p, v)) return;
                                                const shop = getShopForProductVariant(p, v);
                                                const label = shop ? (shop.uniqueCode || `Shop ${shop.shopNo}`) : '';
                                                if (label && !hallNames.includes(label)) hallNames.push(label);
                                            });
                                            return hallNames.length > 1
                                                ? hallNames.join(', ')
                                                : ((activeSelectedShop || selectedShop).uniqueCode || `Shop ${(activeSelectedShop || selectedShop).shopNo}`);
                                        })()}</span>
                                    </div>
                                )}
                                {selectedProducts.filter(p => !p.tickets || p.tickets.length === 0).map((product, pIdx) => {
                                    const quantity = Number(product.quantity) || 1;
                                    const pricing = getProductPricing(product);
                                    const lineBase = (pricing.baseUnitPrice * quantity) + pricing.totalAddOnExtra;
                                    const lineGst = getProductGst(product, lineBase);
                                    const lineTotal = Math.round((lineBase + lineGst.gstAmount) * 100) / 100;
                                    const lineOriginalTotal = (pricing.originalPrice * quantity) + pricing.totalAddOnExtra + lineGst.gstAmount;
                                    const variantKey = product.selectedVariant?.sku || product.selectedVariant?.name || pIdx;
                                    const cap = getProductCapacityConfig(product, product.selectedVariant);
                                    const addOnRows = isOfflineBooking ? getOfflineAddOnRows(product, pricing) : [];
                                    const addOnRowsTotal = addOnRows.reduce((s, a) => s + a.amount, 0);
                                    const addOnRowsGst = addOnRows.reduce((s, a) => s + a.gstAmount, 0);
                                    const productOnly = (v) => Math.round((v - addOnRowsTotal) * 100) / 100;
                                    return (
                                        <div key={`${product._id}-${variantKey}`} className="flex flex-col gap-0.5 text-slate-600">
                                            <div className="flex justify-between gap-4">
                                                <div className="flex flex-col">
                                                    <span>
                                                        {product.name}{product.selectedVariant?.name ? ` (${product.selectedVariant.name})` : ''} × {quantity}
                                                    </span>
                                                    <span className="text-[10px] font-semibold text-slate-500">
                                                        ({quantity} × ₹{pricing.baseUnitPrice.toLocaleString('en-IN')})
                                                    </span>
                                                    {lineGst.gstPercentage > 0 && (
                                                        <span className="text-[10px] font-semibold text-slate-500">
                                                            {lineGst.gstType === 'exclusive'
                                                                ? `+ GST ${lineGst.gstPercentage}% (Exclude): ₹${(Math.round((lineGst.gstAmount - addOnRowsGst) * 100) / 100).toLocaleString('en-IN')}`
                                                                : `GST ${lineGst.gstPercentage}% (Include in price)`}
                                                        </span>
                                                    )}
                                                    {cap && selectedSeller?.capacityEnabled && (
                                                        <span className="text-[10px] font-bold text-purple-700">
                                                            👥 Capacity: Min = {cap.minimum}, Max = {cap.maximum > 0 ? cap.maximum : 'No limit'}
                                                        </span>
                                                    )}
                                                    {Array.isArray(product.selectedColors) && product.selectedColors.length > 0 && (
                                                        <span className="flex flex-wrap items-center gap-1 text-[10px] font-bold text-slate-600 mt-0.5">
                                                            🎨 Colors:
                                                            {product.selectedColors.map((c) => (
                                                                <span key={c} title={c} className="inline-flex items-center gap-1 border border-slate-200 rounded px-1 py-0.5 bg-white">
                                                                    <span className="w-2.5 h-2.5 rounded-full border border-slate-300" style={{ backgroundColor: c }} />{getColorName(c)}
                                                                </span>
                                                            ))}
                                                        </span>
                                                    )}
                                                </div>
                                                <span className="flex items-center gap-2 font-semibold">
                                                    {pricing.hasSalePrice && lineOriginalTotal > lineTotal && (
                                                        <span className="text-xs text-slate-400 line-through">₹{productOnly(lineOriginalTotal).toLocaleString('en-IN')}</span>
                                                    )}
                                                    <span>Total Price = ₹{productOnly(lineTotal).toLocaleString('en-IN')}</span>
                                                    <button
                                                        type="button"
                                                        title="Remove item"
                                                        onClick={() => {
                                                            setSelectedProducts(prev => prev.filter(p => !(p._id === product._id && (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === variantKey)));
                                                        }}
                                                        className="ml-1 text-slate-400 hover:text-red-500 hover:bg-red-50 rounded-full w-5 h-5 flex items-center justify-center transition-all text-xs font-black"
                                                    >
                                                        ✕
                                                    </button>
                                                </span>
                                            </div>
                                            {addOnRows.map((ad, aIndex) => (
                                                <div key={aIndex} className="flex items-start justify-between gap-4 pl-2 pr-8">
                                                    <span className="min-w-0 break-words text-purple-700">+ {ad.name}{ad.gstAmount > 0 ? <span className="block text-[10px] font-semibold text-slate-500">(₹{ad.price.toLocaleString('en-IN')} + GST {lineGst.gstPercentage}% ₹{ad.gstAmount.toLocaleString('en-IN')})</span> : null}</span>
                                                    <span className="shrink-0 font-semibold">Price = ₹{ad.amount.toLocaleString('en-IN')}</span>
                                                </div>
                                            ))}
                                            {!isOfflineBooking && product.selectedAddOns?.length > 0 && (
                                                <div className="flex flex-wrap gap-1 text-[10px] text-purple-700 pl-2">
                                                    {product.selectedAddOns.map((ad, aIndex) => (
                                                        <span key={aIndex} className="bg-purple-100/70 px-1.5 py-0.2 rounded">
                                                            + {ad.name} (₹{ad.price})
                                                        </span>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                                <div className="flex justify-between border-t border-purple-100 pt-3 font-bold text-slate-800">
                                    <span>Selected Products</span>
                                    {/* Items on top, Total Amount below it */}
                                    <span className="flex flex-col items-end text-right">
                                        <span>{selectedProducts.filter(p => !p.tickets || p.tickets.length === 0).reduce((total, product) => total + (Number(product.quantity) || 0), 0)} items</span>
                                        <span>Total Amount = ₹{selectedProductsSubtotal.toLocaleString('en-IN')}</span>
                                    </span>
                                </div>
                                <p className="text-right text-[10px] font-medium text-slate-400 -mt-1">Inclusive of all taxes</p>
                                {!offlineEventDetailsOff && !isAdvanceReceived && selectedSeller?.advanceBookingEnabled && Number(selectedSeller?.advancePaymentPercentage) > 0 && selectedProductsSubtotal > 0 && (
                                    <div className="flex justify-between items-center bg-purple-100/60 p-2.5 rounded-xl border border-purple-200 mt-2">
                                        <div className="flex flex-col">
                                            <span className="font-black text-purple-900 text-xs">Advance Payment</span>
                                            <span className="text-[10px] text-purple-600 font-bold uppercase tracking-wider">
                                                ({selectedSeller.advancePaymentPercentage}% Required to Confirm)
                                            </span>
                                        </div>
                                        <span className="font-black text-base text-purple-700">
                                            ₹{Math.round((selectedProductsSubtotal * Number(selectedSeller.advancePaymentPercentage)) / 100).toLocaleString('en-IN')}
                                        </span>
                                    </div>
                                )}
                            </div>
                        </div>
                        <div className="mt-4 flex flex-col gap-3">
                            <button
                                type="button"
                                onClick={() => handleProceed()}
                                disabled={isBookingUpdate || Boolean(onlineBookingEdit)}
                                className="w-full py-3.5 bg-gradient-to-r from-pink-500 to-purple-500 text-white font-extrabold rounded-xl hover:opacity-90 transition-all text-[13px] tracking-wide shadow-md disabled:cursor-not-allowed disabled:opacity-50">
                                View Details
                            </button>
                            {(isBookingUpdate || onlineBookingEdit) && <p className="-mt-1 text-center text-[11px] font-bold text-slate-500">Use the Update button below.</p>}
                            {(isBookingUpdate || onlineBookingEdit) && (
                                <button
                                    type="button"
                                    onClick={() => handleProceed(isBookingUpdate)}
                                    className="w-full py-3.5 bg-emerald-600 text-white font-extrabold rounded-xl hover:opacity-90 transition-all text-[13px] tracking-wide shadow-md">
                                    Update
                                </button>
                            )}
                        </div>
                    </div>
                    {imagePreview && (
                        <div
                            className="fixed inset-0 z-[500] flex items-center justify-center bg-black/60 backdrop-blur-sm p-2 sm:p-4 md:p-6"
                            onClick={() => { setImagePreview(null); setZoomLevel(1); }}
                            role="presentation"
                        >
                            {/* Modal Card */}
                            <div
                                className="flex flex-col md:flex-row w-full max-w-5xl max-h-[92vh] md:max-h-[88vh] bg-white rounded-2xl sm:rounded-3xl overflow-y-auto md:overflow-hidden shadow-2xl relative animate-in fade-in zoom-in-95 duration-200"
                                onClick={(e) => e.stopPropagation()}
                            >
                                {/* Left: Image Gallery & Carousel */}
                                <div className="relative w-full md:w-[46%] lg:w-[48%] flex-shrink-0 flex flex-col min-h-0 bg-gradient-to-br from-slate-50 via-white to-slate-50 border-b md:border-b-0 md:border-r border-slate-100">
                                    {/* Top action buttons */}
                                    <div className="absolute top-0 left-0 right-0 flex items-center justify-between p-3 sm:p-4 z-20">
                                        <button
                                            type="button"
                                            onClick={() => { setImagePreview(null); setZoomLevel(1); }}
                                            className="w-8 h-8 sm:w-9 sm:h-9 bg-white/95 backdrop-blur-md rounded-xl shadow-md shadow-black/5 flex items-center justify-center hover:shadow-lg transition-all border border-slate-100 text-slate-700"
                                            aria-label="Close"
                                        >
                                            <ArrowLeft size={18} strokeWidth={2.5} />
                                        </button>

                                        {/* Discount Badge */}
                                        {(() => {
                                            const modalPrice = Number(
                                                (modalSelectedVariant && (modalSelectedVariant.salePrice || modalSelectedVariant.price))
                                                    ? (modalSelectedVariant.salePrice || modalSelectedVariant.price)
                                                    : imagePreview.product?.salePrice || imagePreview.product?.price
                                            );
                                            const modalOriginal = Number(
                                                (modalSelectedVariant && modalSelectedVariant.price && modalSelectedVariant.salePrice)
                                                    ? modalSelectedVariant.price
                                                    : imagePreview.product?.price || modalPrice
                                            );
                                            return (modalOriginal > modalPrice) ? (
                                                <div className="bg-gradient-to-r from-purple-600 to-indigo-600 text-white text-[10px] font-black px-2.5 sm:px-3 py-1 sm:py-1.5 rounded-xl uppercase tracking-wider shadow-md shadow-purple-200">
                                                    {Math.round(((modalOriginal - modalPrice) / modalOriginal) * 100)}% OFF
                                                </div>
                                            ) : null;
                                        })()}

                                        <div className="w-8 h-8 sm:w-9 sm:h-9" /> {/* Spacer */}
                                    </div>

                                    {/* Main Gallery Area with vertical thumbnail strip on desktop */}
                                    <div className="flex-1 flex mt-12 sm:mt-14 mb-1 sm:mb-2 overflow-hidden px-2 sm:px-3">
                                        {imagePreview.images.length > 1 && (imagePreview.images.length - failedImages.size) > 1 && (
                                            <div className="hidden sm:flex flex-col gap-2 py-2 pr-2 overflow-y-auto no-scrollbar">
                                                {imagePreview.images.map((img, idx) => {
                                                    if (failedImages.has(idx)) return null;
                                                    return (
                                                        <button
                                                            key={idx}
                                                            type="button"
                                                            onClick={() => { setZoomLevel(1); setImagePreview(c => ({ ...c, activeIndex: idx })) }}
                                                            className={`w-12 h-12 lg:w-14 lg:h-14 rounded-xl border-2 shrink-0 overflow-hidden transition-all ${imagePreview.activeIndex === idx ? 'border-purple-600 shadow-md scale-105 bg-white' : 'border-slate-200/70 opacity-60 hover:opacity-100 bg-white/70'}`}
                                                        >
                                                            <img
                                                                src={img}
                                                                alt=""
                                                                className="w-full h-full object-contain p-1"
                                                                onError={() => setFailedImages(prev => new Set(prev).add(idx))}
                                                            />
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        )}

                                        {/* Main Active Image */}
                                        <div className="flex-1 flex items-center justify-center p-2 sm:p-4 relative min-h-[190px] sm:min-h-[260px] md:min-h-[300px]">
                                            <img
                                                src={imagePreview.images[imagePreview.activeIndex]}
                                                alt={imagePreview.name}
                                                className="max-w-full max-h-[220px] sm:max-h-[300px] md:max-h-[420px] object-contain drop-shadow-md md:drop-shadow-xl hover:scale-[1.02] transition-transform duration-300 cursor-pointer"
                                                onClick={() => setIsFullScreenImage(true)}
                                                onError={(e) => { e.target.src = 'https://cdn-icons-png.flaticon.com/128/2321/2321801.png' }}
                                            />
                                        </div>
                                    </div>

                                    {/* Mobile horizontal thumbnail strip */}
                                    {imagePreview.images.length > 1 && (imagePreview.images.length - failedImages.size) > 1 && (
                                        <div className="flex sm:hidden justify-center gap-1.5 px-3 pb-1 overflow-x-auto no-scrollbar">
                                            {imagePreview.images.map((img, idx) => {
                                                if (failedImages.has(idx)) return null;
                                                return (
                                                    <button
                                                        key={idx}
                                                        type="button"
                                                        onClick={() => { setZoomLevel(1); setImagePreview(c => ({ ...c, activeIndex: idx })) }}
                                                        className={`w-10 h-10 rounded-lg border-2 shrink-0 overflow-hidden transition-all ${imagePreview.activeIndex === idx ? 'border-purple-600 shadow-sm scale-105 bg-white' : 'border-slate-200/70 opacity-60 bg-white/70'}`}
                                                    >
                                                        <img
                                                            src={img}
                                                            alt=""
                                                            className="w-full h-full object-contain p-0.5"
                                                            onError={() => setFailedImages(prev => new Set(prev).add(idx))}
                                                        />
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    )}

                                    {/* Carousel dot indicators */}
                                    {imagePreview.images.length > 1 && (
                                        <div className="flex justify-center gap-1.5 pb-3 sm:pb-4">
                                            {imagePreview.images.map((_, i) => {
                                                if (failedImages.has(i)) return null;
                                                return (
                                                    <button
                                                        key={i}
                                                        type="button"
                                                        onClick={() => setImagePreview(c => ({ ...c, activeIndex: i }))}
                                                        className={`rounded-full transition-all duration-300 ${i === imagePreview.activeIndex ? 'w-6 h-1.5 bg-purple-600' : 'w-1.5 h-1.5 bg-slate-300 hover:bg-slate-400'}`}
                                                    />
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>

                                {/* Right: Product Details & Variant Selection */}
                                <div className="flex-1 flex flex-col bg-white md:overflow-y-auto md:max-h-full">
                                    <div className="p-4 sm:p-6 lg:p-7 space-y-4 flex-1">
                                        {(() => {
                                            const activeVariantKey = modalSelectedVariant?.sku || modalSelectedVariant?.name || 'default';
                                            const rawBasePrice = Number(
                                                (modalSelectedVariant && (modalSelectedVariant.salePrice || modalSelectedVariant.price))
                                                    ? (modalSelectedVariant.salePrice || modalSelectedVariant.price)
                                                    : imagePreview.product?.salePrice || imagePreview.product?.price || 0
                                            );
                                            const rawOriginal = Number(
                                                (modalSelectedVariant && modalSelectedVariant.price && modalSelectedVariant.salePrice)
                                                    ? modalSelectedVariant.price
                                                    : imagePreview.product?.price || rawBasePrice
                                            );

                                            // ADD ON calculation
                                            const hasAddOn = Boolean(modalSelectedVariant?.hasAddOn || imagePreview.product?.hasAddOn);

                                            // 1. Fixed add-ons (TOGAL 1: Price fixed)
                                            let fixedList = [];
                                            if (Array.isArray(modalSelectedVariant?.fixedAddOns)) {
                                                fixedList = modalSelectedVariant.fixedAddOns;
                                            } else if (Array.isArray(imagePreview.product?.fixedAddOns)) {
                                                fixedList = imagePreview.product.fixedAddOns;
                                            } else if ((modalSelectedVariant?.addOnType || imagePreview.product?.addOnType) === 'fixed') {
                                                fixedList = modalSelectedVariant?.addOns || imagePreview.product?.addOns || [];
                                            }
                                            const validFixedList = fixedList.filter(item => item && (item.name?.trim() || item.price > 0));

                                            // 2. Click-box add-ons (TOGAL 2: Price click on box)
                                            let clickBoxList = [];
                                            if (Array.isArray(modalSelectedVariant?.clickBoxAddOns)) {
                                                clickBoxList = modalSelectedVariant.clickBoxAddOns;
                                            } else if (Array.isArray(imagePreview.product?.clickBoxAddOns)) {
                                                clickBoxList = imagePreview.product.clickBoxAddOns;
                                            } else if ((modalSelectedVariant?.addOnType || imagePreview.product?.addOnType) === 'click_box') {
                                                clickBoxList = modalSelectedVariant?.addOns || imagePreview.product?.addOns || [];
                                            }
                                            const validClickBoxList = clickBoxList.filter(item => item && (item.name?.trim() || item.price > 0));

                                            // Chosen click-box add-ons by customer
                                            const currentChosenAddOns = selectedAddOns[`${imagePreview.product?._id}_${activeVariantKey}`] || [];

                                            let fixedExtra = 0;
                                            if (hasAddOn && validFixedList.length > 0) {
                                                fixedExtra = validFixedList.reduce((sum, item) => sum + (Number(item.price) || 0), 0);
                                            }

                                            let clickBoxExtra = 0;
                                            if (hasAddOn && currentChosenAddOns.length > 0) {
                                                clickBoxExtra = currentChosenAddOns.reduce((sum, item) => sum + (Number(item.price) || 0), 0);
                                            }

                                            const totalAddOnExtra = fixedExtra + clickBoxExtra;
                                            const modalUnitPrice = rawBasePrice + totalAddOnExtra;
                                            const modalOriginalUnitPrice = rawOriginal + totalAddOnExtra;

                                            // Combined add-ons to save with selected product: auto-included fixed + checked click-box
                                            const combinedAppliedAddOns = [
                                                ...(hasAddOn ? validFixedList.map(a => ({ ...a, isFixed: true })) : []),
                                                ...currentChosenAddOns.map(a => ({ ...a, isFixed: false }))
                                            ];

                                            const selectedProductEntry = selectedProducts.find(p => p._id === imagePreview.product?._id && ((p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === activeVariantKey));
                                            const isItemAdded = Boolean(selectedProductEntry);
                                            const itemQuantity = selectedProductEntry?.quantity || 0;
                                            const effectiveQty = itemQuantity || 1;
                                            // Upar header price card: sirf base product price dikhao (add-ons NAHI)
                                            // Not added: rawBasePrice; Added: rawBasePrice * qty (NO add-ons)
                                            const displayPrice = isItemAdded ? (rawBasePrice * effectiveQty) : rawBasePrice;
                                            const displayOriginal = isItemAdded ? (rawOriginal * effectiveQty) : rawOriginal;
                                            // modalTotalAmount: full total with add-ons — sirf Total Breakdown box ke liye
                                            const modalTotalAmount = (rawBasePrice * effectiveQty) + totalAddOnExtra;
                                            const modalTotalOriginal = (rawOriginal * effectiveQty) + totalAddOnExtra;

                                            // Combined total: is product ke SABHI variants jo add ho chuke hain (HALF + FULL dono)
                                            // Current active variant ko exclude karo (uski value modalTotalAmount se lenge)
                                            const otherVariantEntries = selectedProducts.filter(p =>
                                                p._id === imagePreview.product?._id &&
                                                (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') !== activeVariantKey
                                            );
                                            const otherVariantsTotal = otherVariantEntries.reduce((sum, p) => {
                                                const qty = p.quantity || 1;
                                                // Stored p.price = baseUnitPrice + addonPerUnit (addon is NOT per-unit, fix it)
                                                const addonTotal = (p.selectedAddOns || []).reduce((s, a) => s + (Number(a.price) || 0), 0);
                                                const storedUnitPrice = Number(p.price) || 0;
                                                const baseUnitOnly = storedUnitPrice - addonTotal; // strip addon from unit price
                                                const correctEntryTotal = (baseUnitOnly * qty) + addonTotal; // addon counted once only
                                                return sum + correctEntryTotal + getProductGst(p, correctEntryTotal).gstAmount; // + GST when 'exclusive'
                                            }, 0);
                                            // Product ko Add to Selection karne se pehle current variant ka
                                            // price breakdown mein include nahi hona chahiye. Add hone ke
                                            // baad hi base price aur selected add-ons total mein aayenge.
                                            const modalGst = getProductGst(imagePreview.product, isItemAdded ? modalTotalAmount : 0);
                                            const currentVariantTotal = isItemAdded ? modalTotalAmount + modalGst.gstAmount : 0;
                                            // Grand combined total = added current variant + baaki added variants
                                            const combinedProductTotal = otherVariantsTotal + currentVariantTotal;
                                            const hasOtherVariants = otherVariantEntries.length > 0;
                                            return (
                                                <>
                                                    {/* Top badges */}
                                                    <div className="flex items-center gap-2 flex-wrap">
                                                        {displayOriginal > displayPrice && (
                                                            <div className="text-[10px] font-bold text-purple-700 bg-purple-50 px-3 py-1 rounded-lg border border-purple-200/60 uppercase tracking-wider">
                                                                💰 Save ₹{displayOriginal - displayPrice}
                                                            </div>
                                                        )}
                                                        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 bg-slate-100 px-2.5 py-1 rounded-lg">
                                                            {imagePreview.product?.category || selectedSeller?.category || 'Service / Item'}
                                                        </span>
                                                    </div>

                                                    {/* Product Title & Unit */}
                                                    <div>
                                                        <h2 className="text-xl lg:text-2xl font-black text-slate-900 leading-tight">
                                                            {imagePreview.name}
                                                        </h2>
                                                        {imagePreview.product?.weight && (
                                                            <span className="text-xs text-slate-400 font-bold uppercase tracking-wider mt-0.5 block">
                                                                {imagePreview.product.weight}
                                                            </span>
                                                        )}
                                                        {/* Watch Video -> this product's Plan My Event reel (retail reels unchanged) */}
                                                        {imagePreview.product?.videoUrl && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    const pid = String(imagePreview.product._id || imagePreview.product.id || '');
                                                                    const sid = String(selectedSeller?._id || imagePreview.product.sellerId?._id || imagePreview.product.sellerId || '');
                                                                    setImagePreview(null);
                                                                    navigate(`/reels?type=retail&module=plan_my_event${sid ? `&sellerId=${encodeURIComponent(sid)}` : ''}&productId=${encodeURIComponent(pid)}`);
                                                                }}
                                                                className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 bg-purple-50 text-purple-700 hover:bg-purple-100 text-[10px] font-black uppercase tracking-wider rounded-xl transition-all border border-purple-200"
                                                            >
                                                                ▶ Watch Video
                                                            </button>
                                                        )}
                                                    </div>

                                                    {/* Price & Add Card */}
                                                    <div className="rounded-2xl border border-purple-100 bg-gradient-to-r from-purple-50/70 to-indigo-50/40 p-4 flex items-center justify-between shadow-sm">
                                                        <div className="flex flex-col">
                                                            <div className="flex items-baseline gap-2">
                                                                <span className="text-2xl lg:text-3xl font-black text-purple-700 tracking-tight leading-none">
                                                                    ₹{displayPrice.toLocaleString('en-IN')}
                                                                </span>
                                                                {displayOriginal > displayPrice && (
                                                                    <span className="text-sm text-slate-400 line-through font-semibold">
                                                                        ₹{displayOriginal.toLocaleString('en-IN')}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div className="flex items-center gap-2 mt-1">
                                                                {displayOriginal > displayPrice && (
                                                                    <span className="inline-flex w-fit items-center text-[10px] font-black text-red-600 bg-red-50 border border-red-100 px-2 py-0.5 rounded-md uppercase tracking-wide">
                                                                        {Math.round(((displayOriginal - displayPrice) / displayOriginal) * 100)}% off
                                                                    </span>
                                                                )}
                                                                {isItemAdded ? (
                                                                    <span className="text-[10px] font-bold text-slate-500">
                                                                        ({effectiveQty} × ₹{rawBasePrice.toLocaleString('en-IN')})
                                                                    </span>
                                                                ) : hasAddOn && totalAddOnExtra > 0 ? (
                                                                    <span className="text-[10px] font-semibold text-purple-600">
                                                                        (Base Price • +₹{totalAddOnExtra.toLocaleString('en-IN')} Add-ons on selection)
                                                                    </span>
                                                                ) : null}
                                                            </div>
                                                            {/* Capacity shown below the price */}
                                                            {(() => {
                                                                const cap = getProductCapacityConfig(imagePreview.product, modalSelectedVariant);
                                                                if (!cap || !selectedSeller?.capacityEnabled) return null;
                                                                return (
                                                                    <span className="mt-1.5 text-[11px] font-bold text-purple-700">
                                                                        👥 Capacity: Min = {cap.minimum}, Max = {cap.maximum > 0 ? cap.maximum : 'No limit'}
                                                                    </span>
                                                                );
                                                            })()}
                                                        </div>

                                                        {imagePreview.product?.tickets?.length > 0 ? (() => {
                                                            const soldCount = ticketSoldMap[imagePreview.product._id] || 0;
                                                            const totalCap = Number(imagePreview.product.tickets[0]?.capacity ?? 0);
                                                            const remainingCap = Math.max(0, totalCap - soldCount);
                                                            const isSoldOut = totalCap > 0 && remainingCap <= 0;
                                                            // Same price as the booking API; no price filled -> booking is stopped.
                                                            const ticketPrice = Number(imagePreview.product.tickets?.[0]?.salePrice || imagePreview.product.tickets?.[0]?.price || imagePreview.product.price) || 0;
                                                            const noPrice = !(ticketPrice > 0);

                                                            return (
                                                                <button
                                                                    type="button"
                                                                    disabled={isSoldOut || noPrice}
                                                                    onClick={() => {
                                                                        if (isSoldOut || noPrice) return;
                                                                        const venueObj = {
                                                                            _id: imagePreview.product._id,
                                                                            name: imagePreview.product.name || selectedSeller?.shopName || selectedSeller?.name,
                                                                            price: ticketPrice,
                                                                            sellerId: selectedSeller,
                                                                            tickets: imagePreview.product.tickets || [],
                                                                        };
                                                                        setImagePreview(null);
                                                                        navigate('/plan-my-event/booking', {
                                                                            state: {
                                                                                venue: venueObj,
                                                                                prefilledDate: activeDate || '',
                                                                                prefilledTimeSlot: activeTime || ''
                                                                            }
                                                                        });
                                                                    }}
                                                                    className={`px-6 py-3 rounded-xl font-black uppercase tracking-wider text-xs flex items-center gap-2 transition-all shadow-md active:scale-95 ${isSoldOut || noPrice
                                                                        ? 'bg-slate-200 text-slate-400 cursor-not-allowed shadow-none'
                                                                        : 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white hover:from-purple-700 hover:to-indigo-700 shadow-purple-200'
                                                                        }`}
                                                                >
                                                                    {isSoldOut ? 'Sold Out' : noPrice ? 'Price not available' : '🎟️ Book Tickets'}
                                                                </button>
                                                            );
                                                        })() : isItemAdded ? (
                                                            <div className="flex flex-col items-stretch gap-2">
                                                            {/* Already in the selection but this date is booked -> show the lock right away
                                                                (same check as the "Add to Selection" button; lock rules unchanged). */}
                                                            {isVariantBooked(imagePreview.product, modalSelectedVariant) && (
                                                                <div className="px-4 py-2.5 rounded-xl bg-red-100 text-red-500 font-black uppercase tracking-wider text-[11px] text-center">
                                                                    {getVariantUnavailableMessage(imagePreview.product, modalSelectedVariant)}
                                                                </div>
                                                            )}
                                                            <div className="flex items-center gap-2 rounded-xl border border-purple-200 bg-purple-50 p-1.5 shadow-sm">
                                                                <button
                                                                    type="button"
                                                                    aria-label={`Decrease quantity`}
                                                                    onPointerUp={(e) => {
                                                                        // Web + mobile: 1 tap / click -> qty keeps increasing / decreasing by itself; tap again -> stops.
                                                                        if (e.currentTarget.disabled) return;
                                                                        qtyTouchFiredRef.current = true;
                                                                        if (qtyAutoDirRef.current === -1) { stopQtyHold(); return; }
                                                                        handleProductQuantityChange({
                                                                        ...imagePreview.product,
                                                                        price: modalUnitPrice,
                                                                        selectedVariant: modalSelectedVariant,
                                                                        selectedAddOns: combinedAppliedAddOns
                                                                    }, -1);
                                                                        startQtyHold({
                                                                        ...imagePreview.product,
                                                                        price: modalUnitPrice,
                                                                        selectedVariant: modalSelectedVariant,
                                                                        selectedAddOns: combinedAppliedAddOns
                                                                    }, -1);
                                                                        qtyAutoDirRef.current = -1;
                                                                        setQtyAutoDir(-1);
                                                                    }}
                                                                    onPointerCancel={stopQtyHold}
                                                                    onContextMenu={(e) => e.preventDefault()}
                                                                    style={{ touchAction: 'manipulation', WebkitUserSelect: 'none', userSelect: 'none', WebkitTouchCallout: 'none' }}
                                                                    onClick={() => {
                                                                        if (qtyTouchFiredRef.current) { qtyTouchFiredRef.current = false; return; }
                                                                        handleProductQuantityChange({
                                                                        ...imagePreview.product,
                                                                        price: modalUnitPrice,
                                                                        selectedVariant: modalSelectedVariant,
                                                                        selectedAddOns: combinedAppliedAddOns
                                                                    }, -1);
                                                                    }}
                                                                    className={`flex h-8 w-8 items-center justify-center rounded-lg bg-white text-purple-700 hover:bg-purple-100 transition-colors shadow-sm ${qtyAutoDir === -1 ? 'ring-2 ring-purple-500' : ''}`}
                                                                >
                                                                    <RemoveIcon fontSize="small" />
                                                                </button>
                                                                <span className="min-w-6 text-center text-sm font-black text-slate-800">
                                                                    {itemQuantity}
                                                                </span>
                                                                <button
                                                                    type="button"
                                                                    aria-label={`Increase quantity`}
                                                                    onPointerUp={(e) => {
                                                                        // Web + mobile: 1 tap / click -> qty keeps increasing / decreasing by itself; tap again -> stops.
                                                                        if (e.currentTarget.disabled) return;
                                                                        qtyTouchFiredRef.current = true;
                                                                        if (qtyAutoDirRef.current === 1) { stopQtyHold(); return; }
                                                                        handleProductQuantityChange({
                                                                        ...imagePreview.product,
                                                                        price: modalUnitPrice,
                                                                        selectedVariant: modalSelectedVariant,
                                                                        selectedAddOns: combinedAppliedAddOns
                                                                    }, 1);
                                                                        startQtyHold({
                                                                        ...imagePreview.product,
                                                                        price: modalUnitPrice,
                                                                        selectedVariant: modalSelectedVariant,
                                                                        selectedAddOns: combinedAppliedAddOns
                                                                    }, 1);
                                                                        qtyAutoDirRef.current = 1;
                                                                        setQtyAutoDir(1);
                                                                    }}
                                                                    onPointerCancel={stopQtyHold}
                                                                    onContextMenu={(e) => e.preventDefault()}
                                                                    style={{ touchAction: 'manipulation', WebkitUserSelect: 'none', userSelect: 'none', WebkitTouchCallout: 'none' }}
                                                                    disabled={(() => {
                                                                        const capConfig = getProductCapacityConfig(imagePreview.product, modalSelectedVariant);
                                                                        const bookedUsage = getBookedVariantUsage(imagePreview.product, modalSelectedVariant);
                                                                        if (capConfig && capConfig.maximum > 0 && bookedUsage + itemQuantity >= capConfig.maximum) return true;
                                                                        return false;
                                                                    })()}
                                                                    onClick={() => {
                                                                        if (qtyTouchFiredRef.current) { qtyTouchFiredRef.current = false; return; }
                                                                        handleProductQuantityChange({
                                                                        ...imagePreview.product,
                                                                        price: modalUnitPrice,
                                                                        selectedVariant: modalSelectedVariant,
                                                                        selectedAddOns: combinedAppliedAddOns
                                                                    }, 1);
                                                                    }}
                                                                    className={`flex h-8 w-8 items-center justify-center rounded-lg transition-all shadow-sm ${(() => {
                                                                        const capConfig = getProductCapacityConfig(imagePreview.product, modalSelectedVariant);
                                                                        const bookedUsage = getBookedVariantUsage(imagePreview.product, modalSelectedVariant);
                                                                        if (capConfig && capConfig.maximum > 0 && bookedUsage + itemQuantity >= capConfig.maximum) {
                                                                            return 'bg-slate-200 text-slate-400 cursor-not-allowed';
                                                                        }
                                                                        return 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white hover:from-purple-700 hover:to-indigo-700';
                                                                    })()
                                                                        } ${qtyAutoDir === 1 ? 'ring-2 ring-purple-300 ring-offset-1' : ''}`}
                                                                >
                                                                    <AddIcon fontSize="small" />
                                                                </button>
                                                            </div>
                                                            </div>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                disabled={isVariantBooked(imagePreview.product, modalSelectedVariant)}
                                                                onClick={() => {
                                                                    if (isVariantBooked(imagePreview.product, modalSelectedVariant)) {
                                                                        toast.error(getVariantUnavailableMessage(imagePreview.product, modalSelectedVariant));
                                                                        return;
                                                                    }
                                                                    const capConfig = getProductCapacityConfig(imagePreview.product, modalSelectedVariant);
                                                                    const initialQty = (capConfig && capConfig.minimum > 0) ? capConfig.minimum : 1;
                                                                    const targetVariantKey = modalSelectedVariant?.sku || modalSelectedVariant?.name || 'default';
                                                                    if (capConfig && capConfig.maximum > 0) {
                                                                        const thisCode = String(capConfig.uniqueCode || '').trim().toUpperCase();
                                                                        const otherCartQty = selectedProducts
                                                                            .filter(p => String(p.selectedVariant?.uniqueCode || p.uniqueCode || '').trim().toUpperCase() === thisCode
                                                                                && !(p._id === imagePreview.product?._id && (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === targetVariantKey))
                                                                            .reduce((sum, p) => sum + (Number(p.quantity) || 0), 0);
                                                                        const used = getBookedVariantUsage(imagePreview.product, modalSelectedVariant) + otherCartQty;
                                                                        if (used + initialQty > capConfig.maximum) {
                                                                            toast.error(`Only ${Math.max(0, capConfig.maximum - used)} capacity left for this variant`);
                                                                            return;
                                                                        }
                                                                    }
                                                                    const resolvedVariant = capConfig ? {
                                                                        ...modalSelectedVariant,
                                                                        uniqueCode: capConfig.uniqueCode,
                                                                        shopNo: capConfig.shopNo,
                                                                        bookingType: capConfig.bookingType,
                                                                        capacityType: capConfig.capacityType,
                                                                        minimum: capConfig.minimum,
                                                                        maximum: capConfig.maximum
                                                                    } : modalSelectedVariant;

                                                                    setSelectedProducts(prev => {
                                                                        const existingIdx = prev.findIndex(p => p._id === imagePreview.product?._id && (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === targetVariantKey);
                                                                        if (existingIdx >= 0) {
                                                                            const updated = [...prev];
                                                                            updated[existingIdx] = {
                                                                                ...updated[existingIdx],
                                                                                selectedVariant: resolvedVariant,
                                                                                selectedAddOns: combinedAppliedAddOns,
                                                                                price: modalUnitPrice
                                                                            };
                                                                            return updated;
                                                                        }
                                                                        return [
                                                                            ...prev,
                                                                            {
                                                                                ...imagePreview.product,
                                                                                quantity: initialQty,
                                                                                selectedVariant: resolvedVariant,
                                                                                selectedAddOns: combinedAppliedAddOns,
                                                                                price: modalUnitPrice
                                                                            }
                                                                        ];
                                                                    });
                                                                }}
                                                                className={`px-6 py-3 rounded-xl font-black uppercase tracking-wider text-xs flex items-center gap-2 transition-all shadow-md active:scale-95 ${isVariantBooked(imagePreview.product, modalSelectedVariant)
                                                                    ? 'bg-red-100 text-red-500 cursor-not-allowed shadow-none'
                                                                    : 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white hover:from-purple-700 hover:to-indigo-700 shadow-purple-200'
                                                                    }`}
                                                            >
                                                                <ShoppingBag size={14} strokeWidth={2.5} />
                                                                {isVariantBooked(imagePreview.product, modalSelectedVariant) ? getVariantUnavailableMessage(imagePreview.product, modalSelectedVariant) : 'Add to Selection'}
                                                            </button>
                                                        )}
                                                    </div>

                                                    {/* Variants Selection (if product has variants) */}
                                                    {imagePreview.product?.variants && imagePreview.product.variants.length > 0 && (
                                                        <div className="bg-slate-50/80 rounded-xl p-3.5 border border-slate-200/80">
                                                            <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-2.5">
                                                                Select Variant
                                                            </h4>
                                                            <div className="flex gap-2.5 flex-wrap">
                                                                {imagePreview.product.variants.map((v, idx) => {
                                                                    const isVariantActive = (modalSelectedVariant?.sku || modalSelectedVariant?.name) === (v.sku || v.name);
                                                                    const variantCapacity = getProductCapacityConfig(imagePreview.product, v);
                                                                    const isVariantAlreadyBooked = isVariantBooked(imagePreview.product, v);
                                                                    return (
                                                                        <button
                                                                            key={idx}
                                                                            type="button"
                                                                            disabled={isVariantAlreadyBooked}
                                                                            onClick={() => {
                                                                                if (isVariantAlreadyBooked) return;
                                                                                setModalSelectedVariant(v);
                                                                                const vKey = `${imagePreview.product?._id}_${v.sku || v.name || 'default'}`;
                                                                                const existingForVariant = selectedProducts.find(
                                                                                    p => p._id === imagePreview.product?._id && (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === (v.sku || v.name || 'default')
                                                                                );
                                                                                if (existingForVariant?.selectedAddOns) {
                                                                                    const availableClickBoxNames = new Set((v.clickBoxAddOns || []).map(a => a.name?.trim().toLowerCase()));
                                                                                    const optionalOnly = existingForVariant.selectedAddOns.filter(a => !a.isFixed && availableClickBoxNames.has(a.name?.trim().toLowerCase()));
                                                                                    setSelectedAddOns(prev => ({
                                                                                        ...prev,
                                                                                        [vKey]: optionalOnly
                                                                                    }));
                                                                                } else {
                                                                                    setSelectedAddOns(prev => ({
                                                                                        ...prev,
                                                                                        [vKey]: []
                                                                                    }));
                                                                                }
                                                                            }}
                                                                            className={`px-4 py-2 font-bold rounded-lg text-xs transition-all border-2 ${isVariantAlreadyBooked
                                                                                ? 'bg-red-50 border-red-200 text-red-500 cursor-not-allowed'
                                                                                : isVariantActive
                                                                                    ? 'bg-purple-50 border-purple-600 text-purple-700 shadow-sm'
                                                                                    : 'bg-white border-slate-200 text-slate-600 hover:border-slate-300'
                                                                                }`}
                                                                        >
                                                                            {v.name}{variantCapacity?.uniqueCode ? ` · ${variantCapacity.uniqueCode}` : ''}{isVariantAlreadyBooked ? ` · ${getVariantUnavailableMessage(imagePreview.product, v)}` : ''}
                                                                        </button>
                                                                    );
                                                                })}
                                                            </div>
                                                            {!getProductCapacityConfig(imagePreview.product, modalSelectedVariant)?.uniqueCode
                                                                && !(isShopCapacityVariant(imagePreview.product, modalSelectedVariant) && String(modalSelectedVariant?.uniqueCode || imagePreview.product?.uniqueCode || '').trim())
                                                                && selectedSeller?.capacityEnabled && (
                                                                    <p className="mt-2 text-[10px] font-semibold text-amber-700">
                                                                        Availability for this option has not been configured yet. Please contact the seller before booking.
                                                                    </p>
                                                                )}
                                                        </div>
                                                    )}

                                                    {/* Dynamic ADD ON for Selected Variant */}
                                                    {hasAddOn && (validFixedList.length > 0 || validClickBoxList.length > 0) && (
                                                        <div className="space-y-3">
                                                            {/* 1. Fixed Add-ons (TOGAL 1: Included automatically) */}
                                                            {validFixedList.length > 0 && (
                                                                <div className="bg-purple-50/50 rounded-xl p-3.5 border border-purple-200/80 space-y-2">
                                                                    <div className="flex items-center justify-between">
                                                                        <h4 className="text-[10px] font-black text-purple-900 uppercase tracking-widest flex items-center gap-1.5">
                                                                            <span>✨ Included Add-on (Fixed)</span>
                                                                            <span className="text-[9px] font-bold text-purple-600 lowercase bg-purple-100/70 px-2 py-0.5 rounded-full">
                                                                                auto-included
                                                                            </span>
                                                                        </h4>
                                                                    </div>
                                                                    <div className="space-y-1.5">
                                                                        {validFixedList.map((item, idx) => (
                                                                            <div
                                                                                key={idx}
                                                                                className="flex items-center justify-between p-2.5 rounded-lg border bg-white/90 border-purple-200 shadow-xs"
                                                                            >
                                                                                <div className="flex items-center gap-2">
                                                                                    <span className="text-[11px] text-purple-600">🔘</span>
                                                                                    <span className="text-xs font-bold text-slate-800 uppercase tracking-tight">
                                                                                        {item.name}
                                                                                    </span>
                                                                                </div>
                                                                                <span className="text-xs font-black text-purple-700">
                                                                                    +₹{Number(item.price || 0).toLocaleString('en-IN')}
                                                                                </span>
                                                                            </div>
                                                                        ))}
                                                                    </div>
                                                                </div>
                                                            )}

                                                            {/* 2. Optional Click-box Add-ons (TOGAL 2: Click to add) */}
                                                            {validClickBoxList.length > 0 && (
                                                                <div className="bg-purple-50/40 rounded-xl p-3.5 border border-purple-200/80 space-y-2">
                                                                    <div className="flex items-center justify-between">
                                                                        <h4 className="text-[10px] font-black text-purple-900 uppercase tracking-widest flex items-center gap-1.5">
                                                                            <span>✨ Optional Add-on (Click to Add)</span>
                                                                            <span className="text-[9px] font-bold text-purple-600 lowercase bg-purple-100/70 px-2 py-0.5 rounded-full">
                                                                                optional (select to add)
                                                                            </span>
                                                                        </h4>
                                                                    </div>
                                                                    <div className="space-y-1.5">
                                                                        {validClickBoxList.map((item, idx) => {
                                                                            const isChecked = currentChosenAddOns.some(a => a.name === item.name);
                                                                            return (
                                                                                <div
                                                                                    key={idx}
                                                                                    onClick={() => {
                                                                                        const key = `${imagePreview.product?._id}_${activeVariantKey}`;
                                                                                        const exists = currentChosenAddOns.some(a => a.name === item.name);
                                                                                        const updatedChosen = exists
                                                                                            ? currentChosenAddOns.filter(a => a.name !== item.name)
                                                                                            : [...currentChosenAddOns, item];

                                                                                        // 1. Update local state
                                                                                        setSelectedAddOns(prev => ({
                                                                                            ...prev,
                                                                                            [key]: updatedChosen
                                                                                        }));

                                                                                        // 2. Calculate updated price & applied add-ons
                                                                                        const nextCombinedAddOns = [
                                                                                            ...(hasAddOn ? validFixedList.map(a => ({ ...a, isFixed: true })) : []),
                                                                                            ...updatedChosen.map(a => ({ ...a, isFixed: false }))
                                                                                        ];
                                                                                        const nextTotalExtra = fixedExtra + updatedChosen.reduce((sum, itm) => sum + (Number(itm.price) || 0), 0);
                                                                                        const nextUnitPrice = rawBasePrice + nextTotalExtra;

                                                                                        // 3. Sync into selectedProducts only if already added
                                                                                        setSelectedProducts(prev => {
                                                                                            const existingIdx = prev.findIndex(p => p._id === imagePreview.product?._id && (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === activeVariantKey);
                                                                                            if (existingIdx >= 0) {
                                                                                                const updated = [...prev];
                                                                                                updated[existingIdx] = {
                                                                                                    ...updated[existingIdx],
                                                                                                    selectedAddOns: nextCombinedAddOns,
                                                                                                    price: nextUnitPrice
                                                                                                };
                                                                                                return updated;
                                                                                            }
                                                                                            return prev;
                                                                                        });
                                                                                    }}
                                                                                    className={`flex items-center justify-between p-2.5 rounded-lg border transition-all cursor-pointer ${isChecked
                                                                                        ? 'bg-purple-100/70 border-purple-400 shadow-sm'
                                                                                        : 'bg-white border-slate-200 hover:border-purple-300'
                                                                                        }`}
                                                                                >
                                                                                    <div className="flex items-center gap-2">
                                                                                        <input
                                                                                            type="checkbox"
                                                                                            checked={isChecked}
                                                                                            onChange={() => { }}
                                                                                            className="h-4 w-4 text-purple-600 rounded border-slate-300 focus:ring-purple-400 pointer-events-none"
                                                                                        />
                                                                                        <span className="text-xs font-bold text-slate-800 uppercase tracking-tight">
                                                                                            {item.name}
                                                                                        </span>
                                                                                    </div>
                                                                                    <span className="text-xs font-black text-purple-700">
                                                                                        +₹{Number(item.price || 0).toLocaleString('en-IN')}
                                                                                    </span>
                                                                                </div>
                                                                            );
                                                                        })}
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}

                                                    {/* Total Price / Add-ons Breakdown Box with View Details button (Above Brand/Ingredients).
                                                        Not shown for ticket products (they use "Book Tickets"). */}
                                                    {!(imagePreview.product?.tickets?.length > 0) && (
                                                    <div className="rounded-2xl border border-purple-200 bg-gradient-to-r from-purple-50 via-indigo-50/50 to-purple-50 p-3.5 shadow-sm flex items-center justify-between gap-3">
                                                        <div className="flex flex-col gap-0.5">
                                                            <span className="text-[10px] font-black uppercase tracking-wider text-purple-900 flex items-center gap-1.5">
                                                                <span>✨</span> Total Price Breakdown
                                                            </span>
                                                            <div className="flex items-center gap-2 text-xs">
                                                                <span className="text-base font-black text-purple-700">
                                                                    ₹{combinedProductTotal.toLocaleString('en-IN')}
                                                                </span>
                                                                <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-slate-500 font-semibold">
                                                                    {/* Current variant breakdown: only after Add to Selection */}
                                                                    {isItemAdded && (
                                                                        <span className="text-slate-700 font-bold">
                                                                            ({modalSelectedVariant?.name && modalSelectedVariant.name !== 'default' ? `${modalSelectedVariant.name}: ` : ''}₹{(rawBasePrice * effectiveQty).toLocaleString('en-IN')}
                                                                            {fixedExtra > 0 ? ` +₹${fixedExtra.toLocaleString('en-IN')}` : ''}
                                                                            {clickBoxExtra > 0 ? ` +₹${clickBoxExtra.toLocaleString('en-IN')}` : ''}
                                                                            {modalGst.gstAmount > 0 ? ` +GST ${modalGst.gstPercentage}% ₹${modalGst.gstAmount.toLocaleString('en-IN')}` : ''})
                                                                        </span>
                                                                    )}
                                                                    {/* Other added variants breakdown */}
                                                                    {hasOtherVariants && otherVariantEntries.map((p, idx) => {
                                                                        const varLabel = p.selectedVariant?.name || p.selectedVariant?.sku || 'Other';
                                                                        const addonAmt = (p.selectedAddOns || []).reduce((s, a) => s + (Number(a.price) || 0), 0);
                                                                        const baseOnly = (Number(p.price) || 0) - addonAmt;
                                                                        const varBase = (baseOnly * (p.quantity || 1)) + addonAmt;
                                                                        const varTotal = Math.round((varBase + getProductGst(p, varBase).gstAmount) * 100) / 100;
                                                                        return (
                                                                            <span key={idx} className="text-indigo-600 font-bold">
                                                                                (+{varLabel}×{p.quantity}: ₹{varTotal.toLocaleString('en-IN')})
                                                                            </span>
                                                                        );
                                                                    })}
                                                                </div>
                                                            </div>
                                                        </div>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                const targetVariantKey = modalSelectedVariant?.sku || modalSelectedVariant?.name || 'default';
                                                                // Product pehle se kisi aur variant ke saath selection me hai aur popup me naya variant chuna ->
                                                                // View Details par wahi chuna hua variant summary me jaaye (pehla wala nahi).
                                                                const sameProductEntries = selectedProducts.filter(p => p._id === imagePreview.product?._id);
                                                                const hasTargetEntry = sameProductEntries.some(p => (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === targetVariantKey);
                                                                let switchVariant = null;
                                                                if (!hasTargetEntry && sameProductEntries.length >= 1 && modalSelectedVariant) {
                                                                    if (isVariantBooked(imagePreview.product, modalSelectedVariant)) {
                                                                        toast.error(getVariantUnavailableMessage(imagePreview.product, modalSelectedVariant));
                                                                        return;
                                                                    }
                                                                    const capConfig = getProductCapacityConfig(imagePreview.product, modalSelectedVariant);
                                                                    // 1 hi variant add hai -> usi ko naye variant se badlo (qty same); 2+ add hain -> chuna hua variant naya add karo.
                                                                    const addAsNew = sameProductEntries.length > 1;
                                                                    let nextQty = addAsNew ? 1 : (Number(sameProductEntries[0].quantity) || 1);
                                                                    if (capConfig) {
                                                                        if (capConfig.minimum > 0 && nextQty < capConfig.minimum) nextQty = capConfig.minimum;
                                                                        if (capConfig.maximum > 0) {
                                                                            const left = capConfig.maximum - getBookedVariantUsage(imagePreview.product, modalSelectedVariant);
                                                                            if (left < Math.max(1, capConfig.minimum || 0)) {
                                                                                toast.error(`Only ${Math.max(0, left)} capacity left for this variant`);
                                                                                return;
                                                                            }
                                                                            if (nextQty > left) nextQty = left;
                                                                        }
                                                                    }
                                                                    switchVariant = {
                                                                        addAsNew,
                                                                        oldKey: sameProductEntries[0].selectedVariant?.sku || sameProductEntries[0].selectedVariant?.name || 'default',
                                                                        quantity: nextQty,
                                                                        variant: capConfig ? {
                                                                            ...modalSelectedVariant,
                                                                            uniqueCode: capConfig.uniqueCode,
                                                                            shopNo: capConfig.shopNo,
                                                                            bookingType: capConfig.bookingType,
                                                                            capacityType: capConfig.capacityType,
                                                                            minimum: capConfig.minimum,
                                                                            maximum: capConfig.maximum
                                                                        } : modalSelectedVariant
                                                                    };
                                                                }
                                                                setSelectedProducts(prev => {
                                                                    const existingIdx = prev.findIndex(p => p._id === imagePreview.product?._id && (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === targetVariantKey);
                                                                    if (existingIdx >= 0) {
                                                                        const updated = [...prev];
                                                                        updated[existingIdx] = {
                                                                            ...updated[existingIdx],
                                                                            selectedVariant: modalSelectedVariant,
                                                                            selectedAddOns: combinedAppliedAddOns,
                                                                            price: modalUnitPrice
                                                                        };
                                                                        return updated;
                                                                    }
                                                                    if (switchVariant?.addAsNew) {
                                                                        return [...prev, { ...imagePreview.product, quantity: switchVariant.quantity, selectedVariant: switchVariant.variant, selectedAddOns: combinedAppliedAddOns, price: modalUnitPrice }];
                                                                    }
                                                                    if (switchVariant) {
                                                                        return prev.map(p => (p._id === imagePreview.product?._id && (p.selectedVariant?.sku || p.selectedVariant?.name || 'default') === switchVariant.oldKey)
                                                                            ? { ...p, selectedVariant: switchVariant.variant, quantity: switchVariant.quantity, selectedAddOns: combinedAppliedAddOns, price: modalUnitPrice }
                                                                            : p);
                                                                    }
                                                                    // Do NOT auto-add the product if user didn't click "Add to Selection"
                                                                    return prev;
                                                                });
                                                                setImagePreview(null);
                                                                setTimeout(() => {
                                                                    const el = document.getElementById('plan-summary-section');
                                                                    if (el) {
                                                                        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
                                                                    }
                                                                }, 100);
                                                            }}
                                                            className="px-3.5 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider bg-gradient-to-r from-pink-500 to-purple-600 text-white shadow-sm hover:opacity-95 active:scale-95 transition-all whitespace-nowrap"
                                                        >
                                                            {isItemAdded ? 'View Details →' : 'View Summary →'}
                                                        </button>
                                                    </div>
                                                    )}

                                                    {/* Dynamic Brand Name & Ingredients for Selected Variant */}
                                                    {modalSelectedVariant && (modalSelectedVariant.brand || modalSelectedVariant.ingredients) && (
                                                        <div className="bg-slate-50 rounded-xl p-3.5 border border-slate-200/80 space-y-2">
                                                            {modalSelectedVariant.brand && (
                                                                <div className="flex items-start gap-2">
                                                                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider min-w-[75px]">Brand:</span>
                                                                    <span className="text-xs font-bold text-slate-800">{modalSelectedVariant.brand}</span>
                                                                </div>
                                                            )}
                                                            {modalSelectedVariant.ingredients && (
                                                                <div className="flex items-start gap-2">
                                                                    <span className="text-[10px] font-black text-slate-400 uppercase tracking-wider min-w-[75px]">Ingredients:</span>
                                                                    <span className="text-xs font-medium text-slate-700 leading-relaxed">{modalSelectedVariant.ingredients}</span>
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}

                                                    {/* Tickets Details (if product has tickets) */}
                                                    {imagePreview.product?.tickets && imagePreview.product.tickets.length > 0 && (
                                                        <div className="space-y-1.5">
                                                            {imagePreview.product.tickets.map((ticket, ticketIndex) => {
                                                                const soldCount = ticketSoldMap[imagePreview.product._id] || 0;
                                                                const totalCap = Number(ticket.capacity ?? 0);
                                                                const remainingCap = Math.max(0, totalCap - soldCount);
                                                                const isSoldOut = totalCap > 0 && remainingCap <= 0;

                                                                return (
                                                                    <div key={ticket._id || ticketIndex} className="rounded-xl bg-purple-50/70 border border-purple-100 p-3">
                                                                        <div className="flex flex-wrap items-center justify-between gap-1 text-xs">
                                                                            <span className="font-bold text-slate-800">{ticket.name}</span>
                                                                            {ticket.capacity !== undefined && ticket.capacity !== null && (
                                                                                <span className={`px-2.5 py-0.5 rounded-md font-bold text-[11px] ${isSoldOut
                                                                                    ? 'bg-red-100 text-red-600 border border-red-200'
                                                                                    : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                                                                    }`}>
                                                                                    {isSoldOut ? 'Sold Out' : `Capacity: ${remainingCap} Left`}
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                        {ticket.instructions && (
                                                                            <p className="text-xs text-slate-600 mt-2 font-medium bg-white/80 p-2 rounded-lg border border-purple-100/60">
                                                                                📋 {ticket.instructions}
                                                                            </p>
                                                                        )}
                                                                        {ticket.timeSlotsEnabled && ticket.timeSlots?.length > 0 && (
                                                                            <p className="text-xs text-slate-500 mt-1.5">
                                                                                {ticket.timeSlots.map((slot) => [slot.date, slot.startTime && slot.endTime ? `${slot.startTime}–${slot.endTime}` : slot.startTime || slot.endTime].filter(Boolean).join(' ')).filter(Boolean).join(' · ')}
                                                                            </p>
                                                                        )}
                                                                    </div>
                                                                );
                                                            })}
                                                        </div>
                                                    )}

                                                    {/* Product Description (only if available) */}
                                                    {imagePreview.product?.description && imagePreview.product.description.trim() !== '' && (
                                                        <div className="border-t border-slate-100 pt-3">
                                                            <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                                                                <Clock size={14} className="text-purple-600" /> Description
                                                            </h4>
                                                            <p className="text-xs text-slate-600 leading-relaxed font-medium whitespace-pre-line">
                                                                {imagePreview.product.description}
                                                            </p>
                                                        </div>
                                                    )}

                                                    {/* Cancellation & Refund policy + RedBus-style refund slabs set by the seller */}
                                                    {(String(imagePreview.product?.cancellationPolicy || '').trim() !== '' || (imagePreview.product?.cancellationRules || []).length > 0) && (
                                                        <div className="border-t border-slate-100 pt-3">
                                                            <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider mb-1.5 flex items-center gap-1.5">
                                                                <Clock size={14} className="text-rose-600" /> Cancellation & Refund Policy
                                                            </h4>
                                                            {(imagePreview.product?.cancellationRules || []).length > 0 && (
                                                                <ul className="mb-2 space-y-1 bg-rose-50/60 border border-rose-100 rounded-lg p-2.5">
                                                                    {(() => {
                                                                        const rules = [...imagePreview.product.cancellationRules].sort((a, b) => b.hoursBefore - a.hoursBefore);
                                                                        const rows = rules.map((r, i) => ({
                                                                            label: i === 0 ? `${r.hoursBefore}+ hrs before event` : `${r.hoursBefore}–${rules[i - 1].hoursBefore} hrs before event`,
                                                                            value: Number(r.refundPercent) > 0 ? `${r.refundPercent}% refund` : 'No refund',
                                                                        }));
                                                                        const last = rules[rules.length - 1];
                                                                        if (Number(last.hoursBefore) > 0) rows.push({ label: `Less than ${last.hoursBefore} hrs before event`, value: 'No refund' });
                                                                        return rows.map((row, i) => (
                                                                            <li key={i} className="flex items-center justify-between gap-2 text-xs">
                                                                                <span className="text-slate-600 font-medium">{row.label}</span>
                                                                                <span className={`font-black ${row.value === 'No refund' ? 'text-rose-600' : 'text-emerald-600'}`}>{row.value}</span>
                                                                            </li>
                                                                        ));
                                                                    })()}
                                                                </ul>
                                                            )}
                                                            {String(imagePreview.product?.cancellationPolicy || '').trim() !== '' && (
                                                                <p className="text-xs text-slate-600 leading-relaxed font-medium whitespace-pre-line bg-rose-50/60 border border-rose-100 rounded-lg p-2.5">
                                                                    {imagePreview.product.cancellationPolicy}
                                                                </p>
                                                            )}
                                                        </div>
                                                    )}

                                                    {/* Additional details if available */}
                                                    {(imagePreview.product?.shelfLife || imagePreview.product?.countryOfOrigin) && (
                                                        <div className="border-t border-slate-100 pt-3 grid grid-cols-2 gap-2 text-xs">
                                                            {imagePreview.product.shelfLife && (
                                                                <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                                                                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Shelf Life</span>
                                                                    <span className="font-black text-slate-800">{imagePreview.product.shelfLife}</span>
                                                                </div>
                                                            )}
                                                            {imagePreview.product.countryOfOrigin && (
                                                                <div className="bg-slate-50 p-2.5 rounded-xl border border-slate-100">
                                                                    <span className="text-[10px] font-bold text-slate-400 uppercase block">Origin</span>
                                                                    <span className="font-black text-slate-800">{imagePreview.product.countryOfOrigin}</span>
                                                                </div>
                                                            )}
                                                        </div>
                                                    )}
                                                </>
                                            );
                                        })()}
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}

                </div>
            </div>
        </div>
    );

    // Move to the previous (-1) / next (+1) photo, skipping photos that failed to load.
    const goToPreviewImage = (direction) => {
        setImagePreview(c => {
            if (!c || !Array.isArray(c.images) || c.images.length < 2) return c;
            let nextIndex = (c.activeIndex + direction + c.images.length) % c.images.length;
            while (failedImages.has(nextIndex) && nextIndex !== c.activeIndex) {
                nextIndex = (nextIndex + direction + c.images.length) % c.images.length;
            }
            return { ...c, activeIndex: nextIndex };
        });
    };
    const canSwipePreview = () => zoomLevel === 1 && imagePreview && (imagePreview.images.length - failedImages.size) > 1;
    const endSwipe = (endX) => {
        const startX = swipeStartXRef.current;
        swipeStartXRef.current = null;
        if (startX === null || !canSwipePreview()) return;
        const dx = endX - startX;
        if (Math.abs(dx) > 50) goToPreviewImage(dx < 0 ? 1 : -1);
    };

    const fullScreenViewer = isFullScreenImage && imagePreview && (
        <div
            className="fixed inset-0 z-[99999] flex items-center justify-center bg-white animate-in fade-in duration-200 select-none"
            role="dialog"
            onClick={(e) => {
                e.stopPropagation();
            }}
            // Finger swipe (mobile)
            onTouchStart={(e) => { swipeStartXRef.current = e.touches[0]?.clientX ?? null; }}
            onTouchEnd={(e) => endSwipe(e.changedTouches[0]?.clientX ?? 0)}
            // Mouse drag (web)
            onMouseDown={(e) => { swipeStartXRef.current = e.clientX; }}
            onMouseUp={(e) => endSwipe(e.clientX)}
            // Touchpad / mouse side-scroll (web)
            onWheel={(e) => {
                if (!canSwipePreview() || Math.abs(e.deltaX) < 30 || Math.abs(e.deltaX) < Math.abs(e.deltaY)) return;
                const now = Date.now();
                if (now - wheelLockRef.current < 500) return;
                wheelLockRef.current = now;
                goToPreviewImage(e.deltaX > 0 ? 1 : -1);
            }}
        >
            <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setIsFullScreenImage(false); setZoomLevel(1); }}
                className="absolute left-4 top-4 md:left-6 md:top-6 z-[99999] flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 hover:bg-slate-200 text-slate-800 transition-colors"
                aria-label="Close full screen view"
            >
                <ArrowBackIcon />
            </button>

            <div className="w-full h-full p-4 md:p-12 flex items-center justify-center relative bg-white overflow-auto">
                <img
                    src={imagePreview.images[imagePreview.activeIndex]}
                    alt={imagePreview.name}
                    className="max-w-full max-h-full object-contain transition-transform duration-300 ease-out origin-center"
                    style={{ transform: `scale(${zoomLevel})`, cursor: zoomLevel > 1 ? 'grab' : 'zoom-in' }}
                    draggable={false}
                    onDoubleClick={(e) => {
                        e.stopPropagation();
                        setZoomLevel(prev => prev === 1 ? 2.5 : 1);
                    }}
                    onError={(e) => { e.target.src = 'https://cdn-icons-png.flaticon.com/128/2321/2321801.png' }}
                />
            </div>

            {(imagePreview.images.length - failedImages.size) > 1 && (
                <>
                    {/* Arrows only on web; on mobile the photo is changed by swiping. */}
                    <button
                        type="button"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                            e.stopPropagation();
                            goToPreviewImage(-1);
                        }}
                        className="hidden md:flex absolute left-4 md:left-6 top-1/2 -translate-y-1/2 h-14 w-10 md:h-16 md:w-12 items-center justify-center bg-white shadow-[0_0_15px_rgba(0,0,0,0.1)] hover:bg-slate-50 transition-colors rounded-sm"
                    >
                        <span className="text-3xl text-slate-800 leading-none">‹</span>
                    </button>
                    <button
                        type="button"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                            e.stopPropagation();
                            goToPreviewImage(1);
                        }}
                        className="hidden md:flex absolute right-4 md:right-6 top-1/2 -translate-y-1/2 h-14 w-10 md:h-16 md:w-12 items-center justify-center bg-white shadow-[0_0_15px_rgba(0,0,0,0.1)] hover:bg-slate-50 transition-colors rounded-sm"
                    >
                        <span className="text-3xl text-slate-800 leading-none">›</span>
                    </button>

                    <div className="absolute bottom-6 md:bottom-8 left-0 right-0 flex justify-center gap-2">
                        {imagePreview.images.map((_, idx) => {
                            if (failedImages.has(idx)) return null;
                            return (
                                <div
                                    key={idx}
                                    className={`h-2 rounded-full transition-all ${imagePreview.activeIndex === idx ? 'w-6 bg-slate-400' : 'w-2 bg-slate-200'}`}
                                />
                            );
                        })}
                    </div>
                </>
            )}
        </div>
    );

    if (embeddedState) {
        return (
            <>
                {content}
                {fullScreenViewer}
            </>
        );
    }

    return (
        <div className="min-h-screen bg-slate-50 flex flex-col font-sans">
            <MainLocationHeader hideSearchBar={false} isAbsolute={false} />
            <div id="main-scroll-container" className="flex-1 w-full overflow-y-auto transition-all duration-300" style={{ paddingTop: 'calc(var(--header-height, 180px) - var(--header-shrink-offset, 0px))' }}>
                {content}
            </div>
            {fullScreenViewer}
        </div>
    );
};

export default EventSellerDetailPage;
