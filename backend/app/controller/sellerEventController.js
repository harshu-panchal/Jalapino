import EventBooking from '../models/event/EventBooking.js';
import GeneralBooking from '../models/event/GeneralBooking.js';
import MemberTicket from '../models/event/MemberTicket.js';
import handleResponse from '../utils/helper.js';
import { getEventEndIST, getEventStartIST, formatIST, isEventBookingCalendarLocked } from '../utils/advanceBooking.js';

// Get dashboard stats
export const getEventDashboardStats = async (req, res) => {
    try {
        const sellerId = req.user.sellerId || req.user.id;

        // Query bookings where this seller is assigned to at least one service
        const query = { "services.seller": sellerId };

        const totalReservations = await EventBooking.countDocuments(query);

        // Count pending (services status PENDING_APPROVAL)
        const pendingRequests = await EventBooking.countDocuments({
            ...query,
            "services": { $elemMatch: { seller: sellerId, status: "PENDING_APPROVAL" } }
        });

        // Count confirmed (services status ACCEPTED)
        const upcomingEvents = await EventBooking.countDocuments({
            ...query,
            "services": { $elemMatch: { seller: sellerId, status: "ACCEPTED" } }
        });

        // Find recent requests
        const recentRequestsRaw = await EventBooking.find(query)
            .sort({ createdAt: -1 })
            .limit(5)
            .populate('customer', 'name email phone')
            .lean();

        // Format for dashboard
        const recentRequests = recentRequestsRaw.map(booking => {
            const sellerService = booking.services.find(s => s.seller?.toString() === sellerId?.toString());
            let mappedStatus = 'pending';
            if (sellerService) {
                // Accepted but customer not paid yet -> still a request (same as Reservations screen).
                if (sellerService.status === 'ACCEPTED') mappedStatus = isEventBookingCalendarLocked(booking) ? 'confirmed' : 'pending';
                if (sellerService.status === 'REJECTED') mappedStatus = 'rejected';
                if (sellerService.status === 'COMPLETED') mappedStatus = 'completed';
            }

            return {
                _id: booking._id,
                type: 'event',
                bookingSource: booking.bookingSource === 'OFFLINE' ? 'OFFLINE' : 'ONLINE',
                customerInfo: {
                    name: booking.customer?.name || "Customer",
                },
                status: mappedStatus,
                eventDate: booking.eventDate,
                // Guests only if the customer actually filled them (default 1 is not real data)
                guestCount: booking.eventInfo?.noOfGuests ? booking.guestCount : null,
                createdAt: booking.createdAt
            };
        });

        // ---- Ticket bookings (GeneralBooking) from DB ----
        // Abandoned online checkouts (Pending, never paid) are not real bookings.
        const ticketQuery = {
            sellerId,
            $nor: [{ paymentMethod: 'Razorpay', bookingStatus: 'Pending' }],
        };
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        const [ticketTotal, ticketPending, ticketUpcoming, recentTicketsRawLatest, pendingQrTickets] = await Promise.all([
            GeneralBooking.countDocuments(ticketQuery),
            GeneralBooking.countDocuments({ ...ticketQuery, bookingStatus: 'Pending' }),
            GeneralBooking.countDocuments({ ...ticketQuery, bookingStatus: 'Confirmed', bookingDate: { $gte: startOfToday } }),
            GeneralBooking.find(ticketQuery)
                .sort({ createdAt: -1 })
                .limit(5)
                .populate('customerId', 'name phone')
                .populate('venueId', 'name')
                .lean(),
            // QR payments waiting for the seller's verification: always listed.
            GeneralBooking.find({ sellerId, paymentMethod: 'Physical', bookingStatus: 'Pending', paymentStatus: 'Pending' })
                .sort({ createdAt: -1 })
                .populate('customerId', 'name phone')
                .populate('venueId', 'name')
                .lean(),
        ]);
        const recentTicketsRaw = [...pendingQrTickets, ...recentTicketsRawLatest.filter(t => !pendingQrTickets.some(p => String(p._id) === String(t._id)))];
        const ticketIdsByBooking = new Map();
        if (recentTicketsRaw.length > 0) {
            const memberTickets = await MemberTicket.find({ bookingId: { $in: recentTicketsRaw.map(t => t._id) } })
                .select('bookingId ticketId')
                .lean();
            memberTickets.forEach(mt => {
                const key = String(mt.bookingId);
                ticketIdsByBooking.set(key, [...(ticketIdsByBooking.get(key) || []), mt.ticketId].filter(Boolean));
            });
        }
        const recentTickets = recentTicketsRaw.map(t => ({
            _id: t._id,
            type: 'ticket',
            customerInfo: { name: t.customerId?.name || 'Customer', phone: t.customerId?.phone || '' },
            status: String(t.bookingStatus || 'Pending').toLowerCase(),
            eventDate: t.bookingDate,
            guestCount: t.totalMembers,
            timeSlot: t.timeSlot,
            venueName: t.venueId?.name || 'Ticket',
            bookingType: t.bookingType,
            totalAmount: t.totalAmount,
            paymentMethod: t.paymentMethod,
            paymentStatus: t.paymentStatus,
            physicalPaymentRef: t.physicalPaymentRef || '',
            awaitingQrVerification: t.paymentMethod === 'Physical' && t.bookingStatus === 'Pending' && t.paymentStatus === 'Pending',
            ticketIds: ticketIdsByBooking.get(String(t._id)) || [],
            createdAt: t.createdAt
        }));

        // Events + tickets together, newest first.
        const combinedRecent = [
            // QR payments to verify stay on top (not cut by the "latest 6" limit).
            ...recentTickets.filter(t => t.awaitingQrVerification),
            ...[...recentRequests, ...recentTickets.filter(t => !t.awaitingQrVerification)]
                .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
                .slice(0, 6),
        ];

        const stats = {
            totalReservations: totalReservations + ticketTotal,
            pendingRequests: pendingRequests + ticketPending,
            upcomingEvents: upcomingEvents + ticketUpcoming,
            recentRequests: combinedRecent
        };

        return handleResponse(res, 200, 'Dashboard stats fetched successfully', stats);
    } catch (error) {
        console.error('Error fetching dashboard stats:', error);
        return handleResponse(res, 500, 'Failed to fetch dashboard stats');
    }
};

