import React, { lazy, useMemo, useEffect, Suspense } from 'react';
import { createBrowserRouter, RouterProvider, Outlet, Navigate } from 'react-router-dom';
import ProtectedRoute from '../guards/ProtectedRoute';
import RoleGuard from '../guards/RoleGuard';
import { UserRole } from '../constants/roles';
import RootErrorBoundary from '../../shared/components/RootErrorBoundary';
import { setActiveRole, ROLES } from '../auth/activeRoleStore';

// Providers for Customer Module
import { WishlistProvider } from '../../modules/customer/context/WishlistContext';
import { CartProvider } from '../../modules/customer/context/CartContext';
import { CartAnimationProvider } from '../../modules/customer/context/CartAnimationContext';
import { ProductDetailProvider } from '../../modules/customer/context/ProductDetailContext';
import { SearchProvider } from '../../modules/customer/context/SearchContext';
import { LocationProvider } from '../../modules/customer/context/LocationContext';
import { CustomerModeProvider } from '../../modules/customer/context/CustomerModeContext';
import ScrollToTop from '../../modules/customer/components/shared/ScrollToTop';

// Public Pages
import Auth from '../../modules/seller/pages/Auth';
import ApplicationPending from '../../modules/seller/pages/ApplicationPending';
import AdminAuth from '../../modules/admin/pages/AdminAuth';
import DeliveryAuth from '../../modules/delivery/pages/DeliveryAuth';
import CustomerAuth from '../../modules/customer/pages/CustomerAuth';

// Customer Pages (lazy-loaded)
const Home = lazy(() => import('../../modules/customer/pages/Home'));
const CategoriesPage = lazy(() => import('../../modules/customer/pages/CategoriesPage'));
const CategoryProductsPage = lazy(() => import('../../modules/customer/pages/CategoryProductsPage'));
const WishlistPage = lazy(() => import('../../modules/customer/pages/WishlistPage'));
const EventWishlistPage = lazy(() => import('../../modules/customer/pages/events/EventWishlistPage'));
const OffersPage = lazy(() => import('../../modules/customer/pages/OffersPage'));
const ShopByStorePage = lazy(() => import('../../modules/customer/pages/ShopByStorePage'));
const ProfilePage = lazy(() => import('../../modules/customer/pages/ProfilePage'));
const OrdersPage = lazy(() => import('../../modules/customer/pages/OrdersPage'));
const OrderTransactionsPage = lazy(() => import('../../modules/customer/pages/OrderTransactionsPage'));
const AddressesPage = lazy(() => import('../../modules/customer/pages/AddressesPage'));
const SettingsPage = lazy(() => import('../../modules/customer/pages/SettingsPage'));
const SupportPage = lazy(() => import('../../modules/customer/pages/SupportPage'));
const ChatPage = lazy(() => import('../../modules/customer/pages/ChatPage'));
const TermsPage = lazy(() => import('../../modules/customer/pages/TermsPage'));
const PrivacyPage = lazy(() => import('../../modules/customer/pages/PrivacyPage'));
const AboutPage = lazy(() => import('../../modules/customer/pages/AboutPage'));
const EditProfilePage = lazy(() => import('../../modules/customer/pages/EditProfilePage'));
const OrderDetailPage = lazy(() => import('../../modules/customer/pages/OrderDetailPage'));
const ProductDetailPage = lazy(() => import('../../modules/customer/pages/ProductDetailPage'));
const CheckoutPage = lazy(() => import('../../modules/customer/pages/CheckoutPage'));
const PaymentStatusPage = lazy(() => import('../../modules/customer/pages/PaymentStatusPage'));
const SearchPage = lazy(() => import('../../modules/customer/pages/SearchPage'));
const WalletPage = lazy(() => import('../../modules/customer/pages/WalletPage'));
const ReelsPage = lazy(() => import('../../modules/customer/pages/ReelsPage'));
const WatchLive = lazy(() => import('../../modules/customer/pages/WatchLive'));
const SpinWinPage = lazy(() => import('../../modules/customer/pages/SpinWinPage'));
const ReferEarnPage = lazy(() => import('../../modules/customer/pages/ReferEarnPage'));
const CateringPage = lazy(() => import('../../modules/customer/pages/CateringPage'));
const PlanMyEventPage = lazy(() => import('../../modules/customer/pages/events/PlanMyEventPage'));
const EventCategoriesPage = lazy(() => import('../../modules/customer/pages/events/EventCategoriesPage'));
const EventSellersPage = lazy(() => import('../../modules/customer/pages/events/EventSellersPage'));
const EventPackageSelectionPage = lazy(() => import('../../modules/customer/pages/events/EventPackageSelectionPage'));
const EventSellerDetailPage = lazy(() => import('../../modules/customer/pages/events/EventSellerDetailPage'));
const EventCheckoutPage = lazy(() => import('../../modules/customer/pages/events/EventCheckoutPage'));
const VenueDiscovery = lazy(() => import('../../modules/customer/pages/events/VenueDiscovery'));
const CustomerVisitRequests = lazy(() => import('../../modules/customer/pages/events/CustomerVisitRequests'));
const GeneralBookingForm = lazy(() => import('../../modules/customer/pages/events/GeneralBookingForm'));
const MyTickets = lazy(() => import('../../modules/customer/pages/events/MyTickets'));

