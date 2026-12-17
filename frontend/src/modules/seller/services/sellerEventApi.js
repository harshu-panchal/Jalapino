import axiosInstance from '@core/api/axios';

export const sellerEventApi = {
    // Get dashboard stats
    getDashboardStats: async () => {
        try {
            const response = await axiosInstance.get('/seller/events/dashboard');
            return response.data?.results || response.data?.data || response.data?.result || response.data;
        } catch (error) {
            console.error('Error fetching dashboard stats:', error);
            throw error;
        }
    },

    // Get all reservations
    getReservations: async () => {
        try {
            const response = await axiosInstance.get('/seller/events/reservations');
            return response.data?.results || response.data?.data || response.data?.result || response.data || [];
        } catch (error) {
            console.error('Error fetching reservations:', error);
            throw error;
        }
    },

    // Update reservation status (Accept/Reject/Complete)
    updateReservationStatus: async (id, status) => {
        try {
            const response = await axiosInstance.put(`/seller/events/reservations/${id}/status`, { status });
            return response.data;
        } catch (error) {
            console.error('Error updating reservation status:', error);
            throw error;
        }
    },

    // Confirm COD payment
    // part = 'advance' -> only the advance received in cash; otherwise the full balance.
    confirmCODPayment: async (id, part) => {
        try {
            const response = await axiosInstance.put(`/seller/events/reservations/${id}/confirm-cod`, part ? { part } : {});
            return response.data;
        } catch (error) {
            console.error('Error confirming COD payment:', error);
            throw error;
        }
    },

    // Physical / QR payment not received by the seller -> customer pays again.
    rejectPhysicalPayment: async (id) => {
        const response = await axiosInstance.put(`/seller/events/reservations/${id}/physical-not-received`);
        return response.data;
    },

    // Offline booking only: change product quantities (date, time and rates stay the same).
    updateOfflineQuantities: async (id, quantities, confirmReturn = false) => {
        const response = await axiosInstance.put(`/seller/offline-bookings/${id}/quantities`, { quantities, confirmReturn });
        return response.data;
    }
};