// Get all reservations for the seller
export const getEventReservations = async (req, res) => {
    try {
        const sellerId = req.user.sellerId || req.user.id;
        const bookings = await EventBooking.find({ "services.seller": sellerId })
            .populate('customer', 'name email phone')
            .sort({ createdAt: -1 })
            .lean();
        const { getOfflineUpiPart, getEventPaymentHistory } = await import('./eventBookingController.js');

        const reservations = bookings.map(booking => {
            const sellerService = booking.services.find(s => s.seller?.toString() === sellerId?.toString());
            let mappedStatus = 'pending';
            if (sellerService) {
                if (sellerService.status === 'ACCEPTED') mappedStatus = 'confirmed';
                if (sellerService.status === 'REJECTED') mappedStatus = 'rejected';
                if (sellerService.status === 'COMPLETED') mappedStatus = 'completed';
            }
            // Offline booking cancelled by the seller from the invoice (reason shown with it).
            const offlineCancelReason = booking.bookingSource === 'OFFLINE' && booking.overallStatus === 'CANCELLED' ? (booking.offlineBill?.cancelReason || '') : '';
            if (offlineCancelReason) mappedStatus = 'cancelled';

            // Convert preferences array to object for the frontend modal
            const customerPreferences = {};
            if (sellerService && sellerService.preferences) {
                sellerService.preferences.forEach(pref => {
                    customerPreferences[pref.fieldName] = pref.value;
                });
            }

            const eventInfo = booking.eventInfo || {};
            const contactName = eventInfo.primaryContactName || eventInfo.name || (eventInfo.bookingType === 'corporate' ? (eventInfo.corporateCompanyName || eventInfo.corporateContactPerson) : eventInfo.coupleNames) || booking.customer?.name || "Customer";
            const contactPhone = eventInfo.primaryPhone || eventInfo.corporateMobile || booking.customer?.phone || "";

            const totalAmount = booking.totalAmount || (sellerService ? sellerService.amount : 0);
            const advancePercentage = (booking.advancePaymentPercentage && booking.advancePaymentPercentage > 0) ? booking.advancePaymentPercentage : 30;
            const advanceAmount = (booking.advancePaymentAmount !== undefined && booking.advancePaymentAmount !== null && Number(booking.advancePaymentAmount) > 0)
                ? booking.advancePaymentAmount
                : Math.round((Number(totalAmount || 0) * advancePercentage) / 100);

            return {
                _id: booking._id,
                bookingId: booking.bookingId,
                bookingSource: booking.bookingSource === 'OFFLINE' ? 'OFFLINE' : 'ONLINE',
                eventType: booking.eventType,
                // Top of the card/popup: the user (account) who made the booking, from DB.
                customerInfo: {
                    name: booking.customer?.name || contactName,
                    phone: booking.customer?.phone || contactPhone,
                    email: booking.customer?.email || ""
                },
                status: mappedStatus,
                eventDate: booking.eventDate,
                eventTime: booking.eventTime,
                remarks: booking.remarks,
                // Guests only if the customer actually filled them (default 1 is not real data)
                guestCount: booking.eventInfo?.noOfGuests ? booking.guestCount : null,
                location: booking.location,
                eventInfo: booking.eventInfo || {},
                selectedProducts: booking.selectedProducts || [],
                advancePaymentAmount: advanceAmount,
                advancePaymentPercentage: advancePercentage,
                paymentStatus: booking.paymentStatus || 'PENDING',
                paymentMode: booking.paymentMode || 'COD',
                physicalPaymentRef: booking.physicalPaymentRef || '',
                // Money already received (verified online + COD cash) so the seller
                // sees the correct COD amount to collect.
                amountPaid: Number(booking.amountPaid) || 0,
                codAmountCollected: Number(booking.codAmountCollected) || 0,
                // Online booking: amount the seller asked the customer to pay now (null = no request).
                balanceRequest: booking.bookingSource !== 'OFFLINE' && Number(booking.balanceRequest?.amount) > 0 ? booking.balanceRequest : null,
                // Online booking: each amount received (mode + date & time), same list as the customer's Orders.
                paymentHistory: booking.bookingSource !== 'OFFLINE' ? getEventPaymentHistory(booking) : [],
                // Offline booking: the Physical Payment part of codAmountCollected (the rest is cash).
                ...(booking.bookingSource === 'OFFLINE' ? { offlineUpi: getOfflineUpiPart(booking) } : {}),
                overallStatus: booking.overallStatus || 'PENDING',
                // Why the booking was closed automatically (another customer paid for the slot).
                closedReason: ['Slot booked by another customer (payment done).', 'Payment not done within the booking buffer time. Please book again.'].includes(sellerService?.sellerNotes) ? sellerService.sellerNotes : (offlineCancelReason ? `Cancelled: ${offlineCancelReason}` : ''),
                multipleEvents: booking.multipleEvents || [],
                customerPreferences: customerPreferences,
                sellerRating: booking.sellerRating || sellerService?.rating || 0,
                sellerReview: booking.sellerReview || sellerService?.review || '',
                sellerReviewedAt: booking.sellerReviewedAt || null,
                createdAt: booking.createdAt,
                amount: totalAmount,
                totalAmount: totalAmount
            };
        });

        return handleResponse(res, 200, 'Reservations fetched successfully', reservations);
    } catch (error) {
        console.error('Error fetching reservations:', error);
        return handleResponse(res, 500, 'Failed to fetch reservations');
    }
};