// Lazy load heavy modules
const SellerModule = lazy(() => import('../../modules/seller/routes/index'));
const AdminModule = lazy(() => import('../../modules/admin/routes/index'));
const DeliveryModule = lazy(() => import('../../modules/delivery/routes/index'));

import MaintenancePage from '../../shared/components/MaintenancePage';
import CustomerLayout from '../../modules/customer/components/layout/CustomerLayout';

const CustomerLayoutWrapper = () => {
    useEffect(() => {
        setActiveRole(ROLES.CUSTOMER);
    }, []);

    return (
        <CustomerModeProvider>
            <LocationProvider>
                <WishlistProvider>
                    <CartProvider>
                        <CartAnimationProvider>
                            <ProductDetailProvider>
                                <SearchProvider>
                                    <ScrollToTop />
                                    <CustomerLayout>
                                        <Suspense fallback={<div className="flex h-screen items-center justify-center font-sans">Loading...</div>}>
                                            <Outlet />
                                        </Suspense>
                                    </CustomerLayout>
                                </SearchProvider>
                            </ProductDetailProvider>
                        </CartAnimationProvider>
                    </CartProvider>
                </WishlistProvider>
            </LocationProvider>
        </CustomerModeProvider>
    );
};

const AppRouter = () => {
    const router = useMemo(() => createBrowserRouter([
        {
            path: '/',
            element: <Outlet />,
            errorElement: <RootErrorBoundary />,
            children: [
                {
                    path: 'login',
                    element: <CustomerAuth />,
                },
                {
                    path: 'signup',
                    element: <CustomerAuth />,
                },
                {
                    path: 'seller/auth',
                    element: <Auth />,
                },
                {
                    path: 'seller/pending-approval',
                    element: <ApplicationPending />,
                },
                {
                    path: 'admin/auth',
                    element: <AdminAuth />,
                },
                {
                    path: 'delivery/auth',
                    element: <DeliveryAuth />,
                },
                {
                    path: 'seller/*',
                    element: (
                        <ProtectedRoute>
                            <RoleGuard allowedRoles={[UserRole.SELLER]}>
                                <SellerModule />
                            </RoleGuard>
                        </ProtectedRoute>
                    ),
                },
                {
                    path: 'admin/*',
                    element: (
                        <ProtectedRoute>
                            <RoleGuard allowedRoles={[UserRole.ADMIN]}>
                                <AdminModule />
                            </RoleGuard>
                        </ProtectedRoute>
                    ),
                },
                {
                    path: 'delivery/*',
                    element: (
                        <ProtectedRoute>
                            <RoleGuard allowedRoles={[UserRole.DELIVERY]}>
                                <DeliveryModule />
                            </RoleGuard>
                        </ProtectedRoute>
                    ),
                },
                {
                    path: 'unauthorized',
                    element: <div className="flex h-screen items-center justify-center font-sans">Unauthorized Access</div>,
                },
                {
                    path: 'maintenance',
                    element: <MaintenancePage />,
                },
                {
                    element: <CustomerLayoutWrapper />,
                    children: [
                        { index: true, element: <Home /> },
                        { path: 'categories', element: <CategoriesPage /> },
                        { path: 'category/:categoryName', element: <CategoryProductsPage /> },
                        { path: 'product/:id', element: <ProductDetailPage /> },
                        { path: 'terms', element: <TermsPage /> },
                        { path: 'privacy', element: <PrivacyPage /> },
                        { path: 'about', element: <AboutPage /> },
                        { path: 'offers', element: <OffersPage /> },
                        { path: 'shop-by-store', element: <ShopByStorePage /> },
                        { path: 'plan-my-event', element: <PlanMyEventPage /> },
                        { path: 'plan-my-event/categories', element: <EventCategoriesPage /> },
                        { path: 'plan-my-event/sellers', element: <EventSellersPage /> },
                        { path: 'plan-my-event/packages', element: <EventPackageSelectionPage /> },
                        { path: 'plan-my-event/seller-detail', element: <EventSellerDetailPage /> },
                        { path: 'plan-my-event/wishlist', element: <ProtectedRoute><EventWishlistPage /></ProtectedRoute> },
                        { path: 'plan-my-event/checkout', element: <EventCheckoutPage /> },
                        { path: 'plan-my-event/venues', element: <VenueDiscovery /> },
                        { path: 'plan-my-event/booking', element: <ProtectedRoute><GeneralBookingForm /></ProtectedRoute> },
                        { path: 'profile/visit-requests', element: <ProtectedRoute><CustomerVisitRequests /></ProtectedRoute> },
                        { path: 'profile/tickets', element: <ProtectedRoute><MyTickets /></ProtectedRoute> },
                        { path: 'wishlist', element: <ProtectedRoute><WishlistPage /></ProtectedRoute> },
                        { path: 'orders', element: <ProtectedRoute><OrdersPage /></ProtectedRoute> },
                        { path: 'orders/:orderId', element: <ProtectedRoute><OrderDetailPage /></ProtectedRoute> },
                        { path: 'transactions', element: <ProtectedRoute><OrderTransactionsPage /></ProtectedRoute> },
                        { path: 'addresses', element: <ProtectedRoute><AddressesPage /></ProtectedRoute> },
                        { path: 'settings', element: <ProtectedRoute><SettingsPage /></ProtectedRoute> },
                        { path: 'support', element: <ProtectedRoute><SupportPage /></ProtectedRoute> },
                        { path: 'chat', element: <ProtectedRoute><ChatPage /></ProtectedRoute> },
                        { path: 'checkout', element: <ProtectedRoute><CheckoutPage /></ProtectedRoute> },
                        { path: 'payment-status', element: <PaymentStatusPage /> },
                        { path: 'profile', element: <ProtectedRoute><ProfilePage /></ProtectedRoute> },
                        { path: 'profile/edit', element: <ProtectedRoute><EditProfilePage /></ProtectedRoute> },
                        { path: 'wallet', element: <ProtectedRoute><WalletPage /></ProtectedRoute> },
                        { path: 'search', element: <SearchPage /> },
                        { path: 'reels', element: <ReelsPage /> },
                        { path: 'spin', element: <ProtectedRoute><SpinWinPage /></ProtectedRoute> },
                        { path: 'refer-earn', element: <ProtectedRoute><ReferEarnPage /></ProtectedRoute> },
                        { path: 'catering', element: <CateringPage /> },
                    ]
                },
                {
                    // WatchLive OUTSIDE CustomerLayout for true full-screen
                    path: 'live/:sellerId',
                    element: <WatchLive />,
                },
                {
                    path: '*',
                    element: <Navigate to="/" replace />
                }
            ]
        }
    ]), []);

    return <RouterProvider router={router} />;
};

export default AppRouter;
