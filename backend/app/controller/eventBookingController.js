import mongoose from 'mongoose';
import Setting from '../models/setting.js';
import EventBooking from '../models/event/EventBooking.js';
import EventReservation from '../models/event/EventReservation.js';
import EventPayout from '../models/event/EventPayout.js';
import OfflinePaymentLink from '../models/event/OfflinePaymentLink.js';
import SellerCalendar from '../models/event/SellerCalendar.js';
import Seller from '../models/seller.js';
import Product from '../models/product.js';
import EventCategory from '../models/event/EventCategory.js';
import CustomizationRequest from '../models/event/CustomizationRequest.js';
import handleResponse from '../utils/helper.js';
import { emitSellerNotification, emitCustomerNotification } from '../modules/notifications/notification.service.js';
import { getBookingStart, isBookingWithinAdvanceNotice, parseTimeToMinutes, getEventEndIST, getEventStartIST as getSlotStartIST, formatIST, isEventBookingCalendarLocked } from '../utils/advanceBooking.js';
import { creditWallet, debitWallet, getOrCreateWallet, updateCashInHand } from '../services/finance/walletService.js';
import Razorpay from 'razorpay';
import crypto from 'crypto';
import { OWNER_TYPE, LEDGER_TRANSACTION_TYPE } from '../constants/finance.js';

// Event start in India time (IST, +05:30), independent of the server timezone.
const getEventStartIST = (eventDate, eventTime) => {
    if (!eventDate) return null;
    const dateStr = new Date(eventDate).toISOString().slice(0, 10);
    const minutes = parseTimeToMinutes(eventTime);
    const hh = String(Math.floor((minutes ?? 0) / 60)).padStart(2, '0');
    const mm = String((minutes ?? 0) % 60).padStart(2, '0');
    const start = new Date(`${dateStr}T${hh}:${mm}:00+05:30`);
    return Number.isNaN(start.getTime()) ? null : start;
};

// RedBus-style refund: for each product, use the slab with the largest
// `hoursBefore` that is still <= hours left before the event. Below the smallest
// slab (or no slabs) => 0%. Refund is a % of what the customer actually paid.
export const computeEventCancellationRefund = (booking, now = Date.now()) => {
    // Count hours from the event date at first payment (if the date was moved later,
    // the refund still uses the original date).
    const start = getEventStartIST(
        booking.refundBaseEventDate || booking.eventDate,
        booking.refundBaseEventDate ? booking.refundBaseEventTime : booking.eventTime
    );
    const hoursLeft = start ? (start.getTime() - now) / (1000 * 60 * 60) : 0;
    const total = Number(booking.totalAmount) || 0;
    // Verified money (Razorpay) takes priority. Older bookings fall back to the
    // payment status; their refund is put on review instead of auto-credited.
    const verifiedPaid = Math.min(total, Number(booking.amountPaid) || 0);
    const legacyPaid = booking.paymentStatus === 'PAID'
        ? total
        : booking.paymentStatus === 'ADVANCE_PAID'
            ? Math.min(total, Number(booking.advancePaymentAmount) || 0)
            : 0;
    const isVerified = verifiedPaid > 0;
    const paid = isVerified ? verifiedPaid : legacyPaid;
    const lines = (booking.selectedProducts || []).map(line => {
        const addOns = (line.selectedAddOns || []).reduce((s, a) => s + (Number(a.price) || 0), 0);
        const lineTotal = (Number(line.price || line.unitPrice) || 0) * (Number(line.quantity) || 1) + addOns + (Number(line.gstAmount) || 0);
        const rules = (line.cancellationRules || [])
            .map(r => ({ hoursBefore: Number(r.hoursBefore), refundPercent: Number(r.refundPercent) }))
            .filter(r => Number.isFinite(r.hoursBefore) && Number.isFinite(r.refundPercent))
            .sort((a, b) => b.hoursBefore - a.hoursBefore);
        const slab = rules.find(r => hoursLeft >= r.hoursBefore);
        const refundPercent = slab ? Math.min(100, Math.max(0, slab.refundPercent)) : 0;
        const linePaid = total > 0 ? paid * (lineTotal / total) : 0;
        return {
            productName: line.productName || 'Product',
            refundPercent,
            refundAmount: Math.round(linePaid * refundPercent) / 100,
            hasRules: rules.length > 0,
        };
    });
    const refundAmount = Math.round(lines.reduce((s, l) => s + l.refundAmount, 0) * 100) / 100;
    return { hoursBeforeEvent: Math.round(hoursLeft * 100) / 100, paidAmount: paid, refundAmount, lines, isVerified };
};

// Shop / product / date capacity for one seller on one date. Only PAID bookings
// (see isEventBookingCalendarLocked) count. Returns { error, selectedShop }.
export const EVENT_PAYMENT_HOLD_MS = 10 * 60 * 1000;
const hasActivePaymentHold = (b) => Boolean(b?.paymentHoldUntil) && new Date(b.paymentHoldUntil).getTime() > Date.now();

export const findEventCapacityConflict = async ({ seller, sellerId, eventDateStr, requestedTime, selectedShop, selectedProductLines = [], requestedGuests = 1, excludeBookingId = null, includeHolds = false }) => {
        // Count existing accepted bookings for this seller on this date
        const startOfDay = new Date(eventDateStr);
        const endOfDay = new Date(startOfDay);
        endOfDay.setDate(endOfDay.getDate() + 1);

        // Only PAID bookings (advance/full online, or COD confirmed) hold the
        // date/slot. Unpaid requests do not lock the calendar.
        const bookingsOnDate = (await EventBooking.find({
            "services.seller": sellerId,
            eventDate: { $gte: startOfDay, $lt: endOfDay },
            overallStatus: { $nin: ['CANCELLED', 'REJECTED'] }
        })).filter(b => (isEventBookingCalendarLocked(b) || (includeHolds && hasActivePaymentHold(b))) && String(b._id) !== String(excludeBookingId || ''));

        const bookingsForSelectedTime = requestedTime
            ? bookingsOnDate.filter(booking => (
                String(booking.eventTime || '').trim() === requestedTime
                || (Array.isArray(booking.multipleEvents) && booking.multipleEvents.some(event => (
                    String(event.date || eventDateStr).trim() === eventDateStr
                    && String(event.time || '').trim() === requestedTime
                )))
            ))
            : bookingsOnDate;

        // A PAID Customization request also holds this seller's date + time slot
        // (read-only check; nothing else in the booking flow changes).
        const paidCustomizationsOnDate = await CustomizationRequest.find({
            seller: sellerId,
            eventDate: { $gte: startOfDay, $lt: endOfDay },
            status: { $in: ['CONFIRMED', 'COMPLETED'] },
        }).select('eventTime amountPaid paymentStatus').lean();
        if (paidCustomizationsOnDate.some(c => ((Number(c.amountPaid) || 0) > 0 || ['ADVANCE_PAID', 'PAID'].includes(c.paymentStatus))
            && (!requestedTime || String(c.eventTime || '').trim() === requestedTime))) {
            return { error: 'This date/slot is already booked. Please choose another date or time.', selectedShop };
        }

        // Shop capacity is independent from product/variant capacity. A booking
        // consumes one slot of the selected shop, regardless of which variant
        // was selected. Only paid bookings reserve capacity; unpaid, cancelled
        // and rejected bookings do not.
        // If the client did not send selectedShop, derive it on the server
        // from the selected shop-capacity variant codes so the check is
        // never skipped.
        if (seller.capacityEnabled && !(selectedShop?.uniqueCode || selectedShop?.shopNo)) {
            selectedShop = (seller.shopsAtLocation || []).find(s =>
                String(s.capacityType || 'SHOP CAPECITY').trim().toUpperCase().includes('SHOP') &&
                selectedProductLines.some(line =>
                    (line.uniqueCode && String(s.uniqueCode || '').trim().toUpperCase() === line.uniqueCode.toUpperCase()) ||
                    (!line.uniqueCode && line.shopNo && String(s.shopNo || '').trim() === line.shopNo)
                )
            ) || null;
        }
        const hasProductCapacityLines = seller.capacityEnabled && selectedProductLines.some(line => line.uniqueCode);
        // Ek booking me alag-alag hall wale variants ho sakte hain -> har hall ka lock check karo (sirf pehle ka nahi).
        const requestedShops = [];
        if (seller.capacityEnabled) {
            const pushShop = (shopLike) => {
                const code = String(shopLike?.uniqueCode || '').trim().toUpperCase();
                const no = String(shopLike?.shopNo || '').trim();
                if (!code && !no) return;
                if (requestedShops.some(s => (code && s.code === code) || (!code && no && s.no === no))) return;
                requestedShops.push({ code, no, shopLike });
            };
            pushShop(selectedShop);
            (seller.shopsAtLocation || []).forEach(s => {
                if (!String(s.capacityType || 'SHOP CAPECITY').trim().toUpperCase().includes('SHOP')) return;
                const matched = selectedProductLines.some(line =>
                    (line.uniqueCode && String(s.uniqueCode || '').trim().toUpperCase() === String(line.uniqueCode).trim().toUpperCase()) ||
                    (!line.uniqueCode && line.shopNo && String(s.shopNo || '').trim() === line.shopNo)
                );
                if (matched) pushShop(s);
            });
        }
        for (const requested of requestedShops) {
        const requestedShopCode = requested.code;
        const requestedShopNo = requested.no;
        {
            const shop = (seller.shopsAtLocation || []).find(s =>
                String(s.uniqueCode || '').trim().toUpperCase() === requestedShopCode ||
                (requestedShopNo && String(s.shopNo || '') === requestedShopNo)
            );
            if (!shop) return { error: 'Selected shop is not configured for this seller', selectedShop };
            const isBookingForShop = (b) =>
                String(b.selectedShop?.uniqueCode || '').trim().toUpperCase() === requestedShopCode ||
                (requestedShopNo && String(b.selectedShop?.shopNo || '') === requestedShopNo) ||
                (Array.isArray(b.selectedProducts) && b.selectedProducts.some(line =>
                    String(line.uniqueCode || line.selectedVariant?.uniqueCode || '').trim().toUpperCase() === requestedShopCode ||
                    (requestedShopNo && String(line.shopNo || line.selectedVariant?.shopNo || '') === requestedShopNo)
                ));
            const shopType = String(shop.bookingType || requested.shopLike?.bookingType || 'MULTIPLE').toUpperCase();
            // SINGLE shop capacity locks the whole selected date after the
            // first booking, even when another time slot is requested.
            // MULTIPLE shop capacity allows one booking per time slot; a
            // different slot on the same date remains available.
            const shopBookings = (shopType === 'SINGLE' ? bookingsOnDate : bookingsForSelectedTime)
                .filter(isBookingForShop);
            if (shopBookings.length > 0) {
                return { error: 'This variant is already booked for the selected date and time slot.', selectedShop };
            }
        }
        }

        // Product capacity is date-only and independent from shop capacity.
        // Usage is counted per UNIQUE CODE: every variant/product that carries
        // the same product-capacity code shares that code's date capacity.
        for (const line of (seller.capacityEnabled ? selectedProductLines : [])) {
            const code = String(line.uniqueCode || '').trim().toUpperCase();
            if (!code) continue;
            const product = await Product.findOne({ _id: line.productId, sellerId }).select('variants').lean();
            const variant = (product?.variants || []).find(v => String(v.uniqueCode || '').trim().toUpperCase() === code);
            if (!variant) return { error: `Product code ${code} is not configured for this product`, selectedShop };
            const capacityType = String(variant.capacityType || '').trim().toUpperCase();
            const lineCodeOf = (l) => String(l?.uniqueCode || l?.selectedVariant?.uniqueCode || '').trim().toUpperCase();
            // Shop-capacity variants: date/slot locking is validated only by the
            // shop block above. Here only the shop row's quantity Min/Max is
            // enforced; product date capacity is never applied to them.
            if (capacityType.includes('SHOP')) {
                // Use the seller's CURRENT shop row (same source as the shop lock),
                // falling back to the product variant copy.
                const shopRow = (seller.shopsAtLocation || []).find(s => String(s.uniqueCode || '').trim().toUpperCase() === code);
                const shopMin = Number(shopRow?.minimum || variant.minimum || 0);
                const shopMax = Number(shopRow?.maximum || shopRow?.totalCapacity || variant.maximum || variant.totalCapacity || 0);
                const shopQty = selectedProductLines
                    .filter(selected => lineCodeOf(selected) === code)
                    .reduce((sum, selected) => sum + (Number(selected.quantity) || 0), 0);
                if (shopMin > 0 && line.quantity < shopMin) {
                    return { error: `Product code ${code} requires a minimum quantity of ${shopMin}.`, selectedShop };
                }
                if (shopMax > 0 && shopQty > shopMax) {
                    return { error: `Product code ${code} allows a maximum quantity of ${shopMax}.`, selectedShop };
                }
                continue;
            }
            const productBookings = bookingsOnDate.flatMap(b => (b.selectedProducts || [])
                .filter(existing => lineCodeOf(existing) === code));
            const type = String(variant.bookingType || 'MULTIPLE').toUpperCase();
            const minimum = Number(variant.minimum || 0);
            if (minimum > 0 && line.quantity < minimum) {
                return { error: `Product code ${code} requires a minimum quantity of ${minimum}.`, selectedShop };
            }
            if (type === 'SINGLE' && productBookings.length > 0) {
                return { error: 'This variant is already booked on this date.', selectedShop };
            }
            const max = Number(variant.maximum || variant.totalCapacity || 0);
            const requestedProductQuantity = selectedProductLines
                .filter(selected => lineCodeOf(selected) === code)
                .reduce((sum, selected) => sum + (Number(selected.quantity) || 0), 0);
            const used = productBookings.reduce((sum, existing) => sum + (Number(existing.quantity) || 0), 0);
            if (type !== 'SINGLE' && max > 0 && used + requestedProductQuantity > max) {
                return { error: 'This product is already fully booked on this date.', selectedShop };
            }
        }

        const existingBookingsCount = bookingsOnDate.length;
        const numberOfShops = seller.numberOfShops || 1;
        
        if (!hasProductCapacityLines && seller.bookingType === 'one_time') {
            if (existingBookingsCount >= numberOfShops) {
                return { error: "The selected provider has reached their maximum booking capacity for this date (One-time bookings full).", selectedShop };
            }
        } else if (!hasProductCapacityLines) {
            // Multiple time -> check total capacity
            let consumedCapacity = 0;
            bookingsOnDate.forEach(b => {
                // Try to get guest count from booking data
                let gCount = 1;
                if (b.eventData?.guestCount) {
                    gCount = parseInt(b.eventData.guestCount, 10);
                } else if (b.guestCount) {
                    gCount = parseInt(b.guestCount, 10);
                }
                if (isNaN(gCount)) gCount = 1;
                consumedCapacity += gCount;
            });
            
            const maxAllowedCapacity = (seller.totalCapacity || 100) * numberOfShops;
            if ((consumedCapacity + requestedGuests) > maxAllowedCapacity) {
                return { error: `The selected provider does not have enough capacity on this date. Available capacity: ${maxAllowedCapacity - consumedCapacity}`, selectedShop };
            }
        }
    return { error: null, selectedShop };
};

// Before money is taken for an unpaid booking: is its date/slot still free?
// (another customer may have paid first, or the seller blocked the date).
// Mix Payment: a COMPLETED COD booking with nothing paid yet may take an online part
// (only when the admin turned Mix Payment ON for every seller of the booking, DB).
export const isMixCodAfterCompletion = async (booking) => {
    if (booking?.overallStatus !== 'COMPLETED' || String(booking.paymentMode || '').toUpperCase() !== 'COD' || Number(booking.amountPaid) > 0) return false;
    const sellerIds = (booking.services || []).map(s => s.seller).filter(Boolean);
    if (!sellerIds.length) return false;
    const sellers = await Seller.find({ _id: { $in: sellerIds } }).select('mixPaymentEnabled').lean();
    return sellers.length === sellerIds.length && sellers.every(s => s.mixPaymentEnabled === true);
};

export const checkEventBookingStillAvailable = async (booking, { includeHolds = true } = {}) => {
    if (!booking || isEventBookingCalendarLocked(booking)) return null;
    const sellerId = (booking.services || []).map(s => s.seller).find(Boolean);
    if (!sellerId || !booking.eventDate) return null;
    const eventDateStr = new Date(booking.eventDate).toISOString().split('T')[0];
    const calendar = await SellerCalendar.findOne({ seller: sellerId });
    if (calendar && (calendar.blockedDates || []).some(bd => bd.date === eventDateStr)) {
        return 'The provider is no longer available on this date. Please choose another date.';
    }
    const seller = await Seller.findById(sellerId);
    if (!seller) return null;
    // Customer starting payment (Online / COD) after the seller's buffer time -> booking is rejected.
    if (includeHolds && await closeBookingIfPastPaymentBuffer(booking, seller)) {
        return PAYMENT_BUFFER_NOTE;
    }
    const plain = (v) => (v && typeof v.toObject === 'function' ? v.toObject() : v);
    const capacityArgs = {
        seller,
        sellerId,
        eventDateStr,
        requestedTime: String(booking.eventTime || '').trim(),
        selectedShop: plain(booking.selectedShop) || null,
        selectedProductLines: (booking.selectedProducts || []).map(line => {
            const l = plain(line) || {};
            return { ...l, uniqueCode: String(l.uniqueCode || l.selectedVariant?.uniqueCode || '').trim(), shopNo: String(l.shopNo || l.selectedVariant?.shopNo || '').trim(), quantity: Number(l.quantity) || 1 };
        }),
        requestedGuests: Number(booking.guestCount) || 1,
        excludeBookingId: booking._id,
    };
    const paidConflict = await findEventCapacityConflict(capacityArgs);
    if (paidConflict.error) return 'This date/slot has just been booked by another customer (payment done). Please choose another date or time.';
    if (includeHolds) {
        const heldConflict = await findEventCapacityConflict({ ...capacityArgs, includeHolds: true });
        if (heldConflict.error) return 'Another customer is completing payment for this slot right now. Please try again in a few minutes.';
    }
    return null;
};