// Update reservation status (Accept/Reject)
export const updateReservationStatus = async (req, res) => {
    try {
        const sellerId = req.user.sellerId || req.user.id;
        const { id } = req.params;
        const { status } = req.body;

        const validStatuses = ['pending', 'active', 'confirmed', 'completed', 'cancelled', 'rejected'];
        if (!validStatuses.includes(status)) {
            return handleResponse(res, 400, 'Invalid status');
        }

        const booking = await EventBooking.findOne({ _id: id, "services.seller": sellerId });
        if (!booking) {
            return handleResponse(res, 404, 'Reservation not found');
        }

        // Service can be marked completed only after the booked slot's start date & time.
        if (status === 'completed') {
            // Only a CONFIRMED (paid) booking can be completed.
            if (!isEventBookingCalendarLocked(booking)) {
                return handleResponse(res, 400, 'This booking can be marked as completed only after the customer has made the payment.');
            }
            const eventStart = getEventStartIST(booking);
            if (eventStart && Date.now() < eventStart.getTime()) {
                return handleResponse(res, 400, `You can mark this booking as completed only after the event starts (${formatIST(eventStart)}).`);
            }
        }

        // Map frontend status back to schema status
        let newStatus = 'PENDING_APPROVAL';
        if (status === 'confirmed' || status === 'active') newStatus = 'ACCEPTED';
        if (status === 'rejected' || status === 'cancelled') newStatus = 'REJECTED';
        if (status === 'completed') newStatus = 'COMPLETED';

        // Update ALL services for this seller in the booking
        let updatedAny = false;
        booking.services.forEach(s => {
            if (s.seller?.toString() === sellerId?.toString()) {
                s.status = newStatus;
                updatedAny = true;
            }
        });

        if (updatedAny) {
            // --- ORCHESTRATION ENGINE ---
            const allAccepted = booking.services.every(s => s.status === 'ACCEPTED');
            const anyRejected = booking.services.some(s => s.status === 'REJECTED');
            const allCompleted = booking.services.every(s => s.status === 'COMPLETED');

            if (anyRejected) {
                // If any seller rejects, notify customer so they can pick alternative
                try {
                    const { emitCustomerNotification } = await import('../modules/notifications/notification.service.js');
                    emitCustomerNotification('EVENT_BOOKING_REJECTED', {
                        userId: booking.customer,
                        bookingId: booking._id,
                        message: `One of your requested providers has rejected the booking. Please select an alternative.`
                    });
                } catch (e) { console.log('Notification error', e) }
            } else if (allAccepted && booking.overallStatus !== 'COMPLETED') {
                // ALL SELLERS APPROVED! PAYMENT ENABLED.
                booking.overallStatus = 'PAYMENT_PENDING';
                try {
                    const { emitCustomerNotification } = await import('../modules/notifications/notification.service.js');
                    // Name of the seller who approved (from DB) instead of "All providers".
                    const approvedSeller = await import('../models/seller.js').then(m => m.default.findById(sellerId).select('shopName businessName name').lean()).catch(() => null);
                    const approvedSellerName = approvedSeller?.shopName || approvedSeller?.businessName || approvedSeller?.name || 'The seller';
                    emitCustomerNotification('EVENT_BOOKING_APPROVED', {
                        userId: booking.customer,
                        bookingId: booking._id,
                        message: `${approvedSellerName} has approved your booking! You can now proceed to payment.`
                    });
                } catch (e) { console.log('Notification error', e) }
            } else if (newStatus === 'COMPLETED') {
                booking.overallStatus = allCompleted ? 'COMPLETED' : 'IN_PROGRESS';
                if (allCompleted && !booking.completedAt) {
                    booking.completedAt = new Date();
                }

                if (allCompleted && booking.paymentStatus === 'ADVANCE_PAID') {
                    try {
                        const Setting = await import('../models/setting.js').then(m => m.default);
                        const globalSettings = await Setting.findOne({}).lean();
                        const advancePercent = globalSettings?.bookingControl?.advanceBookingLimitPercent ?? 20;
                        const advancePaid = Math.round((Number(booking.totalAmount || 0) * advancePercent) / 100);
                        // Offline booking: the real unpaid balance (Udhar). Online: as before.
                        const remainingAmount = booking.bookingSource === 'OFFLINE'
                            ? Math.round(Math.max(0, Number(booking.totalAmount || 0) - Number(booking.amountPaid || 0)) * 100) / 100
                            : Math.max(0, Number(booking.totalAmount || 0) - advancePaid);

                        if (remainingAmount > 0) {
                            const { emitCustomerNotification } = await import('../modules/notifications/notification.service.js');
                            const { NOTIFICATION_EVENTS } = await import('../modules/notifications/notification.constants.js');
                            emitCustomerNotification(NOTIFICATION_EVENTS.EVENT_BOOKING_REMAINING_PAYMENT_DUE, {
                                userId: booking.customer,
                                bookingId: booking._id,
                                message: `Your event service has started / been delivered by the seller. Please pay the remaining balance of ₹${remainingAmount}.`,
                                data: { remainingAmount },
                            });
                        }
                    } catch (notificationError) {
                        console.error('Remaining payment notification error:', notificationError);
                    }
                }

                // --- GENERATE PAYOUT ---
                try {
                    const Setting = await import('../models/setting.js').then(m => m.default);
                    const EventPayout = await import('../models/event/EventPayout.js').then(m => m.default);
                    const Seller = await import('../models/seller.js').then(m => m.default);

                    const globalSettings = await Setting.findOne({});
                    const globalEventFee = globalSettings?.eventPlatformFee ?? 10;

                    for (const service of booking.services) {
                        if (service.status === 'COMPLETED' || service.status === 'ACCEPTED' || service.status === 'CONFIRMED') {
                            const seller = await Seller.findById(service.seller);
                            const commissionRate = seller?.commissionRate || globalEventFee;

                            const validServicesCount = booking.services.filter(s => ['COMPLETED', 'ACCEPTED', 'CONFIRMED'].includes(s.status)).length;
                            const serviceAmount = booking.totalAmount / (validServicesCount || 1);

                            const commissionDeducted = (serviceAmount * commissionRate) / 100;
                            const netPayoutAmount = serviceAmount - commissionDeducted;

                            const existingPayout = await EventPayout.findOne({ bookingId: booking._id, sellerId: service.seller });
                            if (!existingPayout) {
                                await EventPayout.create({
                                    sellerId: service.seller,
                                    bookingId: booking._id,
                                    totalAmount: serviceAmount,
                                    commissionRate: commissionRate,
                                    commissionDeducted: commissionDeducted,
                                    netPayoutAmount: netPayoutAmount,
                                    paymentMode: booking.paymentMode || 'COD',
                                    status: 'PENDING'
                                });
                            }
                        }
                    }
                } catch (payoutErr) {
                    console.error("Payout generation error:", payoutErr);
                }
            }

            await booking.save();
        }

        // --- RELIABILITY ENGINE ---
        try {
            if (newStatus === 'ACCEPTED' || newStatus === 'REJECTED') {
                const sellerDoc = await import('../models/seller.js').then(m => m.default.findById(sellerId));
                if (sellerDoc) {
                    const responseTimeMins = Math.round((Date.now() - booking.createdAt.getTime()) / 60000);
                    const newTotal = (sellerDoc.totalRequests || 0) + 1;

                    let newAccepted = sellerDoc.acceptedRequests || 0;
                    let newRejected = sellerDoc.rejectedRequests || 0;
                    let newAvgResponse = sellerDoc.avgResponseTimeMins || 0;

                    if (newStatus === 'ACCEPTED') {
                        newAccepted++;
                        newAvgResponse = Math.round(((sellerDoc.avgResponseTimeMins || 0) * (newTotal - 1) + responseTimeMins) / newTotal);
                    } else if (newStatus === 'REJECTED') {
                        newRejected++;
                    }

                    const reliability = Math.round((newAccepted / newTotal) * 100);

                    await import('../models/seller.js').then(m => m.default.findByIdAndUpdate(sellerId, {
                        totalRequests: newTotal,
                        acceptedRequests: newAccepted,
                        rejectedRequests: newRejected,
                        avgResponseTimeMins: newAvgResponse,
                        reliabilityScore: reliability
                    }));
                }
            }
        } catch (e) {
            console.error("Reliability Engine error:", e);
        }
        // --------------------------

        return handleResponse(res, 200, 'Reservation status updated successfully', { _id: booking._id, status });
    } catch (error) {
        console.error('Error updating reservation status:', error);
        return handleResponse(res, 500, 'Failed to update reservation status');
    }
};

