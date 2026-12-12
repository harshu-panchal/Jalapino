import crypto from 'crypto';
import Razorpay from 'razorpay';
import CustomizationRequest from '../models/event/CustomizationRequest.js';
import EventChatSession from '../models/event/EventChatSession.js';
import Seller from '../models/seller.js';
import EventBooking from '../models/event/EventBooking.js';
import Product from '../models/product.js';
import SellerCalendar from '../models/event/SellerCalendar.js';
import handleResponse from '../utils/helper.js';
import { emitSellerNotification, emitCustomerNotification } from '../modules/notifications/notification.service.js';
import { isBookingWithinAdvanceNotice, isEventBookingCalendarLocked, getEventStartIST, formatIST } from '../utils/advanceBooking.js';

// Customization & Quotation - separate from event bookings. Payment works the same
// way as bookings: advance (seller's advance %) or full online, or COD with cash
// recorded by the seller.

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const customerIdOf = (req) => String(req.user.id || req.user._id || '');
const sellerIdOf = (req) => String(req.user.sellerId || req.user.id || req.user._id || '');
const totalOf = (r) => Number(r?.quotation?.amount) || 0;
const advanceOf = (r) => {
    const total = totalOf(r);
    const pct = Number(r?.advancePaymentPercentage) || 0;
    return pct > 0 ? Math.round((total * pct) / 100) : total;
};
const balanceOf = (r) => Math.max(0, round2(totalOf(r) - (Number(r?.amountPaid) || 0)));

/* ---- Booking date & time slot (same rules as event bookings) ---- */
const dateStrOf = (value) => {
    if (!value) return '';
    const text = String(value);
    if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};
// Money received (online advance/full, or cash saved by the seller) -> holds the slot.
export const isCustomizationPaid = (r) => ['CONFIRMED', 'COMPLETED'].includes(r?.status)
    && ((Number(r?.amountPaid) || 0) > 0 || ['ADVANCE_PAID', 'PAID'].includes(r?.paymentStatus));

// Date / time the customer chose must fit the seller's settings (same as a booking).
const validateCustomizationSchedule = (seller, dateStr, time) => {
    if (!dateStr || !String(time || '').trim()) return 'Please select the Booking Date and Booking Time Slot.';
    const start = getEventStartIST({ eventDate: dateStr, eventTime: time });
    if (start && start.getTime() < Date.now()) return 'The selected date/time has already passed. Please choose a later date or time.';
    if ((seller?.shopClosedDates || []).includes(dateStr)) return `The seller's shop is closed on ${dateStr}. Please choose another date.`;
    if (seller?.advanceBookingBufferEnabled) {
        if (Number(seller.advanceBookingBuffer) > 0 && !isBookingWithinAdvanceNotice(seller, dateStr, time)) {
            return "This date/time is too soon for this seller's advance booking time. Please choose a later date or time.";
        }
        const maxDays = Number(seller.advanceBookingBufferAfter) || 0;
        if (maxDays > 0 && start && (start.getTime() - Date.now()) / (24 * 60 * 60 * 1000) > maxDays) {
            return `This seller takes bookings only up to ${maxDays} days in advance.`;
        }
    }
    return null;
};