// Create a new event booking
// After a booking gets paid (online advance/full or COD confirmed): other UNPAID
// bookings of the same seller on that date that no longer fit (same capacity rules)
// are closed, and the customer + seller are told. Paid bookings are never touched.
export const SLOT_TAKEN_NOTE = 'Slot booked by another customer (payment done).';

// Seller's advance-booking buffer (same rule as at booking time): if the customer has not
// paid by then, the unpaid booking is rejected automatically and a new booking is needed.
export const PAYMENT_BUFFER_NOTE = 'Payment not done within the booking buffer time. Please book again.';
export const closeBookingIfPastPaymentBuffer = async (booking, sellerDoc = null) => {
    // COD chosen but the cash is not yet saved by the seller (booking CONFIRMED, nothing paid)
    // is treated as unpaid too.
    // Offline booking (made by the seller at the shop) is never auto-rejected; the balance is the seller's Udhar.
    if (booking?.bookingSource === 'OFFLINE') return false;
    const isUnpaidCod = booking?.overallStatus === 'CONFIRMED' && booking.paymentMode === 'COD';
    if (!booking || !(['PENDING', 'PAYMENT_PENDING'].includes(booking.overallStatus) || isUnpaidCod)) return false;
    if (isEventBookingCalendarLocked(booking) || hasActivePaymentHold(booking) || !booking.eventDate) return false;
    const sellerId = (booking.services || []).map(s => s.seller?._id || s.seller).find(Boolean);
    const seller = sellerDoc || (sellerId ? await Seller.findById(sellerId).select('advanceBookingBufferEnabled advanceBookingBuffer advanceBookingBufferUnit advanceBookingBufferTime shopTimingsEnabled shopOpeningTime shopClosingTime').lean() : null);
    if (!seller?.advanceBookingBufferEnabled) return false;
    const eventDateStr = new Date(booking.eventDate).toISOString().split('T')[0];
    if (isBookingWithinAdvanceNotice(seller, eventDateStr, String(booking.eventTime || '').trim())) return false;
    booking.overallStatus = 'CANCELLED';
    (booking.services || []).forEach(service => {
        if (service.status !== 'COMPLETED') {
            service.status = 'REJECTED';
            service.sellerNotes = PAYMENT_BUFFER_NOTE;
        }
    });
    await booking.save();
    emitCustomerNotification('EVENT_BOOKING_REJECTED', {
        userId: booking.customer,
        bookingId: booking._id,
        message: `Your booking ${booking.bookingId} was rejected because the payment was not done within the booking buffer time. Please book again.`,
    });
    if (sellerId) {
        emitSellerNotification('EVENT_BOOKING_SLOT_TAKEN', {
            userId: sellerId,
            bookingId: booking._id,
            message: `Booking ${booking.bookingId} was rejected automatically: the customer did not pay within the buffer time.`,
        });
    }
    return true;
};

// Auto mode (cron): reject all unpaid bookings whose buffer time has passed.
export const closeUnpaidBookingsPastBuffer = async () => {
    try {
        const unpaid = await EventBooking.find({
            $or: [
                { overallStatus: { $in: ['PENDING', 'PAYMENT_PENDING'] } },
                { overallStatus: 'CONFIRMED', paymentMode: 'COD' },
            ],
            eventDate: { $exists: true },
        });
        let closed = 0;
        for (const booking of unpaid) {
            try {
                if (await closeBookingIfPastPaymentBuffer(booking)) closed += 1;
            } catch (e) {
                console.error('Buffer auto-reject failed for booking', booking?._id, e?.message || e);
            }
        }
        return closed;
    } catch (error) {
        console.error('Buffer auto-reject run failed:', error?.message || error);
        return 0;
    }
};
// Offline booking paid (advance / full): other UNPAID ("Requested") offline bookings of the same seller
// that no longer fit the same date / slot are closed too (same rules as online). Booking Mode OFF
// ("Offline Booking", no event date / slot) is never part of this. offlineOnly: online bookings are not touched.
export const closeConflictingUnpaidBookings = async (paidBooking, { offlineOnly = false } = {}) => {
    try {
        const offlinePaid = paidBooking?.bookingSource === 'OFFLINE' && paidBooking.eventType !== 'Offline Booking';
        const sellerId = (paidBooking?.services || []).map(s => s.seller).find(Boolean);
        if (!sellerId || !paidBooking.eventDate) return [];
        const dateStr = new Date(paidBooking.eventDate).toISOString().split('T')[0];
        const startOfDay = new Date(dateStr);
        const endOfDay = new Date(startOfDay);
        endOfDay.setDate(endOfDay.getDate() + 1);
        const others = await EventBooking.find({
            "services.seller": sellerId,
            eventDate: { $gte: startOfDay, $lt: endOfDay },
            overallStatus: { $nin: ['CANCELLED', 'REJECTED', 'COMPLETED'] },
        });
        const closed = [];
        for (const other of others) {
            if (String(other._id) === String(paidBooking._id) || isEventBookingCalendarLocked(other)) continue;
            const otherOffline = other.bookingSource === 'OFFLINE';
            // Seller's own offline booking is auto-closed only by another paid offline booking.
            if (otherOffline && (!offlinePaid || other.eventType === 'Offline Booking')) continue;
            if (!otherOffline && offlineOnly) continue;

            if (hasActivePaymentHold(other)) continue;
            const unavailable = await checkEventBookingStillAvailable(other, { includeHolds: false });
            if (!unavailable) continue;
            other.overallStatus = 'CANCELLED';
            (other.services || []).forEach(service => {
                if (String(service.seller) === String(sellerId) && service.status !== 'COMPLETED') {
                    service.status = 'REJECTED';
                    service.sellerNotes = SLOT_TAKEN_NOTE;
                }
            });
            await other.save();
            closed.push(other);
            if (otherOffline) continue; // walk-in customer's booking was made by the seller: only the seller is told (below)
            emitCustomerNotification('EVENT_BOOKING_REJECTED', {
                userId: other.customer,
                bookingId: other._id,
                message: `The slot for your booking ${other.bookingId} was booked by another customer. Please choose another date or time.`,
            });
        }
        if (closed.length > 0) {
            emitSellerNotification('EVENT_BOOKING_SLOT_TAKEN', {
                userId: sellerId,
                bookingId: paidBooking._id,
                message: `Booking ${paidBooking.bookingId} is paid for this slot, so unpaid booking${closed.length > 1 ? 's' : ''} ${closed.map(b => b.bookingId).join(', ')} ${closed.length > 1 ? 'were' : 'was'} closed automatically.`,
            });
        }
        return closed;
    } catch (error) {
        console.error('Auto-close of conflicting unpaid bookings failed:', error?.message || error);
        return [];
    }
};

export const createEventBooking = async (req, res) => {
    try {
        let { eventData, preferences, selectedCategories, paymentMethod, paymentDetails, amount, sellerId, selectedProducts = [], selectedShop = null } = req.body;
        const customerId = req.user.id || req.user._id;

        if (!sellerId) {
            return handleResponse(res, 400, "Seller is required for booking");
        }
        // Admin "Booking Access" = Offline only -> online booking not allowed for this seller.
        const accessSeller = await Seller.findById(sellerId).select('bookingMode').lean();
        if (accessSeller?.bookingMode === 'offline') {
            return handleResponse(res, 400, "Online booking is not available for this seller.");
        }
        // Orders "Edit" (online booking): the same booking is updated, not a new one.
        const editBookingId = req.body?.editBookingId;
        let editBooking = null;
        // Seller "Update Bill" (Event Reservations): edit until the booking is marked as completed (no advance notice limit).
        const sellerEdit = req.sellerEdit === true;
        if (editBookingId) {
            editBooking = mongoose.Types.ObjectId.isValid(editBookingId) ? await EventBooking.findById(editBookingId) : null;
            if (!editBooking || String(editBooking.customer) !== String(customerId)) {
                return handleResponse(res, 404, 'Booking not found');
            }
            if (editBooking.bookingSource === 'OFFLINE' || !['PENDING', 'PAYMENT_PENDING', 'CONFIRMED'].includes(editBooking.overallStatus)) {
                return handleResponse(res, 400, 'This booking can no longer be edited.');
            }
            if (!(editBooking.services || []).some(s => String(s.seller) === String(sellerId))) {
                return handleResponse(res, 400, 'Seller cannot be changed while editing a booking.');
            }
            // Edit is allowed only before the seller's advance booking notice (buffer) of the booked date/time starts.
            const editSeller = await Seller.findById(sellerId).select('advanceBookingBufferEnabled advanceBookingBuffer advanceBookingBufferUnit advanceBookingBufferTime shopTimingsEnabled shopOpeningTime shopClosingTime').lean();
            const bookedDateStr = editBooking.eventDate ? new Date(editBooking.eventDate).toISOString().slice(0, 10) : '';
            if (!sellerEdit && editSeller && bookedDateStr && !isBookingWithinAdvanceNotice(editSeller, bookedDateStr, editBooking.eventTime)) {
                return handleResponse(res, 400, "This booking can't be edited now. The seller's advance booking notice time has started.");
            }
            // Advance (any payment) received: booked date & time slot stay as they are.
            const dateTimeLocked = (Number(editBooking.amountPaid) || 0) > 0
                || ['ADVANCE_PAID', 'PAID', 'REFUNDED'].includes(editBooking.paymentStatus);
            if (dateTimeLocked) {
                eventData = { ...(eventData || {}), date: bookedDateStr, time: editBooking.eventTime, multipleEvents: JSON.parse(JSON.stringify(editBooking.multipleEvents || [])) };
            }
        }

        const baseAmount = Number(amount || 0);
        if (!Number.isFinite(baseAmount) || baseAmount < 0) {
            return handleResponse(res, 400, "Booking amount is invalid");
        }

        let productSubtotal = 0;
        let selectedProductLines = [];
        if (Array.isArray(selectedProducts) && selectedProducts.length > 0) {
            selectedProductLines = selectedProducts.map(line => {
                const addOns = Array.isArray(line.selectedAddOns) ? line.selectedAddOns : [];
                const addOnTotal = addOns.reduce((s, a) => s + (Number(a.price) || 0), 0);
                const unitPrice = Number(line.price || 0);
                const quantity = Number(line.quantity || 1);
                return {
                    productId: line.productId || line._id,
                    quantity: quantity,
                    price: unitPrice,
                    unitPrice: unitPrice,
                    selectedColors: Array.isArray(line.selectedColors) ? line.selectedColors : [],
                    selectedVariant: line.selectedVariant || null,
                    uniqueCode: String(line.uniqueCode || line.selectedVariant?.uniqueCode || '').trim(),
                    shopNo: String(line.shopNo || line.selectedVariant?.shopNo || '').trim(),
                    selectedAddOns: addOns,
                    lineTotal: (unitPrice * quantity) + addOnTotal
                };
            });

            if (selectedProductLines.some(line => !line.productId || !Number.isInteger(line.quantity) || line.quantity < 1)) {
                return handleResponse(res, 400, "Selected product quantities are invalid");
            }

            const productDocs = await Product.find({
                _id: { $in: selectedProductLines.map(line => line.productId) },
                sellerId,
            }).select('_id name price salePrice colors variants hasAddOn fixedAddOns clickBoxAddOns cancellationPolicy cancellationRules hsnId gstType')
                .populate('hsnId', 'gstPercentage status')
                .lean();

            const productsById = new Map(productDocs.map(product => [String(product._id), product]));
            if (selectedProductLines.some(line => !productsById.has(String(line.productId)))) {
                return handleResponse(res, 400, "One or more selected products are unavailable for this seller");
            }
            selectedProductLines = selectedProductLines.map(line => {
                const doc = productsById.get(String(line.productId));
                const finalPrice = line.price > 0 ? line.price : (doc.salePrice || doc.price || 0);
                const addOnTotal = (line.selectedAddOns || []).reduce((s, a) => s + (Number(a.price) || 0), 0);
                // Strong lock: a line sent without a variant code falls back to the
                // product's first variant (same default the customer UI uses), so
                // capacity checks are never skipped.
                const fallbackVariant = !line.uniqueCode ? (doc.variants || [])[0] : null;
                // GST from the product's active HSN (DB). Exclusive -> added on top of the line; inclusive -> already in the price.
                const gstPercentage = doc.hsnId?.status === 'active' ? (Number(doc.hsnId.gstPercentage) || 0) : 0;
                const gstType = doc.gstType === 'exclusive' ? 'exclusive' : 'inclusive';
                const lineBase = (finalPrice * line.quantity) + addOnTotal;
                const gstAmount = gstType === 'exclusive' ? Math.round(lineBase * gstPercentage) / 100 : 0;
                return {
                    ...line,
                    // Always taken from the DB product (never from the client).
                    cancellationPolicy: String(doc.cancellationPolicy || '').trim(),
                    cancellationRules: Array.isArray(doc.cancellationRules)
                        ? doc.cancellationRules.map(r => ({ hoursBefore: Number(r.hoursBefore) || 0, refundPercent: Number(r.refundPercent) || 0 }))
                        : [],
                    ...(fallbackVariant?.uniqueCode ? {
                        uniqueCode: String(fallbackVariant.uniqueCode).trim(),
                        shopNo: line.shopNo || String(fallbackVariant.shopNo || '').trim(),
                    } : {}),
                    productName: doc.name,
                    price: finalPrice,
                    unitPrice: finalPrice,
                    gstType,
                    gstPercentage,
                    gstAmount,
                    lineTotal: lineBase + gstAmount
                };
            });

            const hasInvalidProductColors = selectedProductLines.some(line => {
                const allowedColors = productsById.get(String(line.productId)).colors || [];
                return line.selectedColors.some(color => !allowedColors.includes(color));
            });
            if (hasInvalidProductColors) {
                return handleResponse(res, 400, "One or more selected product colors are unavailable");
            }

            productSubtotal = Math.round(selectedProductLines.reduce((sum, line) => {
                return sum + line.lineTotal;
            }, 0) * 100) / 100;
        }

        // Fetch GASP Global Settings
        const globalSettings = await Setting.findOne({});
        
        // --- GASP BOOKING ENGINE: Booking Window Validation ---
        let primaryDate = eventData.date;
        if (!primaryDate && eventData.multipleEvents && eventData.multipleEvents.length > 0) {
            primaryDate = eventData.multipleEvents[0].date;
        }
        const eventDateObj = new Date(primaryDate || Date.now());
        const eventDateStr = eventDateObj.toISOString().split('T')[0];
        const requestedTime = String(eventData.time || eventData.eventTime || eventData.multipleEvents?.[0]?.time || '').trim();
        const daysDifference = Math.ceil((eventDateObj.getTime() - Date.now()) / (1000 * 3600 * 24));
        const maxAdvanceDays = globalSettings?.bookingControl?.bookingWindowDays ?? 365;
        
        if (daysDifference > maxAdvanceDays) {
            return handleResponse(res, 400, `Booking rejected by GASP: You cannot book an event more than ${maxAdvanceDays} days in advance.`);
        }

        const sellerForAdvanceCheck = await Seller.findById(sellerId).select('advanceBookingBufferEnabled advanceBookingBuffer advanceBookingBufferUnit advanceBookingBufferTime shopTimingsEnabled shopOpeningTime shopClosingTime').lean();
        // Seller Update Bill on the same booked date / time slot: not limited by the advance notice (a new date / slot still is).
        const sellerSameSlot = sellerEdit && editBooking?.eventDate
            && new Date(editBooking.eventDate).toISOString().split('T')[0] === eventDateStr
            && String(editBooking.eventTime || '').trim() === requestedTime;
        if (!sellerSameSlot && sellerForAdvanceCheck && !isBookingWithinAdvanceNotice(sellerForAdvanceCheck, eventDateStr, requestedTime)) {
            const bookingStart = getBookingStart(eventDateStr, requestedTime);
            return handleResponse(res, 400, `Booking requires advance notice until ${bookingStart?.toLocaleString() || 'the selected time'}.`);
        }

        // --- SELLER CALENDAR VALIDATION & OFFLINE PROTECTION ---
        // 1. Check if seller has blocked this date
        const calendar = await SellerCalendar.findOne({ seller: sellerId });
        if (calendar) {
            const isBlocked = calendar.blockedDates.some(bd => bd.date === eventDateStr);
            if (isBlocked) {
                return handleResponse(res, 400, "The selected provider is unavailable on this date. Please choose another date or an alternative provider.");
            }
        }

        // 2. Check max events per day for the seller
        const seller = await Seller.findById(sellerId);
        if (seller) {
            // Check guest capacity
            const requestedGuests = parseInt(eventData.guestCount, 10) || 1;
            if (seller.minGuestCapacity && requestedGuests < seller.minGuestCapacity) {
                return handleResponse(res, 400, `The requested guest count is below the provider's minimum capacity of ${seller.minGuestCapacity}.`);
            }
            if (seller.maxGuestCapacity && requestedGuests > seller.maxGuestCapacity) {
                return handleResponse(res, 400, `The requested guest count exceeds the provider's maximum capacity of ${seller.maxGuestCapacity}.`);
            }

            // Check if seller shop is closed / holiday on this date
            if (seller.shopHolidaysEnabled && Array.isArray(seller.shopClosedDates) && seller.shopClosedDates.includes(eventDateStr)) {
                return handleResponse(res, 400, `The provider's shop is closed on ${eventDateStr}. Please choose an alternative date.`);
            }

            // Shop timing ON: booking time must be within opening and closing time
            if (seller.shopTimingsEnabled) {
                const toMinutes = (value) => {
                    const match = String(value || '').trim().match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
                    if (!match) return null;
                    let hours = Number(match[1]);
                    const minutes = Number(match[2] || 0);
                    const period = match[3]?.toUpperCase();
                    if (period === 'PM' && hours !== 12) hours += 12;
                    if (period === 'AM' && hours === 12) hours = 0;
                    return hours * 60 + minutes;
                };
                const openMin = toMinutes(seller.shopOpeningTime);
                const closeMin = toMinutes(seller.shopClosingTime);
                if (openMin !== null && closeMin !== null && openMin < closeMin) {
                    const times = [eventData.time || eventData.eventTime, ...(Array.isArray(eventData.multipleEvents) ? eventData.multipleEvents.map(e => e?.time) : [])]
                        .map(t => String(t || '').trim())
                        .filter(Boolean);
                    const outside = times.some((t) => {
                        const [startPart, endPart] = t.split('-');
                        const start = toMinutes(startPart);
                        const end = endPart ? toMinutes(endPart) : null;
                        if (start === null) return false;
                        return start < openMin || start > closeMin || (end !== null && end > closeMin);
                    });
                    if (outside) {
                        return handleResponse(res, 400, `Please select a time within shop timing (${seller.shopOpeningTime} - ${seller.shopClosingTime}).`);
                    }
                }
            }

            const capacityResult = await findEventCapacityConflict({ seller, sellerId, eventDateStr, requestedTime, selectedShop, selectedProductLines, requestedGuests, excludeBookingId: editBooking?._id || null });
            if (capacityResult.error) return handleResponse(res, 400, capacityResult.error);
            selectedShop = capacityResult.selectedShop;
        }
        // -------------------------------------------------------

        // Create booking ID
        const bookingId = `EVT-${Date.now()}`;

        // Map categories to services format
        const resolvedCategories = await Promise.all((selectedCategories || []).map(async (cat) => {
            const rawCatId = typeof cat === 'object' ? (cat?._id || cat?.id || cat?.name) : cat;
            let resolvedId = null;

            if (rawCatId && mongoose.Types.ObjectId.isValid(rawCatId)) {
                resolvedId = rawCatId;
            } else if (rawCatId && typeof rawCatId === 'string') {
                // If category name (e.g., "WaterPark") was sent instead of ObjectId, find its ObjectId
                const matchedCategory = await EventCategory.findOne({ name: new RegExp(`^${rawCatId.trim()}$`, 'i') }).select('_id');
                if (matchedCategory) {
                    resolvedId = matchedCategory._id;
                }
            }

            return {
                rawKey: rawCatId,
                categoryId: resolvedId
            };
        }));

        const services = resolvedCategories.map(({ rawKey, categoryId }) => {
            const catPreferences = preferences ? (preferences[categoryId] || preferences[rawKey]) : {};
            const bookingPreferences = { ...(catPreferences || {}) };
            const selectedProductColors = selectedProductLines
                .filter(line => line.selectedColors.length > 0)
                .map(line => ({
                    productId: line.productId,
                    productName: line.productName,
                    colors: line.selectedColors,
                }));
            if (selectedProductColors.length > 0) {
                bookingPreferences.selectedProductColors = selectedProductColors;
            }

            return {
                seller: sellerId,
                category: categoryId || null,
                quotePermissions: {
                    sellerQuotation: Boolean(seller?.customizationEngineEnabled && seller?.quoteSellerQuotation),
                    revision: Boolean(seller?.customizationEngineEnabled && seller?.quoteQuoteRevision),
                    customerApproval: Boolean(seller?.customizationEngineEnabled && seller?.quoteCustomerApproval),
                },
                preferences: Object.keys(bookingPreferences).map(key => ({
                    fieldName: key,
                    value: bookingPreferences[key]
                }))
            };
        });

        // Create the booking entry
        const calculatedTotalAmount = baseAmount + productSubtotal;
        const advancePercentage = Number(seller?.advancePaymentPercentage || 0);
        const calculatedAdvance = advancePercentage > 0 ? Math.round((calculatedTotalAmount * advancePercentage) / 100) : 0;

        // Orders "Edit": update the same booking (booking no., status and payments stay).
        if (editBooking) {
            const paidBefore = Number(editBooking.amountPaid) || 0;
            if (calculatedTotalAmount < paidBefore - 0.5) {
                return handleResponse(res, 400, `New total ₹${calculatedTotalAmount} cannot be less than the amount already paid ₹${paidBefore}.`);
            }
            editBooking.eventType = eventData.eventType || editBooking.eventType;
            editBooking.eventDate = new Date(primaryDate || editBooking.eventDate);
            editBooking.eventTime = eventData.time || editBooking.eventTime;
            editBooking.remarks = eventData.remarks || (eventData.multipleEvents && eventData.multipleEvents[0]?.remarks) || '';
            editBooking.multipleEvents = eventData.multipleEvents || [];
            editBooking.eventInfo = eventData.eventInfo || {};
            editBooking.selectedProducts = selectedProductLines;
            editBooking.selectedShop = selectedShop ? {
                uniqueCode: String(selectedShop.uniqueCode || '').trim(),
                shopNo: String(selectedShop.shopNo || '').trim(),
                bookingType: String(selectedShop.bookingType || '').trim(),
                capacityType: String(selectedShop.capacityType || '').trim(),
                minimum: Number(selectedShop.minimum || 0),
                maximum: Number(selectedShop.maximum || 0),
                totalCapacity: Number(selectedShop.totalCapacity || 0)
            } : undefined;
            // Advance amount changes only while nothing is paid.
            if (paidBefore <= 0) {
                editBooking.advancePaymentAmount = calculatedAdvance;
                editBooking.advancePaymentPercentage = advancePercentage;
            }
            editBooking.location = { address: eventData.location || (eventData.eventInfo && eventData.eventInfo.functionLocation) || editBooking.location?.address || 'Pending Address' };
            editBooking.guestCount = parseInt(eventData.guestCount, 10) || 1;
            if (eventData.budget !== undefined) editBooking.budget = parseInt(eventData.budget, 10) || 0;
            // Seller's status / quotation on the service stay; only the customer's choices are updated.
            services.forEach(service => {
                const current = (editBooking.services || []).find(s => String(s.seller) === String(service.seller));
                if (current) current.preferences = service.preferences;
            });
            editBooking.totalAmount = calculatedTotalAmount;
            if (paidBefore > 0) editBooking.paymentStatus = paidBefore >= calculatedTotalAmount - 0.5 ? 'PAID' : 'ADVANCE_PAID';
            const updatedBooking = await editBooking.save();
            return handleResponse(res, 200, 'Event booking updated successfully', updatedBooking);
        }

        const newBooking = new EventBooking({
            bookingId: bookingId,
            customer: customerId,
            eventType: eventData.eventType || 'Custom',
            eventDate: new Date(primaryDate || Date.now()),
            eventTime: eventData.time || '10:00 AM',
            remarks: eventData.remarks || (eventData.multipleEvents && eventData.multipleEvents[0]?.remarks) || '',
            multipleEvents: eventData.multipleEvents || [],
            eventInfo: eventData.eventInfo || {},
            selectedProducts: selectedProductLines,
            selectedShop: selectedShop ? {
                uniqueCode: String(selectedShop.uniqueCode || '').trim(),
                shopNo: String(selectedShop.shopNo || '').trim(),
                bookingType: String(selectedShop.bookingType || '').trim(),
                capacityType: String(selectedShop.capacityType || '').trim(),
                minimum: Number(selectedShop.minimum || 0),
                maximum: Number(selectedShop.maximum || 0),
                totalCapacity: Number(selectedShop.totalCapacity || 0)
            } : undefined,
            advancePaymentAmount: calculatedAdvance,
            advancePaymentPercentage: advancePercentage,
            location: {
                address: eventData.location || (eventData.eventInfo && eventData.eventInfo.functionLocation) || 'Pending Address'
            },
            guestCount: parseInt(eventData.guestCount, 10) || 1,
            budget: parseInt(eventData.budget, 10) || 0,
            services: services,
            paymentStatus: 'PENDING',
            paymentMode: paymentMethod || 'ONLINE', // Will be finalized later
            totalAmount: calculatedTotalAmount,
            overallStatus: 'PENDING' // Waiting for seller approval
        });

        const savedBooking = await newBooking.save();

        // Notify all sellers involved
        services.forEach(service => {
            if (service.seller) {
                emitSellerNotification('NEW_EVENT_BOOKING_REQUEST', {
                    userId: service.seller,
                    bookingId: savedBooking._id,
                    message: 'New booking received'
                });
            }
        });

        // Send response
        return handleResponse(res, 201, 'Event booked successfully', savedBooking);
    } catch (error) {
        console.error('Error creating event booking:', error);
        return handleResponse(res, 500, `Failed to create event booking: ${error.message}`);
    }
};

