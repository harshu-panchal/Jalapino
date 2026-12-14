import React, { useState, useEffect, useRef, useLayoutEffect } from "react";
import { useNavigate, useLocation as useRouterLocation } from "react-router-dom";
import { motion, useScroll, useTransform } from "framer-motion";
import Lottie from "lottie-react";
import { DotLottieReact } from '@lottiefiles/dotlottie-react';
import { Clapperboard } from 'lucide-react';
import LocationDrawer from "./LocationDrawer";
import { useLocation } from "../../context/LocationContext";
import { useProductDetail } from "../../context/ProductDetailContext";
import CustomOrderModal from "./CustomOrderModal";
import { useSearch } from "../../context/SearchContext";
import { useSettings } from "@core/context/SettingsContext";
import SearchInput from "./SearchInput";
import CustomerNotificationBell from "./CustomerNotificationBell";
import { cn } from "@/lib/utils";
import { applyCloudinaryTransform } from "@/core/utils/imageUtils";
import { toast } from 'sonner';
import {
  buildHeaderGradient,
  buildMiniCartColor,
  buildSearchBarBackgroundColor,
  shiftHex,
  buildHeaderOpacityGradient,
  buildMiniCartGradient,
} from "../../utils/headerTheme";
const LogoImage = '/logo2.png';
import retailerIcon from "../../../../assets/retailer.webp";
import wholesalerIcon from "../../../../assets/wholesaler.webp";
import spinWheelAnim from "../../../../assets/spin_wheel.lottie";

// MUI Icons
import LocationOnIcon from "@mui/icons-material/LocationOn";
import SearchIcon from "@mui/icons-material/Search";
import ChevronDownIcon from "@mui/icons-material/KeyboardArrowDown";
import FavoriteBorderOutlinedIcon from "@mui/icons-material/FavoriteBorderOutlined";
import ShoppingCartOutlinedIcon from "@mui/icons-material/ShoppingCartOutlined";
import AccountCircleOutlinedIcon from "@mui/icons-material/AccountCircleOutlined";
import ShoppingBagOutlinedIcon from "@mui/icons-material/ShoppingBagOutlined";
import StorefrontOutlinedIcon from "@mui/icons-material/StorefrontOutlined";
import CelebrationIcon from "@mui/icons-material/Celebration";

import { useCustomerMode } from "../../context/CustomerModeContext";
import { useAuth } from "@core/context/AuthContext";

/** Full-width bottom stroke + tab curve; l/r are 0–100% of column where the inner bump sits. */
function buildActiveTabPath(l, r) {
  const y = 20;
  const mapX = (x) => l + ((x - 1.5) / (98.5 - 1.5)) * (r - l);
  // Softer shoulders + flatter crown for a cleaner active tab curve.
  return `M 0 ${y} L ${l} ${y} L ${l} 12 C ${mapX(2.6)} 7 ${mapX(8.2)} 1.55 ${mapX(15)} 1.55 L ${mapX(85)} 1.55 C ${mapX(91.8)} 1.55 ${mapX(97.4)} 7 ${mapX(98.5)} 12 V ${y} L 100 ${y}`;
}

