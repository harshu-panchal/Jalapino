import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import CircularProgress from '@mui/material/CircularProgress';
import axiosInstance from '@core/api/axios';
import { useAuth } from '@core/context/AuthContext';
import PlanMyEventPage from '../../../customer/pages/events/PlanMyEventPage';

// Offline Booking: the seller books for a walk-in customer on the SAME Plan My Event
// page as online booking (same event type / date / time, event details, products,
// admin access and slot locking). The seller record comes from the same API.
const OfflineBooking = () => {
    const navigate = useNavigate();
    const { user } = useAuth();
    const [seller, setSeller] = useState(null);
    const [status, setStatus] = useState('loading');

    useEffect(() => {
        const myId = String(user?._id || user?.id || '');
        const searchText = user?.shopName || user?.name || '';
        if (!myId || !searchText) { setStatus('error'); return undefined; }
        let cancelled = false;
        axiosInstance.get('/events/sellers/search', { params: { q: searchText, offline: '1' } })
            .then((res) => {
                if (cancelled) return;
                const list = Array.isArray(res.data?.result) ? res.data.result : [];
                const me = list.find(s => String(s._id) === myId);
                if (!me) { setStatus('error'); return; }
                setSeller(me);
                setStatus('ready');
            })
            .catch(() => { if (!cancelled) setStatus('error'); });
        return () => { cancelled = true; };
    }, [user?._id, user?.id, user?.shopName, user?.name]);

    if (status === 'loading') {
        return (
            <div className="flex flex-col items-center justify-center py-24">
                <CircularProgress sx={{ color: '#8b5cf6' }} />
                <p className="text-slate-500 text-xs mt-3">Loading offline booking...</p>
            </div>
        );
    }

    if (status === 'error' || !seller) {
        return (
            <div className="max-w-xl mx-auto mt-16 text-center bg-white rounded-2xl border border-slate-200 p-8">
                <p className="text-sm font-bold text-slate-700">Offline booking is not available right now.</p>
                <p className="text-xs text-slate-500 mt-1">Your shop must be active and visible in Plan My Event.</p>
            </div>
        );
    }

    return (
        <PlanMyEventPage offlineSeller={seller} onOfflineBack={() => navigate('/seller')} />
    );
};

export default OfflineBooking;