// Seller panel Reservations "Update Bill" on an online booking: the same update as the customer's Orders "Edit"
// (same checks, prices, buffer and date/time lock), for the seller's own booking.
export const sellerUpdateOnlineEventBooking = async (req, res) => {
    try {
        const sellerId = String(req.user?.sellerId || req.user?.id || req.user?._id || '');
        const booking = mongoose.Types.ObjectId.isValid(req.params.id)
            ? await EventBooking.findById(req.params.id).select('customer services bookingSource').lean()
            : null;
        if (!booking || !(booking.services || []).some(s => String(s.seller) === sellerId)) {
            return handleResponse(res, 404, 'Booking not found');
        }
        if (booking.bookingSource === 'OFFLINE') {
            return handleResponse(res, 400, 'This booking can no longer be edited.');
        }
        return createEventBooking({ body: { ...(req.body || {}), sellerId, editBookingId: String(req.params.id) }, user: { id: String(booking.customer) }, sellerEdit: true }, res);
    } catch (error) {
        console.error('Seller online booking update error:', error);
        return handleResponse(res, 500, 'Failed to update booking');
    }
};

// Get customer's event bookings
export const getMyEventBookings = async (req, res) => {
    try {
        const customerId = req.user.id || req.user._id;
        const bookings = await EventBooking.find({ customer: customerId })
            .populate('services.category', 'name icon')
            .populate('services.seller', 'name businessName shopName address locality city pincode mobile phone accountRefundEnabled physicalPaymentEnabled paymentQrCode paymentUpiId acceptsCOD acceptsRazorpay gstNumber mixPaymentEnabled')
            .populate('selectedProducts.productId', 'name')
            .sort({ createdAt: -1 });
        // Orders + bill PDF: each amount received (mode, date & time)
        return handleResponse(res, 200, 'Event bookings fetched successfully', bookings.map(b => ({ ...b.toJSON(), paymentHistory: getEventPaymentHistory(b) })));
    } catch (error) {
        return handleResponse(res, 500, 'Failed to fetch event bookings');
    }
};

// Get event booking details
export const getEventBookingDetails = async (req, res) => {
    try {
        const booking = await EventBooking.findById(req.params.id);
        if (!booking) {
            return handleResponse(res, 404, 'Event booking not found');
        }
        // Verify ownership
        if (booking.customer.toString() !== req.user.id && booking.customer.toString() !== req.user._id) {
            return handleResponse(res, 403, 'Unauthorized');
        }
        return handleResponse(res, 200, 'Event booking fetched successfully', booking);
    } catch (error) {
        return handleResponse(res, 500, 'Failed to fetch event booking details');
    }
};

// Update event booking
export const updateEventBooking = async (req, res) => {
    try {
        const { eventData, paymentMode, paymentStatus, overallStatus } = req.body;
        const physicalPaymentRef = String(req.body?.physicalPaymentRef || '').trim();
        const booking = await EventBooking.findById(req.params.id);

        if (!booking) return handleResponse(res, 404, 'Booking not found');
        if (booking.customer.toString() !== req.user.id && booking.customer.toString() !== req.user._id) {
            return handleResponse(res, 403, 'Unauthorized');
        }

        // Online booking: amount the seller requested (Reservations) -> customer pays it in Cash (COD) or by QR / UPI.
        // Only this request changes; the seller saves the amount as received from the Reservations popup.
        if (req.body?.balanceRequestPay) {
            const mode = String(req.body.balanceRequestPay.mode || '').toUpperCase();
            const utr = String(req.body.balanceRequestPay.utr || '').trim();
            const due = Math.round(((Number(booking.totalAmount) || 0) - (Number(booking.amountPaid) || 0)) * 100) / 100;
            if (booking.bookingSource === 'OFFLINE' || !['CONFIRMED', 'COMPLETED'].includes(booking.overallStatus) || !(Number(booking.balanceRequest?.amount) > 0) || !(due > 0)) {
                return handleResponse(res, 400, 'There is no payment request for this booking.');
            }
            if (!['COD', 'PHYSICAL'].includes(mode)) return handleResponse(res, 400, 'Invalid payment mode');
            if (booking.balanceRequest.mode === 'PHYSICAL') return handleResponse(res, 400, 'QR payment is already submitted. The seller will verify it.');
            if (mode === 'PHYSICAL' && utr.length < 4) return handleResponse(res, 400, 'Please enter the UTR / Transaction ID of your QR payment.');
            const Seller = (await import('../models/seller.js')).default;
            const sellerIds = (booking.services || []).map(s => s.seller).filter(Boolean);
            const sellers = await Seller.find({ _id: { $in: sellerIds } }).select('acceptsCOD physicalPaymentEnabled').lean();
            if (sellers.length === 0 || (mode === 'COD' ? sellers.some(s => s.acceptsCOD === false) : sellers.some(s => !s.physicalPaymentEnabled))) {
                return handleResponse(res, 400, mode === 'COD' ? 'Cash on Delivery is not available for this seller.' : 'Physical / QR payment is not available for this seller.');
            }
            const cashAmount = Math.min(Number(booking.balanceRequest.amount), due);
            booking.balanceRequest = { amount: booking.balanceRequest.amount, requestedAt: booking.balanceRequest.requestedAt, mode, cashAmount, ...(mode === 'PHYSICAL' ? { utr } : {}) };
            await booking.save();
            return handleResponse(res, 200, mode === 'COD' ? 'The seller will collect this amount in cash.' : 'QR payment submitted. The seller will verify it.', booking);
        }

        // Online payment status can only be set by the verified payment API
        // (/:id/process-payment). Customers can't mark a booking PAID themselves.
        if (paymentStatus && (paymentStatus !== 'PENDING' || (Number(booking.amountPaid) || 0) > 0)) {
            return handleResponse(res, 400, 'Payment status can only be updated after a verified payment');
        }
        // Status changes allowed here: only the existing COD confirmation
        // (PAYMENT_PENDING -> CONFIRMED with paymentMode COD). Cancel uses DELETE.
        if (overallStatus) {
            const confirmMode = paymentMode || booking.paymentMode;
            const isCodConfirm = overallStatus === 'CONFIRMED'
                && booking.overallStatus === 'PAYMENT_PENDING'
                && ['COD', 'PHYSICAL'].includes(confirmMode);
            if (!isCodConfirm) {
                return handleResponse(res, 400, 'This booking status change is not allowed');
            }
            // Physical / QR payment: admin must have enabled it for the seller + UTR required.
            if (confirmMode === 'PHYSICAL') {
                if (physicalPaymentRef.length < 4) {
                    return handleResponse(res, 400, 'Please enter the UTR / Transaction ID of your QR payment.');
                }
                const Seller = (await import('../models/seller.js')).default;
                const sellerIds = (booking.services || []).map(s => s.seller).filter(Boolean);
                const sellers = await Seller.find({ _id: { $in: sellerIds } }).select('physicalPaymentEnabled').lean();
                if (sellers.length === 0 || sellers.some(s => !s.physicalPaymentEnabled)) {
                    return handleResponse(res, 400, 'Physical / QR payment is not available for this seller.');
                }
                req.physicalPaymentRef = physicalPaymentRef;
            }
            const unavailable = await checkEventBookingStillAvailable(booking);
            if (unavailable) return handleResponse(res, 409, unavailable);
            // Other unpaid bookings of this slot are closed only when the seller saves the
            // COD / QR money (confirmCODPayment), not when the customer just chooses COD.
        }
        if (paymentMode && !['COD', 'ONLINE', 'PHYSICAL'].includes(paymentMode)) {
            return handleResponse(res, 400, 'Invalid payment mode');
        }
        // COD: admin must have kept COD enabled for the seller (Payment Options toggle).
        if (paymentMode === 'COD' && (overallStatus === 'CONFIRMED' || booking.paymentMode !== 'COD')) {
            const Seller = (await import('../models/seller.js')).default;
            const sellerIds = (booking.services || []).map(s => s.seller).filter(Boolean);
            const sellers = await Seller.find({ _id: { $in: sellerIds } }).select('acceptsCOD').lean();
            if (sellers.some(s => s.acceptsCOD === false)) {
                return handleResponse(res, 400, 'Cash on Delivery is not available for this seller.');
            }
        }

        // Update fields if provided
        if (eventData) {
            // Date & time are LOCKED once payment is done:
            // - Online: advance/full payment verified (or any money recorded)
            // - COD: booking confirmed with COD (after seller accepted) or cash confirmed
            const dateTimeLocked = (Number(booking.amountPaid) || 0) > 0
                || ['ADVANCE_PAID', 'PAID', 'REFUNDED'].includes(booking.paymentStatus)
                || (['COD', 'PHYSICAL'].includes(booking.paymentMode) && ['CONFIRMED', 'IN_PROGRESS', 'COMPLETED'].includes(booking.overallStatus));
            if (dateTimeLocked) {
                const currentDate = booking.eventDate ? new Date(booking.eventDate).toISOString().slice(0, 10) : '';
                const dateChanged = Boolean(eventData.date) && String(eventData.date).slice(0, 10) !== currentDate;
                const timeChanged = Boolean(eventData.time) && String(eventData.time).trim() !== String(booking.eventTime || '').trim();
                if (dateChanged || timeChanged) {
                    return handleResponse(res, 400, 'Booking date and time are locked after payment and cannot be changed.');
                }
            }
            // Once money is paid, keep the original date for refund slabs so moving
            // the date later can't increase the refund.
            const hasPaid = (Number(booking.amountPaid) || 0) > 0 || ['PAID', 'ADVANCE_PAID'].includes(booking.paymentStatus);
            if (hasPaid && !booking.refundBaseEventDate && (eventData.date || eventData.time)) {
                booking.refundBaseEventDate = booking.eventDate;
                booking.refundBaseEventTime = booking.eventTime;
            }
            if (eventData.guestCount) booking.guestCount = parseInt(eventData.guestCount, 10);
            if (eventData.budget) booking.budget = parseInt(eventData.budget, 10);
            if (eventData.date) booking.eventDate = new Date(eventData.date);
            if (eventData.time) booking.eventTime = eventData.time;
            if (eventData.location) booking.location = { address: eventData.location };
        }

        if (paymentMode) booking.paymentMode = paymentMode;
        if (paymentStatus) booking.paymentStatus = paymentStatus;
        if (overallStatus) booking.overallStatus = overallStatus;
        if (req.physicalPaymentRef) booking.physicalPaymentRef = req.physicalPaymentRef;

        const updatedBooking = await booking.save();
        if (req.closeConflictsAfterSave) await closeConflictingUnpaidBookings(updatedBooking);
        // QR payment submitted -> every seller gets a "verify payment" notification.
        if (req.physicalPaymentRef) {
            try {
                const { emitSellerNotification } = await import('../modules/notifications/notification.service.js');
                for (const s of (updatedBooking.services || [])) {
                    if (!s.seller) continue;
                    emitSellerNotification('EVENT_BOOKING_PAYMENT_RECEIVED', {
                        userId: s.seller,
                        bookingId: updatedBooking._id,
                        title: 'QR Payment - Verify',
                        message: `Customer paid booking ${updatedBooking.bookingId || ''} by QR (UTR: ${req.physicalPaymentRef}). Please verify the payment in Reservations.`,
                    });
                }
            } catch (e) { console.error('QR payment notification error:', e); }
        }
        return handleResponse(res, 200, 'Event booking updated successfully', updatedBooking);
    } catch (error) {
        console.error("Update error:", error);
        return handleResponse(res, 500, 'Failed to update booking');
    }
};

