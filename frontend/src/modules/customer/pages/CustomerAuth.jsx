import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '@core/context/AuthContext';
import { useSettings } from '@core/context/SettingsContext';
import {
    Phone,
    ShieldCheck,
    User,
    ShoppingBag,
    ChevronRight,
    MapPin,
    Zap,
    Utensils,
    Smartphone,
    ShoppingBasket,
    Heart,
    Star,
    ChevronLeft,
    Store
} from 'lucide-react';
import { toast } from 'sonner';
import { customerApi } from '../services/customerApi';
import BgImage from '@/assets/image.png';
const LogoImage = '/logo2.png';

const CATEGORIES = [
    {
        title: "Grocery",
        icon: <ShoppingBasket size={28} />,
        color: "#ecfeff",
        ring: "var(--primary)",
        text: "var(--brand-500)",
        theme: "var(--primary)",
        shadow: "rgba(97, 218, 251, 0.3)",
        img: "https://images.unsplash.com/photo-1542838132-92c53300491e?auto=format&fit=crop&q=80&w=600"
    },
    {
        title: "Store",
        icon: <Smartphone size={28} />,
        color: "#f0f9ff",
        ring: "var(--brand-400)",
        text: "#0369a1",
        theme: "var(--brand-500)",
        shadow: "rgba(14, 165, 233, 0.3)",
        img: "https://images.unsplash.com/photo-1519389950473-47ba0277781c?auto=format&fit=crop&q=80&w=600"
    },
    {
        title: "Food",
        icon: <Utensils size={28} />,
        color: "#f0fdfa",
        ring: "#22d3ee",
        text: "#0e7490",
        theme: "var(--brand-500)",
        shadow: "rgba(14, 165, 233, 0.3)",
        img: "https://images.unsplash.com/photo-1504674900247-0877df9cc836?auto=format&fit=crop&q=80&w=600"
    },
];

