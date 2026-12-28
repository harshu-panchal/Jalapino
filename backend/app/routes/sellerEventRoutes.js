import express from 'express';
import { getEventDashboardStats, getEventReservations, updateReservationStatus, confirmCODPayment, rejectPhysicalPayment, requestEventBalancePayment } from '../controller/sellerEventController.js';
import { verifyToken } from '../middleware/authMiddleware.js';

const router = express.Router();

// All routes here should be protected with seller token
router.get('/dashboard', verifyToken, getEventDashboardStats);
router.get('/reservations', verifyToken, getEventReservations);
router.put('/reservations/:id/status', verifyToken, updateReservationStatus);
router.put('/reservations/:id/confirm-cod', verifyToken, confirmCODPayment);
// Physical / QR payment not received (Received = confirm-cod above)
router.put('/reservations/:id/physical-not-received', verifyToken, rejectPhysicalPayment);
// Online booking: ask the customer to pay an amount now (paid online from My Orders)
router.put('/reservations/:id/balance-request', verifyToken, requestEventBalancePayment);

export default router;