// Is this seller's date + time slot already taken? (paid booking, paid customization,
// or a date the seller blocked). Old requests without a date are never blocked.
const findCustomizationSlotConflict = async ({ sellerId, eventDate, eventTime, excludeId = null }) => {
    const dateStr = dateStrOf(eventDate);
    const time = String(eventTime || '').trim();
    if (!dateStr || !time) return null;
    const calendar = await SellerCalendar.findOne({ seller: sellerId }).select('blockedDates').lean();
    if ((calendar?.blockedDates || []).some(bd => bd.date === dateStr)) {
        return 'The seller is not available on this date. Please choose another date.';
    }
    const startOfDay = new Date(dateStr);
    const endOfDay = new Date(startOfDay);
    endOfDay.setDate(endOfDay.getDate() + 1);
    const bookings = await EventBooking.find({
        "services.seller": sellerId,
        eventDate: { $gte: startOfDay, $lt: endOfDay },
        overallStatus: { $nin: ['CANCELLED', 'REJECTED'] },
    }).select('eventTime multipleEvents amountPaid paymentStatus paymentMode overallStatus').lean();
    const bookingTaken = bookings.some(b => isEventBookingCalendarLocked(b) && (
        String(b.eventTime || '').trim() === time
        || (Array.isArray(b.multipleEvents) && b.multipleEvents.some(e => dateStrOf(e?.date) === dateStr && String(e?.time || '').trim() === time))
    ));
    const others = await CustomizationRequest.find({
        seller: sellerId,
        eventDate: { $gte: startOfDay, $lt: endOfDay },
        status: { $in: ['CONFIRMED', 'COMPLETED'] },
        ...(excludeId ? { _id: { $ne: excludeId } } : {}),
    }).select('eventTime status amountPaid paymentStatus').lean();
    const customizationTaken = others.some(c => isCustomizationPaid(c) && String(c.eventTime || '').trim() === time);
    if (bookingTaken || customizationTaken) {
        return 'This date/slot is already booked for this seller. Please choose another date or time.';
    }
    return null;
};
const slotConflictOf = (r) => findCustomizationSlotConflict({ sellerId: r.seller, eventDate: r.eventDate, eventTime: r.eventTime, excludeId: r._id });
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
// Admin toggles (per seller): Seller Quotation / Quote Revision / Customer Approval.
const QUOTE_FLAGS = 'quoteSellerQuotation quoteQuoteRevision quoteCustomerApproval';
const loadQuoteFlags = (sellerId) => Seller.findById(sellerId).select(QUOTE_FLAGS).lean();

const notifySeller = (r, message) => {
    try {
        emitSellerNotification('EVENT_CUSTOMIZATION_UPDATE', { userId: r.seller, requestId: r._id, message });
    } catch (e) { console.error('Customization seller notification error:', e); }
};
// Customer notification carries the seller id + name, so a click opens that seller's
// Plan My Event page (where the customization requests are shown).
const notifyCustomer = (r, message) => {
    Seller.findById(r.seller?._id || r.seller).select('shopName name').lean()
        .catch(() => null)
        .then((seller) => {
            emitCustomerNotification('EVENT_CUSTOMIZATION_CUSTOMER', {
                userId: r.customer?._id || r.customer,
                requestId: r._id,
                message,
                data: { sellerId: String(r.seller?._id || r.seller), sellerName: seller?.shopName || seller?.name || '' },
            });
        })
        .catch((e) => console.error('Customization customer notification error:', e));
};

// Post a message into the existing customer <-> seller chat (saved in DB, live via socket).
const postChatMessage = async ({ customerId, sellerId, sender, text, imageUrl }) => {
    let session = await EventChatSession.findOne({ customer: customerId, seller: sellerId, status: 'active' });
    if (!session) session = new EventChatSession({ customer: customerId, seller: sellerId, messages: [] });
    session.messages.push({ sender, text, imageUrl: imageUrl || undefined, isRead: false });
    session.lastMessageAt = new Date();
    await session.save();
    const saved = session.messages[session.messages.length - 1];
    try {
        const { getIO } = await import('../socket/socketManager.js');
        const room = `seller_chat_${sellerId}_${customerId}`;
        const payload = {
            sender, text, imageUrl: imageUrl || undefined, isRead: false,
            id: saved._id, room, sessionId: session._id,
            customerId: String(customerId), sellerId: String(sellerId),
            createdAt: saved.createdAt || session.lastMessageAt,
            time: new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }),
        };
        getIO().to(room).emit('chat_message', payload);
        if (sender === 'customer') getIO().to(`seller:${sellerId}`).emit('chat_inbox_update', payload);
    } catch (e) { /* socket not ready - message is saved, shows on refresh */ }
    return session;
};

/* ---------------- CUSTOMER ---------------- */

