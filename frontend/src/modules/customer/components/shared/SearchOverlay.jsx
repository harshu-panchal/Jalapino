import React, { useState, useEffect, useMemo } from 'react';
import { Search, Mic, ArrowLeft, X, History, ShoppingBag, ChevronRight, Loader2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { Link } from 'react-router-dom';
import { customerApi } from '../../services/customerApi';
import ProductCard from './ProductCard';
import { useProductDetail } from '../../context/ProductDetailContext';
import { useSettings } from '@core/context/SettingsContext';
import { cn } from '@/lib/utils';
import { useLocation as useAppLocation } from '../../context/LocationContext';
import { getJSON, setJSON, STORAGE_KEYS } from '@core/utils/storage';
import Lottie from 'lottie-react';
import { useCart } from '../../context/CartContext';

const SearchOverlay = ({ isOpen, onClose }) => {
    const { isOpen: isProductDetailOpen } = useProductDetail();
    const { settings } = useSettings();
    const { currentLocation } = useAppLocation();
    const appName = settings?.appName || 'App';
    const { cart } = useCart();
    const cartCount = cart.reduce((total, item) => total + (item.quantity || 0), 0);

    const [query, setQuery] = useState('');
    const [results, setResults] = useState([]);
    const [allProducts, setAllProducts] = useState([]);
    const [isLoading, setIsLoading] = useState(false);
    const [isListening, setIsListening] = useState(false);
    const [debouncedQuery, setDebouncedQuery] = useState('');
    const [noServiceData, setNoServiceData] = useState(null);

    // Manage Recent Searches with LocalStorage
    const [pastSearches, setPastSearches] = useState(() => {
        const saved = getJSON(STORAGE_KEYS.RECENT_SEARCHES, []);
        return Array.isArray(saved) ? saved.filter((s) => typeof s === 'string') : [];
    });

    const [isMobile, setIsMobile] = useState(window.innerWidth < 768);

    useEffect(() => {
        const handleResize = () => setIsMobile(window.innerWidth < 768);
        window.addEventListener('resize', handleResize);
        return () => window.removeEventListener('resize', handleResize);
    }, []);

    // Debounce Logic
    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedQuery(query);
        }, 450);
        return () => clearTimeout(timer);
    }, [query]);

    // Voice Search Logic (Enhanced)
    const handleVoiceSearch = () => {
        const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
        if (!SpeechRecognition) {
            alert('Voice search is not supported in your browser. Please try Chrome.');
            return;
        }

        const recognition = new SpeechRecognition();
        recognition.lang = 'en-IN';
        recognition.continuous = false;
        recognition.interimResults = true;

        recognition.onstart = () => {
            setIsListening(true);
            setQuery('');
        };

        recognition.onend = () => setIsListening(false);

        recognition.onresult = (event) => {
            let transcript = '';
            for (let i = event.resultIndex; i < event.results.length; ++i) {
                transcript += event.results[i][0].transcript;
            }

            if (transcript) {
                setQuery(transcript);
                if (event.results[event.results.length - 1].isFinal) {
                    saveSearch(transcript);
                }
            }
        };

        recognition.onerror = (event) => {
            console.error('Speech recognition error:', event.error);
            setIsListening(false);
            if (event.error === 'not-allowed') {
                alert('Microphone access denied. Please enable it in your browser settings.');
            }
        };

        try {
            recognition.start();
        } catch (e) {
            console.error('Recognition start error:', e);
            setIsListening(false);
        }
    };

    // Fetch products
    useEffect(() => {
        if (!isOpen) return;
        const fetchProducts = async () => {
            const hasValidLocation =
                Number.isFinite(currentLocation?.latitude) &&
                Number.isFinite(currentLocation?.longitude);
            if (!hasValidLocation) {
                setAllProducts([]);
                setIsLoading(false);
                return;
            }
            setIsLoading(true);
            try {
                const response = await customerApi.getProducts({
                    search: debouncedQuery.trim() || undefined,
                    limit: 100,
                    lat: currentLocation.latitude,
                    lng: currentLocation.longitude,
                    ...(currentLocation?.name ? { location: currentLocation.name } : {}),
                });
                if (response.data.success) {
                    const rawResult = response.data.result;
                    const dbProds = Array.isArray(response.data.results)
                        ? response.data.results
                        : Array.isArray(rawResult?.items)
                            ? rawResult.items
                            : Array.isArray(rawResult)
                                ? rawResult
                                : [];
                    const formattedProds = dbProds.map(p => ({
                        ...p,
                        id: p._id,
                        image:
                            p.mainImage ||
                            p.image ||
                            "https://images.unsplash.com/photo-1550989460-0adf9ea622e2?auto=format&fit=crop&q=80&w=400&h=400",
                        price: p.salePrice || p.price,
                        originalPrice: p.price,
                        weight: p.weight || '1 unit',
                        deliveryTime: '8-15 mins'
                    }));
                    setAllProducts(formattedProds);
                }
            } catch (error) {
                console.error('Error fetching products:', error);
            } finally {
                setIsLoading(false);
            }
        };
        fetchProducts();
    }, [isOpen, currentLocation?.latitude, currentLocation?.longitude, debouncedQuery]);

    // Save search term to history
    const saveSearch = (term) => {
        if (!term.trim()) return;
        const updated = [term, ...pastSearches.filter(s => s !== term)].slice(0, 10);
        setPastSearches(updated);
        setJSON(STORAGE_KEYS.RECENT_SEARCHES, updated);
    };

    // Remove specific search term
    const handleRemoveSearch = (e, term) => {
        e.stopPropagation();
        const updated = pastSearches.filter(s => s !== term);
        setPastSearches(updated);
        setJSON(STORAGE_KEYS.RECENT_SEARCHES, updated);
    };

    // Trigger save on Enter or clicking a result
    const handleKeyDown = (e) => {
        if (e.key === 'Enter' && query.trim()) {
            saveSearch(query);
        }
    };

    // Real-time filtering logic
    const filteredResults = useMemo(() => {
        if (!debouncedQuery.trim()) return [];
        
        const queryLower = debouncedQuery.toLowerCase().trim();
        const words = queryLower.split(/\s+/).filter(Boolean);
        if (words.length === 0) return [];

        const brand = words[0];
        const restWords = words.slice(1);

        // Filter products matching query
        const matched = allProducts.filter(p =>
            p.name.toLowerCase().includes(queryLower) ||
            p.categoryId?.name?.toLowerCase().includes(queryLower) ||
            words.every(w => p.name.toLowerCase().includes(w) || (p.categoryId?.name?.toLowerCase() || '').includes(w))
        );

        // Sort by brand match first, followed by others (Flipkart-style)
        return [...matched].sort((a, b) => {
            const nameA = (a.name || '').toLowerCase();
            const nameB = (b.name || '').toLowerCase();

            const getScore = (name) => {
                let score = 0;
                if (words.length > 1) {
                    const hasBrand = name.includes(brand);
                    const matchesRest = restWords.every(w => name.includes(w));

                    if (hasBrand && matchesRest) {
                        score = 1000;
                        if (name.startsWith(brand)) {
                            score += 100;
                        }
                    } else if (!hasBrand && matchesRest) {
                        score = 500;
                    } else if (hasBrand && !matchesRest) {
                        score = 100;
                    } else {
                        const matchedCount = words.filter(w => name.includes(w)).length;
                        score = matchedCount;
                    }
                } else {
                    const word = words[0];
                    if (name.startsWith(word)) {
                        score = 1000;
                    } else if (name.includes(word)) {
                        score = 500;
                    }
                }
                return score;
            };

            const scoreA = getScore(nameA);
            const scoreB = getScore(nameB);

            if (scoreA !== scoreB) {
                return scoreB - scoreA;
            }
            return nameA.localeCompare(nameB);
        });
    }, [debouncedQuery, allProducts]);

    useEffect(() => {
        setResults(filteredResults);
    }, [filteredResults]);

    // Dynamically load no-service Lottie when results are empty
    useEffect(() => {
        if (isOpen) {
            import('@/assets/lottie/animation.json')
                .then((m) => setNoServiceData(m.default))
                .catch(() => { });
        }
    }, [isOpen]);

    // Lowest Price Section
    const lowestPriceProducts = useMemo(() => {
        return [...allProducts]
            .sort((a, b) => a.price - b.price)
            .slice(0, 10);
    }, [allProducts]);

    const handleClear = () => {
        setQuery('');
        setResults([]);
    };

    // Disable scrolling when overlay is open
    useEffect(() => {
        if (isOpen) {
            document.body.style.overflow = 'hidden';
        } else {
            document.body.style.overflow = 'unset';
        }
        return () => {
            document.body.style.overflow = 'unset';
        };
    }, [isOpen]);

    if (!isOpen) return null;

    return (
        <AnimatePresence>
            <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 15 }}
                transition={{ duration: 0.25, ease: "easeOut" }}
                className="fixed inset-0 z-[1000] bg-white flex flex-col font-sans overflow-hidden"
            >
                {/* Header / Search Input */}
                <div className={cn(
                    "sticky top-0 z-50 bg-linear-to-r from-primary to-[var(--brand-400)] shadow-[0_4px_20px_rgba(0,0,0,0.12)] overflow-hidden",
                    isProductDetailOpen && "hidden md:block"
                )}>
                    {/* Decorative background elements */}
                    <div className="absolute top-0 right-0 w-32 h-32 bg-white/10 rounded-full -mr-16 -mt-16 blur-2xl pointer-events-none" />
                    <div className="absolute bottom-0 left-0 w-24 h-24 bg-white/5 rounded-full -ml-12 -mb-12 blur-xl pointer-events-none" />

                    <div className="px-4 pt-5 pb-6 flex items-center md:justify-center gap-3 relative z-10">
                        <button
                            onClick={onClose}
                            className="flex items-center justify-center w-12 h-12 bg-white/20 hover:bg-white/30 rounded-full text-white backdrop-blur-md border border-white/10 transition-all flex-shrink-0 shadow-sm active:scale-90"
                        >
                            <ArrowLeft size={22} strokeWidth={2.5} />
                        </button>

                        <div className="flex-1 relative md:flex-none md:w-[500px] lg:w-[600px]">
                            <div className="absolute left-4 top-1/2 -translate-y-1/2 z-10">
                                <Search size={18} strokeWidth={3} className="text-slate-400" />
                            </div>
                            <input
                                autoFocus
                                type="text"
                                placeholder='Search items, categories...'
                                value={query}
                                onKeyDown={handleKeyDown}
                                onChange={(e) => setQuery(e.target.value)}
                                className="w-full h-12 bg-white rounded-2xl pl-11 pr-14 shadow-xl shadow-black/10 border-none outline-none text-slate-800 font-bold placeholder:text-slate-400 placeholder:font-medium focus:ring-4 focus:ring-white/20 transition-all"
                            />

                            {/* Integrated Actions inside Search Input */}
                            <div className="absolute right-2 top-1/2 -translate-y-1/2 z-20 flex items-center gap-1">
                                {query && (
                                    <button
                                        onClick={handleClear}
                                        className="p-1.5 bg-slate-100 hover:bg-slate-200 rounded-full transition-colors"
                                    >
                                        <X size={12} strokeWidth={3} className="text-slate-600" />
                                    </button>
                                )}
                                <div className="w-[1px] h-6 bg-slate-100 mx-1" />
                                <button
                                    onClick={handleVoiceSearch}
                                    className={cn(
                                        "p-2 transition-all rounded-full relative",
                                        isListening ? "text-red-500 bg-red-50 scale-110" : "text-slate-400 hover:text-primary hover:bg-slate-50"
                                    )}
                                >
                                    <Mic size={20} strokeWidth={2.5} className={cn(isListening && "animate-pulse")} />
                                    {isListening && (
                                        <span className="absolute -top-1 -right-1 w-2 h-2 bg-red-500 rounded-full animate-ping" />
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Search Content */}
                <div className="flex-1 overflow-y-auto p-5 space-y-10 pb-24">
                    {/* Search Results List */}
                    {query ? (
                        <section>
                            <div className="flex justify-between items-center mb-6">
                                <h2 className="text-xl font-black text-slate-800 tracking-tight">
                                    Search Results
                                </h2>
                                <span className="text-xs font-bold text-slate-400 uppercase tracking-widest">
                                    {isLoading ? "Searching..." : `${results.length} found`}
                                </span>
                            </div>

                            {isLoading ? (
                                <div className="py-20 flex flex-col items-center justify-center">
                                    <Loader2 className="w-12 h-12 text-primary animate-spin" strokeWidth={3} />
                                    <p className="text-slate-400 text-xs font-black uppercase tracking-widest mt-4">Searching Products...</p>
                                </div>
                            ) : results.length > 0 ? (
                                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-3 md:gap-x-4 gap-y-6 md:gap-y-10">
                                    {results.map((product) => (
                                        <div key={product.id} onClick={() => saveSearch(query)} className="flex justify-center">
                                            <ProductCard product={product} compact={isMobile} />
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <div className="py-16 flex flex-col items-center text-center">
                                    <div className="w-48 h-48 md:w-64 md:h-64 mb-6">
                                        {noServiceData ? (
                                            <Lottie animationData={noServiceData} loop={true} />
                                        ) : (
                                            <div className="w-48 h-48 md:w-64 md:h-64" />
                                        )}
                                    </div>
                                    <h3 className="text-xl font-black text-slate-800 tracking-tight mb-2">No items found</h3>
                                    <p className="text-slate-500 font-medium max-w-xs">We couldn't find anything for "{query}". Try different keywords!</p>
                                </div>
                            )}
                        </section>
                    ) : (
                        <>
                            {/* 1. Recently Searched Item Section */}
                            {pastSearches.length > 0 && (
                                <section>
                                    <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] mb-4">Recently Searched</h3>
                                    <div className="flex gap-2 overflow-x-auto no-scrollbar pb-2">
                                        {pastSearches.map((term) => (
                                            <div
                                                key={term}
                                                className="flex items-center gap-2 px-3 py-1.5 bg-white border border-slate-100 shadow-sm rounded-full whitespace-nowrap active:scale-95 transition-transform cursor-pointer"
                                                onClick={() => setQuery(term)}
                                            >
                                                <div className="h-5 w-5 rounded flex items-center justify-center" style={{ backgroundColor: (settings?.primaryColor || 'var(--primary)') + '20' }}>
                                                    <History size={12} style={{ color: settings?.primaryColor || 'var(--primary)' }} />
                                                </div>
                                                <span className="text-sm font-bold text-slate-700">{term}</span>
                                                <button
                                                    onClick={(e) => handleRemoveSearch(e, term)}
                                                    className="ml-1 p-0.5 hover:bg-slate-100 rounded-full transition-colors"
                                                >
                                                    <X size={12} className="text-slate-400 hover:text-red-500" />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                </section>
                            )}

                            {/* 2. Lowest Price Ever Section */}
                            <section>
                                <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em] mb-4">Lowest Prices</h3>
                                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-x-3 md:gap-x-4 gap-y-6 md:gap-y-10">
                                    {isLoading && allProducts.length === 0 ? (
                                        [...Array(6)].map((_, i) => (
                                            <div key={i} className="w-full h-52 md:h-64 bg-slate-50 rounded-2xl animate-pulse" />
                                        ))
                                    ) : lowestPriceProducts.map((product) => (
                                        <div key={product.id} className="flex justify-center">
                                            <ProductCard product={product} compact={isMobile} />
                                        </div>
                                    ))}
                                </div>
                            </section>
                        </>
                    )}
                </div>

                {/* Sticky View Cart Banner at the bottom of Search Overlay */}
                {cartCount > 0 && (
                    <div className="fixed bottom-6 left-0 right-0 z-50 flex justify-center px-4">
                        <Link
                            to="/checkout"
                            onClick={onClose}
                            className="w-full max-w-md bg-gradient-to-r from-primary to-[var(--brand-500)] text-white h-14 rounded-2xl flex items-center justify-between px-6 shadow-xl shadow-brand-200/40 hover:shadow-2xl transition-all active:scale-[0.98] animate-in slide-in-from-bottom duration-300"
                        >
                            <div className="flex items-center gap-3">
                                <ShoppingBag size={18} strokeWidth={2.5} />
                                <span className="text-sm font-black uppercase tracking-wider">View Cart ({cartCount} {cartCount === 1 ? 'item' : 'items'})</span>
                            </div>
                            <div className="flex items-center justify-center gap-2 bg-white/20 px-3.5 py-1.5 rounded-xl">
                                <span className="text-sm font-black tracking-tight">₹{cart.reduce((total, item) => {
                                    const mrp = Number(item.price || 0);
                                    const sale = Number(item.salePrice || 0);
                                    const unit = sale > 0 && sale < mrp ? sale : mrp;
                                    return total + (unit * Number(item.quantity || 0));
                                }, 0)}</span>
                                <ChevronRight size={16} strokeWidth={3} />
                            </div>
                        </Link>
                    </div>
                )}
            </motion.div>
        </AnimatePresence>
    );
};

export default SearchOverlay;
