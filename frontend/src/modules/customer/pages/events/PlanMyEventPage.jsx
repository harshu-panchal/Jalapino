import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useLocation as useRouterLocation } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { useJsApiLoader } from '@react-google-maps/api';
import SearchIcon from '@mui/icons-material/Search';
import StorefrontIcon from '@mui/icons-material/Storefront';
import CircularProgress from '@mui/material/CircularProgress';
import EventIcon from '@mui/icons-material/Event';
import ArrowForwardIosIcon from '@mui/icons-material/ArrowForwardIos';
import { eventConfigApi } from '../../services/eventConfigApi';
import EventSellerDetailPage from './EventSellerDetailPage';
import MainLocationHeader from '../../components/shared/MainLocationHeader';
import { resolveImageUrl } from '@/core/utils/imageUtils';
import axiosInstance from '@core/api/axios';
import { useAuth } from '@core/context/AuthContext';
import { customerApi } from '../../services/customerApi';
import { useLocation as useAppLocation } from '../../context/LocationContext';
import { toast } from 'sonner';
/* ── category color map (same as EventCategoriesPage) ── */
const getCategoryStyle = (name = '') => {
    const lower = name.toLowerCase();
    if (lower.includes('decor')) return { bg: '#EF4444', text: '#FFFFFF' };
    if (lower.includes('dj')) return { bg: '#FACC15', text: '#0F172A' };
    if (lower.includes('photograph')) return { bg: '#22C55E', text: '#FFFFFF' };
    if (lower.includes('banquet')) return { bg: '#2563EB', text: '#FFFFFF' };
    if (lower.includes('cater')) return { bg: '#8B5CF6', text: '#FFFFFF' };
    if (lower.includes('water park')) return { bg: '#38BDF8', text: '#FFFFFF' };
    if (lower.includes('game')) return { bg: '#84CC16', text: '#FFFFFF' };
    if (lower.includes('restaur')) return { bg: '#F97316', text: '#FFFFFF' };
    if (lower.includes('marriage')) return { bg: '#06B6D4', text: '#FFFFFF' };
    if (lower.includes('makeup') || lower.includes('bridal')) return { bg: '#D97706', text: '#FFFFFF' };
    return { bg: '#64748B', text: '#FFFFFF' };
};

const getEventStartTimestamp = (date, time) => {
    if (!date) return null;
    const result = new Date(`${String(date).slice(0, 10)}T00:00:00`);
    if (Number.isNaN(result.getTime())) return null;
    const rawTime = String(time || '').split('-')[0].trim();
    const match = rawTime.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/i);
    if (!match) {
        result.setHours(23, 59, 59, 999);
        return result.getTime();
    }
    let hours = Number(match[1]);
    const minutes = Number(match[2] || 0);
    const period = match[3]?.toUpperCase();
    if (period) {
        if (hours === 12) hours = period === 'AM' ? 0 : 12;
        else if (period === 'PM') hours += 12;
    }
    result.setHours(hours, minutes, 0, 0);
    return result.getTime();
};