export const respondToEventQuotation = async (req, res) => {
    try {
        const customerId = req.user.id || req.user._id;
        const { sellerId, action, note = '' } = req.body;
        if (!sellerId || !['APPROVE', 'REQUEST_REVISION'].includes(action)) return handleResponse(res, 400, 'Seller and valid action are required');
        const booking = await EventBooking.findById(req.params.id);
        if (!booking) return handleResponse(res, 404, 'Booking not found');
        if (String(booking.customer) !== String(customerId)) return handleResponse(res, 403, 'Unauthorized');
        const service = booking.services.find(s => String(s.seller) === String(sellerId));
        if (!service) return handleResponse(res, 404, 'Seller is not assigned to this booking');
        if (action === 'REQUEST_REVISION' && service.status === 'ACCEPTED') return handleResponse(res, 400, 'A revision cannot be requested after the seller accepts the request');
        const canRequestRevision = action === 'REQUEST_REVISION' && service.quotation?.status === 'APPROVED';
        if (service.quotation?.status !== 'PENDING_CUSTOMER' && !canRequestRevision) return handleResponse(res, 400, 'There is no quotation awaiting your response');
        if (action === 'APPROVE') {
            if (!service.quotePermissions?.customerApproval) return handleResponse(res, 403, 'Customer approval is not enabled for this seller');
            service.quotation.status = 'APPROVED';
            service.quotation.approvedAt = new Date();
        } else {
            if (!service.quotePermissions?.revision) return handleResponse(res, 403, 'Quotation revisions are not enabled for this seller');
            service.quotation.status = 'REVISION_REQUESTED';
            service.quotation.revisionNote = String(note).trim();
            service.quotation.revisionRequestedAt = new Date();
        }
        await booking.save();
        return handleResponse(res, 200, action === 'APPROVE' ? 'Quotation approved' : 'Revision requested', booking);
    } catch (error) {
        console.error('Quotation response error:', error);
        return handleResponse(res, 500, 'Failed to respond to quotation');
    }
};

// Cancel/Delete event booking
export const deleteEventBooking = async (req, res) => {
    try {
        const booking = await EventBooking.findById(req.params.id);

        if (!booking) return handleResponse(res, 404, 'Booking not found');
        if (booking.customer.toString() !== req.user.id && booking.customer.toString() !== req.user._id) {
            return handleResponse(res, 403, 'Unauthorized');
        }
        // Never cancel/refund twice.
        if (booking.overallStatus === 'CANCELLED') {
            return handleResponse(res, 400, 'Booking is already cancelled');
        }

        // Work out the refund from the refund slabs saved with the booking.
        const refund = computeEventCancellationRefund(booking);
        // Only Razorpay-verified money is auto-credited. Unverified (older) payments
        // go to review so no money is given for a payment that never happened.
        const autoCredit = refund.refundAmount > 0 && refund.isVerified;
        booking.overallStatus = 'CANCELLED';
        booking.cancellationRefund = {
            cancelledAt: new Date(),
            hoursBeforeEvent: refund.hoursBeforeEvent,
            paidAmount: refund.paidAmount,
            refundAmount: refund.refundAmount,
            refundStatus: autoCredit ? 'CREDITED_TO_WALLET' : (refund.refundAmount > 0 ? 'PENDING_REVIEW' : 'NONE'),
            lines: refund.lines,
        };
        if (autoCredit) booking.paymentStatus = 'REFUNDED';

        // COD part of the refund: the seller holds that cash, so it is recovered
        // from the seller (like real apps): first from seller earnings, and any
        // shortfall becomes a seller due (cashInHand) settled later by admin.
        const amountPaid = Number(booking.amountPaid) || 0;
        const codShare = autoCredit && amountPaid > 0
            ? Math.round(refund.refundAmount * Math.min(1, (Number(booking.codAmountCollected) || 0) / amountPaid) * 100) / 100
            : 0;
        const sellerId = booking.services?.[0]?.seller;

        // Refund method chosen by the customer. ACCOUNT (back to the original online
        // payment) is allowed only when admin enabled it for this seller; otherwise WALLET.
        let refundMethod = String(req.body?.refundMethod || req.query?.refundMethod || 'WALLET').toUpperCase() === 'ACCOUNT' ? 'ACCOUNT' : 'WALLET';
        if (refundMethod === 'ACCOUNT') {
            const sellerDoc = autoCredit && sellerId ? await Seller.findById(sellerId).select('accountRefundEnabled').lean() : null;
            if (!sellerDoc?.accountRefundEnabled) refundMethod = 'WALLET';
        }
        // Online (Razorpay) part can go back to the account; the COD cash part can't.
        const onlineShare = Math.round((refund.refundAmount - codShare) * 100) / 100;
        let walletAmount = autoCredit ? refund.refundAmount : 0;
        let accountRefunded = 0;
        const razorpayRefunds = [];

        if (autoCredit && refundMethod === 'ACCOUNT' && onlineShare > 0) {
            // Save the cancellation first so a second cancel can't refund again.
            booking.cancellationRefund.refundStatus = 'PROCESSING';
            booking.cancellationRefund.refundMethod = 'ACCOUNT';
            await booking.save();

            const razorpay = new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
            let remaining = onlineShare;
            const payments = [...(booking.razorpayPayments || [])].reverse(); // newest first
            for (const p of payments) {
                if (remaining <= 0) break;
                const amount = Math.round(Math.min(remaining, Number(p.amount) || 0) * 100) / 100;
                if (amount <= 0) continue;
                try {
                    const rzpRefund = await razorpay.payments.refund(p.paymentId, {
                        amount: Math.round(amount * 100),
                        speed: 'normal',
                        notes: { bookingId: String(booking.bookingId || booking._id) },
                    });
                    razorpayRefunds.push({ paymentId: p.paymentId, refundId: rzpRefund?.id || '', amount, status: rzpRefund?.status || 'created' });
                    accountRefunded = Math.round((accountRefunded + amount) * 100) / 100;
                    remaining = Math.round((remaining - amount) * 100) / 100;
                } catch (rzpError) {
                    // If Razorpay fails, that part goes to the wallet so the customer is never stuck.
                    console.error('Razorpay refund failed:', rzpError?.error?.description || rzpError?.message);
                    break;
                }
            }
            walletAmount = Math.round((refund.refundAmount - accountRefunded) * 100) / 100;
        }

        if (autoCredit) {
            booking.cancellationRefund.refundMethod = refundMethod;
            booking.cancellationRefund.accountRefundAmount = accountRefunded;
            booking.cancellationRefund.walletRefundAmount = walletAmount;
            booking.cancellationRefund.razorpayRefunds = razorpayRefunds;
            booking.cancellationRefund.refundStatus = accountRefunded > 0
                ? (walletAmount > 0 ? 'ACCOUNT_AND_WALLET' : 'REFUNDED_TO_ACCOUNT')
                : 'CREDITED_TO_WALLET';
            // Record the Razorpay refund right away so it is never lost.
            if (accountRefunded > 0) await booking.save();
        }

        if (autoCredit) {
            // Customer credit + seller recovery + booking update commit together.
            const session = await mongoose.startSession();
            try {
                await session.withTransaction(async () => {
                    // Wallet gets the full refund (WALLET) or only what didn't go to the account.
                    if (walletAmount > 0) {
                        await creditWallet({
                            ownerType: OWNER_TYPE.CUSTOMER,
                            ownerId: booking.customer,
                            amount: walletAmount,
                            bucket: 'available',
                            session,
                            ledgerType: LEDGER_TRANSACTION_TYPE.REFUND,
                            ledgerReference: booking.bookingId,
                            ledgerDescription: `Refund for cancelled event booking ${booking.bookingId}`,
                            idempotencyKey: `event-cancel-refund-${booking._id}`,
                        });
                    }
                    if (codShare > 0 && sellerId) {
                        const sellerWallet = await getOrCreateWallet(OWNER_TYPE.SELLER, sellerId, { session });
                        const fromEarnings = Math.round(Math.min(codShare, Math.max(0, Number(sellerWallet.availableBalance) || 0)) * 100) / 100;
                        const due = Math.round((codShare - fromEarnings) * 100) / 100;
                        if (fromEarnings > 0) {
                            await debitWallet({
                                ownerType: OWNER_TYPE.SELLER,
                                ownerId: sellerId,
                                amount: fromEarnings,
                                bucket: 'available',
                                session,
                                ledgerType: LEDGER_TRANSACTION_TYPE.REFUND,
                                ledgerReference: booking.bookingId,
                                ledgerDescription: `COD refund recovered for cancelled booking ${booking.bookingId}`,
                                idempotencyKey: `event-cancel-cod-recover-${booking._id}`,
                            });
                        }
                        if (due > 0) {
                            await updateCashInHand({
                                ownerType: OWNER_TYPE.SELLER,
                                ownerId: sellerId,
                                deltaAmount: due,
                                session,
                                ledgerType: LEDGER_TRANSACTION_TYPE.ADJUSTMENT,
                                ledgerReference: booking.bookingId,
                                ledgerDescription: `COD refund due from seller for cancelled booking ${booking.bookingId}`,
                                idempotencyKey: `event-cancel-cod-due-${booking._id}`,
                            });
                        }
                        booking.cancellationRefund.codRefundFromSellerEarnings = fromEarnings;
                        booking.cancellationRefund.codRefundSellerDue = due;
                    }
                    await booking.save({ session });
                });
            } finally {
                await session.endSession();
            }
        } else {
            await booking.save();
        }

        return handleResponse(res, 200, 'Event booking cancelled successfully', { cancellationRefund: booking.cancellationRefund });
    } catch (error) {
        console.error('Cancel event booking error:', error);
        return handleResponse(res, 500, 'Failed to cancel booking');
    }
};

// Process payment after approval
export const processPaymentForBooking = async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body;
        const booking = await EventBooking.findById(req.params.id);

        if (!booking) return handleResponse(res, 404, 'Booking not found');

        // Ensure user owns booking
        if (booking.customer.toString() !== req.user.id && booking.customer.toString() !== req.user._id) {
            return handleResponse(res, 403, 'Unauthorized');
        }

        // COMPLETED booking: only the remaining balance (after advance) can be paid.
        // Mix Payment: a COMPLETED COD booking (nothing paid yet) can also take an online part.
        const isRemainingAfterCompletion = booking.overallStatus === 'COMPLETED'
            && (Number(booking.amountPaid) > 0 || Number(booking.balanceRequest?.amount) > 0 || await isMixCodAfterCompletion(booking));
        if (booking.overallStatus === 'CANCELLED' || (booking.overallStatus === 'COMPLETED' && !isRemainingAfterCompletion)) {
            return handleResponse(res, 400, 'Booking can no longer be paid');
        }
        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
            return handleResponse(res, 400, 'Payment details are required');
        }

        // Same payment sent twice (retry / double click) -> already counted.
        if ((booking.razorpayPayments || []).some(p => p.paymentId === razorpay_payment_id)) {
            return handleResponse(res, 200, 'Payment already recorded', booking);
        }

        // 1. Signature check (same method as ticket booking verification).
        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        if (!keySecret) return handleResponse(res, 500, 'Payment gateway is not configured');
        const expectedSignature = crypto
            .createHmac('sha256', keySecret)
            .update(`${razorpay_order_id}|${razorpay_payment_id}`)
            .digest('hex');
        if (expectedSignature !== razorpay_signature) {
            return handleResponse(res, 400, 'Payment verification failed');
        }

        // 2. Confirm with Razorpay that this payment is real, belongs to this
        //    order, and the order was created for this booking.
        const razorpay = new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: keySecret });
        const [rzpPayment, rzpOrder] = await Promise.all([
            razorpay.payments.fetch(razorpay_payment_id),
            razorpay.orders.fetch(razorpay_order_id),
        ]);
        const receiptPrefix = `e_${String(booking._id).slice(-6)}_`;
        if (rzpPayment?.order_id !== razorpay_order_id
            || !['captured', 'authorized'].includes(rzpPayment?.status)
            || !String(rzpOrder?.receipt || '').startsWith(receiptPrefix)) {
            return handleResponse(res, 400, 'Payment does not match this booking');
        }

        const wasLockedBeforePayment = isEventBookingCalendarLocked(booking);
        // 3. First payment only: the slot must still be free (another customer may
        //    have paid first). If not, give this money back right away.
        // (Not for a COMPLETED booking: the event is already done.)
        // (Nor for an amount the seller requested: the booking is already accepted by the seller.)
        const unavailable = booking.overallStatus === 'COMPLETED' || Number(booking.balanceRequest?.amount) > 0 ? null : await checkEventBookingStillAvailable(booking);
        if (unavailable) {
            try {
                await razorpay.payments.refund(razorpay_payment_id, { amount: Math.round(Number(rzpPayment.amount || 0)) });
            } catch (refundError) {
                console.error('Event slot taken - refund failed:', refundError?.message || refundError);
            }
            return handleResponse(res, 409, `${unavailable} Your payment will be refunded.`);
        }

        // 4. Record the verified money and set status from what was really paid.
        const amount = Math.round(Number(rzpPayment.amount || 0)) / 100;
        booking.razorpayPayments = [...(booking.razorpayPayments || []), {
            paymentId: razorpay_payment_id,
            orderId: razorpay_order_id,
            amount,
            paidAt: new Date(),
        }];
        booking.amountPaid = Math.round(((Number(booking.amountPaid) || 0) + amount) * 100) / 100;
        booking.paymentHoldUntil = undefined;
        // Mix payment of the seller's request: online part paid now, the cash part (requestMixCash) stays for the seller to save.
        const mixCash = Math.round((Number(req.body?.requestMixCash) || 0) * 100) / 100;
        const mixDue = Math.round(((Number(booking.totalAmount) || 0) - booking.amountPaid) * 100) / 100;
        let keepRequest = null;
        if (mixCash > 0 && Number(booking.balanceRequest?.amount) > 0 && booking.bookingSource !== 'OFFLINE' && mixDue > 0) {
            const mixSellers = await Seller.find({ _id: { $in: (booking.services || []).map(s => s.seller).filter(Boolean) } }).select('mixPaymentEnabled').lean();
            if (mixSellers.length > 0 && mixSellers.every(s => s.mixPaymentEnabled === true)) {
                const cashAmount = Math.min(mixCash, mixDue);
                keepRequest = { amount: cashAmount, requestedAt: booking.balanceRequest.requestedAt, mode: 'COD', cashAmount };
            }
        }
        booking.balanceRequest = keepRequest || undefined; // seller's payment request (if any) is done
        booking.paymentMode = 'ONLINE';
        const total = Number(booking.totalAmount) || 0;
        booking.paymentStatus = booking.amountPaid >= total - 0.5 ? 'PAID' : 'ADVANCE_PAID';
        if (booking.overallStatus === 'PAYMENT_PENDING') booking.overallStatus = 'CONFIRMED';
        // Lock the refund base date at the first payment.
        if (!booking.refundBaseEventDate) {
            booking.refundBaseEventDate = booking.eventDate;
            booking.refundBaseEventTime = booking.eventTime;
        }

        const updatedBooking = await booking.save();
        if (!wasLockedBeforePayment) await closeConflictingUnpaidBookings(updatedBooking);

        // Payment done -> notification only (no ringtone): seller(s) + customer.
        try {
            const amountText = `₹${Number(amount).toLocaleString('en-IN')}`;
            const isFull = booking.paymentStatus === 'PAID';
            const sellerIds = [...new Set((booking.services || []).map(s => String(s.seller || '')).filter(Boolean))];
            sellerIds.forEach(sellerId => {
                emitSellerNotification('EVENT_BOOKING_PAYMENT_RECEIVED', {
                    userId: sellerId,
                    bookingId: booking._id,
                    message: `${isFull ? 'Full' : 'Advance'} payment of ${amountText} received online for booking ${booking.bookingId}.`
                });
            });
            emitCustomerNotification('EVENT_BOOKING_PAYMENT_CONFIRMED', {
                userId: booking.customer,
                bookingId: booking._id,
                message: `Your ${isFull ? '' : 'advance '}payment of ${amountText} for booking ${booking.bookingId} was successful.`
            });
        } catch (notifyError) {
            console.error('Payment notification error:', notifyError);
        }

        return handleResponse(res, 200, 'Payment processed and booking confirmed', updatedBooking);
    } catch (error) {
        console.error("Payment process error:", error);
        return handleResponse(res, 500, 'Failed to process payment');
    }
};