// Confirm COD payment by seller
// Physical / QR payment NOT found by the seller -> booking goes back to
// "payment pending" so the customer can pay again (online / COD / QR).
export const rejectPhysicalPayment = async (req, res) => {
    try {
        const sellerId = req.user.sellerId || req.user.id;
        const booking = await EventBooking.findOne({ _id: req.params.id, "services.seller": sellerId });
        if (!booking) return handleResponse(res, 404, 'Reservation not found');
        // Online booking: QR payment of the seller's request not found -> the request is open again (customer pays again).
        if (req.body?.balanceRequest) {
            if (booking.bookingSource === 'OFFLINE' || booking.balanceRequest?.mode !== 'PHYSICAL') {
                return handleResponse(res, 400, 'This booking is not waiting for QR payment verification.');
            }
            const utr = booking.balanceRequest.utr || '-';
            booking.balanceRequest = { amount: booking.balanceRequest.amount, requestedAt: booking.balanceRequest.requestedAt };
            await booking.save();
            try {
                const { emitCustomerNotification } = await import('../modules/notifications/notification.service.js');
                emitCustomerNotification('EVENT_BOOKING_REMAINING_PAYMENT_DUE', {
                    userId: booking.customer,
                    bookingId: booking._id,
                    messageCreatedAt: new Date().toISOString(),
                    title: 'QR Payment Not Received',
                    message: `The seller could not find your QR payment (UTR: ${utr}) for booking ${booking.bookingId || ''}. Please pay again in My Orders.`,
                });
            } catch (e) { console.error('QR not received notification error:', e); }
            return handleResponse(res, 200, 'Marked as not received. Customer asked to pay again.', booking);
        }
        if (booking.paymentMode !== 'PHYSICAL' || (Number(booking.amountPaid) || 0) > 0 || booking.overallStatus !== 'CONFIRMED') {
            return handleResponse(res, 400, 'This booking is not waiting for QR payment verification.');
        }
        const utr = booking.physicalPaymentRef || '-';
        booking.overallStatus = 'PAYMENT_PENDING';
        booking.paymentMode = undefined;
        booking.physicalPaymentRef = undefined;
        await booking.save();
        try {
            const { emitCustomerNotification } = await import('../modules/notifications/notification.service.js');
            emitCustomerNotification('EVENT_BOOKING_REMAINING_PAYMENT_DUE', {
                userId: booking.customer,
                bookingId: booking._id,
                title: 'QR Payment Not Received',
                message: `The seller could not find your QR payment (UTR: ${utr}) for booking ${booking.bookingId || ''}. Please complete the payment again in My Orders.`,
            });
        } catch (e) { console.error('QR not received notification error:', e); }
        return handleResponse(res, 200, 'Marked as not received. Customer asked to pay again.', booking);
    } catch (error) {
        console.error('rejectPhysicalPayment error:', error);
        return handleResponse(res, 500, 'Failed to update payment');
    }
};