function CategoryNavColumn({
  cat,
  isActive,
  categoryAccent,
  onCategorySelect,
  headerFontColor,
  headerIconColor,
}) {
  const iconColor = headerIconColor || "#111111";
  const colRef = useRef(null);
  const labelRef = useRef(null);
  const [lr, setLr] = useState({ l: 22, r: 78 });

  const measure = () => {
    if (!isActive || !colRef.current || !labelRef.current) return;
    const col = colRef.current.getBoundingClientRect();
    const lab = labelRef.current.getBoundingClientRect();
    if (col.width < 4) return;
    const pad = 5;
    const l = Math.max(0, ((lab.left - col.left - pad) / col.width) * 100);
    const r = Math.min(100, ((lab.right - col.left + pad) / col.width) * 100);
    if (r - l > 6) setLr({ l, r });
  };

  useLayoutEffect(() => {
    measure();
    const ro = new ResizeObserver(measure);
    if (colRef.current) ro.observe(colRef.current);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [isActive, cat.name]);

  const pathD = isActive ? buildActiveTabPath(lr.l, lr.r) : "";

  return (
    <motion.div
      ref={colRef}
      layout
      whileTap={{ scale: 0.96 }}
      transition={{
        layout: { type: "spring", stiffness: 520, damping: 38, mass: 0.55 },
      }}
      onClick={() => onCategorySelect && onCategorySelect(cat)}
      style={{
        borderBottomColor: isActive ? "transparent" : categoryAccent,
      }}
      className="relative z-[2] flex min-w-[48px] shrink-0 cursor-pointer flex-col items-center gap-0.5 border-b-2 px-2 pb-0.5 pt-0.5 snap-start md:min-w-[58px]">
      <div className="relative z-10 flex h-9 w-9 items-center justify-center md:h-11 md:w-11">
        {typeof cat.icon === "function" ||
          (typeof cat.icon === "object" && cat.icon.$$typeof) ? (
          <cat.icon
            sx={{
              fontSize: { xs: 20, md: 24 },
              color: iconColor,
              opacity: isActive ? 1 : 0.62,
              transition: "opacity 0.2s, transform 0.2s",
            }}
          />
        ) : (
          <img
            src={applyCloudinaryTransform(cat.icon, "f_auto,q_auto,w_100")}
            alt={cat.name}
            loading="lazy"
            className="h-5 w-5 object-contain md:h-6 md:w-6"
            style={{ opacity: isActive ? 1 : 0.62 }}
          />
        )}
      </div>
      <div className="relative mt-px w-full">
        <span
          ref={labelRef}
          className={cn(
            "relative z-10 mx-auto block max-w-[72px] truncate px-1 pb-0.5 text-center text-[8px] uppercase tracking-tight md:max-w-[88px] md:text-[10px]",
            isActive ? "font-black" : "font-semibold",
          )}
          style={{
            color: isActive ? iconColor : (headerFontColor || "#111111"),
            opacity: isActive ? 1 : 0.68,
          }}>
          {cat.name}
        </span>
      </div>
      {isActive && (
        <motion.svg
          layoutId="active-category-curve"
          aria-hidden
          className="pointer-events-none absolute bottom-0 left-0 right-0 z-[6] h-[22px] w-full overflow-visible"
          viewBox="0 0 100 20"
          preserveAspectRatio="none"
          shapeRendering="geometricPrecision"
          transition={{
            layout: { type: "spring", stiffness: 560, damping: 40, mass: 0.5 },
          }}>
          <path
            d={pathD}
            fill="none"
            stroke={categoryAccent}
            strokeWidth="2"
            strokeLinecap="butt"
            strokeLinejoin="round"
          />
        </motion.svg>
      )}
    </motion.div>
  );
}

const MainLocationHeader = ({
  categories = [],
  activeCategory,
  onCategorySelect,
  hideSearchBar = false,
  isAbsolute = false,
  onLogoClick,
}) => {
  const { mode, toggleMode } = useCustomerMode();
  const { user: authUser } = useAuth();
  const { scrollY } = useScroll();
  const [isLocationOpen, setIsLocationOpen] = useState(false);
  const [isCustomOrderOpen, setIsCustomOrderOpen] = useState(false);
  const [cartAnimData, setCartAnimData] = useState(null);



  // Dynamically load shopping-cart Lottie on mount
  useEffect(() => {
    import("../../../../assets/lottie/shopping-cart.json")
      .then((m) => setCartAnimData(m.default))
      .catch(() => { });
  }, []);
  const { currentLocation, refreshLocation, isFetchingLocation, availableModules } =
    useLocation();
  const { isOpen: isProductDetailOpen } = useProductDetail();
  const { openSearch } = useSearch();
  const { settings } = useSettings();
  const appName = settings?.appName || "Jalpaino";
  const logoUrl = LogoImage;
  const navigate = useNavigate();
  const routerLocation = useRouterLocation();
  const isPlanMyEventActive = routerLocation.pathname === '/plan-my-event' || routerLocation.pathname.startsWith('/plan-my-event');

  // Search Logic
  const handleSearchClick = () => {
    openSearch();
  };

  const handleSearchKeyDown = (e) => {
    if (e.key === "Enter") {
      navigate("/search", { state: { query: e.target.value } });
    }
  };

  // Search placeholder animation
  // Retail search box: fixed hint text (Plan My Event keeps its own text). Searching is unchanged.
  const RETAIL_SEARCH_PLACEHOLDER = "Search Ghar Ka Mithai, Ghar Ka Namkeen, Deshi Saman, Sattu, Besan, Masala....";
  const [searchPlaceholder, setSearchPlaceholder] = useState(isPlanMyEventActive ? "Search by seller or product" : RETAIL_SEARCH_PLACEHOLDER);
  const [typingState, setTypingState] = useState({
    textIndex: 0,
    charIndex: 0,
    isDeleting: false,
    isPaused: false,
  });

  const staticText = "Search ";
  const typingPhrases = [
    '"bread"',
    '"milk"',
    '"chocolate"',
    '"eggs"',
    '"chips"',
  ];

  useEffect(() => {
    // Retail now shows the fixed hint above (no typing animation).
    if (isPlanMyEventActive || RETAIL_SEARCH_PLACEHOLDER) return;
    
    const { textIndex, charIndex, isDeleting, isPaused } = typingState;
    const currentPhrase = typingPhrases[textIndex];

    if (isPaused) {
      const timeout = setTimeout(() => {
        setTypingState((prev) => ({
          ...prev,
          isPaused: false,
          isDeleting: true,
        }));
      }, 2000); // Pause after full phrase
      return () => clearTimeout(timeout);
    }

    const timeout = setTimeout(
      () => {
        if (!isDeleting) {
          // Typing
          if (charIndex < currentPhrase.length) {
            setSearchPlaceholder(
              staticText + currentPhrase.substring(0, charIndex + 1),
            );
            setTypingState((prev) => ({
              ...prev,
              charIndex: prev.charIndex + 1,
            }));
          } else {
            // Finished typing
            setTypingState((prev) => ({ ...prev, isPaused: true }));
          }
        } else {
          // Deleting
          if (charIndex > 0) {
            setSearchPlaceholder(
              staticText + currentPhrase.substring(0, charIndex - 1),
            );
            setTypingState((prev) => ({
              ...prev,
              charIndex: prev.charIndex - 1,
            }));
          } else {
            // Finished deleting
            setTypingState((prev) => ({
              ...prev,
              isDeleting: false,
              textIndex: (prev.textIndex + 1) % typingPhrases.length,
            }));
          }
        }
      },
      isDeleting ? 50 : 100,
    ); // 50ms deleting speed, 100ms typing speed

    return () => clearTimeout(timeout);
  }, [typingState]);

  // Header layout properties (fixed, non-collapsible)
  const headerTopPadding = 16;
  const headerBottomPadding = 12;
  const bgOpacity = 1;

  const contentHeight = "auto";
  const contentOpacity = 1;
  const navHeight = "60px";
  const navOpacity = 1;
  const navMargin = 4;
  const categorySpacing = 3;
  const cartOpacity = 1;
  const cartScale = 1;

  const displayContent = "block";
  const displayNav = "flex";
  const displayCart = "block";

  // Force color based on active mode/route
  const baseHeaderColor = mode === 'retail' ? "#FF9933" : mode === 'whole' ? "#87CEFA" : "#CC2020";
  const headerFontColor = activeCategory?.headerFontColor || "#111827";
  const headerIconColor = activeCategory?.headerIconColor || "#111111";

  const EVENT_GRADIENT = "linear-gradient(135deg, #0D0929 0%, #4A1070 50%, #C2185B 100%)";
  const RETAIL_GRADIENT = "linear-gradient(135deg, #FFB347 0%, #FF9933 40%, #F08010 75%, #E07010 100%)";
  const WHOLESALE_GRADIENT = "linear-gradient(135deg, #B8E4FF 0%, #87CEFA 40%, #5BB8F5 75%, #3A9FE0 100%)";

  const headerOpacityGradient = isPlanMyEventActive
    ? EVENT_GRADIENT
    : mode === 'retail'
    ? RETAIL_GRADIENT
    : mode === 'whole'
    ? WHOLESALE_GRADIENT
    : (baseHeaderColor && baseHeaderColor.startsWith("#")
      ? buildHeaderOpacityGradient(baseHeaderColor, 1)
      : "var(--customer-header-gradient)");
  const headerGradient = buildHeaderGradient(baseHeaderColor);
  const searchBarBg = buildSearchBarBackgroundColor(baseHeaderColor);
  const categoryAccent = headerIconColor;

  useEffect(() => {
    const c = buildMiniCartColor(baseHeaderColor);
    const cg = buildMiniCartGradient(baseHeaderColor);
    document.documentElement.style.setProperty("--customer-mini-cart-color", c);
    document.documentElement.style.setProperty("--customer-mini-cart-gradient", cg);
    return () => {
      document.documentElement.style.removeProperty(
        "--customer-mini-cart-color",
      );
      document.documentElement.style.removeProperty(
        "--customer-mini-cart-gradient",
      );
    };
  }, [baseHeaderColor]);

  // Scroll visibility logic for Mode Switcher Cards
  const [isSwitcherVisible, setIsSwitcherVisible] = useState(true);
  const isSwitcherVisibleRef = useRef(true);
  const lastToggleTimeRef = useRef(0);
  const lastScrollYRef = useRef(0);

  useEffect(() => {
    const handleScroll = (e) => {
      const target = e.target;
      let currentScrollY = 0;

      if (target === document || target === window) {
        currentScrollY = window.scrollY || document.documentElement.scrollTop || 0;
      } else if (target && (target.id === 'main-scroll-container' || target.getAttribute?.('data-scroll-container') === 'true')) {
        currentScrollY = target.scrollTop;
      } else {
        return;
      }

      const now = Date.now();
      const prevScrollY = lastScrollYRef.current;
      const delta = currentScrollY - prevScrollY;
      lastScrollYRef.current = currentScrollY;

      // Lockout rapid toggling during transition animation (350ms cooldown)
      if (now - lastToggleTimeRef.current < 350) {
        return;
      }

      if (currentScrollY < 60) {
        if (!isSwitcherVisibleRef.current) {
          isSwitcherVisibleRef.current = true;
          lastToggleTimeRef.current = now;
          setIsSwitcherVisible(true);
        }
      } else if (currentScrollY > 160 && delta > 20) {
        if (isSwitcherVisibleRef.current) {
          isSwitcherVisibleRef.current = false;
          lastToggleTimeRef.current = now;
          setIsSwitcherVisible(false);
        }
      } else if (delta < -45) {
        if (!isSwitcherVisibleRef.current) {
          isSwitcherVisibleRef.current = true;
          lastToggleTimeRef.current = now;
          setIsSwitcherVisible(true);
        }
      }
    };

    window.addEventListener('scroll', handleScroll, { passive: true, capture: true });
    return () => window.removeEventListener('scroll', handleScroll, { capture: true });
  }, []);

  // Sync isSwitcherVisibleRef whenever state changes
  useEffect(() => {
    isSwitcherVisibleRef.current = isSwitcherVisible;
  }, [isSwitcherVisible]);

  // Update dynamic CSS variable for the banner sticky top and padding offset
  useEffect(() => {
    document.documentElement.style.setProperty('--dynamic-sticky-top', isSwitcherVisible ? '182px' : '112px');
    document.documentElement.style.setProperty('--header-shrink-offset', isSwitcherVisible ? '0px' : '70px');
    return () => {
      document.documentElement.style.removeProperty('--dynamic-sticky-top');
      document.documentElement.style.removeProperty('--header-shrink-offset');
    };
  }, [isSwitcherVisible]);

  const headerRef = useRef(null);

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;

    const handleResize = () => {
      // Only update the CSS variable when the header is fully expanded.
      // This prevents the page padding from shrinking during scroll, which causes shaking.
      if (isSwitcherVisibleRef.current) {
        document.documentElement.style.setProperty('--header-height', `${el.offsetHeight}px`);
      }
    };

    const ro = new ResizeObserver(handleResize);
    ro.observe(el);
    
    // Slight delay for initial render to ensure DOM is settled
    setTimeout(handleResize, 100);

    return () => {
      ro.disconnect();
    };
  }, []);

  return (
    <>
      <div
        ref={headerRef}
        id="main-location-header"
        style={{ fontFamily: "'Inter', sans-serif" }}
        className={cn(
          isAbsolute ? "absolute top-0 left-0 right-0 z-[200]" : "fixed top-0 left-0 right-0 z-[200]",
          isProductDetailOpen && "hidden md:block",
        )}>
        <motion.div
          initial={false}
          style={{
            paddingTop: headerTopPadding,
            paddingBottom: headerBottomPadding,
            borderBottomLeftRadius: "24px",
            borderBottomRightRadius: "24px",
            opacity: bgOpacity,
            background: headerOpacityGradient,
            backdropFilter: "blur(20px) saturate(180%)",
            WebkitBackdropFilter: "blur(20px) saturate(180%)",
            borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
          }}
          className="px-4 shadow-[0_8px_32px_rgba(0,0,0,0.25)] overflow-visible transform-gpu will-change-transform">
          {/* Subtle Glow Overlay */}
          <div className="absolute inset-0 bg-white/8 pointer-events-none" />

          {/* Mode Switcher Cards */}
          <div className={cn(
            "flex justify-center items-center gap-3 w-full max-w-sm sm:max-w-md md:max-w-lg mx-auto relative z-30 overflow-hidden transition-all duration-300 ease-in-out",
            isSwitcherVisible ? "opacity-100 scale-100 h-14 mb-3.5" : "opacity-0 scale-95 pointer-events-none h-0 mb-0"
          )}>
            {/* Retail Card */}
            {availableModules?.retailEnabled && settings?.platformControl?.retailEnabled !== false && (
              <button
                type="button"
                onClick={() => {
                  toggleMode('retail');
                  navigate('/');
                }}
                className={cn(
                  "flex-1 max-w-[160px] flex flex-row items-center justify-center gap-2.5 rounded-2xl h-14 cursor-pointer select-none transition-all duration-300 border",
                  mode === 'retail'
                    ? "text-slate-900 shadow-[0_8px_24px_rgba(0,0,0,0.15)] scale-[1.02] font-black"
                    : "text-slate-900 shadow-[0_4px_12px_rgba(0,0,0,0.06)] opacity-70"
                )}
                style={{
                  borderWidth: '3px',
                  borderColor: mode === 'retail' ? 'white' : 'transparent',
                  background: 'linear-gradient(135deg, #FFB347 0%, #FF9933 40%, #F08010 75%, #E07010 100%)'
                }}
              >
                <img
                  src={retailerIcon}
                  alt="Retail"
                  className={cn(
                    "h-7 w-7 object-contain transition-all duration-300",
                    mode === 'retail' ? "opacity-100 scale-105" : "opacity-100"
                  )}
                />
                <span className="text-[10px] tracking-wider uppercase font-black">Retail</span>
              </button>
            )}

            {/* Wholesale Card */}
            {availableModules?.wholesaleEnabled && settings?.platformControl?.wholesaleEnabled !== false && (
              <button
                type="button"
                onClick={() => {
                  toggleMode('whole');
                  navigate('/');
                }}
                className={cn(
                  "flex-1 max-w-[160px] flex flex-row items-center justify-center gap-2.5 rounded-2xl h-14 cursor-pointer select-none transition-all duration-300 border",
                  mode === 'whole'
                    ? "text-slate-900 shadow-[0_8px_24px_rgba(0,0,0,0.15)] scale-[1.02] font-black"
                    : "text-slate-900 shadow-[0_4px_12px_rgba(0,0,0,0.06)] opacity-70"
                )}
                style={{
                  borderWidth: '3px',
                  borderColor: mode === 'whole' ? 'white' : 'transparent',
                  background: 'linear-gradient(135deg, #B8E4FF 0%, #87CEFA 40%, #5BB8F5 75%, #3A9FE0 100%)'
                }}
              >
                <img
                  src={wholesalerIcon}
                  alt="Wholesale"
                  className={cn(
                    "h-7 w-7 object-contain transition-all duration-300",
                    mode === 'whole' ? "opacity-100 scale-105" : "opacity-100"
                  )}
                />
                <span className="text-[10px] tracking-wider uppercase font-black">Wholesale</span>
              </button>
            )}

            {/* Plan My Event Card */}
            {availableModules?.planMyEventEnabled && settings?.platformControl?.planMyEventEnabled !== false && (
              <button
                type="button"
                onClick={() => {
                  toast.success('Switched to Event Planner Mode', {
                    description: 'Design and book complete events across multiple vendors.',
                    duration: 3000,
                  });
                  navigate('/plan-my-event');
                }}
                className={cn(
                  "flex-1 max-w-[160px] flex flex-row items-center justify-center gap-2.5 rounded-2xl h-14 cursor-pointer select-none transition-all duration-300 border",
                  isPlanMyEventActive
                    ? "text-white shadow-[0_8px_24px_rgba(0,0,0,0.25)] scale-[1.02] font-black"
                    : "text-white shadow-[0_4px_12px_rgba(0,0,0,0.06)] hover:scale-[1.02] opacity-70"
                )}
                style={{
                  borderWidth: '3px',
                  borderColor: isPlanMyEventActive ? 'white' : 'transparent',
                  background: 'linear-gradient(135deg, #0D0929 0%, #4A1070 50%, #C2185B 100%)'
                }}
              >
                <CelebrationIcon sx={{ fontSize: 28, color: '#ffffff' }} />
                <span className="text-[9px] sm:text-[10px] tracking-wider uppercase font-black leading-tight text-center">Plan My<br />Event</span>
              </button>
            )}
          </div>

          {/* Corner Lottie */}
          <motion.button
            initial={{ opacity: 0, scale: 0.9, y: -8 }}
            animate={{
              opacity: isSwitcherVisible ? 1 : 0,
              scale: isSwitcherVisible ? 1 : 0.5,
              y: 0
            }}
            transition={{ duration: 0 }}
            style={{
              display: displayCart,
            }}
            type="button"
            aria-label={isPlanMyEventActive ? "Open event orders" : "Open cart"}
            // Plan My Event -> event orders tab; Retail -> cart (as before).
            onClick={() => (isPlanMyEventActive ? navigate("/orders?tab=events") : navigate("/checkout"))}
            className={cn(
              "absolute right-5 sm:right-6 md:right-8 z-20 w-12 h-12 sm:w-14 sm:h-14 md:w-20 md:h-20 cursor-pointer",
              "top-[72px] sm:top-[76px] md:top-1",
              !isSwitcherVisible && "pointer-events-none"
            )}>
            {cartAnimData ? (
              <Lottie
                animationData={cartAnimData}
                loop
                className="w-full h-full pointer-events-none drop-shadow-[0_8px_18px_rgba(0,0,0,0.14)]"
              />
            ) : (
              <div className="w-full h-full" />
            )}
          </motion.button>

          {/* Desktop/Tablet Header Layout (md and above) */}
          <div className="hidden md:flex items-center justify-between relative z-20 px-2 lg:px-6 mb-4 mt-1">
            {/* Left Section: Logo + Location row */}
            <div className="flex items-center gap-4 lg:gap-8">
              <div
                onClick={() => {
                  if (onLogoClick) {
                    onLogoClick();
                  } else if (isPlanMyEventActive) {
                    navigate("/plan-my-event");
                  } else {
                    navigate("/");
                  }
                }}
                className="flex flex-col items-start cursor-pointer select-none shrink-0 group">
                <span
                  className="text-lg md:text-xl font-black uppercase tracking-wider text-white leading-none transition-transform duration-300 group-hover:scale-105"
                >
                  {isPlanMyEventActive ? (authUser?.name || 'Welcome') : appName}
                </span>
                {!isPlanMyEventActive && (
                  <span
                    className="text-xs md:text-sm font-semibold text-white/95 mt-2.5 tracking-wide transition-all duration-300"
                  >
                    {mode === 'whole' ? 'Buy More · Save More' : 'हर घर का हुनर, हर घर तक'}
                  </span>
                )}
              </div>

              {/* Location Block (Desktop inline row) */}
              <div className="flex flex-col border-l border-white/10 pl-4 lg:pl-8 h-10 justify-center">
                <button
                  type="button"
                  data-lenis-prevent
                  data-lenis-prevent-touch
                  onClick={() => {
                    setIsLocationOpen(true);
                  }}
                  className="flex items-center gap-1 text-white hover:text-gray-200 cursor-pointer group active:scale-95 transition-all border-0 bg-transparent p-0 text-left">
                  <LocationOnIcon sx={{ fontSize: 14, color: "#FFFFFF" }} />
                  <div
                    className="text-[13px] font-bold leading-tight max-w-[250px] lg:max-w-[320px] truncate text-white"
                  >
                    {isFetchingLocation
                      ? "Detecting location..."
                      : currentLocation.name}
                  </div>
                  <ChevronDownIcon
                    sx={{ fontSize: 12, opacity: 0.8, color: "#FFFFFF" }}
                  />
                </button>
              </div>
            </div>

            {!hideSearchBar && (
              <div className="flex-1 max-w-[450px] lg:max-w-2xl px-6 flex items-center gap-3">
                <SearchInput placeholder={searchPlaceholder} />
                {/* Spin & Win Icon (Retail only, hidden in Plan My Event) */}
                {!isPlanMyEventActive && (
                  <motion.div
                    onClick={() => navigate('/spin')}
                    whileHover={{ scale: 1.05 }}
                    whileTap={{ scale: 0.95 }}
                    className="w-11 h-11 shrink-0 cursor-pointer rounded-full bg-white shadow-sm flex items-center justify-center p-0.5 border-2 border-amber-300 relative overflow-hidden"
                    title="Spin & Win"
                  >
                    <div className="w-full h-full flex items-center justify-center scale-[1.3] shrink-0">
                      <DotLottieReact
                        src={spinWheelAnim}
                        loop
                        autoplay
                        style={{ width: '100%', height: '100%' }}
                      />
                    </div>
                  </motion.div>
                )}
              </div>
            )}

            {/* Right Section: Action Icons */}
            <div className="flex items-center gap-5 lg:gap-8 shrink-0">
              {/* <motion.button
                whileHover={{ scale: 1.15, rotate: 5 }}
                whileTap={{ scale: 0.9 }}
                onClick={() => setIsCustomOrderOpen(true)}
                title="Custom Request"
                className="transition-all text-white hover:opacity-80 relative group"
              >
                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
              </motion.button> */}

              {/* Notifications: Plan My Event -> event bookings, Retail -> retail */}
              <CustomerNotificationBell category={isPlanMyEventActive ? "event" : "retail"} />

              {/* Wishlist: Retail -> retail wishlist, Plan My Event -> Plan My Event wishlist */}
              {(
                <motion.button
                  whileHover={{ scale: 1.15, rotate: 5 }}
                  whileTap={{ scale: 0.9 }}
                  onClick={() => navigate(isPlanMyEventActive ? "/plan-my-event/wishlist" : "/wishlist")}
                  className="transition-all text-white hover:opacity-80"
                >
                  <FavoriteBorderOutlinedIcon sx={{ fontSize: 24 }} />
                </motion.button>
              )}

              {!isPlanMyEventActive && (
                <motion.button
                  whileHover={{ scale: 1.15, rotate: 5 }}
                  whileTap={{ scale: 0.9 }}
                  onClick={() => navigate("/reels")}
                  className="transition-all text-white hover:opacity-80"
                >
                  <Clapperboard size={24} />
                </motion.button>
              )}

              {/* Cart only in Retail (hidden in Plan My Event) */}
              {!isPlanMyEventActive && (
                <motion.button
                  whileHover={{ scale: 1.15, rotate: -5 }}
                  whileTap={{ scale: 0.9 }}
                  onClick={() => navigate("/checkout")}
                  className="transition-all text-white hover:opacity-80 relative group"
                >
                  <ShoppingCartOutlinedIcon sx={{ fontSize: 24 }} />
                  <span className="absolute -top-1.5 -right-1.5 bg-[var(--customer-header-base-color)] text-white text-[9px] font-black w-4.5 h-4.5 rounded-full flex items-center justify-center border-2 border-[#1F2937] shadow-sm transition-transform group-hover:-translate-y-0.5">
                    0
                  </span>
                </motion.button>
              )}

              <motion.button
                whileHover={{ scale: 1.15 }}
                whileTap={{ scale: 0.9 }}
                onClick={() => navigate("/profile")}
                className="lg:bg-white/10 p-1.5 lg:rounded-full hover:bg-white/20 transition-all text-white"
              >
                <AccountCircleOutlinedIcon sx={{ fontSize: 28 }} />
              </motion.button>
            </div>
          </div>

          {/* Collapsible Delivery Info & Location (MOBILE ONLY) */}
          <div className="md:hidden">
            <motion.div
              style={{
                height: contentHeight,
                opacity: contentOpacity,
                marginBottom: navMargin,
                display: displayContent,
              }}
              className="relative z-10 pb-4">
              <div
                onClick={() => {
                  if (onLogoClick) {
                    onLogoClick();
                  } else if (isPlanMyEventActive) {
                    navigate("/plan-my-event");
                  } else {
                    navigate("/");
                  }
                }}
                className="mb-3 flex flex-col items-start cursor-pointer select-none"
              >
                <span
                  className="text-lg font-black uppercase tracking-wider text-white leading-none"
                >
                  {isPlanMyEventActive ? (authUser?.name || 'Welcome') : appName}
                </span>
                {!isPlanMyEventActive && (
                  <span
                    className="text-xs font-semibold text-white/95 mt-2.5 tracking-wide transition-all duration-300"
                  >
                    {mode === 'whole' ? 'Buy More · Save More' : 'हर घर का हुनर, हर घर तक'}
                  </span>
                )}
              </div>
              <div className="flex justify-between items-center gap-2">
                <div className="flex flex-col min-w-0">
                  <button
                    type="button"
                    data-lenis-prevent
                    data-lenis-prevent-touch
                    onClick={() => {
                      setIsLocationOpen(true);
                    }}
                    className="flex items-center gap-1 text-white hover:text-gray-200 cursor-pointer group active:scale-95 transition-transform border-0 bg-transparent p-0 text-left">
                    <LocationOnIcon sx={{ fontSize: 14, color: "#FFFFFF" }} />
                    <div
                      className="text-[10px] font-medium leading-tight max-w-[110px] min-[380px]:max-w-[160px] truncate text-gray-200"
                    >
                      {isFetchingLocation
                        ? "Detecting location..."
                        : currentLocation.name}
                    </div>
                    <ChevronDownIcon
                      sx={{ fontSize: 12, opacity: 0.8, color: "#FFFFFF" }}
                    />
                  </button>
                </div>
              </div>

              {/* Mobile icons (same as desktop): notifications, wishlist, cart, profile.
                  Own row on the right, just below the corner cart animation. */}
              {/* Retail mobile: no icon row here (notifications are in the bottom bar). */}
              <div className={cn("flex justify-end", (isPlanMyEventActive && hideSearchBar) && "mt-3")}>
                {(isPlanMyEventActive && hideSearchBar) && (
                <div className="flex items-center gap-3.5 shrink-0 rounded-full bg-white/15 border border-white/20 backdrop-blur-sm px-3 py-1.5 shadow-sm">
                  <CustomerNotificationBell category={isPlanMyEventActive ? "event" : "retail"} iconSize={22} />
                  {/* Wishlist: Retail -> retail wishlist, Plan My Event -> Plan My Event wishlist */}
                  {(
                    <motion.button
                      type="button"
                      aria-label="Wishlist"
                      whileTap={{ scale: 0.9 }}
                      onClick={() => navigate(isPlanMyEventActive ? "/plan-my-event/wishlist" : "/wishlist")}
                      className="transition-all text-white hover:opacity-80"
                    >
                      <FavoriteBorderOutlinedIcon sx={{ fontSize: 22 }} />
                    </motion.button>
                  )}
                  {/* Cart only in Retail (hidden in Plan My Event) */}
                  {!isPlanMyEventActive && (
                    <motion.button
                      type="button"
                      aria-label="Cart"
                      whileTap={{ scale: 0.9 }}
                      onClick={() => navigate("/checkout")}
                      className="transition-all text-white hover:opacity-80 relative"
                    >
                      <ShoppingCartOutlinedIcon sx={{ fontSize: 22 }} />
                      <span className="absolute -top-1.5 -right-1.5 bg-[var(--customer-header-base-color)] text-white text-[9px] font-black w-4 h-4 rounded-full flex items-center justify-center border-2 border-[#1F2937] shadow-sm">
                        0
                      </span>
                    </motion.button>
                  )}
                  <motion.button
                    type="button"
                    aria-label="Profile"
                    whileTap={{ scale: 0.9 }}
                    onClick={() => navigate("/profile?mode=event")}
                    className="transition-all text-white hover:opacity-80"
                  >
                    <AccountCircleOutlinedIcon sx={{ fontSize: 22 }} />
                  </motion.button>
                </div>
                )}

                {/* Mobile Custom Request Button */}
                {/* <motion.button
                  whileTap={{ scale: 0.9 }}
                  onClick={() => setIsCustomOrderOpen(true)}
                  title="Custom Request"
                  className="flex items-center gap-1.5 bg-white/20 backdrop-blur-sm border border-white/30 rounded-full px-3 py-1.5 text-white text-[11px] font-bold active:scale-95 transition-all shadow-sm"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><rect width="18" height="18" x="3" y="3" rx="2" ry="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>
                  Custom
                </motion.button> */}
              </div>
            </motion.div>
          </div>

          {/* Search Bar (MOBILE ONLY) */}
          {!hideSearchBar && (
            <div className="relative z-10 mt-1 flex items-center gap-2 md:hidden">
              {/* min-w-0 + flex-1: search box shrinks so the icons next to it always fit */}
              <SearchInput placeholder={searchPlaceholder} className="min-w-0 flex-1" />

              {/* Plan My Event (mobile): notifications, wishlist, profile next to search */}
              {isPlanMyEventActive && (
                <div className="flex items-center gap-2.5 shrink-0 pl-1">
                  <CustomerNotificationBell category="event" iconSize={24} />
                  <motion.button
                    type="button"
                    aria-label="Plan My Event wishlist"
                    whileTap={{ scale: 0.9 }}
                    onClick={() => navigate("/plan-my-event/wishlist")}
                    className="flex items-center transition-all text-white hover:opacity-80"
                  >
                    <FavoriteBorderOutlinedIcon sx={{ fontSize: 24 }} />
                  </motion.button>
                  <motion.button
                    type="button"
                    aria-label="Profile"
                    whileTap={{ scale: 0.9 }}
                    onClick={() => navigate("/profile?mode=event")}
                    className="flex items-center transition-all text-white hover:opacity-80"
                  >
                    <AccountCircleOutlinedIcon sx={{ fontSize: 24 }} />
                  </motion.button>
                </div>
              )}

              {/* Spin & Win Icon (Retail only, hidden in Plan My Event) */}
              {!isPlanMyEventActive && (
                <motion.div
                  onClick={() => navigate('/spin')}
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.95 }}
                  className="w-11 h-11 shrink-0 cursor-pointer rounded-full bg-white shadow-sm flex items-center justify-center p-0.5 border-2 border-amber-300 relative overflow-hidden"
                  title="Spin & Win"
                >
                  <div className="w-full h-full flex items-center justify-center scale-[1.3] shrink-0">
                    <DotLottieReact
                      src={spinWheelAnim}
                      loop
                      autoplay
                      style={{ width: '100%', height: '100%' }}
                    />
                  </div>
                </motion.div>
              )}
            </div>
          )}

          {/* Categories Navigation - Smooth Collapse */}
          {/* 
          {categories.length > 0 && (
            <motion.div
              layout
              transition={{
                layout: {
                  type: "spring",
                  stiffness: 420,
                  damping: 34,
                  mass: 0.6,
                },
              }}
              style={{
                height: navHeight,
                opacity: navOpacity,
                marginTop: categorySpacing,
                display: displayNav,
                overflowY: "hidden",
              }}
              className="relative flex items-end md:justify-center gap-0 overflow-x-auto no-scrollbar -mx-2 px-2 md:mx-0 md:px-0 z-10 snap-x pt-1 min-h-[68px] md:min-h-[76px] pb-0.5">
              {categories.slice(0, 10).map((cat) => {
                const isActive = activeCategory?.id === cat.id;
                return (
                  <CategoryNavColumn
                    key={cat.id}
                    cat={cat}
                    isActive={isActive}
                    categoryAccent={categoryAccent}
                    onCategorySelect={onCategorySelect}
                    headerFontColor={headerFontColor}
                    headerIconColor={headerIconColor}
                  />
                );
              })}
            </motion.div>
          )}
          */}

          {/* Background Decorative patterns */}
          <div className="absolute top-0 right-0 w-80 h-80 bg-white/5 rounded-full blur-[100px] -mr-40 -mt-40 pointer-events-none" />
        </motion.div>
      </div>

      <LocationDrawer
        isOpen={isLocationOpen}
        onClose={() => setIsLocationOpen(false)}
      />

      <CustomOrderModal
        isOpen={isCustomOrderOpen}
        onClose={() => setIsCustomOrderOpen(false)}
      />
    </>
  );
};

export default MainLocationHeader;