// Mark event as completed and create payout
export const completeEventBooking = async (req, res) => {
    try {
        const booking = await EventBooking.findById(req.params.id);
        if (!booking) return handleResponse(res, 404, 'Booking not found');

        // Only seller or admin can complete
        const isOwnerSeller = booking.services.some(s => s.seller && s.seller.toString() === (req.user.sellerId || req.user.id || req.user._id));
        if (!isOwnerSeller && req.user.role !== 'admin') {
            return handleResponse(res, 403, 'Unauthorized');
        }

        if (booking.overallStatus !== 'CONFIRMED') {
            return handleResponse(res, 400, 'Booking must be CONFIRMED before it can be marked COMPLETED');
        }
        // Only after the booked slot's start date & time.
        const eventStart = getSlotStartIST(booking);
        if (eventStart && Date.now() < eventStart.getTime()) {
            return handleResponse(res, 400, `You can mark this booking as completed only after the event starts (${formatIST(eventStart)}).`);
        }

        booking.overallStatus = 'COMPLETED';
        if (!booking.completedAt) {
            booking.completedAt = new Date();
        }
        await booking.save();

        // Fetch GASP Pricing Engine setting for default commission
        const globalSettings = await Setting.findOne({});
        const globalEventFee = globalSettings?.pricingControl?.commissionPercentage ?? 5;

        // Generate Payouts for each accepted seller service
        for (const service of booking.services) {
            if (service.status === 'ACCEPTED' || service.status === 'CONFIRMED') {
                const seller = await Seller.findById(service.seller);
                const commissionRate = seller?.commissionRate || globalEventFee;

                // Simplified payout logic: Assuming the total amount is evenly split for now if multi-seller
                // In production, amount per service should be used.
                const validServicesCount = booking.services.filter(s => s.status === 'ACCEPTED' || s.status === 'CONFIRMED').length;
                const serviceAmount = booking.totalAmount / validServicesCount;

                const commissionDeducted = (serviceAmount * commissionRate) / 100;
                const netPayoutAmount = serviceAmount - commissionDeducted;

                // Check if payout already exists
                const existingPayout = await EventPayout.findOne({ bookingId: booking._id, sellerId: service.seller });
                if (!existingPayout) {
                    await EventPayout.create({
                        sellerId: service.seller,
                        bookingId: booking._id,
                        totalAmount: serviceAmount,
                        commissionRate: commissionRate,
                        commissionDeducted: commissionDeducted,
                        netPayoutAmount: netPayoutAmount,
                        paymentMode: booking.paymentMode,
                        status: 'PENDING'
                    });
                }
            }
        }

        return handleResponse(res, 200, 'Event completed and payout generated');
    } catch (error) {
        console.error("Complete event error:", error);
        return handleResponse(res, 500, 'Failed to complete event');
    }
};

// Get alternative sellers for a rejected service
export const getAlternativeSellers = async (req, res) => {
    try {
        const booking = await EventBooking.findById(req.params.id);
        if (!booking) return handleResponse(res, 404, 'Booking not found');

        const { categoryId } = req.params;

        // Find sellers in the same category
        const alternatives = await Seller.find({
            isActive: true,
            isVerified: true,
            isEventSeller: true,
            serviceCategories: categoryId
        }).sort({ reliabilityScore: -1 }).limit(10); // Sort by reliability

        return handleResponse(res, 200, 'Alternative sellers fetched', alternatives);
    } catch (error) {
        console.error("Alternative sellers error:", error);
        return handleResponse(res, 500, 'Failed to fetch alternative sellers');
    }
};

// Reassign a rejected service to a new seller
export const reassignSeller = async (req, res) => {
    try {
        const booking = await EventBooking.findById(req.params.id);
        if (!booking) return handleResponse(res, 404, 'Booking not found');

        const { categoryId, newSellerId } = req.body;
        if (!categoryId || !newSellerId) {
            return handleResponse(res, 400, 'Category ID and New Seller ID required');
        }

        // Ensure user owns booking
        if (booking.customer.toString() !== req.user.id && booking.customer.toString() !== req.user._id) {
            return handleResponse(res, 403, 'Unauthorized');
        }

        let updated = false;
        booking.services.forEach(s => {
            if (s.category && s.category.toString() === categoryId && s.status === 'REJECTED') {
                s.seller = newSellerId;
                s.status = 'PENDING_APPROVAL';
                updated = true;
            }
        });

        if (!updated) {
            return handleResponse(res, 400, 'No rejected service found for the given category');
        }

        booking.overallStatus = 'PENDING'; // Reset overall status
        await booking.save();

        // Notify new seller
        emitSellerNotification('NEW_EVENT_BOOKING_REQUEST', {
            userId: newSellerId,
            bookingId: booking._id,
            message: 'New booking received'
        });

        return handleResponse(res, 200, 'Seller reassigned successfully', booking);
    } catch (error) {
        console.error("Reassign seller error:", error);
        return handleResponse(res, 500, 'Failed to reassign seller');
    }
};

export const getSellerBookedSlots = async (req, res) => {
    try {
        const { sellerId } = req.params;
        const { date, uniqueCode, editBookingId } = req.query;

        if (!sellerId || !date) {
            return handleResponse(res, 400, "Seller ID and date are required");
        }

        const targetDate = new Date(date);
        const startOfDay = new Date(targetDate);
        startOfDay.setHours(0, 0, 0, 0);
        const endOfDay = new Date(targetDate);
        endOfDay.setHours(23, 59, 59, 999);

        // Find confirmed/pending bookings for this seller on targetDate
        const [bookings, sellerConfig] = await Promise.all([EventBooking.find({
            "services.seller": sellerId,
            eventDate: { $gte: startOfDay, $lte: endOfDay },
            overallStatus: { $nin: ['CANCELLED', 'REJECTED'] }
        }).select('eventTime multipleEvents selectedProducts selectedShop amountPaid paymentStatus paymentMode overallStatus bookingSource'), Seller.findById(sellerId).select('shopsAtLocation').lean()]);
        // Only paid bookings hold a slot (unpaid requests don't lock the calendar).
        // Offline booking being edited by the seller (or online booking edited from Orders): its own slot is not shown as booked.
        const paidBookings = bookings.filter(b => isEventBookingCalendarLocked(b)
            && !(editBookingId && String(b._id) === String(editBookingId)));

        const sellerShops = Array.isArray(sellerConfig?.shopsAtLocation) ? sellerConfig.shopsAtLocation : [];
        const resolveBookingShop = (booking) => {
            if (booking.selectedShop?.uniqueCode || booking.selectedShop?.shopNo) return booking.selectedShop;
            return (booking.selectedProducts || []).map(line => {
                const code = String(line.uniqueCode || line.selectedVariant?.uniqueCode || '').trim().toUpperCase();
                const shopNo = String(line.shopNo || line.selectedVariant?.shopNo || '').trim();
                return sellerShops.find(shop =>
                    (code && String(shop.uniqueCode || '').trim().toUpperCase() === code) ||
                    (shopNo && String(shop.shopNo || '').trim() === shopNo)
                );
            }).find(Boolean) || null;
        };

        const bookedSlots = new Set();
        const shopUsageBySlot = {};
        // Keep per-variant usage as well.  The customer UI uses this data to
        // disable only the selected product variant, not the whole time slot.
        const variantUsageBySlot = {};
        const productVariantUsageBySlot = {};
        const productVariantUsageByDate = {};
        const addVariantUsage = (productId, code, slot, quantity) => {
            const normalizedCode = String(code || '').trim().toUpperCase();
            const normalizedSlot = String(slot || '').trim();
            const normalizedProductId = String(productId || '').trim();
            if (!normalizedProductId || !normalizedCode || !normalizedSlot) return;
            if (!variantUsageBySlot[normalizedCode]) variantUsageBySlot[normalizedCode] = {};
            variantUsageBySlot[normalizedCode][normalizedSlot] =
                (variantUsageBySlot[normalizedCode][normalizedSlot] || 0) + (Number(quantity) || 1);
            if (!productVariantUsageBySlot[normalizedProductId]) productVariantUsageBySlot[normalizedProductId] = {};
            if (!productVariantUsageBySlot[normalizedProductId][normalizedCode]) {
                productVariantUsageBySlot[normalizedProductId][normalizedCode] = {};
            }
            productVariantUsageBySlot[normalizedProductId][normalizedCode][normalizedSlot] =
                (productVariantUsageBySlot[normalizedProductId][normalizedCode][normalizedSlot] || 0) + (Number(quantity) || 1);
        };

        // Product date usage is keyed by UNIQUE CODE (not productId), so every
        // product/variant sharing a product-capacity code shares its capacity.
        const addProductDateUsage = (code, quantity) => {
            const normalizedCode = String(code || '').trim().toUpperCase();
            if (!normalizedCode) return;
            productVariantUsageByDate[normalizedCode] =
                (productVariantUsageByDate[normalizedCode] || 0) + (Number(quantity) || 1);
        };

        const addShopUsage = (shop, slot) => {
            const code = String(shop?.uniqueCode || '').trim().toUpperCase();
            const shopNo = String(shop?.shopNo || '').trim();
            const key = code || (shopNo ? `SHOP_NO:${shopNo}` : '');
            const normalizedSlot = String(slot || '').trim();
            if (!key || !normalizedSlot) return;
            if (!shopUsageBySlot[key]) shopUsageBySlot[key] = {};
            shopUsageBySlot[key][normalizedSlot] = (shopUsageBySlot[key][normalizedSlot] || 0) + 1;
        };

        paidBookings.forEach(b => {
            const bookingSlots = [
                b.eventTime,
                ...(Array.isArray(b.multipleEvents)
                    ? b.multipleEvents
                        .filter(me => String(me.date || date).trim() === String(date).trim())
                        .map(me => me.time)
                    : [])
            ].filter(Boolean);

            const bookingVariants = (b.selectedProducts || [])
                .map(product => ({
                    productId: product.productId,
                    code: product.uniqueCode || product.selectedVariant?.uniqueCode,
                    quantity: product.quantity
                }))
                .filter(product => product.code);

            // Product date usage counts only product-capacity variants; shop-capacity
            // variants are tracked separately in shopUsageBySlot.
            bookingVariants
                .filter(product => !sellerShops.some(shop =>
                    String(shop.uniqueCode || '').trim().toUpperCase() === String(product.code).trim().toUpperCase()
                    && String(shop.capacityType || 'SHOP CAPECITY').trim().toUpperCase().includes('SHOP')))
                .forEach(product => addProductDateUsage(product.code, product.quantity));

            bookingSlots.forEach(slot => {
                bookedSlots.add(slot);
                // Booking ke saare hall (selectedShop + har hall-variant) us slot par booked dikhao.
                const bookingShops = [resolveBookingShop(b), ...(b.selectedProducts || []).map(line => {
                    const code = String(line.uniqueCode || line.selectedVariant?.uniqueCode || '').trim().toUpperCase();
                    const shopNo = String(line.shopNo || line.selectedVariant?.shopNo || '').trim();
                    return sellerShops.find(shop =>
                        String(shop.capacityType || 'SHOP CAPECITY').trim().toUpperCase().includes('SHOP') && (
                            (code && String(shop.uniqueCode || '').trim().toUpperCase() === code) ||
                            (!code && shopNo && String(shop.shopNo || '').trim() === shopNo))
                    );
                })].filter(Boolean);
                const addedShopKeys = new Set();
                bookingShops.forEach(shop => {
                    const key = String(shop.uniqueCode || '').trim().toUpperCase() || `SHOP_NO:${String(shop.shopNo || '').trim()}`;
                    if (addedShopKeys.has(key)) return;
                    addedShopKeys.add(key);
                    addShopUsage(shop, slot);
                });
                bookingVariants.forEach(product => addVariantUsage(product.productId, product.code, slot, product.quantity));
            });
        });

        // Also check SellerVenueAvailability if any venue belongs to seller
        const venueAvailability = await (await import('../models/event/SellerVenueAvailability.js')).default.findOne({
            sellerId,
            date: { $gte: startOfDay, $lte: endOfDay }
        }).select('bookedSlots');

        if (venueAvailability && Array.isArray(venueAvailability.bookedSlots)) {
            venueAvailability.bookedSlots.forEach(s => bookedSlots.add(s));
        }

        // Slots held by PAID Customization requests show as booked too.
        const paidCustomizations = await CustomizationRequest.find({
            seller: sellerId,
            eventDate: { $gte: startOfDay, $lte: endOfDay },
            status: { $in: ['CONFIRMED', 'COMPLETED'] },
        }).select('eventTime amountPaid paymentStatus').lean();
        paidCustomizations
            .filter(c => (Number(c.amountPaid) || 0) > 0 || ['ADVANCE_PAID', 'PAID'].includes(c.paymentStatus))
            .forEach(c => { if (String(c.eventTime || '').trim()) bookedSlots.add(String(c.eventTime).trim()); });

        const normalizedRequestedCode = String(uniqueCode || '').trim().toUpperCase();
        const requestedCodeUsage = variantUsageBySlot[normalizedRequestedCode] || {};

        return handleResponse(res, 200, "Booked slots fetched successfully", {
            // Kept for backward compatibility with existing consumers.
            bookedSlots: uniqueCode ? Object.keys(requestedCodeUsage) : Array.from(bookedSlots),
            variantUsageBySlot,
            productVariantUsageBySlot,
            productVariantUsageByDate,
            shopUsageBySlot
        });
    } catch (error) {
        return handleResponse(res, 500, error.message);
    }
};

// Submit Rating & Review for Event Booking (Customer reviewing Seller)
export const submitEventBookingReview = async (req, res) => {
    try {
        const { id } = req.params;
        const { rating, review } = req.body;
        const customerId = req.user.id || req.user._id;

        const numRating = Number(rating);
        if (!numRating || numRating < 1 || numRating > 5) {
            return handleResponse(res, 400, "Rating must be between 1 and 5 stars");
        }

        const booking = await EventBooking.findById(id);
        if (!booking) {
            return handleResponse(res, 404, "Booking not found");
        }

        // Verify ownership
        if (booking.customer?.toString() !== customerId?.toString()) {
            return handleResponse(res, 403, "Unauthorized to review this booking");
        }

        if (booking.overallStatus !== 'COMPLETED') {
            return handleResponse(res, 400, "Reviews can only be submitted for COMPLETED events");
        }

        booking.sellerRating = numRating;
        booking.sellerReview = String(review || '').trim();
        booking.sellerReviewedAt = new Date();

        // Also update service ratings
        if (Array.isArray(booking.services) && booking.services.length > 0) {
            booking.services.forEach(service => {
                service.rating = numRating;
                if (review) service.review = String(review).trim();
            });
        }

        await booking.save();

        // Dynamically update seller rating in DB
        try {
            const Seller = await import('../models/seller.js').then(m => m.default);
            for (const s of booking.services) {
                if (s.seller) {
                    const sellerDoc = await Seller.findById(s.seller);
                    if (sellerDoc) {
                        const currentTotalRatings = Number(sellerDoc.totalRatings || sellerDoc.reviewsCount || 0);
                        const currentAvg = Number(sellerDoc.rating || 0);
                        const newTotal = currentTotalRatings + 1;
                        const newAvg = Number(((currentAvg * currentTotalRatings + numRating) / newTotal).toFixed(1));

                        sellerDoc.rating = newAvg;
                        sellerDoc.totalRatings = newTotal;
                        sellerDoc.reviewsCount = newTotal;
                        await sellerDoc.save();

                        // Emit real-time notification to the seller
                        const { emitSellerNotification } = await import('../modules/notifications/notification.service.js');
                        const { NOTIFICATION_EVENTS } = await import('../modules/notifications/notification.constants.js');
                        emitSellerNotification(NOTIFICATION_EVENTS.EVENT_REVIEW_REMINDER, {
                            userId: s.seller,
                            bookingId: booking._id,
                            title: "New Customer Review Received!",
                            message: `Customer rated your service with ${numRating}⭐: "${String(review || 'Great service!').slice(0, 80)}"`,
                            data: {
                              rating: numRating,
                              bookingId: booking._id
                            }
                        });
                    }
                }
            }
        } catch (sellerErr) {
            console.error("Error updating seller rating:", sellerErr);
        }

        return handleResponse(res, 200, "Review submitted successfully", {
            sellerRating: booking.sellerRating,
            sellerReview: booking.sellerReview,
            sellerReviewedAt: booking.sellerReviewedAt
        });
    } catch (error) {
        return handleResponse(res, 500, error.message);
    }
};

// Get Event Booking Review
export const getEventBookingReview = async (req, res) => {
    try {
        const { id } = req.params;
        const booking = await EventBooking.findById(id).select('bookingId sellerRating sellerReview sellerReviewedAt services overallStatus');
        if (!booking) {
            return handleResponse(res, 404, "Booking not found");
        }
        return handleResponse(res, 200, "Review details fetched successfully", booking);
    } catch (error) {
        return handleResponse(res, 500, error.message);
    }
};