// Online booking: the seller asks the customer to pay an amount now ("Custom" part or the full "Balance Amount").
// The customer pays it online from My Orders (same Razorpay payment); it is added to the booking.
export const requestEventBalancePayment = async (req, res) => {
    try {
        const sellerId = req.user.sellerId || req.user.id;
        const booking = await EventBooking.findOne({ _id: req.params.id, "services.seller": sellerId });
        if (!booking) return handleResponse(res, 404, 'Reservation not found');
        if (booking.bookingSource === 'OFFLINE' || !['CONFIRMED', 'COMPLETED'].includes(booking.overallStatus)) {
            return handleResponse(res, 400, 'Payment request is only for confirmed or completed online bookings.');
        }
        const balance = Math.round(((Number(booking.totalAmount) || 0) - (Number(booking.amountPaid) || 0)) * 100) / 100;
        if (!(balance > 0)) return handleResponse(res, 400, 'No balance is due for this booking.');
        const amount = Math.round((Number(req.body?.amount) || 0) * 100) / 100;
        if (!(amount >= 1) || amount > balance) {
            return handleResponse(res, 400, `Enter an amount between ₹1 and ₹${balance.toLocaleString('en-IN')}.`);
        }
        const Seller = (await import('../models/seller.js')).default;
        const seller = await Seller.findById(sellerId).select('acceptsRazorpay acceptsCOD physicalPaymentEnabled balanceRequestEnabled').lean();
        // Admin (Seller Review / Seller Active): "To be Received Amount" ON for this seller.
        if (seller?.balanceRequestEnabled !== true) return handleResponse(res, 400, 'Payment request is not enabled for your shop.');
        // At least one way to pay it: Online (Razorpay), Cash (COD) or QR (Physical Payment).
        if (seller?.acceptsRazorpay === false && seller?.acceptsCOD === false && !seller?.physicalPaymentEnabled) return handleResponse(res, 400, 'No payment option is enabled for your shop.');
        if (booking.balanceRequest?.mode === 'PHYSICAL') return handleResponse(res, 400, 'The customer has submitted a QR payment for the last request. Please verify it first.');
        booking.balanceRequest = { amount, requestedAt: new Date() };
        await booking.save();
        try {
            const { emitCustomerNotification } = await import('../modules/notifications/notification.service.js');
            emitCustomerNotification('EVENT_BOOKING_REMAINING_PAYMENT_DUE', {
                userId: booking.customer,
                bookingId: booking._id,
                // Each new request is its own notification (not skipped as a duplicate of the earlier request).
                messageCreatedAt: new Date(booking.balanceRequest.requestedAt).toISOString(),
                title: 'Payment Requested',
                message: `The seller has requested ₹${amount.toLocaleString('en-IN')} for booking ${booking.bookingId || ''}. Please pay from My Orders.`,
            });
        } catch (e) { console.error('Payment request notification error:', e); }
        return handleResponse(res, 200, 'Payment request sent to the customer.', { balanceRequest: booking.balanceRequest });
    } catch (error) {
        console.error('requestEventBalancePayment error:', error);
        return handleResponse(res, 500, 'Failed to send the payment request');
    }
};

