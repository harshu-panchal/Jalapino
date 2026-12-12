import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { Home, LayoutGrid, ShoppingBag, User, Clapperboard } from 'lucide-react';
import { cn } from '@/lib/utils';
import CustomerNotificationBell from '../shared/CustomerNotificationBell';
import { getStoredAuthToken } from '@core/utils/authStorage';
import { STORAGE_KEYS } from '@core/utils/storageKeys';

const navItems = [
    { label: 'Home', icon: Home, path: '/' },
    { label: 'Category', icon: LayoutGrid, path: '/categories' },
    { label: 'Reels', icon: Clapperboard, path: '/reels' },
    { label: 'Orders', icon: ShoppingBag, path: '/orders?tab=retail' },
    { label: 'Profile', icon: User, path: '/profile' },
];

// Orders page on the "Events" tab -> Plan My Event bottom bar (Home / Orders / Alerts / Profile).
const eventNavItems = [
    { label: 'Home', icon: Home, path: '/plan-my-event' },
    { label: 'Orders', icon: ShoppingBag, path: '/orders?tab=events' },
    { label: 'Profile', icon: User, path: '/profile?mode=event' },
];

const BottomNav = () => {
    const location = useLocation();
    const isReelsPage = location.pathname === '/reels';
    const isPlanMyEventActive = location.pathname === '/plan-my-event' || location.pathname.startsWith('/plan-my-event');
    // Bell only for a logged-in customer (otherwise no empty gap between Orders and Profile).
    const isCustomerLoggedIn = Boolean(getStoredAuthToken(STORAGE_KEYS.AUTH_CUSTOMER));
    
    // Orders page -> bar follows the selected tab (Events = Plan My Event, otherwise Retail).
    // Profile opened from the Plan My Event bar (?mode=event) keeps the Plan My Event bar too.
    const searchParams = new URLSearchParams(location.search);
    const cleanPath = location.pathname.replace(/\/$/, '');
    const ordersTab = searchParams.get('tab') || location.state?.tab;
    const isEventOrders = (cleanPath === '/orders' && ordersTab === 'events')
        || (cleanPath === '/profile' && searchParams.get('mode') === 'event');

    // Plan My Event reels (/reels?module=plan_my_event): Home -> Plan My Event home, no Category button.
    const isEventReels = isReelsPage && searchParams.get('module') === 'plan_my_event';

    const filteredNavItems = isEventOrders ? eventNavItems : navItems.filter(item => {
        if (isPlanMyEventActive && item.label === 'Reels') return false;
        if (isEventReels && item.label === 'Category') return false;
        return true;
    }).map(item => {
        if (!isEventReels) return item;
        // Plan My Event reels: Home / Orders / Profile open the Plan My Event pages (not retail).
        if (item.label === 'Home') return { ...item, path: '/plan-my-event' };
        if (item.label === 'Orders') return { ...item, path: '/orders?tab=events' };
        if (item.label === 'Profile') return { ...item, path: '/profile?mode=event' };
        return item;
    });

    return (
        <div 
            className={cn(
                "fixed bottom-0 left-0 right-0 z-[500] flex items-center justify-around h-[calc(56px+env(safe-area-inset-bottom))] shadow-[0_-8px_30px_rgba(0,0,0,0.06)] px-4 pb-[env(safe-area-inset-bottom)] transition-colors duration-300 md:hidden",
                isReelsPage ? "bg-black border-t border-slate-900" : "bg-white border-t border-gray-100"
            )}
        >
            {filteredNavItems.map((item) => {
                const itemPath = item.path.split('?')[0];
                const isActive = location.pathname === itemPath ||
                    (itemPath !== '/' && location.pathname.startsWith(itemPath));

                // Notifications sit between Orders and Profile (Plan My Event bar -> event notifications).
                const bellCategory = (isEventOrders || isEventReels) ? 'event' : 'retail';
                const bellBeforeProfile = isCustomerLoggedIn && !isPlanMyEventActive && item.label === 'Profile' ? (
                    <div key={`${bellCategory}-notifications`} className="flex-1 h-full">
                        <CustomerNotificationBell
                            category={bellCategory}
                            variant="bottomnav"
                            className="w-full h-full"
                            inactiveClassName={isReelsPage ? "text-slate-600" : "text-gray-400"}
                        />
                    </div>
                ) : null;

                return (
                    <React.Fragment key={item.path}>
                    {bellBeforeProfile}
                    <Link
                        key={item.path}
                        to={item.path}
                        className="flex-1 flex flex-col items-center justify-center h-full relative group transition-all"
                    >
                        <div className="flex flex-col items-center justify-center relative">
                            <div
                                className={cn(
                                    "transition-transform duration-300",
                                    isActive ? "scale-105" : "scale-100"
                                )}
                            >
                                <item.icon
                                    size={24}
                                    strokeWidth={isActive ? 2.5 : 2}
                                    className={cn(
                                        "transition-colors duration-300",
                                        isActive 
                                            ? "text-primary" 
                                            : isReelsPage 
                                                ? "text-slate-600" 
                                                : "text-gray-400"
                                    )}
                                />
                            </div>

                            <span
                                className={cn(
                                    "text-[10px] font-bold tracking-tight mt-1 transition-all duration-300",
                                    isActive 
                                        ? "text-primary" 
                                        : isReelsPage 
                                            ? "text-slate-600" 
                                            : "text-gray-400"
                                )}
                                style={{ transform: isActive ? "translateY(1px)" : "translateY(0)" }}
                            >
                                {item.label}
                            </span>
                        </div>

                        {/* Top Accent Line for Active State */}
                        {isActive && (
                            <div className="absolute top-0 w-8 h-[3px] bg-primary rounded-full transition-opacity duration-300" />
                        )}
                    </Link>
                    </React.Fragment>
                );
            })}
        </div>
    );
};

export default BottomNav;