export const createCustomizationRequest = async (req, res) => {
    try {
        const customerId = customerIdOf(req);
        const { sellerId, details = {} } = req.body || {};
        if (!sellerId) return handleResponse(res, 400, 'sellerId is required');
        const seller = await Seller.findById(sellerId)
            .select('shopName name advancePaymentPercentage customizationEngineEnabled quoteThemeSelection quoteBudgetSelection quoteReferencePhotoUpload quoteColorCombination quoteCustomerNotes shopClosedDates shopTimingsEnabled shopOpeningTime shopClosingTime advanceBookingBufferEnabled advanceBookingBuffer advanceBookingBufferUnit advanceBookingBufferTime advanceBookingBufferAfter')
            .lean();
        if (!seller) return handleResponse(res, 404, 'Seller not found');
        if (!seller.customizationEngineEnabled) return handleResponse(res, 400, 'This seller is not taking customization requests');

        // Date & time slot are now chosen when the customer BOOKS the customization product
        // (normal booking flow with slot + calendar lock). If sent here, they are only noted.
        const eventDateStr = dateStrOf(req.body?.eventDate);
        const eventTime = String(req.body?.eventTime || '').trim();
        const hasSchedule = Boolean(eventDateStr && eventTime);

        // Keep only the fields the admin enabled for this seller.
        const clean = {
            decorationType: seller.quoteThemeSelection ? String(details.decorationType || '').trim() : '',
            colors: seller.quoteColorCombination ? (Array.isArray(details.colors) ? details.colors : []).map(c => String(c).trim()).filter(Boolean).slice(0, 20) : [],
            theme: seller.quoteThemeSelection ? String(details.theme || '').trim() : '',
            budget: seller.quoteBudgetSelection && Number(details.budget) > 0 ? Number(details.budget) : undefined,
            // Uploaded image: full link (https://...) or the upload's own path (/images/...).
            referencePhotoUrl: seller.quoteReferencePhotoUpload && /^(https?:\/\/|\/(?!\/))\S+$/i.test(String(details.referencePhotoUrl || '').trim()) ? String(details.referencePhotoUrl).trim() : '',
            notes: seller.quoteCustomerNotes ? String(details.notes || '').trim() : '',
        };
        const hasAny = clean.decorationType || clean.colors.length || clean.theme || clean.budget || clean.referencePhotoUrl || clean.notes;
        if (!hasAny) return handleResponse(res, 400, 'Please fill at least one customization detail.');

        const request = new CustomizationRequest({
            requestId: `CUS-${Date.now()}${Math.floor(Math.random() * 90 + 10)}`,
            customer: customerId,
            seller: sellerId,
            details: clean,
            ...(hasSchedule ? { eventDate: new Date(eventDateStr), eventTime } : {}),
            advancePaymentPercentage: Number(seller.advancePaymentPercentage) || 0,
        });

        const lines = [
            `Customization Request (${request.requestId})`,
            hasSchedule ? `Preferred Date: ${new Date(`${eventDateStr}T00:00:00`).toLocaleDateString('en-IN')} · Time: ${eventTime}` : '',
            clean.decorationType ? `Decoration Type: ${clean.decorationType}` : '',
            clean.colors.length ? `Colors: ${clean.colors.join(', ')}` : '',
            clean.theme ? `Theme: ${clean.theme}` : '',
            clean.budget ? `Budget: ${money(clean.budget)}` : '',
            clean.notes ? `Notes: ${clean.notes}` : '',
        ].filter(Boolean);
        const session = await postChatMessage({
            customerId, sellerId, sender: 'customer', text: lines.join('\n'), imageUrl: clean.referencePhotoUrl,
        });
        request.chatSession = session._id;
        await request.save();

        try {
            emitSellerNotification('EVENT_CUSTOMIZATION_REQUEST', {
                userId: sellerId,
                requestId: request._id,
                message: `New customization request ${request.requestId}. Please send your quotation.`,
            });
        } catch (e) { console.error('Customization request notification error:', e); }

        return handleResponse(res, 201, 'Customization request sent to the seller', request);
    } catch (error) {
        console.error('createCustomizationRequest error:', error);
        return handleResponse(res, 500, 'Failed to send customization request');
    }
};