export const confirmCODPayment = async (req, res) => {
    try {
        const sellerId = req.user.sellerId || req.user.id;
        const { id } = req.params;

        const booking = await EventBooking.findOne({ _id: id, "services.seller": sellerId });
        if (!booking) {
            return handleResponse(res, 404, 'Reservation not found');
        }

        if (booking.overallStatus === 'CANCELLED') {
            return handleResponse(res, 400, 'Booking is cancelled');
        }
        // Online booking: the seller's payment request paid in Cash / QR (customer's choice) -> only that amount is saved.
        if (req.body?.balanceRequest) {
            const reqd = booking.balanceRequest || {};
            const due = Math.round(((Number(booking.totalAmount) || 0) - (Number(booking.amountPaid) || 0)) * 100) / 100;
            const part = Math.round(Math.min(Number(reqd.cashAmount) || 0, due) * 100) / 100;
            if (booking.bookingSource === 'OFFLINE' || !['COD', 'PHYSICAL'].includes(reqd.mode) || !(part > 0)) {
                return handleResponse(res, 400, 'This booking is not waiting for a cash / QR payment.');
            }
            const viaQr = reqd.mode === 'PHYSICAL';
            booking.amountPaid = Math.round(((Number(booking.amountPaid) || 0) + part) * 100) / 100;
            booking.codAmountCollected = Math.round(((Number(booking.codAmountCollected) || 0) + part) * 100) / 100;
            booking.cashPayments = [...(booking.cashPayments || []), { mode: viaQr ? 'UPI' : 'Cash', amount: part, at: new Date() }];
            booking.paymentStatus = booking.amountPaid >= (Number(booking.totalAmount) || 0) - 0.5 ? 'PAID' : 'ADVANCE_PAID';
            booking.balanceRequest = undefined;
            await booking.save();
            try {
                const { emitCustomerNotification } = await import('../modules/notifications/notification.service.js');
                emitCustomerNotification('EVENT_BOOKING_PAYMENT_CONFIRMED', {
                    userId: booking.customer,
                    bookingId: booking._id,
                    messageCreatedAt: new Date().toISOString(),
                    message: `${viaQr ? `QR payment (UTR: ${reqd.utr || '-'})` : 'Cash payment'} of ₹${part.toLocaleString('en-IN')} for booking ${booking.bookingId} has been received by the seller.`,
                });
            } catch (e) { console.error('Request payment notification error:', e); }
            return handleResponse(res, 200, `₹${part.toLocaleString('en-IN')} saved as received.`, booking);
        }
        const { isEventBookingCalendarLocked } = await import('../utils/advanceBooking.js');
        const wasLockedBeforeCash = isEventBookingCalendarLocked(booking);
        // Record the cash the seller collected (the unpaid balance), once.
        // Any online (Razorpay) part is already in amountPaid.
        const total = Number(booking.totalAmount) || 0;
        // part = 'advance': seller got only the ADVANCE in cash (same advance as online).
        // Otherwise: the whole unpaid balance in cash (as before).
        const alreadyPaid = Number(booking.amountPaid) || 0;
        const advancePct = Number(booking.advancePaymentPercentage) > 0 ? Number(booking.advancePaymentPercentage) : 30;
        const advanceAmount = Number(booking.advancePaymentAmount) > 0
            ? Number(booking.advancePaymentAmount)
            : Math.round((total * advancePct) / 100);
        const isAdvance = String(req.body?.part || '').toLowerCase() === 'advance'
            && alreadyPaid <= 0 && advanceAmount > 0 && advanceAmount < total;
        const codPart = isAdvance
            ? Math.round(advanceAmount * 100) / 100
            : Math.round(Math.max(0, total - alreadyPaid) * 100) / 100;
        // Offline booking: the seller chooses how the balance was received (Cash / Physical Payment), so the bill shows the right mode.
        const offlineMode = booking.bookingSource === 'OFFLINE' && booking.offlineBill && ['CASH', 'PHYSICAL'].includes(req.body?.mode) ? req.body.mode : '';
        let offlineUpi = 0;
        if (offlineMode) {
            const { getOfflineUpiPart } = await import('./eventBookingController.js');
            if (offlineMode === 'PHYSICAL') {
                const Seller = (await import('../models/seller.js')).default;
                const seller = await Seller.findById(sellerId).select('physicalPaymentOfflineEnabled').lean();
                if (!seller?.physicalPaymentOfflineEnabled) return handleResponse(res, 400, 'Physical Payment UPI is not allowed for this seller');
            }
            offlineUpi = Math.round((getOfflineUpiPart(booking) + (offlineMode === 'PHYSICAL' ? codPart : 0)) * 100) / 100;
        }
        // Offline booking: this amount in the payment history (mode, amount, date & time) for the bill.
        const offlinePayLog = booking.bookingSource === 'OFFLINE' && booking.offlineBill && codPart > 0
            ? [...(await import('./eventBookingController.js')).getOfflinePaymentLog(booking), { mode: offlineMode === 'PHYSICAL' || (!offlineMode && booking.paymentMode === 'PHYSICAL' && booking.physicalPaymentRef) ? 'UPI' : 'Cash', amount: codPart, at: new Date() }]
            : null;
        // Online booking: this Cash (COD) / QR amount in the payment history (mode, amount, date & time).
        if (!offlinePayLog && booking.bookingSource !== 'OFFLINE' && codPart > 0) {
            booking.cashPayments = [...(booking.cashPayments || []), { mode: booking.paymentMode === 'PHYSICAL' && booking.physicalPaymentRef ? 'UPI' : 'Cash', amount: codPart, at: new Date() }];
        }
        if (codPart > 0) {
            booking.amountPaid = Math.round(((Number(booking.amountPaid) || 0) + codPart) * 100) / 100;
            booking.codAmountCollected = Math.round(((Number(booking.codAmountCollected) || 0) + codPart) * 100) / 100;
        }
        if (offlineMode && codPart > 0) {
            booking.offlineBill = { ...booking.offlineBill, upi: offlineUpi };
            booking.markModified('offlineBill');
            // Same rule as when the bill is made: only Physical Payment = PHYSICAL, otherwise COD.
            booking.paymentMode = offlineUpi > 0 && Math.abs(offlineUpi - Number(booking.amountPaid)) < 0.01 ? 'PHYSICAL' : 'COD';
        }
        // Offline booking: date & time of this amount received (bill / PDF).
        if (booking.bookingSource === 'OFFLINE' && booking.offlineBill && codPart > 0) {
            booking.offlineBill = { ...booking.offlineBill, lastPaidAt: new Date(), payments: offlinePayLog };
            booking.markModified('offlineBill');
        }
        if (!booking.refundBaseEventDate) {
            booking.refundBaseEventDate = booking.eventDate;
            booking.refundBaseEventTime = booking.eventTime;
        }
        const wasAlreadyPaid = booking.paymentStatus === 'PAID';
        booking.paymentStatus = isAdvance ? 'ADVANCE_PAID' : 'PAID';
        if (booking.overallStatus === 'PENDING' || booking.overallStatus === 'PAYMENT_PENDING') {
            booking.overallStatus = 'CONFIRMED';
        }
        await booking.save();
        // Booking just got paid -> close other unpaid bookings that no longer fit this slot.
        if (!wasLockedBeforeCash) {
            const { closeConflictingUnpaidBookings } = await import('./eventBookingController.js');
            await closeConflictingUnpaidBookings(booking);
        }

        // Payment done (cash) -> customer gets a notification (no ringtone). Sent once.
        if (!wasAlreadyPaid && codPart > 0) {
            try {
                const { emitCustomerNotification } = await import('../modules/notifications/notification.service.js');
                emitCustomerNotification('EVENT_BOOKING_PAYMENT_CONFIRMED', {
                    userId: booking.customer,
                    bookingId: booking._id,
                    message: offlineMode
                        ? `${offlineMode === 'PHYSICAL' ? 'Physical Payment UPI' : 'Cash payment'} of ₹${codPart.toLocaleString('en-IN')} for booking ${booking.bookingId} has been received by the seller.`
                        : booking.paymentMode === 'PHYSICAL'
                        // QR payment verified by the seller (same save, different text).
                        ? `Your QR payment of ₹${codPart.toLocaleString('en-IN')} (UTR: ${booking.physicalPaymentRef || '-'}) for booking ${booking.bookingId} was verified by the seller. Your booking is confirmed.${total - (Number(booking.amountPaid) || 0) > 0 ? ` Balance due: ₹${Math.max(0, total - (Number(booking.amountPaid) || 0)).toLocaleString('en-IN')}.` : ''}`
                        : isAdvance
                        ? `Advance cash payment of ₹${codPart.toLocaleString('en-IN')} for booking ${booking.bookingId} has been received by the seller. Balance due: ₹${Math.max(0, total - codPart).toLocaleString('en-IN')} (cash).`
                        : `Cash payment of ₹${codPart.toLocaleString('en-IN')} for booking ${booking.bookingId} has been received by the seller.`
                });
            } catch (notifyError) {
                console.error('COD payment notification error:', notifyError);
            }
        }

        return handleResponse(res, 200, 'COD payment confirmed successfully', {
            _id: booking._id,
            paymentStatus: booking.paymentStatus,
            overallStatus: booking.overallStatus,
            amountPaid: Number(booking.amountPaid) || 0,
            codAmountCollected: Number(booking.codAmountCollected) || 0,
            ...(offlineMode ? { paymentMode: booking.paymentMode, offlineUpi } : {})
        });
    } catch (error) {
        console.error('Error confirming COD payment:', error);
        return handleResponse(res, 500, 'Failed to confirm COD payment');
    }
};
