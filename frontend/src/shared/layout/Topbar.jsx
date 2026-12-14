import React from 'react';
import { useAuth } from '@core/context/AuthContext';
import {
    HiOutlineLogout,
    HiOutlineUserCircle,
    HiOutlineBell,
    HiOutlineSearch,
    HiOutlineMenu,
    HiOutlineArrowLeft
} from 'react-icons/hi';
import { useNavigate, useLocation } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { sellerApi } from '@/modules/seller/services/sellerApi';
import { adminApi } from '@/modules/admin/services/adminApi';
import { AnimatePresence } from 'framer-motion';
import NotificationPopup from './NotificationPopup';
import { toast } from 'sonner';

import { useSettings } from '@core/context/SettingsContext';
import { onNotificationNew } from '@core/services/orderSocket';
import { getNotificationSeenAt, markNotificationsSeen, countUnseenNotifications } from '@core/utils/notificationSeen';

const Topbar = ({ onMenuClick }) => {
    const { user, logout, role, token } = useAuth();
    const { settings } = useSettings();
    const navigate = useNavigate();
    const location = useLocation();

    const appName = settings?.appName || 'App';
    const logoUrl = '/logo2.png';

    const [searchQuery, setSearchQuery] = React.useState('');
    const [notifications, setNotifications] = React.useState([]);
    const [unreadCount, setUnreadCount] = React.useState(0);
    const [showNotifications, setShowNotifications] = React.useState(false);
    const notificationRef = React.useRef(null);

    const isSeller = location.pathname.startsWith('/seller');
    const isAdmin = location.pathname.startsWith('/admin');

    // Seller / admin bell: Facebook-style - opening the bell clears the badge, only newer ones count after.
    const seenScope = isSeller ? 'seller' : isAdmin ? 'admin' : '';
    const [panelSeenAt, setPanelSeenAt] = React.useState(() => (seenScope ? getNotificationSeenAt(seenScope, token) : 0));
    React.useEffect(() => { if (seenScope) setPanelSeenAt(getNotificationSeenAt(seenScope, token)); }, [seenScope, token]);
    React.useEffect(() => {
        if (seenScope && showNotifications) setPanelSeenAt(markNotificationsSeen(seenScope, token, notifications));
    }, [seenScope, showNotifications, notifications, token]);
    const badgeCount = seenScope ? countUnseenNotifications(notifications, panelSeenAt, unreadCount) : unreadCount;

    const handleSearchSubmit = (e) => {
        e?.preventDefault();
        const q = (searchQuery || '').trim();
        if (!q) return;
        if (isSeller) {
            navigate(`/seller/products?q=${encodeURIComponent(q)}`);
        } else if (isAdmin) {
            if (location.pathname.startsWith('/admin/products')) {
                navigate(`/admin/products?q=${encodeURIComponent(q)}`);
            } else if (location.pathname.startsWith('/admin/customers')) {
                navigate(`/admin/customers?q=${encodeURIComponent(q)}`);
            } else {
                navigate(`/admin/orders/all?q=${encodeURIComponent(q)}`);
            }
        }
    };

    // Stable refs so the socket / visibility listeners don't need to
    // re-bind whenever React re-renders the topbar for unrelated reasons.
    const isSellerRef = React.useRef(isSeller);
    const isAdminRef = React.useRef(isAdmin);
    React.useEffect(() => { isSellerRef.current = isSeller; }, [isSeller]);
    React.useEffect(() => { isAdminRef.current = isAdmin; }, [isAdmin]);

    const fetchNotifications = React.useCallback(async () => {
        try {
            const sellerMode = isSellerRef.current;
            const adminMode = isAdminRef.current;
            if (!sellerMode && !adminMode) return;
            const response = sellerMode
                ? await sellerApi.getNotifications()
                : await adminApi.getNotifications();
            if (response.data.success) {
                setNotifications(response.data.result.notifications);
                // Bell shows the total number of notifications (from DB).
                setUnreadCount(response.data.result.total ?? response.data.result.unreadCount);
            }
        } catch (error) {
            console.error("Notif Fetch Error:", error);
        }
    }, []);

    // Event-driven refresh: subscribe to `notification:new` for the
    // current admin/seller and refetch on any in-app delta. The 60s
    // poll below is now a degraded safety net for environments where
    // the socket can't connect (CSP, proxy, etc.) — primary path is
    // the socket. Tab focus also triggers an immediate refresh so a
    // user returning to a backgrounded tab sees a fresh badge.
    React.useEffect(() => {
        if (!isSeller && !isAdmin) return undefined;
        fetchNotifications();

        const getToken = () => token;
        let scheduled = null;
        const refresh = () => {
            if (scheduled) return;
            // Debounce: bursts of notifications (e.g. bulk order accept)
            // shouldn't trigger N concurrent refetches.
            scheduled = setTimeout(() => {
                scheduled = null;
                fetchNotifications();
            }, 200);
        };

        const onNew = (payload) => {
            refresh();
            // Seller: a customer started a new chat -> show an alert right away.
            if (isSeller && String(payload?.eventType || '') === 'NEW_CUSTOMER_CHAT') {
                const sessionId = payload?.data?.sessionId;
                toast.info(payload?.title || 'New Chat Message', {
                    description: payload?.body || 'A customer has started a chat with you.',
                    duration: 8000,
                    action: {
                        label: 'Open',
                        onClick: () => navigate(`/seller/chat-inbox${sessionId ? `?session=${encodeURIComponent(sessionId)}` : ''}`),
                    },
                });
            }
        };
        const offNotification = token ? onNotificationNew(getToken, onNew) : null;

        // Degraded fallback: 60s poll. The socket is the primary
        // path, this just covers offline-recovery / dropped connections.
        const FALLBACK_POLL_MS = 60_000;
        const poll = setInterval(() => {
            if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
                return;
            }
            fetchNotifications();
        }, FALLBACK_POLL_MS);

        const onVisibility = () => {
            if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
                fetchNotifications();
            }
        };
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', onVisibility);
        }

        return () => {
            if (scheduled) clearTimeout(scheduled);
            clearInterval(poll);
            if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', onVisibility);
            }
            if (typeof offNotification === 'function') offNotification();
        };
    }, [isSeller, isAdmin, token, fetchNotifications]);

    // Handle Click Outside
    React.useEffect(() => {
        const handleClickOutside = (event) => {
            if (notificationRef.current && !notificationRef.current.contains(event.target)) {
                setShowNotifications(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const handleMarkAsRead = async (id) => {
        try {
            if (!id) return;
            if (isSeller) await sellerApi.markNotificationRead(id);
            if (isAdmin) await adminApi.markNotificationRead(id);
            fetchNotifications();
        } catch (error) {
            toast.error("Failed to mark as read");
        }
    };

    // Click on a notification: mark it read and open the page it is about.
    const getNotificationRoute = (notif) => {
        const data = notif?.data || {};
        // Event booking notifications (also old ones saved with a customer link):
        // seller -> that booking in Reservations.
        const kind = String(notif?.type || data.eventType || '').toUpperCase();
        // Ticket QR payment to verify -> Event Dashboard opens that ticket booking (checked first:
        // it is sent with an event-booking type but is a ticket, not a reservation).
        if (isSeller && data.kind === 'TICKET_QR_VERIFY' && data.ticketBookingId) return `/seller/event-dashboard?ticket=${encodeURIComponent(data.ticketBookingId)}`;
        if (isSeller && (kind.includes('EVENT_BOOKING') || kind === 'EVENT_REVIEW_REMINDER')) {
            let bookingId = data.bookingId || data.orderId || '';
            if (!bookingId && data.link) {
                try { bookingId = new URL(String(data.link), window.location.origin).searchParams.get('bookingId') || ''; } catch (e) { /* ignore */ }
            }
            return bookingId ? `/seller/reservations?id=${encodeURIComponent(bookingId)}` : '/seller/reservations';
        }
        if (data.link) {
            try {
                const url = new URL(String(data.link), window.location.origin);
                const path = url.pathname + url.search;
                if ((isSeller && path.startsWith('/seller')) || (isAdmin && path.startsWith('/admin'))) return path;
            } catch (e) { /* bad link -> fallbacks below */ }
        }
        // Ticket QR payment to verify -> Event Dashboard opens that ticket booking.
        if (isSeller && data.kind === 'TICKET_QR_VERIFY' && data.ticketBookingId) return `/seller/event-dashboard?ticket=${encodeURIComponent(data.ticketBookingId)}`;
        // Physical visit request notification -> seller's Visit Requests page.
        if (isSeller && data.visitRequestId) return '/seller/visit-requests';
        if (data.orderId) return isSeller ? `/seller/orders?orderId=${encodeURIComponent(data.orderId)}` : `/admin/orders/view/${encodeURIComponent(data.orderId)}`;
        return null;
    };

    const handleOpenNotification = async (notif) => {
        const id = notif?._id || notif?.id;
        if (id && !notif.isRead) await handleMarkAsRead(id);
        const route = getNotificationRoute(notif);
        if (route) {
            setShowNotifications(false);
            navigate(route);
        }
    };

    const handleMarkAllAsRead = async () => {
        try {
            if (isSeller) await sellerApi.markAllNotificationsRead();
            if (isAdmin) await adminApi.markAllNotificationsRead();
            fetchNotifications();
            toast.success("All caught up!");
        } catch (error) {
            toast.error("Failed to mark all as read");
        }
    };

    const handleLogout = () => {
        logout();
    };

    return (
        <header className={cn(
            "bg-white/70 backdrop-blur-xl border-b border-gray-100/50 flex items-center justify-between shadow-[0_4px_30px_rgba(0,0,0,0.02)] transition-all duration-300",
            (role === 'admin' || role === 'seller')
                ? "fixed top-0 left-0 right-0 z-[200] h-14 px-4 md:sticky md:top-0 md:h-16 md:px-6"
                : "fixed top-0 left-72 right-0 h-16 px-6 z-40"
        )}>
            <div className="flex items-center flex-1 mr-4 overflow-hidden">
                <button
                    onClick={onMenuClick}
                    className="p-2.5 mr-3 bg-gray-100/80 hover:bg-white rounded-xl text-gray-600 hover:text-primary transition-all duration-300 md:hidden border border-transparent hover:border-primary/20 shadow-sm"
                >
                    <HiOutlineMenu className="h-5 w-5" />
                </button>

                {/* Global Back Button (Hidden on Dashboards) */}
                {!location.pathname.endsWith('/dashboard') && (
                    <button
                        onClick={() => navigate(-1)}
                        className="p-2 mr-3 bg-gray-50 hover:bg-primary/10 rounded-xl text-gray-600 hover:text-primary transition-all duration-300 border border-transparent hover:border-primary/20 shadow-sm flex items-center justify-center"
                        title="Go Back"
                    >
                        <HiOutlineArrowLeft className="h-5 w-5" />
                    </button>
                )}

                {/* Mobile Logo */}
                <div className="flex items-center space-x-2 mr-4 md:hidden">
                    {logoUrl ? (
                        <div className="h-8 w-8 rounded-lg overflow-hidden shadow-md shadow-primary/10 border border-gray-100">
                            <img src={logoUrl} alt={appName} className="h-full w-full object-contain" />
                        </div>
                    ) : (
                        <div className="h-8 w-8 rounded-lg bg-primary flex items-center justify-center text-white font-black text-sm shadow-md">
                            {appName.charAt(0)}
                        </div>
                    )}
                </div>

                {!location.pathname.startsWith('/seller/offline-booking') && (
                <form onSubmit={handleSearchSubmit} className="relative w-full md:w-[400px] group hidden md:block">
                    <HiOutlineSearch className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-gray-400 group-focus-within:text-primary transition-all duration-300" />
                    <input
                        type="text"
                        placeholder={isSeller ? "Search products by name or SKU..." : "Search anything..."}
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleSearchSubmit()}
                        className="w-full pl-10 pr-4 py-2 bg-gray-100/50 border border-transparent rounded-xl text-xs font-medium focus:bg-white focus:ring-2 focus:ring-primary/10 focus:border-primary/20 transition-all duration-500 outline-none"
                    />
                </form>
                )}
            </div>

            <div className="flex items-center space-x-4">
                <div className="relative" ref={notificationRef}>
                    <button
                        onClick={() => setShowNotifications(!showNotifications)}
                        className={cn(
                            "p-2 hover:bg-primary/5 text-gray-500 hover:text-primary rounded-xl transition-all duration-300 relative group",
                            showNotifications && "bg-primary/5 text-primary"
                        )}
                    >
                        <HiOutlineBell className="h-5 w-5" />
                        {badgeCount > 0 && (
                            <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 flex items-center justify-center bg-rose-500 text-white text-[10px] font-bold leading-none rounded-full ring-2 ring-white shadow-sm">
                                {badgeCount > 99 ? '99+' : badgeCount}
                            </span>
                        )}
                    </button>

                    <AnimatePresence>
                        {showNotifications && (
                            <NotificationPopup
                                notifications={notifications}
                                onMarkAsRead={handleMarkAsRead}
                                onMarkAllAsRead={handleMarkAllAsRead}
                                onClose={() => setShowNotifications(false)}
                                onOpen={handleOpenNotification}
                            />
                        )}
                    </AnimatePresence>
                </div>

                <div className="h-8 w-px bg-gray-100 mx-1"></div>
                <button
                    onClick={() => {
                        if (location.pathname.startsWith('/admin')) {
                            navigate('/admin/profile');
                        } else if (location.pathname.startsWith('/seller')) {
                            navigate('/seller/profile');
                        } else if (location.pathname.startsWith('/delivery')) {
                            navigate('/delivery/profile');
                        } else {
                            navigate('/profile');
                        }
                    }}
                    className="flex items-center space-x-2.5 p-1 pr-3 hover:bg-gray-50 rounded-xl transition-all duration-300 group ring-1 ring-transparent hover:ring-gray-100 shadow-sm hover:shadow-md"
                >
                    <div className="h-8 w-8 rounded-lg bg-primary flex items-center justify-center text-white font-bold text-xs shadow-md group-hover:scale-105 transition-transform">
                        {user?.name?.[0] || 'A'}
                    </div>
                    <div>
                        <p className="text-xs font-bold text-gray-900 leading-tight">{user?.name || 'Demo User'}</p>
                        <p className="text-[9px] text-gray-400 font-bold uppercase tracking-wider">{user?.role || 'Member'}</p>
                    </div>
                </button>
                <button
                    onClick={handleLogout}
                    className="flex items-center space-x-1.5 px-3 py-2 text-rose-600 hover:bg-rose-50 rounded-xl transition-all duration-300 font-bold text-xs shadow-sm hover:shadow-rose-100/50"
                >
                    <HiOutlineLogout className="h-4 w-4" />
                    <span className="hidden lg:block">Sign Out</span>
                </button>
            </div>
        </header>
    );
};

export default Topbar;