// Same product fields as the customer product list, so the customization product works
// exactly like a normal product on the seller page (add, popup, plan summary, booking).
const CUSTOMIZATION_PRODUCT_FIELDS = 'name slug description sku price salePrice stock brand weight mainImage galleryImages headerId categoryId subcategoryId sellerId status approvalStatus isFeatured variants tickets ticketingSystem videoUrl createdAt deliveryCoverage isDelivery isService isRental colors cancellationPolicy cancellationRules customizationRequest customizationCustomer hsnId gstType';

// Each request + the customization products the seller made for it, and whether that
// customer's event is completed (a COMPLETED booking contains the product).
// Customer: only active products, none after the event is completed.
const attachCustomizationProducts = async (items, { forCustomer = false } = {}) => {
    if (!items.length) return items;
    const products = await Product.find({ customizationRequest: { $in: items.map(r => r._id) } })
        .select(CUSTOMIZATION_PRODUCT_FIELDS)
        .populate('hsnId', 'hsnCode gstPercentage status')
        .lean();
    const completed = products.length
        ? await EventBooking.distinct('selectedProducts.productId', { overallStatus: 'COMPLETED', 'selectedProducts.productId': { $in: products.map(p => p._id) } })
        : [];
    const completedSet = new Set(completed.map(String));
    return items.map(r => {
        const own = products.filter(p => String(p.customizationRequest) === String(r._id));
        const eventCompleted = own.some(p => completedSet.has(String(p._id)));
        const customizationProducts = forCustomer
            ? (eventCompleted ? [] : own.filter(p => p.status === 'active'))
            : own.map(p => ({ ...p, eventCompleted: completedSet.has(String(p._id)) }));
        const status = eventCompleted && !['REJECTED', 'CANCELLED'].includes(r.status) ? 'COMPLETED' : r.status;
        return { ...r, status, eventCompleted, customizationProducts };
    });
};

export const getMyCustomizationRequests = async (req, res) => {
    try {
        // ?sellerId= -> only this seller's requests (shown on that seller's Plan My Event page).
        const filter = { customer: customerIdOf(req) };
        if (req.query?.sellerId) filter.seller = String(req.query.sellerId);
        const items = await CustomizationRequest.find(filter)
            .populate('seller', `shopName name ${QUOTE_FLAGS}`)
            .sort({ createdAt: -1 })
            .lean();
        return handleResponse(res, 200, 'Customization requests fetched', await attachCustomizationProducts(items, { forCustomer: true }));
    } catch (error) {
        return handleResponse(res, 500, 'Failed to fetch customization requests');
    }
};

const loadForCustomer = async (req, res) => {
    const request = await CustomizationRequest.findById(req.params.id);
    if (!request) { handleResponse(res, 404, 'Customization request not found'); return null; }
    if (String(request.customer) !== customerIdOf(req)) { handleResponse(res, 403, 'Unauthorized'); return null; }
    return request;
};

export const respondToCustomizationQuotation = async (req, res) => {
    try {
        const request = await loadForCustomer(req, res);
        if (!request) return;
        const { action, note = '' } = req.body || {};
        if (request.status !== 'QUOTED') return handleResponse(res, 400, 'There is no quotation awaiting your response');
        const flags = await loadQuoteFlags(request.seller);
        if (action === 'REQUEST_REVISION' && !flags?.quoteQuoteRevision) {
            return handleResponse(res, 400, 'Quote revision is not available for this seller');
        }
        if (action === 'APPROVE') {
            // Date/slot is checked when the customization product is booked (same as a normal product).
            request.status = 'APPROVED';
            request.quotation.approvedAt = new Date();
            await request.save();
            notifySeller(request, `Customer approved your quotation ${money(totalOf(request))} for ${request.requestId}. Please add the customization product for this customer (Customizations > Add Customization Product).`);
        } else if (action === 'REQUEST_REVISION') {
            request.status = 'REVISION_REQUESTED';
            request.quotation.revisionNote = String(note).trim();
            request.quotation.revisionRequestedAt = new Date();
            await request.save();
            notifySeller(request, `Customer asked for a revised quotation for ${request.requestId}${note ? `: ${String(note).trim()}` : '.'}`);
        } else {
            return handleResponse(res, 400, 'Invalid action');
        }
        return handleResponse(res, 200, 'Response saved', request);
    } catch (error) {
        console.error('respondToCustomizationQuotation error:', error);
        return handleResponse(res, 500, 'Failed to respond to quotation');
    }
};