// ─────────────────────────────────────────────────────────────────────────────
// Seller panel "Offline Booking" (walk-in customer). Online booking never calls these.
// The bill is worked out again here (same formula as the offline checkout screen) and
// the booking is saved as CONFIRMED with bookingSource OFFLINE, so it then follows the
// same flow as an online booking (Dashboard, Event Requests, COD Paid, Complete, Sales Report).
// ─────────────────────────────────────────────────────────────────────────────
const offRound2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const offPositive = (v) => { const n = parseFloat(v); return Number.isFinite(n) && n > 0 ? n : 0; };

// POST /seller/offline-bookings/razorpay/create { amount }
export const createOfflineRazorpayOrder = async (req, res) => {
    try {
        const sellerId = req.user.id || req.user._id;
        const seller = await Seller.findById(sellerId).select('acceptsRazorpay razorpayOfflineEnabled').lean();
        if (!seller) return handleResponse(res, 404, 'Seller not found');
        // Same admin toggle as online booking (Payment Options > Razorpay).
        if ((seller.razorpayOfflineEnabled ?? seller.acceptsRazorpay) === false) return handleResponse(res, 400, 'Online payment (Razorpay) is not enabled for this seller.');
        const amount = offRound2(req.body?.amount);
        if (!(amount > 0)) return handleResponse(res, 400, 'Amount must be more than 0');
        const razorpay = new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
        const order = await razorpay.orders.create({
            amount: Math.round(amount * 100),
            currency: 'INR',
            receipt: `off_${String(sellerId).slice(-6)}_${Date.now()}`,
            notes: { offlineSellerId: String(sellerId) },
        });
        return handleResponse(res, 200, 'Razorpay order created', order);
    } catch (error) {
        console.error('Offline Razorpay order error:', error);
        return handleResponse(res, 500, error?.error?.description || error.message);
    }
};

// Offline booking payment link (Razorpay Payment Links): a new link for every payment, for the exact amount.
const getOfflineRazorpay = () => new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
// Link state from Razorpay (only this seller's own link); paymentId only when it is fully paid.
const getOfflinePaymentLink = async (linkId, sellerId) => {
    if (!/^plink_[A-Za-z0-9]+$/.test(String(linkId || ''))) return null;
    const link = await getOfflineRazorpay().paymentLink.fetch(String(linkId));
    if (String(link?.notes?.offlineSellerId || '') !== String(sellerId)) return null;
    const payment = link.status === 'paid' ? [].concat(link.payments || []).find(p => p?.payment_id && p.status === 'captured') : null;
    return { id: link.id, url: link.short_url, amount: offRound2(Number(link.amount) / 100), status: link.status, paymentId: payment?.payment_id || '' };
};

// Booking data without the Razorpay part (that is known only after the payment).
const getOfflineBookingBody = (body) => JSON.stringify({ ...body, payment: { ...(body?.payment || {}), razorpay: null } });

// POST /seller/offline-bookings/razorpay/link { amount, name, mobile, booking }
export const createOfflinePaymentLink = async (req, res) => {
    try {
        const sellerId = req.user.id || req.user._id;
        const seller = await Seller.findById(sellerId).select('shopName name acceptsRazorpay razorpayOfflineEnabled').lean();
        if (!seller) return handleResponse(res, 404, 'Seller not found');
        if ((seller.razorpayOfflineEnabled ?? seller.acceptsRazorpay) === false) return handleResponse(res, 400, 'Online payment (Razorpay) is not enabled for this seller.');
        const amount = offRound2(req.body?.amount);
        if (!(amount >= 1)) return handleResponse(res, 400, 'Amount must be at least ₹1');
        const name = String(req.body?.name || '').trim().slice(0, 50);
        const mobile = String(req.body?.mobile || '').replace(/\D/g, '').slice(-10);
        const link = await getOfflineRazorpay().paymentLink.create({
            amount: Math.round(amount * 100),
            currency: 'INR',
            accept_partial: false,
            description: `Booking payment - ${seller.shopName || seller.name || 'Jalpaino'}`.slice(0, 200),
            customer: { ...(name ? { name } : {}), ...(mobile.length === 10 ? { contact: `+91${mobile}` } : {}) },
            notify: { sms: mobile.length === 10, email: false }, // Razorpay sends the link to the customer by SMS
            reminder_enable: false,
            notes: { offlineSellerId: String(sellerId) },
        });
        // The bill is kept with the link: the webhook saves the booking from it.
        if (req.body?.booking && typeof req.body.booking === 'object') {
            try {
                await OfflinePaymentLink.create({ linkId: link.id, seller: sellerId, amount, bookingBody: getOfflineBookingBody(req.body.booking) });
            } catch (error) {
                await getOfflineRazorpay().paymentLink.cancel(link.id).catch(() => {});
                throw error;
            }
        }
        return handleResponse(res, 200, 'Payment link created', { id: link.id, url: link.short_url, amount, status: link.status, paymentId: '' });
    } catch (error) {
        console.error('Offline payment link error:', error?.error || error?.message);
        return handleResponse(res, 500, error?.error?.description || error.message || 'Could not create the payment link');
    }
};

// GET /seller/offline-bookings/razorpay/link/:linkId
export const getOfflinePaymentLinkStatus = async (req, res) => {
    try {
        const link = await getOfflinePaymentLink(req.params.linkId, req.user.id || req.user._id);
        if (!link) return handleResponse(res, 404, 'Payment link not found');
        const saved = link.paymentId ? await OfflinePaymentLink.findOne({ linkId: link.id }).select('bookingId').lean() : null;
        return handleResponse(res, 200, 'Payment link', { ...link, bookingId: saved?.bookingId || '' });
    } catch (error) {
        return handleResponse(res, 500, error?.error?.description || error.message || 'Could not check the payment link');
    }
};

// POST /seller/offline-bookings/razorpay/link/:linkId/cancel
export const cancelOfflinePaymentLink = async (req, res) => {
    try {
        const sellerId = req.user.id || req.user._id;
        const link = await getOfflinePaymentLink(req.params.linkId, sellerId);
        if (!link) return handleResponse(res, 404, 'Payment link not found');
        if (link.status === 'created') await getOfflineRazorpay().paymentLink.cancel(link.id);
        // Paid just before the cancel -> the payment is returned, not lost.
        return handleResponse(res, 200, 'Payment link', link.status === 'created' ? { ...link, status: 'cancelled' } : link);
    } catch (error) {
        return handleResponse(res, 500, error?.error?.description || error.message || 'Could not cancel the payment link');
    }
};

// A cancelled / completed offline booking can't be edited or cancelled again.
const getOfflineBookingLockReason = (booking) => {
    if (booking.overallStatus === 'CANCELLED') return 'This booking is already cancelled.';
    if (booking.overallStatus === 'COMPLETED') return 'This booking is already completed.';
    return '';
};

// Offline booking: how much of the money with the seller (codAmountCollected) is Physical Payment; the rest is Cash.
// The customer's verified QR payment (UTR) after the bill is Physical Payment too.
export const getOfflineUpiPart = (booking) => {
    const withSeller = Math.min(offRound2(booking.amountPaid), offRound2(booking.codAmountCollected));
    return booking.paymentMode === 'PHYSICAL' && booking.physicalPaymentRef
        ? offRound2(Math.max(0, withSeller - offRound2(booking.offlineBill?.cash)))
        : Math.min(withSeller, offRound2(booking.offlineBill?.upi));
};

// Date & time of the last amount received (DB): Cash / Physical Payment in offlineBill.lastPaidAt, Razorpay in razorpayPayments.paidAt.
// Older bookings saved before this: the booking date.
export const getOfflineLastPaidAt = (booking) => {
    if (!(Number(booking?.amountPaid) > 0)) return null;
    const times = [booking.offlineBill?.lastPaidAt, ...(booking.razorpayPayments || []).map(p => p.paidAt)]
        .map(v => (v ? new Date(v).getTime() : 0)).filter(t => t > 0);
    return times.length ? new Date(Math.max(...times)) : (booking.createdAt || null);
};

// What is received now for an offline booking, mode wise.
const getOfflinePaidParts = (booking) => {
    const received = offRound2(booking.amountPaid);
    const withSeller = Math.min(received, offRound2(booking.codAmountCollected)); // cash + Physical Payment
    const upi = getOfflineUpiPart(booking);
    return { cash: offRound2(withSeller - upi), upi, online: offRound2(received - withSeller) };
};

// Offline booking: every Cash / Physical Payment UPI amount received (offlineBill.payments: mode, amount, at).
// Bookings saved before this list: what is with the seller now, at the last payment time.
export const getOfflinePaymentLog = (booking) => {
    if (Array.isArray(booking?.offlineBill?.payments)) return booking.offlineBill.payments;
    const { cash, upi } = getOfflinePaidParts(booking);
    const at = booking?.offlineBill?.lastPaidAt || booking?.createdAt || null;
    return [cash > 0 && { mode: 'Cash', amount: cash, at }, upi > 0 && { mode: 'UPI', amount: upi, at }].filter(Boolean);
};

// Customer Orders (online + offline booking): each amount received with its mode and date & time.
// Online booking: Cash / QR from cashPayments + each Razorpay payment. Older amounts without a record: one row without time.
export const getEventPaymentHistory = (booking) => {
    if (booking?.bookingSource === 'OFFLINE' && booking.offlineBill) return getOfflinePaymentHistory(booking);
    const sum = (list) => offRound2(list.reduce((s, p) => s + (Number(p.amount) || 0), 0));
    const cash = (Array.isArray(booking?.cashPayments) ? booking.cashPayments : []).filter(p => Number(p.amount) > 0).map(p => ({ mode: p.mode === 'UPI' ? 'UPI' : 'Cash', amount: offRound2(p.amount), at: p.at || null }));
    const online = (booking?.razorpayPayments || []).filter(p => Number(p.amount) > 0).map(p => ({ mode: 'Online', amount: offRound2(p.amount), at: p.paidAt || null }));
    const cod = offRound2(Math.min(Number(booking?.amountPaid) || 0, Number(booking?.codAmountCollected) || 0));
    const cashOld = offRound2(cod - sum(cash));
    const onlineOld = offRound2((Number(booking?.amountPaid) || 0) - cod - sum(online));
    const old = [
        cashOld > 0.01 && { mode: String(booking?.paymentMode || '').toUpperCase() === 'PHYSICAL' && booking?.physicalPaymentRef ? 'UPI' : 'Cash', amount: cashOld, at: null },
        onlineOld > 0.01 && { mode: 'Online', amount: onlineOld, at: null },
    ].filter(Boolean);
    return [...old, ...[...cash, ...online].sort((a, b) => new Date(a.at || 0) - new Date(b.at || 0))];
};

// Bill PDF: payment history = Cash / Physical Payment UPI (above) + each Razorpay payment, oldest first.
export const getOfflinePaymentHistory = (booking) => [
    ...getOfflinePaymentLog(booking),
    ...(booking?.razorpayPayments || []).filter(p => Number(p.amount) > 0).map(p => ({ mode: 'Online', amount: offRound2(p.amount), at: p.paidAt || null })),
].sort((a, b) => new Date(a.at || 0) - new Date(b.at || 0));

// GET /seller/offline-bookings/:id/payment - what is received now, mode wise (for the bill; read only).
export const getOfflineBookingPayment = async (req, res) => {
    try {
        const sellerId = req.user.id || req.user._id;
        const booking = mongoose.Types.ObjectId.isValid(req.params.id)
            ? await EventBooking.findOne({ _id: req.params.id, 'services.seller': sellerId, bookingSource: 'OFFLINE' })
                .select('totalAmount amountPaid codAmountCollected offlineBill razorpayPayments paymentMode physicalPaymentRef paymentStatus overallStatus createdAt').lean()
            : null;
        if (!booking) return handleResponse(res, 404, 'Booking not found');
        return handleResponse(res, 200, 'Booking payment', {
            totalAmount: offRound2(booking.totalAmount),
            paid: getOfflinePaidParts(booking),
            razorpayRefs: (booking.razorpayPayments || []).map(p => p.paymentId).filter(Boolean),
            overallStatus: booking.overallStatus,
            lastPaidAt: getOfflineLastPaidAt(booking),
            paymentHistory: getOfflinePaymentHistory(booking),
        });
    } catch (error) {
        console.error('Offline booking payment fetch error:', error);
        return handleResponse(res, 500, 'Failed to fetch the booking payment');
    }
};

// GET /seller/offline-bookings/:id/bill - the booking as it is now, for "Download Bill" in Event Reservations (read only).
// ?edit=1 ("Update Bill"): also the products as they are now and what is received, to open the booking on the offline checkout.
export const getOfflineBookingBill = async (req, res) => {
    try {
        const sellerId = req.user.id || req.user._id;
        const booking = mongoose.Types.ObjectId.isValid(req.params.id)
            ? await EventBooking.findOne({ _id: req.params.id, 'services.seller': sellerId, bookingSource: 'OFFLINE' })
                .populate('services.seller', 'name shopName address state phone gstNumber advanceBookingEnabled shopLogo signatureImage billNotes')
                .lean()
            : null;
        if (!booking?.offlineBill) return handleResponse(res, 404, 'Booking not found');
        if (req.query?.edit === '1') {
            const locked = getOfflineBookingLockReason(booking);
            if (locked) return handleResponse(res, 400, locked);
            booking.editProducts = await Product.find({ _id: { $in: (booking.selectedProducts || []).map(l => l.productId) }, sellerId })
                .select('name slug description sku price salePrice stock brand weight mainImage galleryImages headerId categoryId subcategoryId sellerId status variants tickets ticketingSystem videoUrl colors cancellationPolicy cancellationRules hsnId gstType')
                .populate('hsnId', 'hsnCode gstPercentage status')
                .lean();
            booking.editPaid = getOfflinePaidParts(booking);
        }
        booking.lastPaidAt = getOfflineLastPaidAt(booking); // bill PDF: date & time of the last amount received
        booking.paymentHistory = getOfflinePaymentHistory(booking); // bill PDF: each amount received (mode, date & time)
        // Bill PDF: each product's main cover photo (DB)
        booking.productImages = Object.fromEntries((await Product.find({ _id: { $in: (booking.selectedProducts || []).map(l => l.productId).filter(Boolean) } })
            .select('mainImage').lean()).filter(p => p.mainImage).map(p => [String(p._id), p.mainImage]));
        return handleResponse(res, 200, 'Booking bill', booking);
    } catch (error) {
        console.error('Offline booking bill fetch error:', error);
        return handleResponse(res, 500, 'Failed to fetch the bill');
    }
};

// POST /seller/offline-bookings/:id/cancel { reason } - invoice "Cancel" (no automatic refund).
export const cancelOfflineEventBooking = async (req, res) => {
    try {
        const sellerId = req.user.id || req.user._id;
        const reason = String(req.body?.reason || '').trim().slice(0, 500);
        if (!reason) return handleResponse(res, 400, 'Please write the cancellation reason');
        const booking = mongoose.Types.ObjectId.isValid(req.params.id)
            ? await EventBooking.findOne({ _id: req.params.id, 'services.seller': sellerId, bookingSource: 'OFFLINE' })
            : null;
        if (!booking) return handleResponse(res, 404, 'Booking not found');
        const locked = getOfflineBookingLockReason(booking);
        if (locked) return handleResponse(res, 400, locked);
        booking.overallStatus = 'CANCELLED';
        booking.services.forEach(s => {
            s.status = 'REJECTED';
            s.sellerNotes = reason;
        });
        booking.offlineBill = { ...(booking.offlineBill || {}), cancelReason: reason, cancelledAt: new Date() };
        booking.markModified('offlineBill');
        await booking.save();
        return handleResponse(res, 200, 'Booking cancelled', { _id: booking._id, bookingId: booking.bookingId, overallStatus: booking.overallStatus, cancelReason: reason });
    } catch (error) {
        console.error('Offline booking cancel error:', error);
        return handleResponse(res, 500, error.message);
    }
};