const CustomerAuth = () => {
    const [isLogin, setIsLogin] = useState(true);
    const [isLoading, setIsLoading] = useState(false);
    const [showOtp, setShowOtp] = useState(false);
    const [timer, setTimer] = useState(0);
    const [carouselIndex, setCarouselIndex] = useState(0);
    const [showSplash, setShowSplash] = useState(true);
    const { login } = useAuth();
    const { settings } = useSettings();
    const appName = settings?.appName || 'App';
    const logoUrl = '/logo2.png';
    const navigate = useNavigate();

    useEffect(() => {
        const timer = setTimeout(() => {
            setShowSplash(false);
        }, 3200); // 3.2 seconds splash display
        return () => clearTimeout(timer);
    }, []);

    const [formData, setFormData] = useState({
        phone: '',
        otp: '',
        name: '',
        customerType: 'retail',
        referralCode: ''
    });

    useEffect(() => {
        const queryParams = new URLSearchParams(window.location.search);
        const refCode = queryParams.get('ref');
        if (refCode) {
            setIsLogin(false);
            setFormData(prev => ({ ...prev, referralCode: refCode.toUpperCase() }));
        }
    }, []);

    const activeCategory = CATEGORIES[carouselIndex];

    useEffect(() => {
        const interval = setInterval(() => {
            setCarouselIndex((prev) => (prev + 1) % CATEGORIES.length);
        }, 3000);
        return () => clearInterval(interval);
    }, []);

    useEffect(() => {
        let interval;
        if (timer > 0) {
            interval = setInterval(() => setTimer(t => t - 1), 1000);
        }
        return () => clearInterval(interval);
    }, [timer]);

    const handleSendOtp = async (e) => {
        e?.preventDefault();
        if (formData.phone.length !== 10) {
            toast.error('Enter valid 10-digit number');
            return;
        }
        setIsLoading(true);
        try {
            if (isLogin) {
                await customerApi.sendLoginOtp({ phone: formData.phone });
            } else {
                await customerApi.sendSignupOtp({
                    name: formData.name,
                    phone: formData.phone,
                    customerType: formData.customerType,
                    referralCode: formData.referralCode
                });
            }
            setShowOtp(true);
            setTimer(30);
            toast.success('OTP sent!');
        } catch (error) {
            toast.error('Failed to send OTP');
        } finally {
            setIsLoading(false);
        }
    };

    const handleVerifyOtp = async (e) => {
        e.preventDefault();
        if (formData.otp.length !== 6) {
            toast.error('Enter 4-digit code');
            return;
        }
        setIsLoading(true);
        try {
            const response = await customerApi.verifyOtp({ phone: formData.phone, otp: formData.otp });
            const { token, customer } = response.data.result;
            login({ ...customer, token, role: 'customer' });
            toast.success('Successfully Logged In!');
            navigate('/');
        } catch (error) {
            const apiMessage = error?.response?.data?.message;
            toast.error(apiMessage || 'Invalid OTP');
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div className="min-h-screen w-full relative flex items-center justify-center font-sans overflow-hidden">

            {/* Dynamic Atmospheric Background */}
            <div 
                className="absolute inset-0 z-0 bg-cover bg-center bg-no-repeat transition-all duration-1000"
                style={{ backgroundImage: `url(${BgImage})` }}
            >
                <motion.div
                    animate={{ backgroundColor: activeCategory.color }}
                    transition={{ duration: 1.5 }}
                    className="absolute inset-0 opacity-80 backdrop-blur-sm"
                />
            </div>

            {/* Animated Blurred Blobs */}
            <div className="absolute inset-0 overflow-hidden pointer-events-none z-0">
                <motion.div
                    animate={{
                        backgroundColor: activeCategory.theme,
                        x: [0, 50, 0],
                        y: [0, 30, 0],
                        scale: [1, 1.2, 1]
                    }}
                    transition={{
                        backgroundColor: { duration: 1.5 },
                        x: { duration: 8, repeat: Infinity, ease: "easeInOut" },
                        y: { duration: 10, repeat: Infinity, ease: "easeInOut" },
                        scale: { duration: 12, repeat: Infinity, ease: "easeInOut" }
                    }}
                    className="absolute -top-24 -left-24 w-96 h-96 rounded-full blur-[100px] opacity-20"
                />
                <motion.div
                    animate={{
                        backgroundColor: activeCategory.theme,
                        x: [0, -40, 0],
                        y: [0, -60, 0],
                        scale: [1, 1.1, 1]
                    }}
                    transition={{
                        backgroundColor: { duration: 1.5 },
                        x: { duration: 9, repeat: Infinity, ease: "easeInOut" },
                        y: { duration: 7, repeat: Infinity, ease: "easeInOut" },
                        scale: { duration: 15, repeat: Infinity, ease: "easeInOut" }
                    }}
                    className="absolute -bottom-24 -right-24 w-[500px] h-[500px] rounded-full blur-[120px] opacity-30"
                />
            </div>

            {/* Premium Centered Card Container */}
            <div className="w-[92%] max-w-[400px] h-[85vh] max-h-[780px] bg-white relative z-10 overflow-hidden rounded-[40px] shadow-[0_50px_100px_-20px_rgba(0,0,0,0.15)] border border-white/40 flex flex-col transition-colors duration-1000">

                {/* Scrollable Content Container */}
                <div className="flex-1 overflow-y-auto pb-20">

                    {/* Header: Immersive Category Visuals */}
                    <motion.div
                        animate={{ backgroundColor: activeCategory.theme }}
                        transition={{ duration: 1 }}
                        className="relative h-[35%] w-full overflow-hidden"
                    >
                        <AnimatePresence mode="wait">
                            <motion.div
                                key={carouselIndex}
                                initial={{ opacity: 0, scale: 1.1 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, scale: 1.05 }}
                                transition={{ duration: 0.8 }}
                                className="absolute inset-0"
                            >
                                <img
                                    src={activeCategory.img}
                                    className="w-full h-full object-cover"
                                    loading="lazy"
                                    alt="banner"
                                />
                                <div className="absolute inset-0" style={{ background: `linear-gradient(to bottom, color-mix(in srgb, ${activeCategory.theme}, white 20%) 0%, ${activeCategory.theme} 45%, color-mix(in srgb, ${activeCategory.theme}, black 15%) 100%)`, opacity: 0.95 }} />
                            </motion.div>
                        </AnimatePresence>

                        {/* Top Branding & App Message Bar */}
                        <div className="absolute top-4 left-0 w-full px-6 flex flex-col items-center text-center text-white">
                            <span className="font-black tracking-tighter text-xl mb-3">{appName.toUpperCase()}</span>
                            <p className="text-[15px] font-extrabold text-white tracking-wide mb-3">
                                हर घर का हुनर, हर घर तक
                            </p>
                            <motion.h2
                                key={carouselIndex}
                                initial={{ opacity: 0, y: 10 }}
                                animate={{ opacity: 1, y: 0 }}
                                className="text-[12px] font-bold uppercase tracking-[2px] leading-none opacity-75"
                            >
                                {activeCategory.title.toUpperCase()} INSIDE
                            </motion.h2>
                        </div>

                        {/* S-Curve Divider */}
                        <div className="absolute -bottom-1 left-0 w-full leading-[0]">
                            <svg viewBox="0 0 1440 320" preserveAspectRatio="none" className="w-full h-24">
                                <path
                                    fill="#ffffff"
                                    d="M0,224L40,213.3C80,203,160,181,240,186.7C320,192,400,224,480,240C560,256,640,256,720,234.7C800,213,880,171,960,165.3C1040,160,1120,192,1200,208C1280,224,1360,224,1400,224L1440,224L1440,320L1400,320C1360,320,1280,320,1200,320C1120,320,1040,320,960,320C880,320,800,320,720,320C640,320,560,320,480,320C400,320,320,320,240,320C160,320,80,320,40,320L0,320Z"
                                />
                            </svg>
                        </div>
                    </motion.div>

                    {/* Circular Carousel Control */}
                    <div className="relative -mt-14 flex justify-center z-20">
                        <div className="w-28 h-28 rounded-full shadow-[0_15px_40px_rgba(97,218,251,0.2)] flex items-center justify-center overflow-hidden transition-shadow duration-1000" style={{ boxShadow: `0 15px 40px ${activeCategory.shadow}` }}>
                            <AnimatePresence mode="wait">
                                    <motion.div
                                        key={carouselIndex}
                                        initial={{ opacity: 0, scale: 0.5, rotate: -20 }}
                                        animate={{ opacity: 1, scale: 1, rotate: 0 }}
                                        exit={{ opacity: 0, scale: 1.5, rotate: 20 }}
                                        className="w-full h-full"
                                        style={{ color: activeCategory.text }}
                                    >
                                        {logoUrl || LogoImage ? (
                                            <motion.img
                                                layoutId="app-logo"
                                                src={logoUrl || LogoImage}
                                                alt={`${appName} logo`}
                                                loading="lazy"
                                                className="w-full h-full object-cover scale-125"
                                            />
                                        ) : (
                                            <div className="w-full h-full flex items-center justify-center" style={{ backgroundColor: activeCategory.color }}>
                                                {activeCategory.icon}
                                            </div>
                                        )}
                                    </motion.div>
                            </AnimatePresence>
                        </div>
                    </div>


                    {/* Authentication Form Block */}
                    <div className="px-6 pt-6 pb-10">
                        <AnimatePresence mode="wait">
                            {!showOtp ? (
                                <motion.div
                                    key="main-form"
                                    initial={{ opacity: 0, y: 20 }}
                                    animate={{ opacity: 1, y: 0 }}
                                    exit={{ opacity: 0, x: -20 }}
                                    className="space-y-5"
                                >
                                    {/* App Style Tab Switcher */}
                                    <div className="flex bg-gray-50 rounded-2xl p-1.5 border border-gray-100">
                                        <button
                                            onClick={() => setIsLogin(true)}
                                            className={`flex-1 py-3 text-xs font-black uppercase tracking-widest rounded-xl transition-all ${isLogin ? 'bg-white shadow-sm' : 'text-gray-400'}`}
                                            style={{ color: isLogin ? activeCategory.theme : undefined }}
                                        >
                                            Login
                                        </button>
                                        <button
                                            onClick={() => setIsLogin(false)}
                                            className={`flex-1 py-3 text-xs font-black uppercase tracking-widest rounded-xl transition-all ${!isLogin ? 'bg-white shadow-sm' : 'text-gray-400'}`}
                                            style={{ color: !isLogin ? activeCategory.theme : undefined }}
                                        >
                                            Sign Up
                                        </button>
                                    </div>

                                    <div className="space-y-2 text-center">
                                        <h3 className="text-xl font-black text-gray-900 tracking-tight">
                                            {isLogin ? 'Welcome Back!' : 'Create Account'}
                                        </h3>
                                        <p className="text-[11px] font-bold text-gray-400 uppercase tracking-widest leading-none">
                                            OTP will be sent for verification
                                        </p>
                                    </div>

                                    <form onSubmit={handleSendOtp} className="space-y-4">
                                        {!isLogin && (
                                            <>
                                                <div className="relative group">
                                                    <div className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-300 transition-colors" style={{ color: 'inherit' }}>
                                                        <User size={18} className="group-focus-within:text-[var(--theme-color)]" style={{ color: 'inherit' }} />
                                                    </div>
                                                    <input
                                                        required
                                                        name="name"
                                                        placeholder="Full Name"
                                                        className="w-full bg-gray-50 border border-gray-100 rounded-2xl pl-12 pr-4 py-4 text-sm font-bold text-gray-800 outline-none focus:bg-white transition-all"
                                                        style={{ '--theme-color': activeCategory.theme }}
                                                        onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                                                        onFocus={(e) => e.target.style.borderColor = activeCategory.theme}
                                                        onBlur={(e) => e.target.style.borderColor = '#F3F4F6'}
                                                    />
                                                </div>

                                                <div className="relative group">
                                                    <div className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-300 transition-colors" style={{ color: 'inherit' }}>
                                                        <Zap size={18} className="group-focus-within:text-[var(--theme-color)]" style={{ color: 'inherit' }} />
                                                    </div>
                                                    <input
                                                        name="referralCode"
                                                        placeholder="Referral Code (Optional)"
                                                        className="w-full bg-gray-50 border border-gray-100 rounded-2xl pl-12 pr-4 py-4 text-sm font-bold text-gray-800 outline-none focus:bg-white transition-all uppercase"
                                                        style={{ '--theme-color': activeCategory.theme }}
                                                        value={formData.referralCode}
                                                        onChange={(e) => setFormData({ ...formData, referralCode: e.target.value.toUpperCase() })}
                                                        onFocus={(e) => e.target.style.borderColor = activeCategory.theme}
                                                        onBlur={(e) => e.target.style.borderColor = '#F3F4F6'}
                                                    />
                                                </div>
                                            </>
                                        )}
                                        <div className="relative group">
                                            <div className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-300 transition-colors">
                                                <Phone size={18} />
                                            </div>
                                            <div className="absolute left-11 top-1/2 -translate-y-1/2 font-black text-sm text-gray-400 border-r border-gray-200 pr-2">
                                                +91
                                            </div>
                                            <input
                                                required
                                                type="tel"
                                                name="phone"
                                                maxLength={10}
                                                value={formData.phone}
                                                placeholder="Mobile Number"
                                                className="w-full bg-gray-50 border border-gray-100 rounded-2xl pl-24 pr-4 py-4 text-sm font-bold text-gray-800 outline-none focus:bg-white transition-all"
                                                onChange={(e) => setFormData({ ...formData, phone: e.target.value.replace(/\D/g, '') })}
                                                onFocus={(e) => e.target.style.borderColor = activeCategory.theme}
                                                onBlur={(e) => e.target.style.borderColor = '#F3F4F6'}
                                            />
                                        </div>

                                        <button
                                            type="submit"
                                            disabled={isLoading}
                                            className="w-full text-white py-5 rounded-[24px] text-xs font-black tracking-[4px] flex items-center justify-center gap-3 active:scale-95 transition-all uppercase"
                                            style={{ 
                                                background: `linear-gradient(to bottom, color-mix(in srgb, ${activeCategory.theme}, white 18%) 0%, ${activeCategory.theme} 50%, color-mix(in srgb, ${activeCategory.theme}, black 12%) 100%)`, 
                                                boxShadow: `0 15px 30px ${activeCategory.shadow}, inset 0 2px 4px rgba(255,255,255,0.25)` 
                                            }}
                                        >
                                            {isLoading ? 'Verifying...' : 'Continue'}
                                            <ChevronRight size={18} />
                                        </button>
                                    </form>

                                    {/* Legal Agreement Footer */}
                                    <div className="pt-2 flex flex-col items-center gap-1">
                                        <p className="text-[9px] text-gray-400 font-bold uppercase tracking-widest text-center">
                                            By continuing, you agree to our
                                        </p>
                                        <div className="flex items-center gap-1.5 underline decoration-gray-200 underline-offset-4">
                                            <button 
                                                onClick={() => navigate('/terms')}
                                                className="text-[10px] font-black uppercase tracking-widest hover:text-gray-900 transition-colors"
                                                style={{ color: activeCategory.theme }}
                                            >
                                                Terms & Condition
                                            </button>
                                            <span className="text-[8px] text-gray-300">•</span>
                                            <button 
                                                onClick={() => navigate('/privacy-policy')}
                                                className="text-[10px] font-black uppercase tracking-widest hover:text-gray-900 transition-colors"
                                                style={{ color: activeCategory.theme }}
                                            >
                                                Privacy Policy
                                            </button>
                                        </div>
                                    </div>
                                </motion.div>
                            ) : (
                                <motion.div
                                    key="otp-view"
                                    initial={{ opacity: 0, x: 20 }}
                                    animate={{ opacity: 1, x: 0 }}
                                    className="space-y-10"
                                >
                                    <div className="flex items-center gap-4">
                                        <button
                                            onClick={() => setShowOtp(false)}
                                            className="w-10 h-10 bg-gray-50 border border-gray-100 rounded-full flex items-center justify-center text-gray-400"
                                        >
                                            <ChevronLeft size={20} />
                                        </button>
                                        <div>
                                            <h3 className="text-xl font-black text-gray-900 tracking-tight">Verify Device</h3>
                                            <p className="text-[10px] font-black tracking-widest text-gray-400 uppercase">+91 {formData.phone}</p>
                                        </div>
                                    </div>

                                    <form onSubmit={handleVerifyOtp} className="space-y-10">
                                        <div className="flex justify-between gap-1 sm:gap-2 md:gap-3 px-1">
                                            {[...Array(6)].map((_, i) => (
                                                <input
                                                    key={i}
                                                    type="tel"
                                                    maxLength={1}
                                                    className="min-w-0 flex-1 max-w-[3rem] sm:max-w-[3.5rem] h-12 sm:h-14 md:h-16 bg-white border-2 border-gray-200 rounded-xl sm:rounded-2xl md:rounded-3xl text-center text-lg sm:text-xl md:text-2xl font-black outline-none shadow-[0_10px_20px_rgba(15,23,42,0.2)] md:shadow-[0_18px_45px_rgba(15,23,42,0.35)] focus:bg-white focus:border-[var(--theme-color)] focus:shadow-[0_15px_30px_rgba(15,23,42,0.3)] md:focus:shadow-[0_24px_65px_rgba(15,23,42,0.55)] transition-all"
                                                    style={{ color: activeCategory.theme }}
                                                    onKeyDown={(e) => {
                                                        if (e.key === 'Backspace' && !e.target.value && i > 0) {
                                                            e.target.previousElementSibling.focus();
                                                        }
                                                    }}
                                                    onChange={(e) => {
                                                        const val = e.target.value;
                                                        if (val && i < 5) (e.target.nextElementSibling).focus();
                                                        const otpArr = formData.otp.split('');
                                                        otpArr[i] = val;
                                                        setFormData({ ...formData, otp: otpArr.join('') });
                                                    }}
                                                    onFocus={(e) => e.target.style.borderColor = activeCategory.theme}
                                                    onBlur={(e) => e.target.style.borderColor = ''}
                                                />
                                            ))}
                                        </div>

                                        <div className="space-y-4">
                                            <button
                                                type="submit"
                                                disabled={isLoading}
                                                className="w-full text-white py-5 rounded-[24px] text-xs font-black tracking-[4px] flex items-center justify-center gap-3 uppercase active:scale-95 transition-all"
                                                style={{ 
                                                    background: `linear-gradient(to bottom, color-mix(in srgb, ${activeCategory.theme}, white 18%) 0%, ${activeCategory.theme} 50%, color-mix(in srgb, ${activeCategory.theme}, black 12%) 100%)`, 
                                                    boxShadow: `0 15px 30px ${activeCategory.shadow}, inset 0 2px 4px rgba(255,255,255,0.25)` 
                                                }}
                                            >
                                                {isLoading ? 'Authenticating...' : `Enter ${appName}`}
                                            </button>
                                            <div className="flex justify-center">
                                                <button
                                                    type="button"
                                                    disabled={timer > 0}
                                                    onClick={handleSendOtp}
                                                    className={`text-[10px] font-black uppercase tracking-widest ${timer > 0 ? 'text-gray-300' : 'underline'}`}
                                                    style={{ color: timer > 0 ? undefined : activeCategory.theme }}
                                                >
                                                    {timer > 0 ? `Resend Code in ${timer}s` : 'Resend Now'}
                                                </button>
                                            </div>
                                        </div>
                                    </form>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>

                </div>
            </div>

            {/* Desktop Message */}
            <div className="hidden md:block absolute bottom-10 right-10 text-white/20 text-xs font-bold uppercase tracking-[4px]">
                Adaptive Theme Simulator
            </div>

            {/* Immersive Brand Splash Screen Overlay */}
            <AnimatePresence>
                {showSplash && (
                    <motion.div
                        initial={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.6, ease: "easeInOut" }}
                        className="fixed inset-0 z-50 flex flex-col items-center justify-center font-sans"
                        style={{ background: "var(--customer-header-gradient, var(--primary))" }}
                    >
                        <div className="flex flex-col items-center gap-8">
                            {/* Logo */}
                            <motion.div
                                initial={{ scale: 0.6, opacity: 0 }}
                                animate={{ scale: 1, opacity: 1 }}
                                transition={{
                                    type: "spring",
                                    stiffness: 120,
                                    damping: 15,
                                    duration: 0.8
                                }}
                                className="w-48 h-48 md:w-56 md:h-56 rounded-full bg-white border-8 border-white shadow-2xl flex items-center justify-center overflow-hidden"
                            >
                                <motion.img
                                    layoutId="app-logo"
                                    src={logoUrl || LogoImage}
                                    alt={`${appName} logo`}
                                    className="w-full h-full object-cover"
                                />
                            </motion.div>

                            {/* Tagline */}
                            <div className="overflow-hidden py-2">
                                <motion.h1
                                    initial={{ y: "100%", opacity: 0 }}
                                    animate={{ y: 0, opacity: 1 }}
                                    transition={{
                                        delay: 1.2,
                                        duration: 0.8,
                                        ease: "easeOut"
                                    }}
                                    className="text-white text-xl md:text-2xl font-black tracking-wider text-center"
                                >
                                    हर घर का हुनर, हर घर तक
                                </motion.h1>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
};

export default CustomerAuth;