export const chooseCustomizationCOD = async (req, res) => {
    try {
        const request = await loadForCustomer(req, res);
        if (!request) return;
        if (request.status !== 'APPROVED' || (Number(request.amountPaid) || 0) > 0) {
            return handleResponse(res, 400, 'Approve the quotation first');
        }
        const slotError = await slotConflictOf(request);
        if (slotError) return handleResponse(res, 409, slotError);
        request.paymentMode = 'COD';
        request.status = 'CONFIRMED';
        await request.save();
        notifySeller(request, `Customer confirmed ${request.requestId} with Cash on Delivery (${money(totalOf(request))}).`);
        return handleResponse(res, 200, 'Confirmed with Cash on Delivery', request);
    } catch (error) {
        return handleResponse(res, 500, 'Failed to confirm COD');
    }
};

export const createCustomizationPaymentOrder = async (req, res) => {
    try {
        const request = await loadForCustomer(req, res);
        if (!request) return;
        if (!['APPROVED', 'CONFIRMED'].includes(request.status)) return handleResponse(res, 400, 'Approve the quotation first');
        const balance = balanceOf(request);
        if (balance <= 0) return handleResponse(res, 400, 'Already fully paid');
        // First payment holds the date/slot -> it must still be free.
        if (!((Number(request.amountPaid) || 0) > 0)) {
            const slotError = await slotConflictOf(request);
            if (slotError) return handleResponse(res, 409, slotError);
        }
        // First payment = advance (seller's advance %); after that = remaining balance.
        const amount = (Number(request.amountPaid) || 0) > 0 ? balance : Math.min(advanceOf(request), balance);
        const keyId = process.env.RAZORPAY_KEY_ID;
        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        if (!keyId || !keySecret) return handleResponse(res, 500, 'Payment gateway is not configured');
        const razorpay = new Razorpay({ key_id: keyId, key_secret: keySecret });
        const order = await razorpay.orders.create({
            amount: Math.round(amount * 100),
            currency: 'INR',
            receipt: `c_${String(request._id).slice(-6)}_${Date.now()}`,
        });
        return handleResponse(res, 200, 'Payment order created', { ...order, keyId, payAmount: amount });
    } catch (error) {
        console.error('createCustomizationPaymentOrder error:', error);
        return handleResponse(res, 500, 'Failed to start payment');
    }
};

export const verifyCustomizationPayment = async (req, res) => {
    try {
        const request = await loadForCustomer(req, res);
        if (!request) return;
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) return handleResponse(res, 400, 'Payment details are required');
        if ((request.razorpayPayments || []).some(p => p.paymentId === razorpay_payment_id)) {
            return handleResponse(res, 200, 'Payment already recorded', request);
        }
        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        if (!keySecret) return handleResponse(res, 500, 'Payment gateway is not configured');
        const expected = crypto.createHmac('sha256', keySecret).update(`${razorpay_order_id}|${razorpay_payment_id}`).digest('hex');
        if (expected !== razorpay_signature) return handleResponse(res, 400, 'Payment verification failed');

        const razorpay = new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: keySecret });
        const [rzpPayment, rzpOrder] = await Promise.all([
            razorpay.payments.fetch(razorpay_payment_id),
            razorpay.orders.fetch(razorpay_order_id),
        ]);
        if (rzpPayment?.order_id !== razorpay_order_id
            || !['captured', 'authorized'].includes(rzpPayment?.status)
            || !String(rzpOrder?.receipt || '').startsWith(`c_${String(request._id).slice(-6)}_`)) {
            return handleResponse(res, 400, 'Payment does not match this customization');
        }

        const amount = Math.round(Number(rzpPayment.amount || 0)) / 100;
        // First payment but the date/slot was taken meanwhile -> money back (same as bookings).
        const slotTakenNow = !((Number(request.amountPaid) || 0) > 0) && Boolean(await slotConflictOf(request));
        // Request no longer payable (rejected / cancelled), slot taken, or already fully paid -> give the money back.
        if (!['APPROVED', 'CONFIRMED'].includes(request.status) || balanceOf(request) <= 0 || slotTakenNow) {
            try {
                await razorpay.payments.refund(razorpay_payment_id, { amount: Math.round(Number(rzpPayment.amount || 0)) });
            } catch (refundError) {
                console.error('Customization refund failed:', refundError?.message || refundError);
            }
            return handleResponse(res, 409, slotTakenNow
                ? 'This date/slot was just booked by another customer. Your payment will be refunded.'
                : 'This customization can no longer be paid. Your payment will be refunded.');
        }
        request.razorpayPayments = [...(request.razorpayPayments || []), { paymentId: razorpay_payment_id, orderId: razorpay_order_id, amount, paidAt: new Date() }];
        request.amountPaid = round2((Number(request.amountPaid) || 0) + amount);
        if (!request.paymentMode) request.paymentMode = 'ONLINE';
        request.paymentStatus = request.amountPaid >= totalOf(request) - 0.5 ? 'PAID' : 'ADVANCE_PAID';
        request.status = 'CONFIRMED';
        await request.save();

        const isFull = request.paymentStatus === 'PAID';
        notifySeller(request, `${isFull ? 'Full' : 'Advance'} payment of ${money(amount)} received online for ${request.requestId}.`);
        notifyCustomer(request, `Your ${isFull ? '' : 'advance '}payment of ${money(amount)} for ${request.requestId} was successful.`);
        return handleResponse(res, 200, 'Payment successful', request);
    } catch (error) {
        console.error('verifyCustomizationPayment error:', error);
        return handleResponse(res, 500, 'Failed to verify payment');
    }
};