// PUT /seller/offline-bookings/:id/quantities { quantities: [{ lineId, quantity }], confirmReturn }
// Event Reservations popup "Edit" (offline booking only): only the product quantities change.
// Booking date, time and rates stay as they are; the bill total is calculated again (also after full payment).
// New total less than received: the extra is returned to the customer by the seller (cash / Physical Payment part), after confirm.
export const updateOfflineBookingQuantities = async (req, res) => {
    try {
        const sellerId = req.user.id || req.user._id;
        const booking = mongoose.Types.ObjectId.isValid(req.params.id)
            ? await EventBooking.findOne({ _id: req.params.id, 'services.seller': sellerId, bookingSource: 'OFFLINE' })
            : null;
        if (!booking || !booking.offlineBill) return handleResponse(res, 404, 'Booking not found');
        const locked = getOfflineBookingLockReason(booking);
        if (locked) return handleResponse(res, 400, locked);
        let paid = offRound2(booking.amountPaid);
        if (hasActivePaymentHold(booking)) return handleResponse(res, 400, 'The customer is completing the payment right now. Please try again in a few minutes.');

        const wanted = new Map((Array.isArray(req.body?.quantities) ? req.body.quantities : []).map(q => [String(q?.lineId), Number(q?.quantity)]));
        const oldLines = booking.toObject().selectedProducts || [];
        const lineTotal = (l) => ((Number(l.price) || 0) * (Number(l.quantity) || 1))
            + (l.selectedAddOns || []).reduce((s, a) => s + (Number(a.price) || 0), 0) + (Number(l.gstAmount) || 0);
        const newLines = [];
        let increased = false;
        for (const line of oldLines) {
            const oldQty = Number(line.quantity) || 1;
            const quantity = wanted.has(String(line._id)) ? wanted.get(String(line._id)) : oldQty;
            if (quantity !== oldQty) {
                const min = Math.max(1, Number(line.selectedVariant?.minimum) || 0);
                const max = Number(line.selectedVariant?.maximum) || 0;
                if (!Number.isInteger(quantity) || quantity < 1) return handleResponse(res, 400, `Quantity of ${line.productName || 'product'} is invalid.`);
                if (quantity < oldQty && quantity < min) return handleResponse(res, 400, `Minimum quantity of ${line.productName || 'product'} is ${min}.`);
                if (quantity > oldQty && max > 0 && quantity > max) return handleResponse(res, 400, `Maximum quantity of ${line.productName || 'product'} is ${max}.`);
                if (quantity > oldQty) increased = true;
            }
            const next = { ...line, quantity };
            if (line.gstType === 'exclusive') {
                const addOns = (line.selectedAddOns || []).reduce((s, a) => s + (Number(a.price) || 0), 0);
                next.gstAmount = Math.round((((Number(line.price) || 0) * quantity) + addOns) * (Number(line.gstPercentage) || 0)) / 100;
            }
            newLines.push(next);
        }
        if (newLines.every((l, i) => l.quantity === (Number(oldLines[i].quantity) || 1))) return handleResponse(res, 400, 'No quantity is changed.');

        // More quantity: same capacity rules as a new booking (this booking itself is not counted).
        if (increased && booking.eventDate) {
            const seller = await Seller.findById(sellerId);
            const withCode = (l) => ({ ...l, uniqueCode: String(l.uniqueCode || l.selectedVariant?.uniqueCode || '').trim(), shopNo: String(l.shopNo || l.selectedVariant?.shopNo || '').trim() });
            const capacityArgs = {
                seller,
                sellerId,
                eventDateStr: new Date(booking.eventDate).toISOString().split('T')[0],
                requestedTime: String(booking.eventTime || '').trim(),
                selectedShop: booking.toObject().selectedShop || null,
                requestedGuests: Number(booking.guestCount) || 1,
                excludeBookingId: booking._id,
            };
            const conflict = await findEventCapacityConflict({ ...capacityArgs, selectedProductLines: newLines.map(withCode) });
            // Blocked only when the new quantity is the reason (not for something that was already so).
            if (conflict.error && (await findEventCapacityConflict({ ...capacityArgs, selectedProductLines: oldLines.map(withCode) })).error !== conflict.error) {
                return handleResponse(res, 400, conflict.error);
            }
        }

        // Bill again with the same charges, discount, TCS and round off (same formula as createOfflineEventBooking).
        const bill = booking.toObject().offlineBill;
        const itemTotal = offRound2(Number(bill.itemTotal) - oldLines.reduce((s, l) => s + lineTotal(l), 0) + newLines.reduce((s, l) => s + lineTotal(l), 0));
        const subTotal = offRound2(itemTotal + (Number(bill.chargesTotal) || 0));
        const discountAmount = Math.min(subTotal, offRound2(bill.discount?.type === 'amount'
            ? offPositive(bill.discount?.value)
            : (subTotal * Math.min(100, offPositive(bill.discount?.value))) / 100));
        const afterDiscount = offRound2(subTotal - discountAmount);
        const tcsAmount = offRound2((afterDiscount * (Number(bill.tcs?.percent) || 0)) / 100);
        const grandTotal = Math.max(0, offRound2(afterDiscount + tcsAmount + (Number(bill.roundOff) || 0)));
        const returnAmount = offRound2(Math.max(0, paid - grandTotal));
        const received = {};
        if (returnAmount > 0) {
            const withSeller = offRound2(booking.codAmountCollected); // cash + Physical Payment; the Razorpay part can't go down
            if (returnAmount > withSeller) {
                return handleResponse(res, 400, `₹${offRound2(paid - withSeller)} is already paid with Razorpay, so the total can not be less than that (new total ₹${grandTotal}).`);
            }
            if (req.body?.confirmReturn !== true) {
                return handleResponse(res, 409, `New total is ₹${grandTotal} and ₹${paid} is already received. Return ₹${returnAmount} to the customer?`, { returnAmount });
            }
            const upi = Math.min(withSeller, offRound2(bill.upi));
            const cash = offRound2(withSeller - upi);
            const lessCash = Math.min(cash, returnAmount);
            paid = grandTotal;
            booking.amountPaid = paid;
            booking.codAmountCollected = offRound2(withSeller - returnAmount);
            Object.assign(received, { received: paid, cash: offRound2(cash - lessCash), upi: offRound2(upi - (returnAmount - lessCash)), returned: offRound2((Number(bill.returned) || 0) + returnAmount) });
        }

        newLines.forEach((l, i) => {
            booking.selectedProducts[i].quantity = l.quantity;
            booking.selectedProducts[i].gstAmount = l.gstAmount;
        });
        booking.markModified('selectedProducts');
        const advancePercentage = Number(booking.advancePaymentPercentage) || 0;
        booking.totalAmount = grandTotal;
        booking.advancePaymentAmount = advancePercentage > 0 ? Math.round((grandTotal * advancePercentage) / 100) : 0;
        booking.paymentStatus = paid >= grandTotal ? 'PAID' : (paid > 0 ? 'ADVANCE_PAID' : 'PENDING');
        if (booking.paymentStatus === 'PAID' && paid > 0 && !(Number(booking.codAmountCollected) > 0)) booking.paymentMode = 'ONLINE';
        else if (booking.paymentMode === 'ONLINE') booking.paymentMode = 'COD'; // balance is collected by the seller
        booking.offlineBill = {
            ...bill, ...received, itemTotal, subTotal, grandTotal,
            discount: { ...(bill.discount || {}), amount: discountAmount },
            tcs: { ...(bill.tcs || {}), amount: tcsAmount },
            balance: offRound2(grandTotal - paid),
            quantityEditedAt: new Date(),
        };
        booking.markModified('offlineBill');
        await booking.save();
        return handleResponse(res, 200, 'Quantity updated', {
            _id: booking._id,
            selectedProducts: booking.toObject().selectedProducts,
            amount: grandTotal,
            totalAmount: grandTotal,
            advancePaymentAmount: booking.advancePaymentAmount,
            paymentStatus: booking.paymentStatus,
            paymentMode: booking.paymentMode,
            amountPaid: offRound2(booking.amountPaid),
            codAmountCollected: offRound2(booking.codAmountCollected),
        });
    } catch (error) {
        console.error('Offline booking quantity update error:', error);
        return handleResponse(res, 500, 'Failed to update the quantity');
    }
};

// Booking paid with a payment link: saved only once, by the checkout page or by the webhook (whichever is first).
const saveOfflineLinkBooking = async (req, res) => {
    const sellerId = req.user.id || req.user._id;
    const linkId = String(req.body.payment.razorpay.payment_link_id);
    let claimed = null;
    try {
        // One of them saves; the other waits a little and gets the same booking.
        for (let i = 0; i < 20 && !claimed; i += 1) {
            claimed = await OfflinePaymentLink.findOneAndUpdate(
                { linkId, seller: sellerId, booking: null, $or: [{ claimedAt: null }, { claimedAt: { $lt: new Date(Date.now() - 60000) } }] },
                { $set: { claimedAt: new Date() } },
                { new: true }
            ).lean();
            if (claimed) break;
            const link = await OfflinePaymentLink.findOne({ linkId, seller: sellerId }).lean();
            if (!link) return createOfflineEventBooking(req, res, true); // link without a kept bill: as before
            if (link.booking) {
                // Same bill = the booking already saved for this payment. Another bill can't use this payment again.
                const booking = getOfflineBookingBody(req.body) === link.bookingBody ? await EventBooking.findOne({ _id: link.booking, overallStatus: { $ne: 'CANCELLED' } }) : null;
                if (booking) return handleResponse(res, 200, 'Offline booking saved', booking);
                return handleResponse(res, 409, `This payment is already saved in booking ${link.bookingId}.`);
            }
            await new Promise(resolve => setTimeout(resolve, 500));
        }
        if (!claimed) return handleResponse(res, 503, 'This booking is being saved. Please try again in a few seconds.');

        const out = { code: 500, body: {} };
        await createOfflineEventBooking(req, { status(code) { out.code = code; return this; }, json(body) { out.body = body; return this; } }, true);
        let saved = out.code < 300 ? out.body?.result : null;
        if (out.code === 409) {
            // Saved earlier, but the link was not marked (server stopped in between).
            const { paymentId } = await getOfflinePaymentLink(linkId, sellerId) || {};
            saved = paymentId ? await EventBooking.findOne({ 'razorpayPayments.paymentId': paymentId, 'services.seller': sellerId }).select('_id bookingId').lean() : null;
        }
        await OfflinePaymentLink.updateOne({ _id: claimed._id }, { $set: saved?._id
            ? { booking: saved._id, bookingId: saved.bookingId, claimedAt: null, lastError: '' }
            : { claimedAt: null, lastError: String(out.body?.message || 'Could not save the booking') } });
        return res.status(out.code).json(out.body);
    } catch (error) {
        console.error('Offline payment link booking error:', error?.error || error?.message);
        if (claimed) await OfflinePaymentLink.updateOne({ _id: claimed._id, booking: null }, { $set: { claimedAt: null } }).catch(() => {});
        return handleResponse(res, 500, 'Failed to save offline booking. Please try again.');
    }
};

// Link paid while the seller may not be on the checkout page: the seller gets a notification,
// also when the booking could not be saved (with the reason), so a received payment is never missed.
const notifyOfflineLinkPaid = async (link, customer, out) => {
    try {
        const now = await OfflinePaymentLink.findById(link._id).select('booking bookingId lastError').lean();
        // Server problem the first time: Razorpay sends the webhook again, so the seller is told only if it fails again.
        if (!now?.booking && out.code >= 500 && !link.lastError) return;
        const paid = `₹${Number(link.amount).toLocaleString('en-IN')} received by payment link`;
        const from = [String(customer?.name || '').trim(), String(customer?.mobile || '').trim()].filter(Boolean).join(', ');
        emitSellerNotification('EVENT_BOOKING_PAYMENT_RECEIVED', {
            userId: link.seller,
            bookingId: now?.booking || link._id,
            title: now?.booking ? 'Payment Link Paid' : 'Payment Received - Booking Not Saved',
            message: now?.booking
                ? `${paid}${from ? ` from ${from}` : ''}. Offline booking ${now.bookingId} is confirmed.`
                : `${paid}${from ? ` from ${from}` : ''}, but the booking is not saved. Reason: ${String(now?.lastError || out.body?.message || 'Unknown').replace(/\.+$/, '')}. Payment ID: ${link.paymentId}. Please contact the customer.`,
        });
    } catch (error) {
        console.error('Payment link notification error:', error?.message);
    }
};

// POST /payments/webhook/razorpay (called by Razorpay, raw body). Only offline booking payment links are handled.
export const handleRazorpayLinkWebhook = async (req, res) => {
    try {
        const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
        if (!secret) return handleResponse(res, 503, 'Webhook is not set up');
        const signature = Buffer.from(String(req.headers['x-razorpay-signature'] || ''));
        const expected = Buffer.from(Buffer.isBuffer(req.body) ? crypto.createHmac('sha256', secret).update(req.body).digest('hex') : '');
        if (!expected.length || signature.length !== expected.length || !crypto.timingSafeEqual(signature, expected)) return handleResponse(res, 401, 'Invalid signature');

        const event = JSON.parse(req.body.toString('utf8'));
        const linkId = String(event?.payload?.payment_link?.entity?.id || '');
        if (event?.event !== 'payment_link.paid' || !linkId) return handleResponse(res, 200, 'Ignored');
        const link = await OfflinePaymentLink.findOne({ linkId }).lean();
        if (!link) return handleResponse(res, 200, 'Ignored'); // not an offline booking link
        if (link.booking) return handleResponse(res, 200, 'Already saved');

        // Checked with Razorpay again; not shown as paid yet -> Razorpay sends this again later.
        const { paymentId } = await getOfflinePaymentLink(linkId, link.seller) || {};
        if (!paymentId) return handleResponse(res, 500, 'Payment is not confirmed yet');
        await OfflinePaymentLink.updateOne({ _id: link._id }, { $set: { paymentId } });

        const body = JSON.parse(link.bookingBody);
        body.payment = { ...(body.payment || {}), razorpay: { payment_link_id: linkId } };
        const out = { code: 500, body: {} };
        await saveOfflineLinkBooking({ user: { id: String(link.seller) }, body }, { status(code) { out.code = code; return this; }, json(data) { out.body = data; return this; } });
        if (out.code >= 300 && out.code !== 409) console.error(`Payment link ${linkId} is paid but the booking is not saved: ${out.body?.message}`);
        await notifyOfflineLinkPaid({ ...link, paymentId }, body.offlineCustomer, out);
        // 5xx: Razorpay sends it again. 4xx: trying again would not help, the reason is kept with the link.
        return handleResponse(res, out.code >= 500 ? 500 : 200, out.code >= 500 ? 'Please send again' : 'OK');
    } catch (error) {
        console.error('Razorpay webhook error:', error?.error || error?.message);
        return handleResponse(res, 500, 'Please send again');
    }
};