/* ── SellerCard with products ── */
const SellerCard = ({ seller, activeCategory, eventParams, onSelect, bookings = [], isBlocked = false }) => {
    const [products, setProducts] = useState([]);
    const [loadingProd, setLoadingProd] = useState(true);
    const [currentBanner, setCurrentBanner] = useState(0);
    const [showBookingTip, setShowBookingTip] = useState(false);
    const [prodPage, setProdPage] = useState(1);
    const [totalProducts, setTotalProducts] = useState(0);
    const [totalPages, setTotalPages] = useState(1);
    const PRODS_PER_PAGE = 10;

    useEffect(() => {
        if (!seller.banners || seller.banners.length <= 1) return;
        const interval = setInterval(() => {
            setCurrentBanner(prev => (prev + 1) % seller.banners.length);
        }, 3000);
        return () => clearInterval(interval);
    }, [seller.banners]);

    useEffect(() => {
        let cancelled = false;
        const fetchProducts = async () => {
            setLoadingProd(true);
            try {
                const productParams = new URLSearchParams({
                    sellerId: seller._id,
                    page: String(prodPage),
                    limit: String(PRODS_PER_PAGE),
                    module: 'plan_my_event'
                });
                if (eventParams?.lat && eventParams?.lng) {
                    productParams.set('lat', eventParams.lat);
                    productParams.set('lng', eventParams.lng);
                }
                if (eventParams?.location) productParams.set('location', eventParams.location);
                const res = await axiosInstance.get(`/products?${productParams.toString()}`);
                const responseData = res.data?.results || res.data?.result || res.data?.data || [];
                const itemsArray = Array.isArray(responseData) ? responseData : (responseData.items || []);
                const totalCount = res.data?.total || responseData?.total || (Array.isArray(responseData) ? responseData.length : (responseData.items ? responseData.total : 0)) || itemsArray.length;
                const calcTotalPages = res.data?.totalPages || responseData?.totalPages || Math.ceil(totalCount / PRODS_PER_PAGE) || 1;

                if (!cancelled) {
                    setProducts(itemsArray);
                    setTotalProducts(totalCount);
                    setTotalPages(calcTotalPages);
                }
            } catch {
                if (!cancelled) {
                    setProducts([]);
                    setTotalProducts(0);
                    setTotalPages(1);
                }
            } finally {
                if (!cancelled) setLoadingProd(false);
            }
        };
        fetchProducts();
        return () => { cancelled = true; };
    }, [seller._id, eventParams?.lat, eventParams?.lng, prodPage]);

    const catStyle = getCategoryStyle(activeCategory?.name || '');

    return (
        <motion.div
            whileHover={{ y: isBlocked ? 0 : -3, boxShadow: isBlocked ? 'none' : '0 8px 32px rgba(0,0,0,0.10)' }}
            transition={{ type: 'spring', stiffness: 400, damping: 25 }}
            onClick={() => !isBlocked && onSelect(seller)}
            className={`bg-white rounded-2xl border shadow-sm flex flex-col overflow-hidden ${isBlocked
                ? 'border-red-200 opacity-70 cursor-not-allowed'
                : 'border-slate-200 cursor-pointer'
                }`}
        >
            {seller.banners && seller.banners.length > 0 && (
                <div className="w-full h-44 sm:h-52 md:h-56 relative overflow-hidden bg-slate-900 shrink-0">
                    <AnimatePresence mode="wait">
                        <motion.img
                            key={currentBanner}
                            src={resolveImageUrl(seller.banners[currentBanner])}
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            transition={{ duration: 0.5 }}
                            className="absolute inset-0 w-full h-full object-cover"
                            alt="Seller Banner"
                        />
                    </AnimatePresence>
                    {seller.banners.length > 1 && (
                        <div className="absolute bottom-2 left-0 right-0 flex justify-center gap-1.5 z-10">
                            {seller.banners.map((_, idx) => (
                                <div key={idx} className={`w-1.5 h-1.5 rounded-full transition-all ${idx === currentBanner ? 'bg-white scale-125' : 'bg-white/50'}`} />
                            ))}
                        </div>
                    )}
                </div>
            )}


            {/* Seller Header */}
            <div
                className="px-4 pt-4 pb-3 flex items-center justify-between"
                style={{ borderBottom: `3px solid ${catStyle.bg}` }}
            >
                <div className="flex items-center gap-3 min-w-0">
                    <div
                        className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 font-black text-lg"
                        style={{ background: catStyle.bg, color: catStyle.text }}
                    >
                        {(seller.shopName || seller.name || 'S')[0].toUpperCase()}
                    </div>
                    <div className="min-w-0">
                        <h4 className="font-bold text-slate-800 text-sm leading-tight truncate">
                            {seller.shopName || seller.name || 'Unnamed Shop'}
                        </h4>
                        <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                            {seller.address?.city || seller.city || ''}
                        </p>
                    </div>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                    {seller.isAvailable !== false ? (
                        <span className="text-[10px] bg-green-50 text-green-700 border border-green-200 px-2 py-0.5 rounded-full font-bold">
                            Available
                        </span>
                    ) : (
                        <span className="text-[10px] bg-red-50 text-red-600 border border-red-100 px-2 py-0.5 rounded-full font-bold">
                            Booked
                        </span>
                    )}
                    {seller.reliabilityScore !== undefined && (
                        <span className="text-[10px] text-emerald-600 font-bold">
                            ✓ {seller.reliabilityScore}% Acceptance
                        </span>
                    )}
                </div>
            </div>

            {/* Products Row */}
            <div className="px-4 py-3 flex-1 flex flex-col justify-between">
                {loadingProd ? (
                    <div className="flex items-center gap-2 py-4 justify-center">
                        <CircularProgress size={16} sx={{ color: '#8b5cf6' }} />
                        <span className="text-[11px] text-slate-400">Loading products...</span>
                    </div>
                ) : products.length === 0 ? (
                    <p className="text-[11px] text-slate-400 py-3 text-center">No products listed yet.</p>
                ) : (
                    <>
                        <div className="grid grid-cols-2 gap-2">
                            {products.map((product) => (
                                <div
                                    key={product._id}
                                    className="flex items-center gap-2 p-1.5 rounded-xl bg-slate-50 border border-slate-100 hover:border-purple-200 transition-colors"
                                >
                                    <div className="w-10 h-10 rounded-lg overflow-hidden bg-slate-200 shrink-0">
                                        {product.mainImage ? (
                                            <img
                                                src={resolveImageUrl(product.mainImage)}
                                                alt={product.name}
                                                className="w-full h-full object-cover"
                                                onError={(e) => { e.target.style.display = 'none'; }}
                                            />
                                        ) : (
                                            <div className="w-full h-full flex items-center justify-center text-slate-400 text-xs">📦</div>
                                        )}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <p className="text-[11px] font-semibold text-slate-700 truncate leading-tight">{product.name}</p>
                                        {product.price !== undefined && (
                                            <p className="text-[11px] text-purple-600 font-bold">₹{product.price}</p>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>

                        {/* Pagination Bar for Products (1 to 10 on page 1, 11 to 20 on page 2) */}
                        {totalPages > 1 && (
                            <div
                                onClick={(e) => e.stopPropagation()}
                                className="flex items-center justify-between pt-2.5 mt-2 border-t border-slate-100/80 text-[11px]"
                            >
                                <span className="text-slate-400 font-medium">
                                    {((prodPage - 1) * PRODS_PER_PAGE) + 1}–{Math.min(prodPage * PRODS_PER_PAGE, totalProducts || (products.length + ((prodPage - 1) * PRODS_PER_PAGE)))} of {totalProducts || 'many'}
                                </span>
                                <div className="flex items-center gap-1">
                                    <button
                                        type="button"
                                        disabled={prodPage <= 1 || loadingProd}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setProdPage(p => Math.max(1, p - 1));
                                        }}
                                        className="px-2 py-0.5 rounded-md border border-slate-200 text-slate-600 font-bold hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                        Prev
                                    </button>
                                    <span className="px-1.5 py-0.5 font-bold text-purple-700 bg-purple-50 rounded border border-purple-200">
                                        {prodPage}/{totalPages}
                                    </span>
                                    <button
                                        type="button"
                                        disabled={prodPage >= totalPages || loadingProd}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            setProdPage(p => Math.min(totalPages, p + 1));
                                        }}
                                        className="px-2 py-0.5 rounded-md border border-slate-200 text-slate-600 font-bold hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed"
                                    >
                                        Next
                                    </button>
                                </div>
                            </div>
                        )}
                    </>
                )}
                {/* Customer rating (Orders -> Rate & Review), from DB */}
                <div className="flex items-center gap-1.5 pt-2.5 mt-2 border-t border-slate-100/80 text-[11px]">
                    {Number(seller.ratingCount) > 0 ? (
                        <>
                            <span className="flex">
                                {[1, 2, 3, 4, 5].map((star) => (
                                    <span key={star} className={star <= Math.round(Number(seller.avgRating) || 0) ? 'text-amber-500' : 'text-slate-200'}>★</span>
                                ))}
                            </span>
                            <span className="font-bold text-slate-700">{Number(seller.avgRating).toFixed(1)}</span>
                            <span className="text-slate-400">({seller.ratingCount} {Number(seller.ratingCount) === 1 ? 'review' : 'reviews'})</span>
                        </>
                    ) : (
                        <span className="text-slate-400">No reviews yet</span>
                    )}
                </div>
            </div>

            {/* Footer CTA */}
            <div className="px-4 py-3 border-t border-slate-100 flex items-center justify-between">
                {(() => {
                    // Check shopsAtLocation for true minimum & maximum if available
                    const shops = Array.isArray(seller.shopsAtLocation) ? seller.shopsAtLocation : [];
                    let minCap = seller.minGuestCapacity;
                    let maxCap = seller.maxGuestCapacity;

                    if (shops.length > 0) {
                        const validMins = shops.map(s => Number(s.minimum)).filter(n => !isNaN(n) && n > 0);
                        const validMaxs = shops.map(s => Number(s.maximum || s.totalCapacity)).filter(n => !isNaN(n) && n > 0);
                        if (validMins.length > 0) minCap = Math.min(...validMins);
                        if (validMaxs.length > 0) maxCap = Math.max(...validMaxs);
                    }

                    return (
                        <span className="text-[11px] text-slate-500 font-medium">
                            Cap: {minCap || 1} - {maxCap || '—'}
                        </span>
                    );
                })()}
                <span className="text-[11px] font-bold text-purple-600 flex items-center gap-1">
                    View Details <ArrowForwardIosIcon sx={{ fontSize: 10 }} />
                </span>
            </div>

            {/* ── NOT AVAILABLE banner — shown when seller blocked this date ── */}
            {isBlocked && (
                <div className="w-full flex items-center gap-2 bg-red-50 border-t border-red-200 px-4 py-2.5">
                    <span className="text-red-500 text-base">🚫</span>
                    <span className="text-[11px] font-bold text-red-700">Not Available on this date</span>
                    <span className="ml-auto text-[10px] text-red-400 font-medium">Seller unavailable</span>
                </div>
            )}

            {/* ── Booking badge — shown when date selected & seller has bookings on that date ── */}
            {!isBlocked && bookings.length > 0 && (
                <div className="relative">
                    <button
                        onClick={e => { e.stopPropagation(); setShowBookingTip(v => !v); }}
                        className="w-full flex items-center gap-2 bg-orange-50 border border-orange-200 rounded-b-2xl px-4 py-2 hover:bg-orange-100 transition-colors"
                    >
                        <span className="text-orange-600 text-base">📅</span>
                        <span className="text-[11px] font-bold text-orange-700">
                            {bookings.length} booking{bookings.length > 1 ? 's' : ''} on this date
                        </span>
                        <span className="ml-auto text-[10px] text-orange-500 font-bold">{showBookingTip ? '▲' : '▼'}</span>
                    </button>
                    {showBookingTip && (
                        <div className="absolute bottom-full left-0 right-0 z-50 bg-white border border-orange-200 rounded-xl shadow-xl p-3 mb-1 space-y-2">
                            <p className="text-[10px] font-black text-orange-700 uppercase tracking-wider mb-2">Existing Bookings</p>
                            {bookings.map((b, i) => (
                                <div key={i} className="flex flex-col gap-0.5 bg-orange-50 rounded-lg px-3 py-2 border border-orange-100">
                                    <div className="flex items-center gap-2">
                                        {b.time && <span className="text-[10px] font-bold text-slate-700">🕐 {b.time}</span>}
                                        {b.eventType && <span className="text-[10px] font-bold text-purple-700 bg-purple-50 px-1.5 py-0.5 rounded">🎉 {b.eventType}</span>}
                                        {b.guestCount && <span className="text-[10px] text-slate-500">👥 {b.guestCount} guests</span>}
                                    </div>
                                    {b.remark && <p className="text-[10px] text-slate-500 italic">📝 {b.remark}</p>}
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </motion.div>
    );
};


/* ════════════════════════════════════════════════
   MAIN PAGE
════════════════════════════════════════════════ */
const libraries = ['places'];
const PLAN_MY_EVENT_VIEW_KEY = 'jalapino_plan_my_event_view';
// Offline booking: set by the checkout quotation "Edit" button (one-time).
const OFFLINE_EDIT_KEY = 'jalapino_offline_quotation_edit';

// Empty "Your Event Details" (used for a category / seller that has no details yet).
const EMPTY_EVENT_INFO = {
    bookingType: 'individual',
    serviceLocationType: 'function', // 'function' or 'seller'
    name: '',
    gender: '',
    dateOfBirth: '',
    anniversaryDate: '',
    corporateCompanyName: '',
    corporateContactPerson: '',
    corporateMobile: '',
    corporateGstNumber: '',
    functionLocation: '',
    sellerLocation: '',
    noOfGuests: '',
    lat: null,
    lng: null,
};

const readSavedPlanMyEventView = () => {
    try {
        return JSON.parse(sessionStorage.getItem(PLAN_MY_EVENT_VIEW_KEY) || 'null');
    } catch {
        return null;
    }
};

// offlineSeller: seller panel "Offline Booking" opens this same page for its own shop
// (walk-in customer). Online booking never passes it, so nothing changes there.
const PlanMyEventPage = ({ offlineSeller = null, onOfflineBack, sellerOnlineEdit = false } = {}) => {
    const navigate = useNavigate();
    const { user: authUser, isAuthenticated } = useAuth();
    const isOfflineBooking = Boolean(offlineSeller?._id);
    // Seller panel layout (no customer header / category sidebar): offline booking, or an online booking's "Update Bill" (sellerOnlineEdit).
    const inSellerPanel = isOfflineBooking || sellerOnlineEdit;
    // Seller panel (offline booking) has no customer LocationProvider: the shop location is used instead.
    const appLocationContext = (() => { try { return useAppLocation(); } catch { return {}; } })();
    const { currentLocation: appLocation, availableModules } = appLocationContext;
    // Offline booking: the seller's own shop location (DB) instead of the customer header location.
    // Seller panel "Update Bill" (online booking): no customer header location here -> the seller's own shop location too (same as offline).
    const sellerEditShop = useRouterLocation().state?.openSeller;
    const panelShop = isOfflineBooking ? offlineSeller : (sellerOnlineEdit && sellerEditShop?._id ? sellerEditShop : null);
    const offlineLocation = React.useMemo(() => {
        if (!panelShop) return null;
        const [lng, lat] = Array.isArray(panelShop.location?.coordinates) ? panelShop.location.coordinates : [];
        return { name: panelShop.address || '', city: panelShop.city || '', latitude: lat, longitude: lng };
    }, [Boolean(panelShop), panelShop?.address, panelShop?.city, panelShop?.location?.coordinates?.[0], panelShop?.location?.coordinates?.[1]]);
    const currentLocation = inSellerPanel ? offlineLocation : appLocation;
    // Offline booking only: coming back from the offline checkout (back / Edit) -> fill back what this seller had entered.
    // Not after the booking was saved (next booking starts empty), and never another seller's details.
    const [offlineEditState] = useState(() => {
        if (!isOfflineBooking) return null;
        try {
            if (sessionStorage.getItem(OFFLINE_EDIT_KEY) !== '1') return null;
            const saved = JSON.parse(sessionStorage.getItem('jalapino_offline_event_checkout') || 'null');
            const sameSeller = String(saved?.selectedSeller?._id || '') === String(offlineSeller?._id || '');
            return saved?.offlineEditView && sameSeller && !saved?.offlineSavedBooking ? saved : null;
        } catch { return null; }
    });
    useEffect(() => {
        if (!isOfflineBooking) return;
        sessionStorage.removeItem(OFFLINE_EDIT_KEY);
        // New offline booking (not opened from Edit): old bill values are not carried over.
        if (!offlineEditState) {
            sessionStorage.removeItem('jalapino_offline_quotation_bill');
            sessionStorage.removeItem('jalapino_offline_quotation_ref'); // new booking -> new quotation number
            sessionStorage.removeItem('jalapino_offline_booking_edit'); // new booking -> never updates an old one
            // New booking -> a new bill, also for the same mobile (the earlier Requested bill is not overwritten).
            Object.keys(sessionStorage).filter(k => k.startsWith('jalapino_offline_requested_')).forEach(k => sessionStorage.removeItem(k));
        }
    }, []);
    const offlineEditView = offlineEditState?.offlineEditView || null;
    // Offline booking: walk-in customer details (entered by the seller).
    const [offlineCustomer, setOfflineCustomer] = useState(() => ({ name: '', mobile: '', address: '', ...(offlineEditState?.offlineCustomer || {}) }));
    // Offline booking only: Booking Mode toggle. ON = event type/date/time + event details shown (as before); OFF = both hidden.
    const [offlineEventDetailsOn, setOfflineEventDetailsOn] = useState(() => !offlineEditState?.offlineEventDetailsOff);
    // Offline booking only: saved walk-in customers of this seller (DB), matched by 4+ mobile digits.
    const [offlineCustomerMatches, setOfflineCustomerMatches] = useState([]);
    const [offlineMatchOpen, setOfflineMatchOpen] = useState(false);
    useEffect(() => {
        if (!isOfflineBooking) return undefined;
        const digits = String(offlineCustomer.mobile || '');
        if (!offlineMatchOpen || digits.length < 4) { setOfflineCustomerMatches([]); return undefined; }
        let cancelled = false;
        const timer = setTimeout(() => {
            axiosInstance.get('/seller/offline-customers', { params: { q: digits } })
                .then(res => { if (!cancelled) setOfflineCustomerMatches(res?.data?.results || res?.data?.result || []); })
                .catch(() => { if (!cancelled) setOfflineCustomerMatches([]); });
        }, 300);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [isOfflineBooking, offlineCustomer.mobile, offlineMatchOpen]);

    // Location changed to a city where Plan My Event is OFF (admin City Management) ->
    // open the Retail home (retail design), same as the header that then shows only Retail.
    useEffect(() => {
        if (isOfflineBooking || !availableModules?.loaded || availableModules.planMyEventEnabled) return;
        toast.info(`Plan My Event is not available in ${currentLocation?.city || currentLocation?.name || 'this city'}.`, { id: 'pme-not-in-city' });
        navigate('/', { replace: true });
    }, [availableModules?.loaded, availableModules?.planMyEventEnabled, currentLocation?.city, currentLocation?.name, navigate]);
    const [savedView] = useState(() => (isOfflineBooking ? offlineEditView : sellerOnlineEdit ? null : readSavedPlanMyEventView()));
    // Orders "Edit" (online booking): the seller page opens at once with the booking's values (not the Plan My Event home first).
    const routeStateAtOpen = useRouterLocation().state;
    const [editAtOpen] = useState(() => (!isOfflineBooking && routeStateAtOpen?.onlineBookingEdit?._id && routeStateAtOpen?.openSeller?._id ? routeStateAtOpen : null));
    const editViewAtOpen = editAtOpen?.onlineEditView || null;
    // Seller panel "Update Bill" page opened without a booking (e.g. typed URL): back to Reservations.
    useEffect(() => {
        if (sellerOnlineEdit && !editAtOpen) navigate('/seller/reservations', { replace: true });
    }, []);

    useEffect(() => () => {
        if (!inSellerPanel && !window.location.pathname.startsWith('/plan-my-event')) {
            sessionStorage.removeItem(PLAN_MY_EVENT_VIEW_KEY);
        }
    }, []);


    const { isLoaded } = useJsApiLoader({
        id: "google-map-script",
        googleMapsApiKey: import.meta.env.VITE_GOOGLE_MAPS_API_KEY || "",
        libraries,
    });

    const saveTimerRef = useRef(null);
    const locationInputRef = useRef(null);
    const autocompleteRef = useRef(null);

    /* — event info form (name / gender / dob / functionLocation) — */
    const [eventInfo, setEventInfo] = useState({
        bookingType: 'individual',
        serviceLocationType: 'function', // 'function' or 'seller'
        name: '',
        gender: '',
        dateOfBirth: '',
        anniversaryDate: '',
        corporateCompanyName: '',
        corporateContactPerson: '',
        corporateMobile: '',
        corporateGstNumber: '',
        functionLocation: '',
        sellerLocation: '',
        noOfGuests: '',
        lat: null,
        lng: null,
        ...((editViewAtOpen ? editViewAtOpen.eventInfo : savedView?.eventInfo) || {}),
    });
    const [savingInfo, setSavingInfo] = useState(false);
    const [savedInfo, setSavedInfo] = useState(false);

    /* — left sidebar — */
    const [categories, setCategories] = useState([]);
    const [activeCategory, setActiveCategory] = useState(editAtOpen ? null : (savedView?.activeCategory || null));
    const [catSearch, setCatSearch] = useState('');
    const [loadingCats, setLoadingCats] = useState(true);

    /* — top filters — */
    const [eventTypes, setEventTypes] = useState([]);
    const [selectedType, setSelectedType] = useState((editViewAtOpen || savedView)?.selectedType || '');
    const [filterDate, setFilterDate] = useState((editViewAtOpen || savedView)?.filterDate || '');
    const [filterEndDate, setFilterEndDate] = useState((editViewAtOpen || offlineEditView)?.filterEndDate || '');
    const [filterTime, setFilterTime] = useState((editViewAtOpen || savedView)?.filterTime || '');
    const [filterMultipleDates, setFilterMultipleDates] = useState((editViewAtOpen || savedView)?.filterMultipleDates || []);
    const [filterRemarks, setFilterRemarks] = useState((editViewAtOpen || offlineEditView)?.filterRemarks || '');
    const [multiInputDate, setMultiInputDate] = useState('');
    const [multiInputTime, setMultiInputTime] = useState('');
    const [multiInputRemarks, setMultiInputRemarks] = useState('');

    /* — right panel sellers — */
    const [sellers, setSellers] = useState([]);
    const [loadingSellers, setLoadingSellers] = useState(false);

    /* — seller bookings on selected date (seller-wise) — */
    const [sellerBookings, setSellerBookings] = useState({}); // { sellerId: [...bookings] }
    const [bookingClock, setBookingClock] = useState(() => Date.now());

    /* — unified search (seller / product) — */
    const [globalSearch, setGlobalSearch] = useState('');

    /* — inline detail view — */
    const [selectedSellerDetail, setSelectedSellerDetail] = useState(editAtOpen ? editAtOpen.openSeller : (savedView?.selectedSellerDetail || null));

    /* — dynamic cards state — */
    const [liveStreams, setLiveStreams] = useState([]);
    const [areaSellers, setAreaSellers] = useState([]);
    // Reels card: event products that have a video and are visible here by their
    // Location Coverage Type + Delivery Type (grouped by seller).
    const [reelSellers, setReelSellers] = useState([]);
    useEffect(() => {
        const lat = currentLocation?.latitude;
        const lng = currentLocation?.longitude;
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) { setReelSellers([]); return undefined; }
        let cancelled = false;
        customerApi.getProducts({ module: 'plan_my_event', hasVideo: 'true', limit: 50, lat, lng, ...(currentLocation?.name ? { location: currentLocation.name } : {}) })
            .then((res) => {
                if (cancelled) return;
                const items = res?.data?.result?.items || res?.data?.results || [];
                const bySeller = new Map();
                items.filter(p => p.videoUrl && (p.sellerId?._id || p.sellerId)).forEach((p) => {
                    const id = String(p.sellerId?._id || p.sellerId);
                    if (!bySeller.has(id)) bySeller.set(id, { _id: id, shopName: p.sellerId?.shopName || '', image: p.mainImage || '', reelCount: 0, firstReelId: String(p._id || p.id || '') });
                    bySeller.get(id).reelCount += 1;
                });
                setReelSellers([...bySeller.values()]);
            })
            .catch(() => { if (!cancelled) setReelSellers([]); });
        return () => { cancelled = true; };
    }, [currentLocation?.latitude, currentLocation?.longitude, currentLocation?.name]);

    // Opened from a Plan My Event reel "Details": open this product's popup on the seller page.
    const [pendingOpenProductId, setPendingOpenProductId] = useState(null);
    // Online booking opened from Orders "Edit": the seller page opens in update mode (Update button below View Details).
    const [onlineBookingEdit, setOnlineBookingEdit] = useState(() => editAtOpen?.onlineBookingEdit || null);
    const embeddedState = React.useMemo(() => ({
        selectedSeller: selectedSellerDetail,
        selectedCategories: [activeCategory?.name || ''],
        activeCategory: activeCategory,
        eventTypes,
        selectedType,
        setSelectedType,
        filterDate,
        setFilterDate,
        filterEndDate,
        setFilterEndDate,
        filterTime,
        setFilterTime,
        filterMultipleDates,
        setFilterMultipleDates,
        filterRemarks,
        setFilterRemarks,
        eventInfo,
        setEventInfo,
        handleEventInfoChange,
        openProductId: pendingOpenProductId,
        clearOpenProductId: () => setPendingOpenProductId(null),
        ...(isOfflineBooking ? { offlineMode: true, offlineCustomer, offlineEventDetailsOff: !offlineEventDetailsOn } : {}),
        ...(!isOfflineBooking && onlineBookingEdit ? { onlineBookingEdit } : {}),
        savingInfo,
        savedInfo,
        eventData: {
            eventType: selectedType,
            date: filterDate || (filterMultipleDates.length > 0 ? filterMultipleDates[0]?.date : ''),
            time: filterTime || (filterMultipleDates.length > 0 ? filterMultipleDates[0]?.time : ''),
            multipleEvents: filterMultipleDates,
            remarks: filterRemarks || (filterMultipleDates.length > 0 ? filterMultipleDates[0]?.remarks : ''),
            guestCount: eventInfo.noOfGuests || 1,
            location: (eventInfo.serviceLocationType === 'seller' ? eventInfo.sellerLocation : eventInfo.functionLocation) || eventInfo.functionLocation || eventInfo.sellerLocation || '',
            lat: eventInfo.lat || currentLocation?.latitude,
            lng: eventInfo.lng || currentLocation?.longitude,
            eventInfo: eventInfo,
        },
        preferences: {}
    }), [selectedSellerDetail, activeCategory, eventTypes, selectedType, filterDate, filterEndDate, filterTime, filterMultipleDates, filterRemarks, eventInfo, savingInfo, savedInfo, currentLocation?.latitude, currentLocation?.longitude, pendingOpenProductId, isOfflineBooking, offlineCustomer, offlineEventDetailsOn, onlineBookingEdit]);

    /* — banners — */
    const [banners, setBanners] = useState([]);
    const [currentBannerIdx, setCurrentBannerIdx] = useState(0);

    /* Function Location is NOT auto-filled from the header location any more: it shows in the
       Plan Summary / booking details only when the customer fills it. (Seller search already
       falls back to the header location when this field is empty.) */

    /* ── initialize google maps autocomplete for function location ── */
    useEffect(() => {
        if (!isLoaded || !locationInputRef.current) return;
        if (autocompleteRef.current) return;

        if (window.google?.maps?.places) {
            const autocomplete = new window.google.maps.places.Autocomplete(locationInputRef.current, {
                fields: ["formatted_address", "name", "geometry"]
            });
            autocompleteRef.current = autocomplete;


            autocomplete.addListener("place_changed", () => {
                const place = autocomplete.getPlace();
                const address = place.formatted_address || place.name;
                const lat = place.geometry?.location?.lat();
                const lng = place.geometry?.location?.lng();
                if (address) {
                    // Directly update state and trigger save
                    setEventInfo(prev => ({ ...prev, functionLocation: address, lat, lng }));
                    setSavedInfo(false);
                    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
                    saveTimerRef.current = setTimeout(async () => {
                        try {
                            setSavingInfo(true);
                            await customerApi.updateProfile({ functionLocation: address });
                            setSavedInfo(true);
                        } catch (err) {
                            console.error('Failed to save functionLocation', err);
                        } finally {
                            setSavingInfo(false);
                        }
                    }, 800);
                }
            });
        }

        return () => {
            if (autocompleteRef.current) {
                window.google.maps.event.clearInstanceListeners(autocompleteRef.current);
                autocompleteRef.current = null;
            }
        };
    }, [isLoaded]);

    /* ── load event info from customer profile ── */
    useEffect(() => {
        const defaultMocks = [
            { _id: 'm1', shopName: 'The Grand Venue', city: 'Local Area', profileImage: 'https://images.unsplash.com/photo-1519167758481-83f550bb49b3?w=200' },
            { _id: 'm2', shopName: 'Luxury Decorators', city: 'Local Area', profileImage: 'https://images.unsplash.com/photo-1511795409834-ef04bbd61622?w=200' },
            { _id: 'm3', shopName: 'DJ Night Rockers', city: 'Local Area', profileImage: 'https://images.unsplash.com/photo-1516450360452-9312f5e86fc7?w=200' }
        ];

        const fetchArea = (city) => {
            const url = city ? `/events/sellers/area?city=${encodeURIComponent(city)}` : `/events/sellers/area`;
            axiosInstance.get(url)
                .then(r => {
                    let sellers = r.data?.result || [];
                    if (sellers.length === 0) sellers = defaultMocks;
                    setAreaSellers(sellers);
                })
                .catch(() => setAreaSellers(defaultMocks));
        };

        if (!isAuthenticated) {
            fetchArea();
            return;
        }

        customerApi.getProfile().then(res => {
            const p = res?.data?.result || {};
            // Event details are NOT copied from the profile any more: every category /
            // seller keeps the details the customer filled there (see per-seller store below).
            fetchArea(p.functionLocation || p.city);
        }).catch(() => fetchArea());
    }, [isAuthenticated]);

    /* ── fetch live streams ── */
    useEffect(() => {
        const fetchLiveStreams = async () => {
            try {
                const res = await axiosInstance.get('/kitchen/public/streams');
                let streams = res.data?.result || [];
                if (streams.length === 0) {
                    streams = [
                        { _id: 'mock1', sellerId: { shopName: 'Haldiram Live Kitchen' }, cookingStatus: 'Preparing Ingredients', photoUpdates: [{ imageUrl: 'https://images.unsplash.com/photo-1556910103-1c02745aae4d?w=300' }] },
                        { _id: 'mock2', sellerId: { shopName: 'Ramu Kaka Caterers' }, cookingStatus: 'Cooking Now', photoUpdates: [{ imageUrl: 'https://images.unsplash.com/photo-1584269600464-37b1b58a9fe7?w=300' }] }
                    ];
                }
                setLiveStreams(streams);
            } catch (err) {
                console.error("Failed to fetch live streams", err);
            }
        };
        fetchLiveStreams();
    }, []);

    /* ── debounced save to DB whenever eventInfo changes ── */
    function handleEventInfoChange(field, value) {
        setEventInfo(prev => ({ ...prev, [field]: value }));
        setSavedInfo(false);
        if (isOfflineBooking) return; // offline: walk-in customer's details, not the logged-in profile
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(async () => {
            try {
                setSavingInfo(true);
                await customerApi.updateProfile({ [field]: value || null });
                setSavedInfo(true);
                setTimeout(() => setSavedInfo(false), 2000);
            } catch { }
            finally { setSavingInfo(false); }
        }, 800);
    };

    // Customer app: categories only where a seller is available in the customer's location
    // (same location as the seller list below). Offline booking / no location: all categories, as before.
    const catReqRef = useRef({ n: 0, key: null });
    const getCategoryLocationParams = () => {
        if (isOfflineBooking) return undefined;
        const searchLoc = eventInfo.functionLocation || currentLocation?.city || currentLocation?.name;
        const isHeaderLocation = !eventInfo.functionLocation || eventInfo.functionLocation === currentLocation?.name || eventInfo.functionLocation === currentLocation?.city;
        const lat = eventInfo.lat || (isHeaderLocation ? currentLocation?.latitude : undefined);
        const lng = eventInfo.lng || (isHeaderLocation ? currentLocation?.longitude : undefined);
        if (!searchLoc && !(lat && lng)) return undefined;
        return { ...(searchLoc ? { location: searchLoc } : {}), ...(lat && lng ? { lat, lng } : {}) };
    };
    const sortCategories = (list) => (Array.isArray(list) ? list : [])
        .sort((a, b) => {
            const diff = (a.sortOrder ?? 999) - (b.sortOrder ?? 999);
            return diff !== 0 ? diff : (a.name || '').localeCompare(b.name || '');
        });

    /* ── initial data load ── */
    useEffect(() => {
        const load = async () => {
            const catParams = getCategoryLocationParams();
            const catReq = ++catReqRef.current.n;
            catReqRef.current.key = JSON.stringify(catParams || null);
            try {
                const [catRes, typesRes, bannersRes] = await Promise.all([
                    eventConfigApi.getEventCategories(catParams),
                    eventConfigApi.getEventTypes(),
                    eventConfigApi.getEventBanners('plan_my_event'),
                ]);

                const sorted = (Array.isArray(catRes) ? catRes : [])
                    .sort((a, b) => {
                        const diff = (a.sortOrder ?? 999) - (b.sortOrder ?? 999);
                        return diff !== 0 ? diff : (a.name || '').localeCompare(b.name || '');
                    });

                if (catReq === catReqRef.current.n) setCategories(sorted);
                // if (sorted.length > 0) setActiveCategory(sorted[0]); // Removed default selection

                setEventTypes(Array.isArray(typesRes) ? typesRes : []);
                // Offline booking: Event Type starts empty ("-- Select Type --"); only what the seller picks is shown.
                if (typesRes?.length > 0 && !isOfflineBooking) setSelectedType(current => current || typesRes[0].value || typesRes[0]._id);

                setBanners(Array.isArray(bannersRes) ? bannersRes : []);
            } catch (err) {
                console.error('Failed to load plan-my-event data:', err);
            } finally {
                setLoadingCats(false);
            }
        };
        load();
    }, []);

    /* ── banner auto-rotate ── */
    useEffect(() => {
        if (banners.length <= 1) return;
        const t = setInterval(() => setCurrentBannerIdx(p => (p + 1) % banners.length), 4000);
        return () => clearInterval(t);
    }, [banners]);

    /* ── fetch sellers when category / date / time / location changes ── */
    const fetchSellers = useCallback(async (cat, date, time, loc, lat, lng) => {
        if (!cat) return;
        setLoadingSellers(true);
        try {
            const params = new URLSearchParams({ categories: cat._id });
            if (date) params.append('date', date);
            if (time) params.append('time', time);
            if (loc) params.append('location', loc);
            if (lat && lng) {
                params.append('lat', lat);
                params.append('lng', lng);
            }
            const res = await axiosInstance.get(`/events/sellers/search?${params.toString()}`);
            const data = res.data?.result || res.data?.results || [];
            setSellers(Array.isArray(data) ? data : []);
        } catch (err) {
            console.error('Failed to fetch sellers:', err);
            setSellers([]);
        } finally {
            setLoadingSellers(false);
        }
    }, []);

    useEffect(() => {
        // Prioritize function location if entered, then city-level search, then global location name
        const searchLoc = eventInfo.functionLocation || currentLocation?.city || currentLocation?.name;
        // If user manually changed or entered a functionLocation without picking a new Google place,
        // do NOT send the old header location's GPS coordinates (which would force Patna results for Indore text).
        // Only send lat/lng if functionLocation matches header location or was set from Google Autocomplete for that address.
        const isHeaderLocation = !eventInfo.functionLocation || eventInfo.functionLocation === currentLocation?.name || eventInfo.functionLocation === currentLocation?.city;
        const lat = eventInfo.lat || (isHeaderLocation ? currentLocation?.latitude : undefined);
        const lng = eventInfo.lng || (isHeaderLocation ? currentLocation?.longitude : undefined);
        fetchSellers(activeCategory, filterDate, filterTime, searchLoc, lat, lng);
        // Reset booking data when filters change
        setSellerBookings({});
    }, [activeCategory, filterDate, filterTime, eventInfo.functionLocation, eventInfo.lat, eventInfo.lng, currentLocation, fetchSellers]);

    // Location changed (header location / function location): categories again for the new location.
    useEffect(() => {
        const catParams = getCategoryLocationParams();
        const key = JSON.stringify(catParams || null);
        if (key === catReqRef.current.key) return; // same location as already loaded
        const t = setTimeout(() => {
            const catReq = ++catReqRef.current.n;
            catReqRef.current.key = key;
            eventConfigApi.getEventCategories(catParams)
                .then(res => { if (catReq === catReqRef.current.n) setCategories(sortCategories(res)); })
                .catch(() => {});
        }, 400);
        return () => clearTimeout(t);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOfflineBooking, eventInfo.functionLocation, eventInfo.lat, eventInfo.lng, currentLocation]);

    // Keep seller visibility aligned with the live advance-booking cutoff while
    // the customer keeps this screen open.
    useEffect(() => {
        const clockTimer = setInterval(() => setBookingClock(Date.now()), 30 * 1000);
        return () => clearInterval(clockTimer);
    }, []);

    useEffect(() => {
        if (!activeCategory || !filterDate) return undefined;
        const refreshTimer = setInterval(() => {
            const searchLoc = eventInfo.functionLocation || currentLocation?.city || currentLocation?.name;
            const isHeaderLocation = !eventInfo.functionLocation || eventInfo.functionLocation === currentLocation?.name || eventInfo.functionLocation === currentLocation?.city;
            const lat = eventInfo.lat || (isHeaderLocation ? currentLocation?.latitude : undefined);
            const lng = eventInfo.lng || (isHeaderLocation ? currentLocation?.longitude : undefined);
            fetchSellers(activeCategory, filterDate, filterTime, searchLoc, lat, lng);
        }, 60 * 1000);
        return () => clearInterval(refreshTimer);
    }, [activeCategory, filterDate, filterTime, eventInfo.functionLocation, eventInfo.lat, eventInfo.lng, currentLocation, fetchSellers]);

    /* ── Details are kept separately for every category + seller ──
       What the customer fills for one category / seller never shows in another.
       Opening a seller for the first time starts with what was filled on that
       category's seller list (so it need not be typed again). Saved in this
       browser per customer. */
    const detailsStoreKey = `jalapino_pme_details_${authUser?._id || authUser?.id || 'guest'}`;
    // Same details for the category's seller list AND its seller pages: what is filled / removed
    // on the list shows the same on the seller page (and back). Other categories stay separate.
    const detailsKey = `${activeCategory?._id || 'none'}::list`;
    const loadedDetailsRef = useRef(null);
    // Values just loaded for a new key; the save below waits until they are on screen.
    const pendingDetailsRef = useRef(null);
    const readDetailsStore = () => {
        try { return JSON.parse(localStorage.getItem(detailsStoreKey) || '{}') || {}; } catch { return {}; }
    };
    useEffect(() => {
        const marker = `${detailsStoreKey}|${detailsKey}`;
        if (isOfflineBooking) return; // offline: every booking starts empty (not the previous customer's details)
        if (onlineBookingEdit) return; // online booking edit: keep the booking's own details
        if (loadedDetailsRef.current === marker) return;
        const isFirstLoad = loadedDetailsRef.current === null;
        loadedDetailsRef.current = marker;
        const store = readDetailsStore();
        const categoryListKey = `${activeCategory?._id || 'none'}::list`;
        const saved = store[detailsKey] || (selectedSellerDetail?._id ? store[categoryListKey] : null);
        // First open of the page: keep what was restored for this same view.
        if (isFirstLoad && !saved) return;
        const firstType = eventTypes[0]?.value || eventTypes[0]?._id || '';
        const next = {
            eventInfo: { ...EMPTY_EVENT_INFO, ...(saved?.eventInfo || {}) },
            filterDate: saved?.filterDate || '',
            filterEndDate: saved?.filterEndDate || '',
            filterTime: saved?.filterTime || '',
            filterMultipleDates: Array.isArray(saved?.filterMultipleDates) ? saved.filterMultipleDates : [],
            filterRemarks: saved?.filterRemarks || '',
        };
        pendingDetailsRef.current = { json: JSON.stringify(next), sawOld: false };
        setEventInfo(next.eventInfo);
        setSelectedType(saved?.selectedType || firstType);
        setFilterDate(next.filterDate);
        setFilterEndDate(next.filterEndDate);
        setFilterTime(next.filterTime);
        setFilterMultipleDates(next.filterMultipleDates);
        setFilterRemarks(next.filterRemarks);
    }, [detailsKey, detailsStoreKey]);
    useEffect(() => {
        if (isOfflineBooking || onlineBookingEdit || loadedDetailsRef.current !== `${detailsStoreKey}|${detailsKey}`) return;
        // Right after switching, the first run still has the previous category/seller's
        // values on screen - never save those under the new key.
        const pending = pendingDetailsRef.current;
        if (pending) {
            const current = JSON.stringify({ eventInfo, filterDate, filterEndDate, filterTime, filterMultipleDates, filterRemarks });
            if (current !== pending.json && !pending.sawOld) { pending.sawOld = true; return; }
            pendingDetailsRef.current = null;
        }
        if (!activeCategory && !selectedSellerDetail) return;
        try {
            const store = readDetailsStore();
            store[detailsKey] = { eventInfo, selectedType, filterDate, filterEndDate, filterTime, filterMultipleDates, filterRemarks };
            localStorage.setItem(detailsStoreKey, JSON.stringify(store));
        } catch { /* storage full / blocked - details just are not remembered */ }
    }, [detailsKey, detailsStoreKey, eventInfo, selectedType, filterDate, filterEndDate, filterTime, filterMultipleDates, filterRemarks]);

    useEffect(() => {
        if (inSellerPanel) return;
        if (!activeCategory && !selectedSellerDetail) {
            sessionStorage.removeItem(PLAN_MY_EVENT_VIEW_KEY);
            return;
        }

        try {
            sessionStorage.setItem(PLAN_MY_EVENT_VIEW_KEY, JSON.stringify({
                activeCategory,
                selectedSellerDetail,
                selectedType,
                filterDate,
                filterTime,
                filterMultipleDates,
                eventInfo,
            }));
        } catch (error) {
            console.warn('Could not preserve Plan My Event page state:', error);
        }
    }, [activeCategory, selectedSellerDetail, selectedType, filterDate, filterTime, filterMultipleDates, eventInfo]);

    /* ── fetch booking counts for each seller when date is selected ── */
    useEffect(() => {
        if (!filterDate || sellers.length === 0) {
            setSellerBookings({});
            return;
        }
        const fetchBookings = async () => {
            const results = {};
            await Promise.all(
                sellers.map(async (seller) => {
                    try {
                        const res = await axiosInstance.get(`/events/sellers/${seller._id}/booked-dates?date=${filterDate}`);
                        results[seller._id] = {
                            bookings: res.data?.result || [],
                            isBlocked: res.data?.isBlocked || false,
                        };
                    } catch {
                        results[seller._id] = { bookings: [], isBlocked: false };
                    }
                })
            );
            setSellerBookings(results);
        };
        fetchBookings();
    }, [filterDate, sellers]);

    /* — open a seller chosen from the header search (seller or product result) — */
    const routerLocation = useRouterLocation();
    const openSellerFromSearch = useCallback((seller) => {
        if (!seller?._id) return;
        const sellerCatIds = (seller.serviceCategories || []).map(c => String(c?._id || c));
        // Seller without service categories: match by name in the seller's category / main products
        // text (same rule the category seller list uses), so date filters & event details still show.
        const sellerCatText = `${seller.category || ''} ${seller.mainProducts || ''}`.toLowerCase();
        const matchedCat = categories.find(c => sellerCatIds.includes(String(c._id)))
            || categories.find(c => c?.name && sellerCatText.includes(String(c.name).toLowerCase()));
        setActiveCategory(matchedCat || null);
        setSelectedSellerDetail(seller);
    }, [categories]);

    useEffect(() => {
        const handler = (e) => openSellerFromSearch(e.detail?.seller);
        window.addEventListener('plan-my-event:open-seller', handler);
        return () => window.removeEventListener('plan-my-event:open-seller', handler);
    }, [openSellerFromSearch]);

    // Offline booking: open the seller's own shop (same as opening a seller from the search).
    useEffect(() => {
        if (!isOfflineBooking || loadingCats) return;
        openSellerFromSearch(offlineSeller);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOfflineBooking, loadingCats, offlineSeller?._id, openSellerFromSearch]);

    useEffect(() => {
        const pending = routerLocation.state?.openSeller;
        if (!pending || loadingCats) return;
        setPendingOpenProductId(routerLocation.state?.openProductId || null);
        // Orders "Edit": the booking's event type, date, time and details are filled back.
        const editInfo = !isOfflineBooking ? routerLocation.state?.onlineBookingEdit : null;
        // Already filled when the page opened (values the customer changes meanwhile are kept).
        if (editInfo?._id && routerLocation.state !== editAtOpen) {
            const view = routerLocation.state?.onlineEditView || {};
            setSelectedType(view.selectedType || '');
            setFilterDate(view.filterDate || '');
            setFilterEndDate(view.filterEndDate || '');
            setFilterTime(view.filterTime || '');
            setFilterMultipleDates(Array.isArray(view.filterMultipleDates) ? view.filterMultipleDates : []);
            setFilterRemarks(view.filterRemarks || '');
            setEventInfo(prev => ({ ...prev, ...(view.eventInfo || {}) }));
        }
        setOnlineBookingEdit(editInfo?._id ? editInfo : null);
        openSellerFromSearch(pending);
        // Edit: kept in the page history, so coming back here still opens the same booking in update mode.
        if (!editInfo?._id) navigate(routerLocation.pathname, { replace: true, state: {} });
    }, [routerLocation.state, routerLocation.pathname, loadingCats, openSellerFromSearch, navigate]);

    // Another seller opened / seller closed: the Orders "Edit" update mode ends (normal booking again).
    useEffect(() => {
        if (onlineBookingEdit && String(selectedSellerDetail?._id || '') !== String(onlineBookingEdit.sellerId || '')) setOnlineBookingEdit(null);
    }, [selectedSellerDetail?._id, onlineBookingEdit]);

    useEffect(() => {
        if (!selectedSellerDetail?._id || sellers.length === 0) return;
        const fresh = sellers.find(s => String(s._id) === String(selectedSellerDetail._id));
        if (fresh && (
            fresh.advanceBookingBuffer !== selectedSellerDetail.advanceBookingBuffer ||
            fresh.advanceBookingBufferUnit !== selectedSellerDetail.advanceBookingBufferUnit ||
            fresh.advanceBookingBufferTime !== selectedSellerDetail.advanceBookingBufferTime ||
            fresh.advanceBookingBufferAfter !== selectedSellerDetail.advanceBookingBufferAfter ||
            JSON.stringify(fresh.shopClosedDates) !== JSON.stringify(selectedSellerDetail.shopClosedDates) ||
            [
                'showStandardDateTime',
                'showStandardDateTimeSlot',
                'showAdvancedDateTime',
                'showAdvancedDateTimeSlot',
                'showMultipleDateTime',
            ].some(flag => fresh[flag] !== selectedSellerDetail[flag])
        )) {
            setSelectedSellerDetail(fresh);
        }
    }, [sellers, selectedSellerDetail]);

    /* ── filtered sellers (by global search & smart filtering) ── */
    let smartFilteredSellers = sellers.filter(s => {
        if (String(s.isShopActive) === 'false') return false;

        // Check Demo Trial Expiry
        if (s.demoTrialEnabled && s.demoStartDate) {
            const startDate = new Date(s.demoStartDate).getTime();
            const now = new Date().getTime();
            const daysPassed = (now - startDate) / (1000 * 60 * 60 * 24);
            const trialDays = s.demoTrialDays || 15;


            if (daysPassed > trialDays) {
                return false; // Demo expired, hide seller
            }
        }
        return true;
    }); // Hide inactive shops or expired demos

    // Filter by Advance Booking Buffer if a date is selected
    if (filterDate) {
        const selectedTime = getEventStartTimestamp(filterDate, filterTime);
        const currentTime = bookingClock;

        smartFilteredSellers = smartFilteredSellers.filter(s => {
            if (!s.advanceBookingBufferEnabled) return true;
            if ((!s.advanceBookingBuffer || s.advanceBookingBuffer <= 0) && (!s.advanceBookingBufferAfter || s.advanceBookingBufferAfter <= 0)) return true;

            const requiredHours = s.advanceBookingBufferUnit === 'hours'
                ? s.advanceBookingBuffer
                : (s.advanceBookingBuffer * 24) + (Number.parseFloat(String(s.advanceBookingBufferTime ?? 0)) || 0);

            const beforePassed = (!s.advanceBookingBuffer || s.advanceBookingBuffer <= 0) || (selectedTime >= currentTime + (requiredHours * 60 * 60 * 1000));
            const afterPassed = (!s.advanceBookingBufferAfter || s.advanceBookingBufferAfter <= 0) || (((selectedTime - currentTime) / (1000 * 60 * 60 * 24)) <= s.advanceBookingBufferAfter);
            return beforePassed && afterPassed;
        });
    }

    if (activeCategory && activeCategory.showEventDetailsForm !== false) {
        if (eventInfo.bookingType === 'couple') {
            smartFilteredSellers = smartFilteredSellers.filter(s => {
                const cat = s.serviceCategories?.find(c => c._id === activeCategory?._id) || activeCategory;
                return cat?.coupleContactEnabled ? true : s.coupleContactEnabled !== false;
            });
        } else if (eventInfo.bookingType === 'corporate') {
            smartFilteredSellers = smartFilteredSellers.filter(s => {
                const cat = s.serviceCategories?.find(c => c._id === activeCategory?._id) || activeCategory;
                return cat?.corporateContactEnabled ? true : s.corporateContactEnabled !== false;
            });
        } else {
            smartFilteredSellers = smartFilteredSellers.filter(s => {
                const cat = s.serviceCategories?.find(c => c._id === activeCategory?._id) || activeCategory;
                return cat?.primaryContactEnabled ? true : s.primaryContactEnabled !== false;
            });
        }
    }

    const filteredSellers = globalSearch.trim()
        ? smartFilteredSellers.filter(s =>
            (s.shopName || s.name || '').toLowerCase().includes(globalSearch.toLowerCase()) ||
            (s.description || '').toLowerCase().includes(globalSearch.toLowerCase())
        )
        : smartFilteredSellers;

    // Category-wise date/time toggle flags — dynamically driven from admin settings
    const relevantCats = activeCategory ? [activeCategory] : categories;
    const showStandardDateFilter = relevantCats.some(c => c.showStandardDateTime);
    const showStandardDateSlotFilter = relevantCats.some(c => c.showStandardDateTimeSlot);
    const showAdvancedDateFilter = relevantCats.some(c => c.showAdvancedDateTime);
    const showAdvancedDateSlotFilter = relevantCats.some(c => c.showAdvancedDateTimeSlot);
    const showMultipleDateFilter = relevantCats.some(c => c.showMultipleDateTime);
    const showAnyDateFilter = showStandardDateFilter || showStandardDateSlotFilter || showAdvancedDateFilter || showAdvancedDateSlotFilter || showMultipleDateFilter;

    // Priority for rendering: Multiple > AdvancedSlot > Advanced > StandardSlot > Standard
    const dateMode = showMultipleDateFilter ? 'multiple'
        : showAdvancedDateSlotFilter ? 'advancedSlot'
            : showAdvancedDateFilter ? 'advanced'
                : showStandardDateSlotFilter ? 'standardSlot'
                    : showStandardDateFilter ? 'standard'
                        : null;

    const filteredCats = categories.filter(c =>
        c.name.toLowerCase().includes(catSearch.toLowerCase())
    );
    const displayedCats = activeCategory ? [activeCategory] : filteredCats;

    const handleSellerSelect = (seller) => {
        // Allow user to open and browse the seller details & products.
        // Complete validation of Date, Time, Event Type, Contact Info, Location, Guests,
        // and Product Selection is enforced when clicking "View Details" on the Plan Summary.
        setSelectedSellerDetail(seller);
    };

    /* ════════════════════ RENDER ════════════════════ */
    return (
        <div className={inSellerPanel ? 'bg-slate-50 flex flex-col font-sans' : 'h-[100dvh] bg-slate-50 flex flex-col font-sans overflow-hidden'}>
            {/* Mobile only: when a seller is open, hide the top header (like the
                ticket booking page). Web (lg+) stays exactly as before. */}
            {!inSellerPanel && (
            <div className={selectedSellerDetail ? 'hidden lg:contents' : 'contents'}>
                <MainLocationHeader
                    hideSearchBar={false}
                    isAbsolute={false}
                    onLogoClick={() => {
                        setActiveCategory(null);
                        setSelectedSellerDetail(null);
                    }}
                />
            </div>
            )}
            <div className={`flex flex-col flex-1 min-h-0 w-full overflow-hidden transition-[padding] duration-200 ease-out ${selectedSellerDetail ? 'max-lg:[--header-height:0px] max-lg:[--header-shrink-offset:0px]' : ''}`} style={inSellerPanel ? undefined : { paddingTop: 'calc(var(--header-height, 140px) + 16px - var(--header-shrink-offset, 0px))' }}>
                <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden w-full">
                    {/* ══════════════ LEFT SIDEBAR ══════════════ */}
                    <div className={`w-full lg:w-72 xl:w-80 bg-white border-b lg:border-b-0 lg:border-r border-slate-200 ${inSellerPanel ? 'hidden' : selectedSellerDetail ? 'hidden lg:flex' : 'flex'} flex-col shrink-0 shadow-sm z-10 lg:max-h-full`}>
                        {/* Category Search */}
                        {!activeCategory && (
                            <div className="p-3 border-b border-slate-100">
                                <div className="relative">
                                    <SearchIcon sx={{ fontSize: 16 }} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                                    <input
                                        type="text"
                                        value={catSearch}
                                        onChange={e => setCatSearch(e.target.value)}
                                        placeholder="Search category..."
                                        className="w-full pl-8 pr-3 py-2 text-sm border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-purple-400 bg-slate-50 placeholder:text-slate-400"
                                    />
                                </div>
                            </div>
                        )}

                        {/* Categories List */}
                        <div className="flex-1 overflow-x-auto lg:overflow-x-hidden overflow-y-hidden lg:overflow-y-auto overscroll-contain p-3 flex flex-row lg:flex-col gap-2" style={{ WebkitOverflowScrolling: 'touch' }}>
                            {loadingCats ? (
                                <div className="flex justify-center pt-10 w-full">
                                    <CircularProgress size={24} sx={{ color: '#8b5cf6' }} />
                                </div>
                            ) : displayedCats.length === 0 ? (
                                <p className="text-center text-slate-400 text-sm py-8 w-full">No categories found</p>
                            ) : (
                                <>
                                    {activeCategory && (
                                        <button
                                            onClick={() => {
                                                setActiveCategory(null);
                                                setSelectedSellerDetail(null);
                                            }}
                                            className="shrink-0 lg:w-full flex items-center gap-2 px-3 py-2 rounded-xl transition-all duration-150 text-left font-bold text-purple-700 bg-purple-50 hover:bg-purple-100 border border-purple-200"
                                        >
                                            <span className="text-lg leading-none">←</span>
                                            <span className="text-sm">Home</span>
                                        </button>
                                    )}
                                    {displayedCats.map(cat => {
                                        const isActive = activeCategory?._id === cat._id;
                                        const style = getCategoryStyle(cat.name);
                                        return (
                                            <button
                                                key={cat._id}
                                                onClick={() => {
                                                    setActiveCategory(cat);
                                                    setSelectedSellerDetail(null);
                                                }}
                                                className={`shrink-0 lg:w-full flex items-center gap-3 px-3 py-2 lg:py-3 rounded-xl transition-all duration-150 text-left font-bold border-2 ${isActive
                                                    ? 'border-slate-800 scale-[1.01] ring-2 ring-purple-400/50 shadow-md'
                                                    : 'border-transparent opacity-85 hover:opacity-100 hover:scale-[1.01]'
                                                    }`}
                                                style={{ backgroundColor: style.bg, color: style.text }}
                                            >
                                                <div className="w-9 h-9 rounded-lg overflow-hidden bg-white/20 flex items-center justify-center shrink-0">
                                                    {(cat.icon?.startsWith('http') || cat.icon?.startsWith('/')) ? (
                                                        <img src={resolveImageUrl(cat.icon)} alt={cat.name} className="w-full h-full object-cover" />
                                                    ) : (
                                                        <span className="text-xl">{cat.icon || '🎉'}</span>
                                                    )}
                                                </div>
                                                <span className="text-sm tracking-wide truncate">{cat.name}</span>
                                            </button>
                                        );
                                    })}
                                </>
                            )}
                        </div>
                    </div>

                    {/* ══════════════ RIGHT PANEL ══════════════ */}
                    <div className="flex-1 flex flex-col min-h-0 overflow-hidden relative">
                        <div id="main-scroll-container" className={inSellerPanel ? 'flex-1 bg-slate-50' : 'flex-1 overflow-y-auto overscroll-contain bg-slate-50'} style={inSellerPanel ? undefined : { WebkitOverflowScrolling: 'touch' }}>

                            {/* ─── BANNER (optional) ─── */}
                            {!isOfflineBooking && banners.length > 0 && !selectedSellerDetail && !activeCategory && (
                                <div className="px-5 pt-4 pb-2 shrink-0 bg-slate-50">
                                    <div className="w-full aspect-[1448/350] rounded-2xl overflow-hidden relative shadow-sm">
                                        <div
                                            className="w-full h-full flex transition-transform duration-500"
                                            style={{ transform: `translateX(-${currentBannerIdx * 100}%)` }}
                                        >
                                            {banners.map((b, i) => (
                                                <div key={b._id || i} className="w-full h-full flex-shrink-0">
                                                    <img
                                                        src={resolveImageUrl(b.imageUrl)}
                                                        alt={b.title || 'Banner'}
                                                        className="w-full h-full object-cover"
                                                    />
                                                </div>
                                            ))}
                                        </div>
                                        {banners.length > 1 && (
                                            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex gap-1.5">
                                                {banners.map((_, i) => (
                                                    <button
                                                        key={i}
                                                        onClick={() => setCurrentBannerIdx(i)}
                                                        className={`h-1.5 rounded-full transition-all ${currentBannerIdx === i ? 'w-5 bg-white' : 'w-1.5 bg-white/50'}`}
                                                    />
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}

                            {/* ─── FEATURE CARDS: Subscribe & Live (Shown ONLY on main Plan My Event home page) ─── */}
                            {!isOfflineBooking && !activeCategory && !selectedSellerDetail && (
                                <div className="px-5 pt-2 pb-4 shrink-0 bg-slate-50">
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                        {/* Blue Card: Live */}
                                        <div className="relative overflow-hidden w-full bg-gradient-to-br from-blue-500 to-blue-700 rounded-2xl p-4 shadow-md border-b-4 border-blue-800 flex flex-col min-h-[140px]">
                                            <div className="absolute inset-0 bg-white/10 opacity-0 hover:opacity-100 transition-opacity pointer-events-none"></div>
                                            <div className="flex items-center gap-2 mb-3 z-10 shrink-0">
                                                <div className="w-7 h-7 bg-red-500 rounded-full flex items-center justify-center animate-pulse shadow-sm">
                                                    <span className="text-white text-[9px] font-black">LIVE</span>
                                                </div>
                                                <h4 className="text-white font-black text-xs uppercase tracking-wider">LIVE {activeCategory?.name || 'EVENTS'}</h4>
                                            </div>
                                            <div className="z-10 flex-1 flex flex-col justify-center">
                                                {liveStreams.filter(stream => true).length > 0 ? (
                                                    <div className="flex gap-3 overflow-x-auto pb-1 snap-x no-scrollbar" style={{ WebkitOverflowScrolling: 'touch' }}>
                                                        {liveStreams.filter(stream => true).map(stream => (
                                                            <div
                                                                key={stream._id}
                                                                className="snap-start shrink-0 w-36 bg-black/20 rounded-xl overflow-hidden cursor-pointer hover:bg-black/30 transition-colors relative border border-white/10 shadow-sm"
                                                                onClick={() => setSelectedSellerDetail(stream.sellerId || stream)}
                                                            >
                                                                <div className="w-full h-16 bg-black/40 flex items-center justify-center relative">
                                                                    <span className="text-2xl text-white/50 z-10 drop-shadow-md">▶</span>
                                                                    {stream.photoUpdates?.length > 0 && (
                                                                        <img src={resolveImageUrl(stream.photoUpdates[stream.photoUpdates.length - 1].imageUrl)} className="absolute inset-0 w-full h-full object-cover opacity-50" />
                                                                    )}
                                                                </div>
                                                                <div className="p-2 bg-black/10">
                                                                    <p className="text-white font-bold text-[11px] truncate leading-tight">{stream.sellerId?.shopName || 'Live Event'}</p>
                                                                    <p className="text-blue-100 text-[9px] truncate">{stream.cookingStatus || 'Streaming Now'}</p>
                                                                </div>
                                                            </div>
                                                        ))}
                                                    </div>
                                                ) : (
                                                    <div className="flex flex-col items-center justify-center text-center">
                                                        <span className="text-white font-black text-xl md:text-2xl drop-shadow-md uppercase tracking-wider">LIVE</span>
                                                        <span className="text-blue-200 text-[10px] mt-1 max-w-[80%]">No active streams {activeCategory ? `for ${activeCategory.name}` : ''} right now</span>
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {/* Yellow Card: Reels */}
                                        <div className="relative overflow-hidden w-full bg-gradient-to-br from-amber-400 to-orange-500 rounded-2xl p-4 shadow-md border-b-4 border-amber-600 flex flex-col min-h-[140px]">
                                            <div className="absolute inset-0 bg-white/20 opacity-0 hover:opacity-100 transition-opacity pointer-events-none"></div>
                                            <div className="flex items-center gap-2 mb-3 z-10 shrink-0">
                                                <div className="w-7 h-7 bg-white/30 rounded-full flex items-center justify-center shadow-sm">
                                                    <span className="text-white text-xs">🎬</span>
                                                </div>
                                                <h4 className="text-white font-black text-xs uppercase tracking-wider">REELS</h4>
                                            </div>
                                            <div className="z-10 flex-1 flex flex-col justify-center">
                                                {reelSellers.length > 0 ? (
                                                    <div className="flex gap-3 overflow-x-auto pb-1 snap-x no-scrollbar" style={{ WebkitOverflowScrolling: 'touch' }}>
                                                        {reelSellers.map(s => (
                                                            <div key={s._id} className="snap-start shrink-0 w-32 bg-white/10 rounded-xl p-2 cursor-pointer hover:bg-white/20 transition-all border border-white/5 shadow-sm" onClick={() => navigate(`/reels?type=retail&module=plan_my_event${s.firstReelId ? `&productId=${encodeURIComponent(s.firstReelId)}` : ''}`)}>
                                                                <div className="w-full h-16 bg-black/30 rounded-lg mb-2 overflow-hidden flex items-center justify-center relative shadow-inner group">
                                                                    <span className="text-2xl text-white/70 z-10 drop-shadow-md group-hover:scale-110 transition-transform">▶</span>
                                                                    {s.image ? <img src={resolveImageUrl(s.image)} alt={s.shopName} className="absolute inset-0 w-full h-full object-cover opacity-60 group-hover:opacity-50 transition-opacity" /> : <span className="text-white/50 text-[10px] font-medium absolute z-0">No image</span>}
                                                                </div>
                                                                <p className="text-white font-bold text-[11px] truncate leading-tight">{s.shopName || 'Seller'}</p>
                                                                <p className="text-amber-100 text-[9px] truncate">{s.reelCount} {s.reelCount === 1 ? 'reel' : 'reels'}</p>
                                                            </div>
                                                        ))}
                                                    </div>
                                                ) : (
                                                    <div className="flex flex-col items-center justify-center text-center">
                                                        <span className="text-white font-black text-lg md:text-xl drop-shadow-md leading-snug">REELS</span>
                                                        <span className="text-amber-100 text-[10px] mt-1 max-w-[80%]">Event sellers {activeCategory ? `for ${activeCategory.name}` : ''} will appear here</span>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* ─── OFFLINE BOOKING (seller panel): back, seller details (DB), walk-in customer ─── */}
                            {isOfflineBooking && (
                                <div className="max-w-5xl mx-auto w-full px-4 pt-4 space-y-4">
                                    <div className="flex items-center gap-3 bg-gradient-to-r from-purple-50 via-pink-50 to-amber-50 p-4 rounded-2xl border border-white ring-1 ring-purple-100 shadow-[0_6px_0_0_rgba(196,181,253,0.45),0_10px_24px_-8px_rgba(147,51,234,0.25)]">
                                        <button type="button" onClick={() => (onOfflineBack ? onOfflineBack() : navigate(-1))} className="p-2 rounded-full bg-white text-purple-700 shadow-[0_3px_0_0_rgba(196,181,253,0.7),0_4px_10px_-2px_rgba(147,51,234,0.25)] hover:bg-purple-50 active:translate-y-0.5 active:shadow-[0_1px_0_0_rgba(196,181,253,0.7)] transition-all">
                                            <span className="text-lg leading-none">←</span>
                                        </button>
                                        <div>
                                            <h1 className="text-lg font-bold text-purple-900 leading-tight">Back to Dashboard</h1>
                                            <p className="text-[10px] text-purple-700/80 font-medium">Offline Booking · Select items & options for your customer</p>
                                        </div>
                                    </div>
                                    <div className="relative overflow-hidden rounded-3xl p-5 sm:p-8 text-white shadow-lg bg-gradient-to-r from-pink-500 via-purple-600 to-indigo-700">
                                        <div className="absolute inset-0 bg-black/10 backdrop-blur-[1px]" />
                                        <div className="relative z-10 grid grid-cols-1 sm:grid-cols-2 gap-4">
                                            {[
                                                ['Seller Name', offlineSeller?.name],
                                                ['Company Name', offlineSeller?.shopName],
                                                ['Mobile No', offlineSeller?.phone],
                                                ['Address', offlineSeller?.address],
                                                ...(String(offlineSeller?.gstNumber || '').trim() ? [['GST Number', offlineSeller.gstNumber]] : []),
                                            ].map(([label, value]) => (
                                                <div key={label} className="min-w-0">
                                                    <p className="text-[10px] font-black uppercase tracking-widest text-amber-300">{label}</p>
                                                    <p className="mt-0.5 text-sm sm:text-base font-bold break-words">{value || '-'}</p>
                                                </div>
                                            ))}
                                        </div>
                                    </div>
                                    <div id="offline-customer-section" className="bg-white rounded-3xl border border-purple-100 shadow-sm p-5">
                                        <div className="flex items-center justify-between gap-2 mb-3">
                                            <h3 className="text-xs font-black text-purple-700 uppercase tracking-wider">👤 Customer Details</h3>
                                            {/* New: the filled details (Edit / back from the bill) are removed and an empty offline booking opens */}
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    try {
                                                        [OFFLINE_EDIT_KEY, 'jalapino_offline_event_checkout', 'jalapino_offline_quotation_bill', 'jalapino_offline_quotation_ref', 'jalapino_offline_booking_edit'].forEach(k => sessionStorage.removeItem(k));
                                                        Object.keys(sessionStorage).filter(k => k.startsWith('jalapino_offline_event_products_') || k.startsWith('jalapino_offline_requested_')).forEach(k => sessionStorage.removeItem(k));
                                                    } catch { /* storage blocked */ }
                                                    window.location.reload();
                                                }}
                                                className="shrink-0 rounded-lg bg-purple-600 px-4 py-1.5 text-xs font-bold text-white shadow-sm active:scale-95 transition-transform"
                                            >
                                                New
                                            </button>
                                        </div>
                                        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                                            <div className="flex flex-col gap-1">
                                                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Customer Name *</label>
                                                <input
                                                    type="text"
                                                    value={offlineCustomer.name}
                                                    onChange={(e) => setOfflineCustomer(prev => ({ ...prev, name: e.target.value }))}
                                                    placeholder="Customer full name"
                                                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-purple-400 focus:bg-white focus:ring-2 focus:ring-purple-100"
                                                />
                                            </div>
                                            <div className="relative flex flex-col gap-1">
                                                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Customer Mobile No *</label>
                                                <input
                                                    type="tel"
                                                    inputMode="numeric"
                                                    maxLength={10}
                                                    value={offlineCustomer.mobile}
                                                    onChange={(e) => { setOfflineMatchOpen(true); setOfflineCustomer(prev => ({ ...prev, mobile: e.target.value.replace(/\D/g, '').slice(0, 10) })); }}
                                                    onFocus={() => setOfflineMatchOpen(true)}
                                                    onBlur={() => setTimeout(() => setOfflineMatchOpen(false), 200)}
                                                    autoComplete="off"
                                                    placeholder="10-digit mobile number"
                                                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-purple-400 focus:bg-white focus:ring-2 focus:ring-purple-100"
                                                />
                                                {/* Saved customers of this seller (4+ digits typed) -> pick one to fill the details */}
                                                {offlineMatchOpen && offlineCustomerMatches.length > 0 && (
                                                    <ul className="absolute left-0 right-0 top-full z-40 mt-1 max-h-60 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg" data-lenis-prevent>
                                                        {offlineCustomerMatches.map(c => (
                                                            <li key={c._id || c.mobile}>
                                                                <button
                                                                    type="button"
                                                                    onMouseDown={(e) => e.preventDefault()}
                                                                    onClick={() => { setOfflineCustomer({ name: c.name || '', mobile: c.mobile || '', address: c.address || '' }); setOfflineMatchOpen(false); }}
                                                                    className="w-full px-3 py-2 text-left hover:bg-purple-50"
                                                                >
                                                                    <span className="block text-sm font-bold text-slate-800">{c.mobile}</span>
                                                                    <span className="block text-xs text-slate-500 truncate">{c.name}{c.address ? ` · ${c.address}` : ''}</span>
                                                                </button>
                                                            </li>
                                                        ))}
                                                    </ul>
                                                )}
                                            </div>
                                            <div className="flex flex-col gap-1">
                                                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">Customer Address</label>
                                                <input
                                                    type="text"
                                                    value={offlineCustomer.address}
                                                    onChange={(e) => setOfflineCustomer(prev => ({ ...prev, address: e.target.value }))}
                                                    placeholder="Customer address"
                                                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-purple-400 focus:bg-white focus:ring-2 focus:ring-purple-100"
                                                />
                                            </div>
                                        </div>
                                    </div>
                                    {/* Booking Mode: ON shows event type/date/time + event details, OFF hides them */}
                                    <div className="bg-white rounded-3xl border border-purple-100 shadow-sm px-5 py-4 flex items-center justify-between gap-4">
                                        <div className="min-w-0">
                                            <p className="text-sm font-black text-purple-700 uppercase tracking-wide">Booking Mode</p>
                                            <p className="text-[11px] text-slate-500 font-medium">ON: show event type, date, time slot & event details · OFF: hide them</p>
                                        </div>
                                        <button
                                            type="button"
                                            role="switch"
                                            aria-checked={offlineEventDetailsOn}
                                            onClick={() => setOfflineEventDetailsOn(prev => !prev)}
                                            className="flex items-center gap-2 shrink-0"
                                        >
                                            <span className={`text-xs font-black ${offlineEventDetailsOn ? 'text-emerald-600' : 'text-slate-400'}`}>{offlineEventDetailsOn ? 'ON' : 'OFF'}</span>
                                            <span className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors ${offlineEventDetailsOn ? 'bg-violet-600' : 'bg-slate-300'}`}>
                                                <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${offlineEventDetailsOn ? 'translate-x-6' : 'translate-x-1'}`} />
                                            </span>
                                        </button>
                                    </div>
                                </div>
                            )}

                            {/* ─── FILTERS: Event Type + Date + Time ─── */}
                            {(activeCategory && activeCategory.showDateFilters !== false && showAnyDateFilter) && !(isOfflineBooking && !offlineEventDetailsOn) && (
                                <div className={isOfflineBooking ? 'max-w-5xl mx-auto w-full px-4 pt-4 shrink-0' : 'bg-amber-50 border-b border-amber-200 px-5 py-3 shrink-0'}>
                                    <div className={isOfflineBooking
                                        // Offline booking (seller panel): same card width as the boxes above; full-width fields on mobile.
                                        ? 'flex flex-col sm:flex-row sm:flex-wrap gap-3 sm:items-end bg-amber-50 border border-amber-200 rounded-3xl p-4 max-sm:[&>*]:w-full max-sm:[&>*]:min-w-0 max-sm:[&_input]:w-full max-sm:[&_select]:w-full'
                                        : 'flex flex-wrap gap-3 items-end max-w-4xl'}>
                                        {/* Event Type */}
                                        <div className="flex flex-col gap-1 min-w-[180px]">
                                            <label className="text-[10px] font-black text-amber-700 uppercase tracking-wider flex items-center gap-1">
                                                <EventIcon sx={{ fontSize: 12 }} /> Event Type
                                            </label>
                                            <select
                                                value={selectedType}
                                                onChange={e => setSelectedType(e.target.value)}
                                                className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400 cursor-pointer"
                                            >
                                                <option value="">-- Select Type --</option>
                                                {eventTypes.map(t => (
                                                    <option key={t._id || t.value} value={t.value || t._id}>{t.name}</option>
                                                ))}
                                            </select>
                                        </div>

                                        {/* Date Section */}
                                        {/* Orders "Edit" after advance payment: Booking Date & Time Slot are shown but can't be changed. */}
                                        <fieldset disabled={Boolean(onlineBookingEdit?.dateTimeLocked)} className={`contents${onlineBookingEdit?.dateTimeLocked ? ' [&_input]:cursor-not-allowed [&_select]:cursor-not-allowed [&_button]:cursor-not-allowed' : ''}`}>
                                        {dateMode === 'multiple' && (
                                            <>
                                                <div className="flex flex-col gap-1">
                                                    <label className="text-[10px] font-black text-amber-700 uppercase tracking-wider">📅 Booking Date</label>
                                                    <input
                                                        type="date"
                                                        min={new Date().toISOString().split('T')[0]}
                                                        value={multiInputDate}
                                                        onChange={e => setMultiInputDate(e.target.value)}
                                                        className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400"
                                                    />
                                                </div>
                                                <div className="flex flex-col gap-1 min-w-[140px]">
                                                    <label className="text-[10px] font-black text-amber-700 uppercase tracking-wider">🕐 Booking Time Slot</label>
                                                    <input
                                                        type="time"
                                                        value={multiInputTime}
                                                        onChange={e => setMultiInputTime(e.target.value)}
                                                        className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400"
                                                    />
                                                </div>
                                                <div className="flex flex-col gap-1 min-w-[180px]">
                                                    <label className="text-[10px] font-black text-amber-700 uppercase tracking-wider">📝 Remarks / Occasion</label>
                                                    <input
                                                        type="text"
                                                        value={multiInputRemarks}
                                                        onChange={e => setMultiInputRemarks(e.target.value)}
                                                        placeholder="e.g. Sangeet, Haldi..."
                                                        className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400 placeholder:text-slate-300"
                                                    />
                                                </div>
                                                <button
                                                    onClick={() => {
                                                        if (!multiInputDate) return;
                                                        const newEntry = {
                                                            id: Date.now(),
                                                            typeId: selectedType,
                                                            typeName: eventTypes.find(t => (t.value || t._id) === selectedType)?.name || selectedType || 'Event',
                                                            date: multiInputDate,
                                                            time: multiInputTime,
                                                            remarks: multiInputRemarks
                                                        };
                                                        setFilterMultipleDates(prev => [...prev, newEntry]);
                                                        setMultiInputDate('');
                                                        setMultiInputTime('');
                                                        setMultiInputRemarks('');
                                                    }}
                                                    className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs px-4 py-2.5 rounded-xl shadow-sm transition-all"
                                                >
                                                    + Add Date
                                                </button>
                                                {filterMultipleDates.length > 0 && (
                                                    <div className="w-full mt-2">
                                                        <div className="flex flex-col gap-2">
                                                            {filterMultipleDates.map((item, idx) => (
                                                                <div key={item.id || idx} className="flex flex-wrap items-center justify-between gap-3 bg-amber-50 p-2 rounded-lg border border-amber-100">
                                                                    <div className="flex min-w-0 flex-1 flex-wrap gap-x-4 gap-y-1 text-xs font-semibold text-slate-700 items-center">
                                                                        <span className="text-purple-700 font-bold bg-purple-100 px-2 py-1 rounded-md">🎉 {item.typeName || item.typeId}</span>
                                                                        <span className="flex items-center gap-1">📅 {item.date}</span>
                                                                        {item.time && <span className="flex items-center gap-1">🕐 {item.time}</span>}
                                                                        {item.remarks && <span className="w-full sm:w-auto min-w-0 break-words text-slate-500 font-normal italic">📝 {item.remarks}</span>}
                                                                    </div>
                                                                    <button
                                                                        onClick={() => setFilterMultipleDates(prev => prev.filter(x => x.id !== item.id))}
                                                                        className="text-red-500 hover:bg-red-100 px-2 py-1 rounded font-black text-[10px] uppercase transition-colors"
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
                                                <div className="flex flex-col gap-1 min-w-[160px]">
                                                    <label className="text-[10px] font-black text-amber-700 uppercase tracking-wider">📅 Booking Start Date</label>
                                                    <input
                                                        type="date"
                                                        value={filterDate}
                                                        onChange={e => setFilterDate(e.target.value)}
                                                        min={new Date().toISOString().split('T')[0]}
                                                        className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400"
                                                    />
                                                </div>
                                                <div className="flex flex-col gap-1 min-w-[160px]">
                                                    <label className="text-[10px] font-black text-amber-700 uppercase tracking-wider">📅 Booking End Date</label>
                                                    <input
                                                        type="date"
                                                        value={filterEndDate}
                                                        onChange={e => setFilterEndDate(e.target.value)}
                                                        min={filterDate || new Date().toISOString().split('T')[0]}
                                                        className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400"
                                                    />
                                                </div>
                                                {dateMode === 'advancedSlot' && (
                                                    <div className="flex flex-col gap-1 min-w-[180px]">
                                                        <label className="text-[10px] font-black text-amber-700 uppercase tracking-wider">🕐 Booking Time Slot</label>
                                                        <select value={filterTime} onChange={e => setFilterTime(e.target.value)} className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400 cursor-pointer">
                                                            <option value="">-- Select Slot --</option>
                                                            {["07:00 AM - 08:00 AM", "08:00 AM - 09:00 AM", "09:00 AM - 10:00 AM", "10:00 AM - 11:00 AM", "11:00 AM - 12:00 PM", "12:00 PM - 01:00 PM", "01:00 PM - 02:00 PM", "02:00 PM - 03:00 PM", "03:00 PM - 04:00 PM"].map(slot => (
                                                                <option key={slot} value={slot}>{slot}</option>
                                                            ))}
                                                        </select>
                                                    </div>
                                                )}
                                                {dateMode === 'advanced' && (
                                                    <div className="flex flex-col gap-1 min-w-[180px]">
                                                        <label className="text-[10px] font-black text-amber-700 uppercase tracking-wider">🕐 Booking Time Slot</label>
                                                        <input
                                                            type="time"
                                                            value={filterTime}
                                                            onChange={e => setFilterTime(e.target.value)}
                                                            className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400"
                                                        />
                                                    </div>
                                                )}
                                            </>
                                        )}
                                        {(dateMode === 'standardSlot' || dateMode === 'standard') && (
                                            <>
                                                <div className="flex flex-col gap-1 min-w-[160px]">
                                                    <label className="text-[10px] font-black text-amber-700 uppercase tracking-wider">📅 Booking Date</label>
                                                    <input
                                                        type="date"
                                                        value={filterDate}
                                                        onChange={e => setFilterDate(e.target.value)}
                                                        min={new Date().toISOString().split('T')[0]}
                                                        className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400"
                                                    />
                                                </div>
                                                {dateMode === 'standardSlot' && (
                                                    <div className="flex flex-col gap-1 min-w-[180px]">
                                                        <label className="text-[10px] font-black text-amber-700 uppercase tracking-wider">🕐 Booking Time Slot</label>
                                                        <select value={filterTime} onChange={e => setFilterTime(e.target.value)} className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400 cursor-pointer">
                                                            <option value="">-- Select Slot --</option>
                                                            {["07:00 AM - 08:00 AM", "08:00 AM - 09:00 AM", "09:00 AM - 10:00 AM", "10:00 AM - 11:00 AM", "11:00 AM - 12:00 PM", "12:00 PM - 01:00 PM", "01:00 PM - 02:00 PM", "02:00 PM - 03:00 PM", "03:00 PM - 04:00 PM"].map(slot => (
                                                                <option key={slot} value={slot}>{slot}</option>
                                                            ))}
                                                        </select>
                                                    </div>
                                                )}
                                                {dateMode === 'standard' && (
                                                    <div className="flex flex-col gap-1 min-w-[180px]">
                                                        <label className="text-[10px] font-black text-amber-700 uppercase tracking-wider">🕐 Booking Time Slot</label>
                                                        <input
                                                            type="time"
                                                            value={filterTime}
                                                            onChange={e => setFilterTime(e.target.value)}
                                                            className="border border-amber-300 rounded-xl px-3 py-2 text-sm font-semibold bg-white text-slate-700 outline-none focus:ring-2 focus:ring-amber-400"
                                                        />
                                                    </div>
                                                )}
                                            </>
                                        )}

                                        {(filterDate || filterEndDate || filterTime || filterMultipleDates.length > 0 || filterRemarks || multiInputDate || multiInputTime || multiInputRemarks) && (
                                            <button
                                                onClick={() => { setFilterDate(''); setFilterEndDate(''); setFilterTime(''); setFilterMultipleDates([]); setFilterRemarks(''); setMultiInputDate(''); setMultiInputTime(''); setMultiInputRemarks(''); }}
                                                className="text-xs text-red-500 font-bold hover:underline self-end pb-2"
                                            >
                                                ✕ Clear Filters
                                            </button>
                                        )}
                                        </fieldset>

                                        {activeCategory && (
                                            <div className="ml-auto self-end pb-1">
                                                <span
                                                    className="text-[11px] font-bold px-3 py-1.5 rounded-full"
                                                    style={{ background: getCategoryStyle(activeCategory.name).bg, color: getCategoryStyle(activeCategory.name).text }}
                                                >
                                                    {activeCategory.name} Sellers
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            )}

                            {/* ─── EVENT INFO CARD ─── */}
                            {(activeCategory && activeCategory.showEventDetailsForm === true) && !(isOfflineBooking && !offlineEventDetailsOn) && (
                                <div className={isOfflineBooking ? 'max-w-5xl mx-auto w-full px-4 pt-4 pb-2' : 'px-5 pt-4 pb-2'}>
                                    <div className="bg-white rounded-2xl border border-purple-100 shadow-sm p-4">
                                        <div className={isOfflineBooking ? 'flex flex-wrap items-center justify-between gap-2 mb-3' : 'flex items-center justify-between mb-3'}>
                                            <div className={isOfflineBooking ? 'flex flex-wrap items-center gap-2' : 'flex items-center gap-4'}>
                                                <h3 className="text-xs font-black text-purple-700 uppercase tracking-wider flex items-center gap-1.5">
                                                    <span>🎉</span> Your Event Details
                                                </h3>
                                                <div className="flex bg-purple-50 rounded-lg p-0.5 ml-2">
                                                    <button
                                                        onClick={() => handleEventInfoChange('bookingType', 'individual')}
                                                        className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${eventInfo.bookingType === 'individual' ? 'bg-purple-600 text-white shadow-sm' : 'text-purple-600 hover:bg-purple-100'}`}
                                                    >
                                                        Individual
                                                    </button>
                                                    <button
                                                        onClick={() => handleEventInfoChange('bookingType', 'couple')}
                                                        className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${eventInfo.bookingType === 'couple' ? 'bg-purple-600 text-white shadow-sm' : 'text-purple-600 hover:bg-purple-100'}`}
                                                    >
                                                        Couple
                                                    </button>
                                                    <button
                                                        onClick={() => handleEventInfoChange('bookingType', 'corporate')}
                                                        className={`px-3 py-1 rounded-md text-[10px] font-bold transition-all ${eventInfo.bookingType === 'corporate' ? 'bg-purple-600 text-white shadow-sm' : 'text-purple-600 hover:bg-purple-100'}`}
                                                    >
                                                        Corporate
                                                    </button>
                                                </div>
                                            </div>

                                            <div className="flex items-center gap-2">
                                                {savingInfo && <span className="text-[10px] text-slate-400 font-medium">Saving...</span>}
                                                {savedInfo && <span className="text-[10px] text-green-500 font-bold">✓ Saved</span>}
                                            </div>
                                        </div>
                                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                            {(eventInfo.bookingType === 'corporate' ? (relevantCats.some(c => c.corporateContactEnabled) || filteredSellers.some(s => s.corporateContactEnabled)) : eventInfo.bookingType === 'couple' ? (relevantCats.some(c => c.coupleContactEnabled) || filteredSellers.some(s => s.coupleContactEnabled)) : (relevantCats.some(c => c.primaryContactEnabled) || filteredSellers.some(s => s.primaryContactEnabled))) && (
                                                <div className="flex flex-col gap-1">
                                                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                                                        {eventInfo.bookingType === 'corporate' ? '🏢 Company Name' : eventInfo.bookingType === 'couple' ? '💑 Couple Names' : '👤 Event Person Name'}
                                                    </label>
                                                    <input
                                                        type="text"
                                                        value={eventInfo.bookingType === 'corporate' ? eventInfo.corporateCompanyName : eventInfo.bookingType === 'couple' ? eventInfo.coupleNames : eventInfo.primaryContactName}
                                                        onChange={e => handleEventInfoChange(eventInfo.bookingType === 'corporate' ? 'corporateCompanyName' : eventInfo.bookingType === 'couple' ? 'coupleNames' : 'primaryContactName', e.target.value)}
                                                        placeholder={eventInfo.bookingType === 'corporate' ? 'e.g. Acme Corp' : eventInfo.bookingType === 'couple' ? 'e.g. Rahul & Priya' : 'Your full name'}
                                                        className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400 placeholder:text-slate-300"
                                                    />
                                                </div>
                                            )}

                                            {eventInfo.bookingType === 'corporate' && (relevantCats.some(c => c.corporateContactEnabled) || filteredSellers.some(s => s.corporateContactEnabled)) && (
                                                <>
                                                    <div className="flex flex-col gap-1">
                                                        <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">👤 Contact Person</label>
                                                        <input
                                                            type="text"
                                                            value={eventInfo.corporateContactPerson}
                                                            onChange={e => handleEventInfoChange('corporateContactPerson', e.target.value)}
                                                            placeholder="Contact person name"
                                                            className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400 placeholder:text-slate-300"
                                                        />
                                                    </div>
                                                    <div className="flex flex-col gap-1">
                                                        <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">📞 Mobile Number</label>
                                                        <input
                                                            type="tel"
                                                            value={eventInfo.corporateMobile}
                                                            onChange={e => {
                                                                const val = e.target.value.replace(/\D/g, '');
                                                                if (val.length <= 10) {
                                                                    handleEventInfoChange('corporateMobile', val);
                                                                }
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
                                                            value={eventInfo.corporateGstNumber}
                                                            onChange={e => handleEventInfoChange('corporateGstNumber', e.target.value)}
                                                            placeholder="GSTIN"
                                                            className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400 placeholder:text-slate-300"
                                                        />
                                                    </div>
                                                </>
                                            )}

                                            {eventInfo.bookingType === 'individual' && (relevantCats.some(c => c.primaryContactEnabled) || filteredSellers.some(s => s.primaryContactEnabled)) && (
                                                <div className="flex flex-col gap-1">
                                                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">⚧ Gender</label>
                                                    <div className="flex gap-2 h-[38px] items-center">
                                                        {['Male', 'Female', 'Other'].map(g => (
                                                            <label key={g} className="flex items-center gap-1.5 text-sm font-semibold text-slate-700 cursor-pointer">
                                                                <input
                                                                    type="radio"
                                                                    name="gender"
                                                                    value={g}
                                                                    checked={String(eventInfo.gender || '').toLowerCase() === g.toLowerCase()}
                                                                    onChange={e => handleEventInfoChange('gender', e.target.value)}
                                                                    className="accent-purple-600 w-4 h-4"
                                                                />
                                                                {g}
                                                            </label>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}

                                            {relevantCats.some(c => c.primaryPhoneEnabled) && (
                                                <div className="flex flex-col gap-1">
                                                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">📞 Phone Number</label>
                                                    <input
                                                        type="tel"
                                                        value={eventInfo.primaryPhone}
                                                        onChange={e => handleEventInfoChange('primaryPhone', e.target.value)}
                                                        placeholder="10-digit mobile number"
                                                        className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400 placeholder:text-slate-300"
                                                    />
                                                </div>
                                            )}

                                            {(eventInfo.bookingType === 'couple' ? (relevantCats.some(c => c.coupleContactEnabled) || filteredSellers.some(s => s.coupleContactEnabled)) : eventInfo.bookingType === 'individual' ? (relevantCats.some(c => c.primaryContactEnabled) || filteredSellers.some(s => s.primaryContactEnabled)) : false) && (
                                                <div className="flex flex-col gap-1">
                                                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                                                        {eventInfo.bookingType === 'couple' ? '💍 Marriage Anniversary Date' : '🎂 Date of Birth'}
                                                    </label>
                                                    <input
                                                        type="date"
                                                        value={eventInfo.bookingType === 'couple' ? eventInfo.anniversaryDate : eventInfo.dateOfBirth}
                                                        /* Date of Birth / Anniversary Date: full calendar (no date limit).
                                                           The Booking Date filter above keeps its own rules. */
                                                        onChange={e => handleEventInfoChange(eventInfo.bookingType === 'couple' ? 'anniversaryDate' : 'dateOfBirth', e.target.value)}
                                                        className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400"
                                                    />
                                                </div>
                                            )}

                                            {(relevantCats.some(c => c.showNoOfGuestsBox || c.noOfGuestsEnabled) || filteredSellers.some(s => s.noOfGuestsEnabled)) && (
                                                <div className="flex flex-col gap-1">
                                                    <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">👥 No of Guests</label>
                                                    <input
                                                        type="number"
                                                        min="1"
                                                        value={eventInfo.noOfGuests || ''}
                                                        onChange={e => handleEventInfoChange('noOfGuests', e.target.value)}
                                                        placeholder="e.g. 150"
                                                        className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400 placeholder:text-slate-300"
                                                    />
                                                </div>
                                            )}

                                            {(() => {
                                                const hasFunc = Boolean(relevantCats.some(c => c.functionLocationEnabled) || filteredSellers.some(s => s.functionLocationEnabled));
                                                const hasSeller = Boolean(relevantCats.some(c => c.sellerLocationEnabled) || filteredSellers.some(s => s.sellerLocationEnabled));

                                                if (hasFunc && hasSeller) {
                                                    const activeLocType = eventInfo.serviceLocationType || 'function';
                                                    return (
                                                        <div className="flex flex-col gap-1 sm:col-span-2">
                                                            <div className="flex items-center justify-between">
                                                                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">
                                                                    Service Location Preference
                                                                </label>
                                                                <div className="flex items-center gap-1 bg-purple-50 p-0.5 rounded-lg border border-purple-100">
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleEventInfoChange('serviceLocationType', 'function')}
                                                                        className={`px-2 py-0.5 rounded text-[10px] font-black transition-all ${activeLocType === 'function' ? 'bg-purple-600 text-white shadow-sm' : 'text-purple-600 hover:bg-purple-100'}`}
                                                                    >
                                                                        📍 Function Location
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleEventInfoChange('serviceLocationType', 'seller')}
                                                                        className={`px-2 py-0.5 rounded text-[10px] font-black transition-all ${activeLocType === 'seller' ? 'bg-purple-600 text-white shadow-sm' : 'text-purple-600 hover:bg-purple-100'}`}
                                                                    >
                                                                        🏢 Seller Location
                                                                    </button>
                                                                </div>
                                                            </div>
                                                            {activeLocType === 'function' ? (
                                                                <input
                                                                    ref={locationInputRef}
                                                                    type="text"
                                                                    value={eventInfo.functionLocation}
                                                                    onChange={e => handleEventInfoChange('functionLocation', e.target.value)}
                                                                    placeholder="City / Venue area for event"
                                                                    className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400 placeholder:text-slate-300"
                                                                />
                                                            ) : (
                                                                // Seller Location: no box - the selected seller's shop address (DB) is used.
                                                                <p className="border border-purple-200 rounded-xl px-3 py-2 text-xs font-bold bg-purple-50 text-purple-700">
                                                                    ✓ Service at Seller Location (seller's shop address)
                                                                </p>
                                                            )}
                                                        </div>
                                                    );
                                                }

                                                return (
                                                    <>
                                                        {hasFunc && (
                                                            <div className="flex flex-col gap-1">
                                                                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">📍 Function Location</label>
                                                                <input
                                                                    ref={locationInputRef}
                                                                    type="text"
                                                                    value={eventInfo.functionLocation}
                                                                    onChange={e => handleEventInfoChange('functionLocation', e.target.value)}
                                                                    placeholder="City / Venue area"
                                                                    className="border border-slate-200 rounded-xl px-3 py-2 text-sm font-semibold bg-slate-50 text-slate-700 outline-none focus:ring-2 focus:ring-purple-400 placeholder:text-slate-300"
                                                                />
                                                            </div>
                                                        )}

                                                        {hasSeller && (
                                                            <div className="flex flex-col gap-1">
                                                                <label className="text-[10px] font-black text-slate-500 uppercase tracking-wider">📍 Seller Location</label>
                                                                {/* No box: only select. Seller's shop address (DB) is used everywhere. */}
                                                                <label className="flex items-center gap-2 py-2 text-sm font-semibold text-slate-700 cursor-pointer select-none">
                                                                    <input
                                                                        type="radio"
                                                                        checked={eventInfo.serviceLocationType === 'seller'}
                                                                        onChange={() => {}}
                                                                        onClick={() => handleEventInfoChange('serviceLocationType', eventInfo.serviceLocationType === 'seller' ? 'function' : 'seller')}
                                                                        className="accent-purple-600 w-4 h-4"
                                                                    />
                                                                    🏢 Service at Seller Location
                                                                </label>
                                                            </div>
                                                        )}
                                                    </>
                                                );
                                            })()}
                                        </div>
                                    </div>
                                </div>
                            )}

                            {/* ─── SELLERS GRID / DETAIL ─── */}
                            {selectedSellerDetail ? (
                                <div className="w-full bg-slate-50">
                                    <EventSellerDetailPage
                                        key={onlineBookingEdit?._id || 'seller-detail'}
                                        embeddedState={embeddedState}
                                        onBack={() => (sellerOnlineEdit ? navigate(-1) : setSelectedSellerDetail(null))}
                                    />
                                </div>
                            ) : isOfflineBooking ? (
                                // Offline booking: the seller's own shop is opening (no category home / seller list).
                                <div className="flex justify-center py-16">
                                    <CircularProgress size={28} sx={{ color: '#8b5cf6' }} />
                                </div>
                            ) : !activeCategory ? (
                                <div className="px-5 pt-20 pb-8 flex flex-col items-center justify-center text-center">
                                    <div className="w-20 h-20 bg-amber-50 rounded-full flex items-center justify-center mb-4 border border-amber-100 shadow-sm">
                                        <StorefrontIcon sx={{ color: '#d97706', fontSize: 40 }} />
                                    </div>
                                    <h3 className="text-xl font-black text-slate-700 mb-2">Select a Category</h3>
                                    <p className="text-slate-500 text-sm max-w-sm">Please select a category from the sidebar to view available service providers for your event.</p>
                                </div>
                            ) : (
                                <div className="px-5 pt-3 pb-8">
                                    <div className="flex items-center justify-between mb-3">
                                        <h3 className="text-xs font-black text-slate-500 uppercase tracking-wider">
                                            {loadingSellers ? 'Loading...' : `${filteredSellers.length} Provider${filteredSellers.length !== 1 ? 's' : ''} Found`}
                                            {activeCategory ? ` · ${activeCategory.name}` : ''}
                                            {filterDate ? ` · ${new Date(filterDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}` : ''}
                                        </h3>
                                        {filterDate && (
                                            <span className="text-[10px] text-amber-700 bg-amber-100 border border-amber-200 px-2.5 py-1 rounded-full font-bold">
                                                📅 Booked date & time filtered
                                            </span>
                                        )}
                                    </div>

                                    {loadingSellers ? (
                                        <div className="flex flex-col items-center justify-center py-24">
                                            <CircularProgress sx={{ color: '#8b5cf6' }} />
                                            <p className="text-slate-500 font-medium mt-4 text-sm">Searching available providers...</p>
                                        </div>
                                    ) : filteredSellers.length === 0 ? (
                                        <div className="text-center py-20 bg-white rounded-2xl border border-slate-200 border-dashed">
                                            <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mx-auto mb-4">
                                                <StorefrontIcon sx={{ color: '#94a3b8', fontSize: 32 }} />
                                            </div>
                                            <h3 className="text-base font-bold text-slate-800 mb-1">
                                                {globalSearch ? `No results for "${globalSearch}"` : 'No Providers Available'}
                                            </h3>
                                            <p className="text-slate-400 text-xs max-w-xs mx-auto">
                                                {globalSearch
                                                    ? 'Try a different search term'
                                                    : `No active ${activeCategory?.name || ''} providers found. Try removing date/time filters.`}
                                            </p>
                                            {(filterDate || filterTime || globalSearch) && (
                                                <button
                                                    onClick={() => { setFilterDate(''); setFilterTime(''); setGlobalSearch(''); }}
                                                    className="mt-4 text-sm font-bold text-purple-600 hover:underline"
                                                >
                                                    Clear all filters
                                                </button>
                                            )}
                                        </div>
                                    ) : (
                                        <AnimatePresence mode="wait">
                                            <motion.div
                                                key={activeCategory?._id}
                                                initial={{ opacity: 0, y: 12 }}
                                                animate={{ opacity: 1, y: 0 }}
                                                exit={{ opacity: 0, y: -8 }}
                                                transition={{ duration: 0.2 }}
                                                className="grid grid-cols-1 md:grid-cols-2 gap-4"
                                            >
                                                {filteredSellers.map(seller => (
                                                    <SellerCard
                                                        key={seller._id}
                                                        seller={seller}
                                                        activeCategory={activeCategory}
                                                        eventParams={{ date: filterDate, time: filterTime, eventType: selectedType, location: eventInfo.functionLocation || currentLocation?.name, lat: eventInfo.lat || currentLocation?.latitude, lng: eventInfo.lng || currentLocation?.longitude }}
                                                        onSelect={handleSellerSelect}
                                                        bookings={sellerBookings[seller._id]?.bookings || []}
                                                        isBlocked={sellerBookings[seller._id]?.isBlocked || false}
                                                    />
                                                ))}
                                            </motion.div>
                                        </AnimatePresence>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default PlanMyEventPage;