/* ---------------- SELLER ---------------- */

export const getSellerCustomizationRequests = async (req, res) => {
    try {
        const items = await CustomizationRequest.find({ seller: sellerIdOf(req) })
            .populate('customer', 'name phone')
            .populate('seller', QUOTE_FLAGS)
            .sort({ createdAt: -1 })
            .lean();
        return handleResponse(res, 200, 'Customization requests fetched', await attachCustomizationProducts(items));
    } catch (error) {
        return handleResponse(res, 500, 'Failed to fetch customization requests');
    }
};

const loadForSeller = async (req, res) => {
    const request = await CustomizationRequest.findById(req.params.id);
    if (!request) { handleResponse(res, 404, 'Customization request not found'); return null; }
    if (String(request.seller) !== sellerIdOf(req)) { handleResponse(res, 403, 'Unauthorized'); return null; }
    return request;
};

export const sendCustomizationQuotation = async (req, res) => {
    try {
        const request = await loadForSeller(req, res);
        if (!request) return;
        const amount = Number(req.body?.amount);
        const note = String(req.body?.note || '').trim();
        if (!Number.isFinite(amount) || amount <= 0) return handleResponse(res, 400, 'Enter a valid quotation amount');
        if (!['REQUESTED', 'REVISION_REQUESTED', 'QUOTED'].includes(request.status)) {
            return handleResponse(res, 400, 'Quotation can no longer be changed for this request');
        }
        const flags = await loadQuoteFlags(request.seller);
        if (!flags?.quoteSellerQuotation) return handleResponse(res, 400, 'Seller Quotation is not enabled for your account');
        // Customer Approval OFF -> the quotation is final, customer goes straight to payment.
        const needsApproval = Boolean(flags?.quoteCustomerApproval);
        request.quotation = { ...(request.quotation?.toObject?.() || {}), amount: round2(amount), note, sentAt: new Date(), ...(needsApproval ? {} : { approvedAt: new Date() }) };
        request.status = needsApproval ? 'QUOTED' : 'APPROVED';
        await request.save();
        await postChatMessage({
            customerId: request.customer, sellerId: request.seller, sender: 'seller',
            text: `Final Quotation (${request.requestId}): ${money(amount)}${note ? `\n${note}` : ''}\n${needsApproval ? 'Please approve it below "Send Customization Request to Seller" on this page.' : 'The seller will now add your customization product on this page.'}`,
        }).catch(() => {});
        notifyCustomer(request, `Your seller sent a final quotation of ${money(amount)} for ${request.requestId}. ${needsApproval ? 'Please review and approve it on the seller page.' : 'The seller will add your customization product on the seller page.'}`);
        return handleResponse(res, 200, 'Quotation sent to the customer', request);
    } catch (error) {
        console.error('sendCustomizationQuotation error:', error);
        return handleResponse(res, 500, 'Failed to send quotation');
    }
};