// POST /seller/offline-bookings (editBookingId = update that booking)
export const createOfflineEventBooking = async (req, res, linkClaimed = false) => {
    if (req.body?.payment?.razorpay?.payment_link_id && linkClaimed !== true) return saveOfflineLinkBooking(req, res);
    try {
        const sellerId = req.user.id || req.user._id;
        const { offlineCustomer = {}, eventData = {}, selectedCategories = [], selectedProducts = [], selectedShop = null, bill = {}, payment = {}, editBookingId = null, eventDetailsOff = false } = req.body || {};
        // Generate Bill (before the payment): the booking is saved as Requested (no payment); the payment later updates this same booking.
        const requestOnly = req.body?.requestOnly === true && !payment?.razorpay;

        // Invoice "Edit" / "Update Bill": the same offline booking is updated (same booking / invoice number),
        // also after the full payment, until it is marked as completed.
        let editing = null;
        if (editBookingId) {
            editing = mongoose.Types.ObjectId.isValid(editBookingId)
                ? await EventBooking.findOne({ _id: editBookingId, 'services.seller': sellerId, bookingSource: 'OFFLINE' })
                : null;
            if (!editing) return handleResponse(res, 404, 'Booking not found');
            const locked = getOfflineBookingLockReason(editing);
            if (locked) return handleResponse(res, 400, locked);
            if (linkClaimed !== true && hasActivePaymentHold(editing)) return handleResponse(res, 400, 'The customer is completing the payment right now. Please try again in a few minutes.');
            // Payment received or bill changed after this page was opened: it must not be overwritten by the old page.
            if (Math.abs(offRound2(editing.amountPaid) - offRound2(payment.receivedBefore ?? editing.offlineBill?.received)) > 0.01
                || Math.abs(offRound2(editing.totalAmount) - offRound2(payment.totalBefore ?? editing.offlineBill?.grandTotal)) > 0.01) {
                return handleResponse(res, 400, 'This booking was changed after this page was opened. Please open it again with "Update Bill" in Event Reservations.');
            }
        }

        const seller = await Seller.findById(sellerId).select('bookingMode city state acceptsRazorpay razorpayOfflineEnabled udharPaymentEnabled mixPaymentEnabled physicalPaymentOfflineEnabled advanceBookingEnabled advancePaymentPercentage customizationEngineEnabled quoteSellerQuotation quoteQuoteRevision quoteCustomerApproval').lean();
        if (!seller) return handleResponse(res, 404, 'Seller not found');
        if (seller.bookingMode === 'online') return handleResponse(res, 400, 'Offline booking is not available for this seller.');
        // City Management: city set to Online only -> no Offline Booking there.
        const { getCityBookingMode } = await import('./adminCityController.js');
        if (await getCityBookingMode(seller.city, seller.state) === 'online') return handleResponse(res, 400, 'Offline booking is not available in your city.');

        // 1. Walk-in customer -> customer account by mobile (existing account is used; else a new one is made).
        const name = String(offlineCustomer.name || '').trim();
        const mobile = String(offlineCustomer.mobile || '').replace(/\D/g, '');
        if (!name || !/^\d{10}$/.test(mobile)) return handleResponse(res, 400, 'Customer name and a valid 10-digit mobile number are required');
        const User = (await import('../models/customer.js')).default;
        const { normalizePhoneNumber } = await import('../utils/phone.js');
        const phone = normalizePhoneNumber(mobile);
        let customer = await User.findOne({ phone }).select('_id').lean();
        if (!customer) customer = (await User.create({ name, phone })).toObject();

        // 2. Product lines (GST from the product HSN in DB, same as online booking).
        const lines = (Array.isArray(selectedProducts) ? selectedProducts : []).map(line => ({
            productId: line.productId || line._id,
            quantity: Number(line.quantity || 1),
            price: Number(line.price || 0),
            selectedVariant: line.selectedVariant || null,
            selectedAddOns: Array.isArray(line.selectedAddOns) ? line.selectedAddOns : [],
            selectedColors: Array.isArray(line.selectedColors) ? line.selectedColors : [],
            // Add-on amount shown on the bill (fixed + selected add-ons), same as the screen.
            addOnTotal: Number.isFinite(Number(line.addOnTotal)) && Number(line.addOnTotal) >= 0 ? Number(line.addOnTotal) : null,
        }));
        if (lines.length === 0) return handleResponse(res, 400, 'Please select at least one product');
        if (lines.some(l => !l.productId || !(l.quantity > 0) || !(l.price >= 0))) return handleResponse(res, 400, 'Product quantity or rate is invalid');
        const docs = await Product.find({ _id: { $in: lines.map(l => l.productId) }, sellerId })
            .select('_id name cancellationPolicy cancellationRules hsnId gstType variants')
            .populate('hsnId', 'gstPercentage status')
            .lean();
        const byId = new Map(docs.map(d => [String(d._id), d]));
        if (lines.some(l => !byId.has(String(l.productId)))) return handleResponse(res, 400, 'One or more products are not available for this seller');
        const productLines = lines.map(l => {
            const doc = byId.get(String(l.productId));
            const addOnTotal = l.addOnTotal !== null ? l.addOnTotal : l.selectedAddOns.reduce((s, a) => s + (Number(a.price) || 0), 0);
            const gstPercentage = doc.hsnId?.status === 'active' ? (Number(doc.hsnId.gstPercentage) || 0) : 0;
            const gstType = doc.gstType === 'exclusive' ? 'exclusive' : 'inclusive';
            const lineBase = (l.price * l.quantity) + addOnTotal;
            const gstAmount = gstType === 'exclusive' ? Math.round(lineBase * gstPercentage) / 100 : 0;
            const variant = l.selectedVariant || (doc.variants || [])[0] || null;
            return {
                productId: l.productId,
                productName: doc.name,
                quantity: l.quantity,
                price: l.price,
                unitPrice: l.price,
                selectedColors: l.selectedColors,
                selectedVariant: l.selectedVariant,
                uniqueCode: String(variant?.uniqueCode || '').trim(),
                shopNo: String(variant?.shopNo || '').trim(),
                selectedAddOns: l.selectedAddOns,
                cancellationPolicy: String(doc.cancellationPolicy || '').trim(),
                cancellationRules: Array.isArray(doc.cancellationRules) ? doc.cancellationRules.map(r => ({ hoursBefore: Number(r.hoursBefore) || 0, refundPercent: Number(r.refundPercent) || 0 })) : [],
                gstType,
                gstPercentage,
                gstAmount,
                lineTotal: lineBase + gstAmount,
            };
        });
        const itemTotal = (parseInt(eventData.budget, 10) || 0) + Math.round(productLines.reduce((s, l) => s + l.lineTotal, 0) * 100) / 100;

        // 3. Bill (same formula as the offline checkout screen).
        const charges = (Array.isArray(bill.charges) ? bill.charges : []).map(c => {
            const amount = offRound2(offPositive(c.amount));
            const gstAmount = offRound2((amount * (Number(c.gst) || 0)) / 100);
            return { name: String(c.name || '').trim() || 'Additional Charge', amount, gst: Number(c.gst) || 0, gstAmount, total: offRound2(amount + gstAmount) };
        }).filter(c => c.amount > 0);
        const chargesTotal = offRound2(charges.reduce((s, c) => s + c.total, 0));
        const subTotal = offRound2(itemTotal + chargesTotal);
        const discountType = bill.discount?.type === 'amount' ? 'amount' : 'percent';
        const discountAmount = Math.min(subTotal, offRound2(discountType === 'percent'
            ? (subTotal * Math.min(100, offPositive(bill.discount?.value))) / 100
            : offPositive(bill.discount?.value)));
        const afterDiscount = offRound2(subTotal - discountAmount);
        const tcsPercent = bill.tcs?.on ? offPositive(bill.tcs?.percent) : 0;
        const tcsAmount = offRound2((afterDiscount * tcsPercent) / 100);
        const roundOffAmount = offRound2((Number(bill.roundOff?.sign) === -1 ? -1 : 1) * offPositive(bill.roundOff?.value));
        const grandTotal = Math.max(0, offRound2(afterDiscount + tcsAmount + roundOffAmount));
        if (bill.grandTotal !== undefined && Math.abs(offRound2(bill.grandTotal) - grandTotal) > 0.01) {
            return handleResponse(res, 400, `Bill total mismatch (screen ₹${offRound2(bill.grandTotal)}, calculated ₹${grandTotal}). Please refresh the page and try again.`);
        }

        // 4. Payment split: Udhar only if admin ON; Mix only if admin ON; online part only via verified Razorpay.
        // Already received (Edit): kept as it was paid; only the extra amount is added with the chosen mode.
        // Balance collected later (Event Reservations / customer app) is counted too.
        const paidBefore = editing ? getOfflinePaidParts(editing) : { cash: 0, upi: 0, online: 0 };
        const receivedBefore = offRound2(paidBefore.cash + paidBefore.upi + paidBefore.online);
        const advancePercentage = Number(seller.advancePaymentPercentage || 0);
        let received = grandTotal;
        let excess = 0; // amount given more than the total (returned by the seller); shown on the bill
        if (payment.advance) {
            // Advance token only (seller's advance setting, same % as online booking).
            if (!seller.advanceBookingEnabled || !(advancePercentage > 0)) return handleResponse(res, 400, 'Advance payment is not enabled for this seller.');
            received = Math.min(grandTotal, Math.round((grandTotal * advancePercentage) / 100));
            if (Math.abs(received - offRound2(payment.received)) > 0.01) return handleResponse(res, 400, `Advance amount is now ₹${received}. Please refresh the page and try again.`);
        } else if (editing && payment.keep) {
            received = Math.min(grandTotal, receivedBefore); // no new payment with this edit
        } else if ((seller.udharPaymentEnabled || (editing && receivedBefore > 0)) && payment.udhar) {
            // Udhar (admin ON), or Update Bill of a booking already paid in part: "Custom" = part of the balance now.
            received = Math.min(grandTotal, offRound2(offPositive(payment.received)));
            excess = offRound2(offPositive(payment.excess));
        }
        if (requestOnly) {
            if (receivedBefore > 0) return handleResponse(res, 400, 'Payment is already received for this booking. Please open it with "Update Bill" in Event Reservations.');
            received = 0; // Requested: no payment yet
            excess = 0;
        }
        // Advance is compulsory (seller's advance ON), as in online booking. Not when Booking Mode is OFF (no advance there).
        // Edit: an advance already taken stays enough, also when the new total is higher.
        if (seller.advanceBookingEnabled && advancePercentage > 0 && !eventDetailsOff && !requestOnly) {
            const advanceAmount = Math.min(grandTotal, Math.round((grandTotal * advancePercentage) / 100));
            const minimum = receivedBefore > 0 ? Math.min(advanceAmount, receivedBefore) : advanceAmount;
            if (received < minimum) return handleResponse(res, 400, `Advance ₹${minimum} (${advancePercentage}%) is required to confirm this booking.`);
        }
        const mode = ['Online', 'UPI'].includes(payment.mode) ? payment.mode : 'Cash';
        const isMix = Boolean(seller.mixPaymentEnabled && payment.mix);
        // Edit: money already paid with Razorpay stays counted; only the extra online part is collected again.
        const onlineBefore = paidBefore.online;
        if (received < onlineBefore) return handleResponse(res, 400, `₹${onlineBefore} is already paid with Razorpay, so the received amount can not be less than that.`);
        const extra = offRound2(received - receivedBefore);
        let { cash, upi } = paidBefore;
        let onlineDue = 0;
        let newCash = 0, newUpi = 0; // this payment, for the payment history
        if (extra >= 0) {
            const extraCash = isMix ? Math.min(extra, offRound2(offPositive(payment.cash))) : (mode === 'Cash' ? extra : 0);
            const extraUpi = isMix ? Math.min(offRound2(extra - extraCash), offRound2(offPositive(payment.upi))) : (mode === 'UPI' ? extra : 0);
            if (extraUpi > 0 && !seller.physicalPaymentOfflineEnabled) return handleResponse(res, 400, 'Physical Payment UPI (Offline) is not enabled for this seller.');
            cash = offRound2(cash + extraCash);
            upi = offRound2(upi + extraUpi);
            onlineDue = offRound2(extra - extraCash - extraUpi);
            newCash = extraCash; newUpi = extraUpi;
        } else {
            // Received amount corrected to less than before: cash first, then UPI (Razorpay part can't go down).
            const lessCash = Math.min(cash, -extra);
            cash = offRound2(cash - lessCash);
            upi = offRound2(upi - (-extra - lessCash));
        }
        const online = offRound2(onlineBefore + onlineDue);
        let razorpayRecord = null;
        if (onlineDue > 0) {
            if ((seller.razorpayOfflineEnabled ?? seller.acceptsRazorpay) === false) return handleResponse(res, 400, 'Online payment (Razorpay) is not enabled for this seller.');
            let { razorpay_order_id, razorpay_payment_id, razorpay_signature } = payment.razorpay || {};
            // Paid with a payment link: no signature, the link itself is checked with Razorpay.
            let paymentLink = null;
            if (payment.razorpay?.payment_link_id) {
                try {
                    paymentLink = await getOfflinePaymentLink(payment.razorpay.payment_link_id, sellerId);
                } catch {
                    return handleResponse(res, 503, 'Could not check the payment with Razorpay. Please click Generate Bill again in a few seconds.');
                }
            }
            if (payment.razorpay?.payment_link_id) {
                if (!paymentLink?.paymentId) return handleResponse(res, 400, 'The payment link is not paid yet.');
                razorpay_payment_id = paymentLink.paymentId;
            }
            if (!paymentLink && (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature)) return handleResponse(res, 400, `Please collect the online amount ₹${onlineDue} with Razorpay first.`);
            const expectedSignature = crypto.createHmac('sha256', process.env.RAZORPAY_KEY_SECRET).update(`${razorpay_order_id}|${razorpay_payment_id}`).digest('hex');
            if (!paymentLink && expectedSignature !== razorpay_signature) return handleResponse(res, 400, 'Invalid Razorpay signature');
            if (await EventBooking.exists({ 'razorpayPayments.paymentId': razorpay_payment_id })) return handleResponse(res, 409, 'This Razorpay payment is already used for another booking.');
            const razorpay = new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
            let [rzpOrder, rzpPayment] = await Promise.all([paymentLink ? null : razorpay.orders.fetch(razorpay_order_id), razorpay.payments.fetch(razorpay_payment_id)]);
            if (paymentLink) razorpay_order_id = rzpPayment?.order_id; // the link's seller is already checked
            else if (String(rzpOrder?.notes?.offlineSellerId || '') !== String(sellerId) || rzpPayment?.order_id !== razorpay_order_id) return handleResponse(res, 400, 'This payment does not belong to this seller');
            // Paid but only "authorized" (not captured yet by Razorpay): captured here, same as the video plan payment.
            // Only for the exact online amount; any other amount is not captured (Razorpay returns it by itself).
            if (rzpPayment.status === 'authorized' && Math.abs(offRound2(Number(rzpPayment.amount) / 100) - onlineDue) <= 0.01) {
                try {
                    rzpPayment = await razorpay.payments.capture(razorpay_payment_id, rzpPayment.amount, rzpPayment.currency || 'INR');
                } catch {
                    // Captured meanwhile by Razorpay (auto-capture): read it again.
                    rzpPayment = await razorpay.payments.fetch(razorpay_payment_id);
                }
            }
            if (rzpPayment.status !== 'captured') return handleResponse(res, 400, 'Razorpay payment is not completed yet');
            const paid = offRound2(Number(rzpPayment.amount) / 100);
            if (Math.abs(paid - onlineDue) > 0.01) return handleResponse(res, 400, `Razorpay paid ₹${paid} but the online amount is ₹${onlineDue}`);
            razorpayRecord = { paymentId: razorpay_payment_id, orderId: razorpay_order_id, amount: paid, paidAt: new Date() };
        }

        // 5. Category (same lookup as online booking).
        const rawCat = Array.isArray(selectedCategories) ? selectedCategories[0] : selectedCategories;
        const rawCatId = typeof rawCat === 'object' ? (rawCat?._id || rawCat?.id || rawCat?.name) : rawCat;
        let categoryId = null;
        if (rawCatId && mongoose.Types.ObjectId.isValid(rawCatId)) categoryId = rawCatId;
        else if (rawCatId && typeof rawCatId === 'string' && rawCatId.trim()) {
            const matched = await EventCategory.findOne({ name: new RegExp(`^${rawCatId.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') }).select('_id').lean();
            categoryId = matched?._id || null;
        }

        // 6. Save (CONFIRMED: the seller made it, no approval needed).
        const primaryDate = eventData.date || eventData.multipleEvents?.[0]?.date;
        const eventType = String(eventData.eventType || '').trim();
        const paymentStatus = received >= grandTotal ? 'PAID' : (received > 0 ? 'ADVANCE_PAID' : 'PENDING');
        // Booking Mode OFF has no event date: the booking keeps the date it was made with.
        const keepDate = editing && !primaryDate && editing.eventType === 'Offline Booking' ? editing.eventDate : null;
        const values = {
            customer: customer._id,
            bookingSource: 'OFFLINE',
            eventType: eventType && eventType !== 'Not selected' ? eventType : 'Offline Booking',
            eventDate: new Date(primaryDate || keepDate || Date.now()),
            eventTime: eventData.time || eventData.multipleEvents?.[0]?.time || '10:00 AM',
            remarks: eventData.remarks || eventData.multipleEvents?.[0]?.remarks || '',
            multipleEvents: Array.isArray(eventData.multipleEvents) ? eventData.multipleEvents : [],
            eventInfo: eventData.eventInfo || {},
            selectedProducts: productLines,
            selectedShop: selectedShop ? {
                uniqueCode: String(selectedShop.uniqueCode || '').trim(),
                shopNo: String(selectedShop.shopNo || '').trim(),
                bookingType: String(selectedShop.bookingType || '').trim(),
                capacityType: String(selectedShop.capacityType || '').trim(),
                minimum: Number(selectedShop.minimum || 0),
                maximum: Number(selectedShop.maximum || 0),
                totalCapacity: Number(selectedShop.totalCapacity || 0),
            } : undefined,
            advancePaymentPercentage: advancePercentage,
            advancePaymentAmount: advancePercentage > 0 ? Math.round((grandTotal * advancePercentage) / 100) : 0,
            location: { address: String(offlineCustomer.address || '').trim() || eventData.location || eventData.eventInfo?.functionLocation || 'Offline (at shop)' },
            guestCount: parseInt(eventData.guestCount, 10) || 1,
            services: [{
                seller: sellerId,
                category: categoryId,
                status: 'ACCEPTED',
                quotePermissions: {
                    sellerQuotation: Boolean(seller.customizationEngineEnabled && seller.quoteSellerQuotation),
                    revision: Boolean(seller.customizationEngineEnabled && seller.quoteQuoteRevision),
                    customerApproval: Boolean(seller.customizationEngineEnabled && seller.quoteCustomerApproval),
                },
                preferences: [],
            }],
            totalAmount: grandTotal,
            amountPaid: received,
            codAmountCollected: offRound2(cash + upi), // with the seller (cash + seller's own UPI / QR)
            razorpayPayments: [...(editing ? editing.toObject().razorpayPayments || [] : []), ...(razorpayRecord ? [razorpayRecord] : [])],
            paymentStatus,
            paymentMode: online > 0 && cash === 0 && upi === 0 && received >= grandTotal ? 'ONLINE' : (upi > 0 && cash === 0 && online === 0 ? 'PHYSICAL' : 'COD'),
            overallStatus: 'CONFIRMED',
            ...(received > 0 ? { refundBaseEventDate: new Date(primaryDate || keepDate || Date.now()), refundBaseEventTime: eventData.time || '' } : {}),
            offlineBill: {
                customer: { name, mobile, address: String(offlineCustomer.address || '').trim() },
                itemTotal, charges, chargesTotal, subTotal,
                discount: { type: discountType, value: offPositive(bill.discount?.value), amount: discountAmount },
                tcs: { percent: tcsPercent, amount: tcsAmount },
                roundOff: roundOffAmount,
                remarks: String(bill.remarks || '').trim(),
                grandTotal, received, cash, upi, online,
                balance: offRound2(grandTotal - received),
                payMode: isMix ? 'Mix' : mode,
                // Date & time of the last amount received (a new amount now = now; otherwise as it was).
                ...(received > receivedBefore ? { lastPaidAt: new Date() } : (editing?.offlineBill?.lastPaidAt ? { lastPaidAt: editing.offlineBill.lastPaidAt } : {})),
                // Every Cash / Physical Payment UPI amount received (mode, amount, date & time) for the bill's payment history.
                payments: [...(editing ? getOfflinePaymentLog(editing) : []), ...[['Cash', newCash], ['UPI', newUpi]].filter(([, a]) => a > 0).map(([m, amount]) => ({ mode: m, amount, at: new Date() }))],
                // Amount given more than the total (Excess Amount): added up, as on the bill.
                ...(excess > 0 || Number(editing?.offlineBill?.excess) > 0 ? { excess: offRound2((Number(editing?.offlineBill?.excess) || 0) + excess) } : {}),
                // New total less than received: the extra is returned to the customer by the seller.
                ...(Number(editing?.offlineBill?.returned) > 0 || receivedBefore > grandTotal ? { returned: offRound2((Number(editing?.offlineBill?.returned) || 0) + Math.max(0, receivedBefore - grandTotal)) } : {}),
            },
        };
        // First payment of this offline booking (Requested -> Confirmed): other unpaid (Requested) offline bookings of the same date / slot are rejected.
        const firstPayment = received > 0 && receivedBefore <= 0;
        if (editing) {
            editing.set(values);
            editing.markModified('eventInfo');
            editing.markModified('offlineBill');
            await editing.save();
            if (firstPayment) await closeConflictingUnpaidBookings(editing, { offlineOnly: true });
            return handleResponse(res, 200, 'Offline booking updated', editing);
        }
        // Same Invoice No. as on the bill made with Generate Bill (if it is free); otherwise a new one.
        const wantedNo = String(req.body?.invoiceNo || '').trim();
        const bookingId = /^EVT-\d{13}$/.test(wantedNo) && !(await EventBooking.exists({ bookingId: wantedNo })) ? wantedNo : `EVT-${Date.now()}`;
        const booking = await EventBooking.create({ ...values, bookingId });
        if (firstPayment) await closeConflictingUnpaidBookings(booking, { offlineOnly: true });
        return handleResponse(res, 201, 'Offline booking saved', booking);
    } catch (error) {
        console.error('Offline booking save error:', error);
        return handleResponse(res, 500, `Failed to save offline booking: ${error.message}`);
    }
};