export const rejectCustomizationRequest = async (req, res) => {
    try {
        const request = await loadForSeller(req, res);
        if (!request) return;
        if (!['REQUESTED', 'QUOTED', 'REVISION_REQUESTED'].includes(request.status) || (Number(request.amountPaid) || 0) > 0) {
            return handleResponse(res, 400, 'This request cannot be rejected now (customer already approved / paid)');
        }
        request.status = 'REJECTED';
        request.sellerNote = String(req.body?.note || '').trim();
        await request.save();
        notifyCustomer(request, `Your customization request ${request.requestId} was declined by the seller${request.sellerNote ? `: ${request.sellerNote}` : '.'}`);
        return handleResponse(res, 200, 'Request rejected', request);
    } catch (error) {
        return handleResponse(res, 500, 'Failed to reject request');
    }
};

// Seller records cash: part = 'advance' (only the advance) or the whole balance.
export const confirmCustomizationCOD = async (req, res) => {
    try {
        const request = await loadForSeller(req, res);
        if (!request) return;
        // Balance cash can also be saved after "Mark as Completed" (same as bookings).
        if (!['CONFIRMED', 'COMPLETED'].includes(request.status) || request.paymentMode !== 'COD') {
            return handleResponse(res, 400, 'Customer has not confirmed this request with COD yet');
        }
        const total = totalOf(request);
        const alreadyPaid = Number(request.amountPaid) || 0;
        // First cash holds the date/slot -> it must still be free.
        if (alreadyPaid <= 0) {
            const slotError = await slotConflictOf(request);
            if (slotError) return handleResponse(res, 409, slotError);
        }
        const advance = advanceOf(request);
        const isAdvance = String(req.body?.part || '').toLowerCase() === 'advance' && alreadyPaid <= 0 && advance > 0 && advance < total;
        const cash = isAdvance ? round2(advance) : round2(Math.max(0, total - alreadyPaid));
        if (cash <= 0) return handleResponse(res, 400, 'Already fully paid');
        request.amountPaid = round2(alreadyPaid + cash);
        request.codAmountCollected = round2((Number(request.codAmountCollected) || 0) + cash);
        request.paymentStatus = isAdvance ? 'ADVANCE_PAID' : 'PAID';
        await request.save();
        notifyCustomer(request, isAdvance
            ? `Advance cash payment of ${money(cash)} for ${request.requestId} has been received by the seller. Balance due: ${money(total - cash)} (cash).`
            : `Cash payment of ${money(cash)} for ${request.requestId} has been received by the seller.`);
        return handleResponse(res, 200, 'Cash payment saved', request);
    } catch (error) {
        return handleResponse(res, 500, 'Failed to save cash payment');
    }
};

// Seller: "Mark as Completed" - only after payment is received and the booked slot has started
// (same rule as event bookings).
export const completeCustomizationRequest = async (req, res) => {
    try {
        const request = await loadForSeller(req, res);
        if (!request) return;
        if (request.status !== 'CONFIRMED' || !isCustomizationPaid(request)) {
            return handleResponse(res, 400, 'This customization can be marked as completed only after the customer has made the payment.');
        }
        if (request.eventDate) {
            const start = getEventStartIST(request);
            if (start && Date.now() < start.getTime()) {
                return handleResponse(res, 400, `You can mark this as completed only after the booked time starts (${formatIST(start)}).`);
            }
        }
        request.status = 'COMPLETED';
        request.completedAt = new Date();
        await request.save();
        notifyCustomer(request, `Your customization ${request.requestId} has been marked as completed by the seller.`);
        return handleResponse(res, 200, 'Marked as completed', request);
    } catch (error) {
        console.error('completeCustomizationRequest error:', error);
        return handleResponse(res, 500, 'Failed to mark as completed');
    }
};
