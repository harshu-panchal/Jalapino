import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Card from '@shared/components/ui/Card';
import {
    Save,
    Settings,
    Globe,
    Building2,
    Share2,
    Smartphone,
    Search,
    Upload,
    Mail,
    Phone,
    MapPin,
    CreditCard,
    Facebook,
    Twitter,
    Instagram,
    Linkedin,
    Youtube,
    Loader2,
    X,
    Wallet,
    CalendarRange,
    CircleDollarSign
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useToast } from '@shared/components/ui/Toast';
import { adminApi } from '../services/adminApi';
import { SELLER_PLAN_NAMES, SELLER_PLAN_DURATIONS, getPlanDurationLabel } from '@/shared/utils/sellerPlans';
import { useSettings } from '@core/context/SettingsContext';

// Seller subscription plans: plan name + duration + price, add / edit / delete (saved to the DB right away).
const SellerPlansManager = () => {
    const { showToast } = useToast();
    const emptyForm = { id: null, name: '', duration: '', price: '' };
    const [plans, setPlans] = useState([]);
    const [form, setForm] = useState(emptyForm);
    const [saving, setSaving] = useState(false);
    const [deletePlan, setDeletePlan] = useState(null);

    const fetchPlans = async () => {
        try {
            setPlans(await adminApi.getSellerPlans());
        } catch (error) {
            showToast(error.response?.data?.message || 'Failed to load plans', 'error');
        }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => { fetchPlans(); }, []);

    const handleSavePlan = async () => {
        if (!(Number(form.price) >= 1)) { showToast('Please enter a valid plan price', 'error'); return; }
        setSaving(true);
        try {
            await adminApi.saveSellerPlan(form.id, { name: form.name, duration: form.duration, price: Number(form.price) });
            showToast(form.id ? 'Plan updated' : 'Plan added', 'success');
            setForm(emptyForm);
            await fetchPlans();
        } catch (error) {
            showToast(error.response?.data?.message || 'Failed to save the plan', 'error');
        } finally {
            setSaving(false);
        }
    };
    const handleDeletePlan = async () => {
        setSaving(true);
        try {
            await adminApi.deleteSellerPlan(deletePlan._id);
            showToast('Plan deleted', 'success');
            if (form.id === deletePlan._id) setForm(emptyForm);
            setDeletePlan(null);
            await fetchPlans();
        } catch (error) {
            showToast(error.response?.data?.message || 'Failed to delete the plan', 'error');
        } finally {
            setSaving(false);
        }
    };
    const fieldClass = "w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-700";

    return (
        <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 md:gap-6 md:items-end">
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Plan Name</label>
                    <select value={form.name} onChange={(e) => setForm(prev => ({ ...prev, name: e.target.value }))} className={fieldClass}>
                        <option value="">-- Select Plan --</option>
                        {SELLER_PLAN_NAMES.map(name => <option key={name} value={name}>{name}</option>)}
                    </select>
                </div>
                <div className="space-y-2">
                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Duration</label>
                    <select value={form.duration} onChange={(e) => setForm(prev => ({ ...prev, duration: e.target.value }))} className={fieldClass}>
                        <option value="">-- Select Duration --</option>
                        {SELLER_PLAN_DURATIONS.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                    </select>
                </div>
                {form.name && form.duration && (
                    <div className="space-y-2">
                        <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Plan Price (₹)</label>
                        <input type="number" min="1" step="0.01" inputMode="decimal" value={form.price} onChange={(e) => setForm(prev => ({ ...prev, price: e.target.value }))} placeholder="Enter plan price" className={fieldClass} />
                    </div>
                )}
            </div>
            {((form.name && form.duration) || form.id) && (
                <div className="flex flex-wrap gap-3">
                    <button type="button" onClick={handleSavePlan} disabled={saving || !form.name || !form.duration} className="rounded-xl bg-black px-6 py-3 text-xs font-bold uppercase tracking-wider text-white disabled:opacity-60">{saving ? 'Saving...' : form.id ? 'Update Plan' : 'Add Plan'}</button>
                    <button type="button" onClick={() => setForm(emptyForm)} disabled={saving} className="rounded-xl border border-slate-200 bg-white px-6 py-3 text-xs font-bold uppercase tracking-wider text-slate-600">Cancel</button>
                </div>
            )}
            <div className="divide-y divide-slate-100 rounded-2xl border border-slate-100 bg-white">
                {plans.length === 0 ? (
                    <p className="p-5 text-center text-sm text-slate-500">No plans added yet.</p>
                ) : plans.map(plan => (
                    <div key={plan._id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                            <p className="text-sm font-bold text-slate-800">{plan.name} <span className="font-medium text-slate-500">({getPlanDurationLabel(plan.duration)})</span></p>
                            <p className="text-sm font-bold text-slate-900">₹{Number(plan.price).toLocaleString('en-IN')}</p>
                        </div>
                        <div className="flex shrink-0 gap-2">
                            <button type="button" onClick={() => setForm({ id: plan._id, name: plan.name, duration: plan.duration, price: String(plan.price) })} className="flex-1 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-700 sm:flex-none">Edit</button>
                            <button type="button" onClick={() => setDeletePlan(plan)} className="flex-1 rounded-lg border border-rose-300 bg-rose-50 px-4 py-2 text-xs font-bold text-rose-700 sm:flex-none">Delete</button>
                        </div>
                    </div>
                ))}
            </div>
            {deletePlan && createPortal(
                <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-4">
                    <div role="dialog" aria-modal="true" className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-5 shadow-xl">
                        <h3 className="text-base font-bold text-slate-800">Delete this plan?</h3>
                        <p className="text-sm text-slate-600">{deletePlan.name} ({getPlanDurationLabel(deletePlan.duration)}) - ₹{Number(deletePlan.price).toLocaleString('en-IN')} will be removed. Sellers who already purchased it keep their plan.</p>
                        <div className="grid grid-cols-2 gap-2 pt-1">
                            <button type="button" onClick={() => setDeletePlan(null)} disabled={saving} className="rounded-xl border border-slate-300 bg-white py-2.5 text-sm font-bold text-slate-700">Cancel</button>
                            <button type="button" onClick={handleDeletePlan} disabled={saving} className="rounded-xl bg-rose-600 py-2.5 text-sm font-bold text-white disabled:opacity-60">{saving ? 'Deleting...' : 'Yes, Delete'}</button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
};

const AdminSettings = () => {
    const normalizeProductApprovalConfig = (raw) => {
        const config = raw?.productApproval || raw || {};
        return {
            sellerCreateRequiresApproval: Boolean(config.sellerCreateRequiresApproval),
            sellerEditRequiresApproval: Boolean(config.sellerEditRequiresApproval),
        };
    };

    const { refetch } = useSettings();
    const { showToast } = useToast();
    const [isSaving, setIsSaving] = useState(false);
    const [isLoading, setIsLoading] = useState(true);
    const [activeTab, setActiveTab] = useState(() => {
        return localStorage.getItem('adminSettingsTab') || 'general';
    });

    useEffect(() => {
        localStorage.setItem('adminSettingsTab', activeTab);
    }, [activeTab]);

    const [logoUploading, setLogoUploading] = useState(false);
    const [faviconUploading, setFaviconUploading] = useState(false);
    const logoInputRef = useRef(null);
    const faviconInputRef = useRef(null);

    const [settings, setSettings] = useState({
        appName: '',
        supportEmail: '',
        supportPhone: '',
        currencySymbol: '₹',
        currencyCode: 'INR',
        timezone: 'Asia/Kolkata',
        logoUrl: '',
        faviconUrl: '',
        primaryColor: 'var(--primary)',
        secondaryColor: '#64748b',
        companyName: '',
        taxId: '',
        address: '',
        facebook: '',
        twitter: '',
        instagram: '',
        linkedin: '',
        youtube: '',
        playStoreLink: '',
        appStoreLink: '',
        metaTitle: '',
        metaDescription: '',
        metaKeywords: '',
        keywords: [],
        returnDeliveryCommission: 0,
        lowStockAlertsEnabled: true,
        productApproval: {
            sellerCreateRequiresApproval: false,
            sellerEditRequiresApproval: false,
        },
        platformControl: {
            planMyEventEnabled: true,
            retailEnabled: true,
            wholesaleEnabled: true,
            customerRegistration: true,
            sellerRegistration: true,
        },
    });

    useEffect(() => {
        const fetchSettings = async () => {
            try {
                const res = await adminApi.getSettings();
                const data = res.data?.result ?? res.data;
                if (data) {
                    setSettings(prev => ({
                        ...prev,
                        ...data,
                        productApproval: normalizeProductApprovalConfig(data || {}),
                        keywords: Array.isArray(data.keywords) ? data.keywords : (data.metaKeywords ? data.metaKeywords.split(',').map(k => k.trim()).filter(Boolean) : []),
                        returnDeliveryCommission: data.returnDeliveryCommission ?? 0,
                    }));
                }
            } catch (error) {
                console.error("Failed to load settings", error);
                showToast('Failed to load settings', 'error');
            } finally {
                setIsLoading(false);
            }
        };
        fetchSettings();
    }, [showToast]);

    const handleSave = async () => {
        try {
            setIsSaving(true);
            const payload = {
                ...settings,
                keywords: Array.isArray(settings.keywords) ? settings.keywords : (settings.metaKeywords ? settings.metaKeywords.split(',').map(k => k.trim()).filter(Boolean) : []),
            };
            const res = await adminApi.updateSettings(payload);
            const updatedData = res.data?.result ?? res.data;
            
            if (updatedData) {
                setSettings(prev => ({
                    ...prev,
                    ...updatedData,
                    productApproval: normalizeProductApprovalConfig(updatedData),
                }));
            }
            await refetch({ forceRefresh: true });
            showToast('Settings updated successfully', 'success');
        } catch (error) {
            console.error("Failed to update settings", error);
            showToast('Failed to update settings', 'error');
        } finally {
            setIsSaving(false);
        }
    };

    const handleInputChange = (field, value) => {
        setSettings(prev => ({ ...prev, [field]: value }));
    };

    const handleProductApprovalToggle = (field) => {
        setSettings((prev) => ({
            ...prev,
            productApproval: {
                ...(prev.productApproval || {}),
                [field]: !Boolean(prev.productApproval?.[field]),
            },
        }));
    };

    const handleNestedControlToggle = (engine, field) => {
        setSettings((prev) => ({
            ...prev,
            [engine]: {
                ...(prev[engine] || {}),
                [field]: !Boolean(prev[engine]?.[field]),
            },
        }));
    };

    const handleNestedControlChange = (engine, field, value) => {
        setSettings((prev) => ({
            ...prev,
            [engine]: {
                ...(prev[engine] || {}),
                [field]: value,
            },
        }));
    };

    const handlePlatformControlToggle = (field) => handleNestedControlToggle('platformControl', field);
    const handlePricingControlToggle = (field) => handleNestedControlToggle('pricingControl', field);
    const handlePricingControlChange = (field, value) => handleNestedControlChange('pricingControl', field, value);
    const handlePaymentControlToggle = (field) => handleNestedControlToggle('paymentControl', field);
    const handlePaymentControlChange = (field, value) => handleNestedControlChange('paymentControl', field, value);
    const handleBookingControlToggle = (field) => handleNestedControlToggle('bookingControl', field);
    const handleBookingControlChange = (field, value) => handleNestedControlChange('bookingControl', field, value);
    
    // New Engine Handlers
    const handleAiControlToggle = (field) => handleNestedControlToggle('aiControl', field);
    const handleAiControlChange = (field, value) => handleNestedControlChange('aiControl', field, value);
    const handleNotificationControlToggle = (field) => handleNestedControlToggle('notificationControl', field);
    const handleNotificationControlChange = (field, value) => handleNestedControlChange('notificationControl', field, value);
    const handleSecurityControlToggle = (field) => handleNestedControlToggle('securityControl', field);
    const handleSecurityControlChange = (field, value) => handleNestedControlChange('securityControl', field, value);
    const handleAnalyticsControlToggle = (field) => handleNestedControlToggle('analyticsControl', field);
    const handleKnowledgeBaseControlToggle = (field) => handleNestedControlToggle('knowledgeBaseControl', field);
    const handleKnowledgeBaseControlChange = (field, value) => handleNestedControlChange('knowledgeBaseControl', field, value);

    const handleLogoUpload = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            showToast('Please select an image file (PNG, JPG, etc.)', 'error');
            return;
        }
        setLogoUploading(true);
        try {
            const fd = new FormData();
            fd.append('image', file);
            const res = await adminApi.uploadSettingsImage(fd, 'logo');
            const url = res.data?.result?.url || res.data?.url;
            if (url) {
                handleInputChange('logoUrl', url);
                showToast('Logo uploaded. Click Save Changes to apply.', 'success');
            } else throw new Error('No URL returned');
        } catch (err) {
            console.error(err);
            showToast(err.response?.data?.message || 'Failed to upload logo', 'error');
        } finally {
            setLogoUploading(false);
            e.target.value = '';
        }
    };

    const handleFaviconUpload = async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (!file.type.startsWith('image/')) {
            showToast('Please select an image file (PNG, ICO, etc.)', 'error');
            return;
        }
        setFaviconUploading(true);
        try {
            const fd = new FormData();
            fd.append('image', file);
            const res = await adminApi.uploadSettingsImage(fd, 'favicon');
            const url = res.data?.result?.url || res.data?.url;
            if (url) {
                handleInputChange('faviconUrl', url);
                showToast('Favicon uploaded. Click Save Changes to apply.', 'success');
            } else throw new Error('No URL returned');
        } catch (err) {
            console.error(err);
            showToast(err.response?.data?.message || 'Failed to upload favicon', 'error');
        } finally {
            setFaviconUploading(false);
            e.target.value = '';
        }
    };

    const tabs = [
        { id: 'platform', label: 'Platform Control (GASP)', icon: Settings },
        { id: 'pricing', label: 'Pricing Engine', icon: CircleDollarSign },
        { id: 'payment', label: 'Payment Engine', icon: Wallet },
        { id: 'booking', label: 'Booking Engine', icon: CalendarRange },
        { id: 'ai', label: 'AI Engine', icon: Smartphone },
        { id: 'notifications', label: 'Notifications', icon: Mail },
        { id: 'subscriptions', label: 'Subscriptions', icon: CreditCard },
        { id: 'security', label: 'Security', icon: Search },
        { id: 'analytics', label: 'Analytics', icon: Search },
        { id: 'knowledge', label: 'Knowledge Base', icon: Search },
        { id: 'general', label: 'General', icon: Settings },
        { id: 'branding', label: 'Branding', icon: Globe },
        { id: 'legal', label: 'Legal & Contact', icon: Building2 },
        { id: 'social', label: 'Social & Apps', icon: Share2 },
        { id: 'seo', label: 'SEO & Meta', icon: Search },
    ];

    return (
        <div className="ds-section-spacing animate-in fade-in slide-in-from-bottom-4 duration-700 pb-12">
            {/* Header Section */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-6 px-1">
                <div>
                    <h1 className="ds-h1 flex items-center gap-3">
                        Platform Settings
                        <div className="p-2 bg-slate-100 rounded-xl">
                            <Settings className="h-5 w-5 text-slate-600" />
                        </div>
                    </h1>
                    <p className="ds-description mt-1">Manage global configurations, branding, and legal information.</p>
                </div>
                <div className="flex items-center gap-3">
                    <button
                        onClick={handleSave}
                        disabled={isSaving}
                        className={cn(
                            "flex items-center gap-2 px-8 py-4 bg-black text-primary-foreground rounded-2xl text-xs font-black uppercase tracking-widest transition-all shadow-xl shadow-brand-200 hover:shadow-brand-300 active:scale-95 active:shadow-inner",
                            isSaving ? "opacity-70 cursor-wait" : "hover:bg-brand-700"
                        )}
                    >
                        {isSaving ? (
                            <Loader2 className="h-5 w-5 animate-spin" />
                        ) : (
                            <Save className="h-5 w-5" />
                        )}
                        {isSaving ? 'Updating...' : 'Save All Changes'}
                    </button>
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                {/* Sidebar Navigation */}
                <div className="lg:col-span-3 space-y-2">
                    {tabs.map(tab => (
                        <button
                            key={tab.id}
                            onClick={() => setActiveTab(tab.id)}
                            className={cn(
                                "w-full flex items-center gap-3 px-4 py-3 rounded-xl text-sm font-medium transition-all text-left",
                                activeTab === tab.id
                                    ? "bg-brand-50 text-brand-700 ring-1 ring-brand-200 shadow-sm"
                                    : "text-slate-500 hover:bg-slate-50 hover:text-slate-700"
                            )}
                        >
                            <tab.icon className={cn("h-4 w-4", activeTab === tab.id ? "text-brand-600" : "text-slate-400")} />
                            {tab.label}
                        </button>
                    ))}
                </div>

                {/* Content Area */}
                <div className="lg:col-span-9 space-y-6">

                    {isLoading && (
                        <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-xl overflow-hidden">
                            <div className="p-8 flex items-center justify-center">
                                <div className="h-8 w-8 border-2 border-slate-200 border-t-slate-500 rounded-full animate-spin" />
                            </div>
                        </Card>
                    )}

                    {/* Platform Control Settings (GASP) */}
                    {activeTab === 'platform' && (
                        <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-xl overflow-hidden">
                            <div className="p-6 border-b border-slate-50 bg-slate-50/30">
                                <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest flex items-center gap-3">
                                    Platform Control Engine (GASP)
                                </h3>
                            </div>
                            <div className="p-8 grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="md:col-span-2 rounded-2xl bg-slate-50 border border-slate-200 px-5 py-4 flex items-center justify-between gap-4">
                                    <div>
                                        <p className="text-sm font-black text-slate-900">Plan My Event Status</p>
                                        <p className="text-xs font-bold text-slate-500 mt-1">
                                            Enable or disable the 'Plan My Event' module for customers.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={Boolean(settings.platformControl?.planMyEventEnabled ?? true)}
                                        onClick={() => handlePlatformControlToggle('planMyEventEnabled')}
                                        className={cn(
                                            "relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-200",
                                            (settings.platformControl?.planMyEventEnabled ?? true) ? "bg-emerald-500" : "bg-slate-300"
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                "inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform duration-200",
                                                (settings.platformControl?.planMyEventEnabled ?? true) ? "translate-x-7" : "translate-x-1"
                                            )}
                                        />
                                    </button>
                                </div>
                                <div className="md:col-span-2 rounded-2xl bg-slate-50 border border-slate-200 px-5 py-4 flex items-center justify-between gap-4">
                                    <div>
                                        <p className="text-sm font-black text-slate-900">Retail Marketplace Status</p>
                                        <p className="text-xs font-bold text-slate-500 mt-1">
                                            Enable or disable the Retail Marketplace globally.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={Boolean(settings.platformControl?.retailEnabled ?? true)}
                                        onClick={() => handlePlatformControlToggle('retailEnabled')}
                                        className={cn(
                                            "relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-200",
                                            (settings.platformControl?.retailEnabled ?? true) ? "bg-emerald-500" : "bg-slate-300"
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                "inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform duration-200",
                                                (settings.platformControl?.retailEnabled ?? true) ? "translate-x-7" : "translate-x-1"
                                            )}
                                        />
                                    </button>
                                </div>
                                <div className="md:col-span-2 rounded-2xl bg-slate-50 border border-slate-200 px-5 py-4 flex items-center justify-between gap-4">
                                    <div>
                                        <p className="text-sm font-black text-slate-900">Wholesale Marketplace Status</p>
                                        <p className="text-xs font-bold text-slate-500 mt-1">
                                            Enable or disable the Wholesale Marketplace globally.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={Boolean(settings.platformControl?.wholesaleEnabled ?? true)}
                                        onClick={() => handlePlatformControlToggle('wholesaleEnabled')}
                                        className={cn(
                                            "relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-200",
                                            (settings.platformControl?.wholesaleEnabled ?? true) ? "bg-emerald-500" : "bg-slate-300"
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                "inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform duration-200",
                                                (settings.platformControl?.wholesaleEnabled ?? true) ? "translate-x-7" : "translate-x-1"
                                            )}
                                        />
                                    </button>
                                </div>
                            </div>
                        </Card>
                    )}

                    {/* Pricing Configuration Engine */}
                    {activeTab === 'pricing' && (
                        <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-xl overflow-hidden">
                            <div className="p-6 border-b border-slate-50 bg-slate-50/30">
                                <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest flex items-center gap-3">
                                    Pricing Configuration Engine
                                </h3>
                            </div>
                            <div className="p-8 grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Global Commission (%)</label>
                                    <input
                                        type="number"
                                        value={settings.pricingControl?.commissionPercentage ?? 5}
                                        onChange={(e) => handlePricingControlChange('commissionPercentage', Number(e.target.value))}
                                        className="w-full px-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                    />
                                </div>
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Platform Fee (Fixed)</label>
                                    <input
                                        type="number"
                                        value={settings.pricingControl?.platformFee ?? 0}
                                        onChange={(e) => handlePricingControlChange('platformFee', Number(e.target.value))}
                                        className="w-full px-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                    />
                                </div>
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Cancellation Charges (%)</label>
                                    <input
                                        type="number"
                                        value={settings.pricingControl?.cancellationCharges ?? 0}
                                        onChange={(e) => handlePricingControlChange('cancellationCharges', Number(e.target.value))}
                                        className="w-full px-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                    />
                                </div>
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Refund Processing Fee</label>
                                    <input
                                        type="number"
                                        value={settings.pricingControl?.refundCharges ?? 0}
                                        onChange={(e) => handlePricingControlChange('refundCharges', Number(e.target.value))}
                                        className="w-full px-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                    />
                                </div>
                                <div className="md:col-span-2 rounded-2xl bg-slate-50 border border-slate-200 px-5 py-4 flex items-center justify-between gap-4 mt-2">
                                    <div>
                                        <p className="text-sm font-black text-slate-900">Wallet Rules Enabled</p>
                                        <p className="text-xs font-bold text-slate-500 mt-1">
                                            Allow wallet balance deductions and cashback logic.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={Boolean(settings.pricingControl?.walletRulesEnabled ?? true)}
                                        onClick={() => handlePricingControlToggle('walletRulesEnabled')}
                                        className={cn(
                                            "relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-200",
                                            (settings.pricingControl?.walletRulesEnabled ?? true) ? "bg-emerald-500" : "bg-slate-300"
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                "inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform duration-200",
                                                (settings.pricingControl?.walletRulesEnabled ?? true) ? "translate-x-7" : "translate-x-1"
                                            )}
                                        />
                                    </button>
                                </div>
                            </div>
                        </Card>
                    )}

                    {/* Payment Configuration Engine */}
                    {activeTab === 'payment' && (
                        <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-xl overflow-hidden">
                            <div className="p-6 border-b border-slate-50 bg-slate-50/30">
                                <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest flex items-center gap-3">
                                    Payment Configuration Engine
                                </h3>
                            </div>
                            <div className="p-8 grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Active Payment Gateway</label>
                                    <select
                                        value={settings.paymentControl?.paymentGateway ?? 'razorpay'}
                                        onChange={(e) => handlePaymentControlChange('paymentGateway', e.target.value)}
                                        className="w-full px-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                    >
                                        <option value="razorpay">Razorpay</option>
                                        <option value="stripe">Stripe</option>
                                        <option value="cashfree">Cashfree</option>
                                        <option value="none">None (Offline Only)</option>
                                    </select>
                                </div>
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Settlement Cycle (Days)</label>
                                    <input
                                        type="number"
                                        value={settings.paymentControl?.settlementCycleDays ?? 2}
                                        onChange={(e) => handlePaymentControlChange('settlementCycleDays', Number(e.target.value))}
                                        className="w-full px-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                    />
                                </div>
                                <div className="md:col-span-2 rounded-2xl bg-slate-50 border border-slate-200 px-5 py-4 flex items-center justify-between gap-4 mt-2">
                                    <div>
                                        <p className="text-sm font-black text-slate-900">Escrow System Enabled</p>
                                        <p className="text-xs font-bold text-slate-500 mt-1">
                                            Hold payments until event completion before seller settlement.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={Boolean(settings.paymentControl?.escrowEnabled ?? false)}
                                        onClick={() => handlePaymentControlToggle('escrowEnabled')}
                                        className={cn(
                                            "relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-200",
                                            (settings.paymentControl?.escrowEnabled ?? false) ? "bg-emerald-500" : "bg-slate-300"
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                "inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform duration-200",
                                                (settings.paymentControl?.escrowEnabled ?? false) ? "translate-x-7" : "translate-x-1"
                                            )}
                                        />
                                    </button>
                                </div>
                                <div className="md:col-span-2 rounded-2xl bg-slate-50 border border-slate-200 px-5 py-4 flex items-center justify-between gap-4 mt-2">
                                    <div>
                                        <p className="text-sm font-black text-slate-900">Auto Settlement Enabled</p>
                                        <p className="text-xs font-bold text-slate-500 mt-1">
                                            Automatically trigger API to transfer funds to sellers after cycle.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={Boolean(settings.paymentControl?.autoSettlementEnabled ?? false)}
                                        onClick={() => handlePaymentControlToggle('autoSettlementEnabled')}
                                        className={cn(
                                            "relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-200",
                                            (settings.paymentControl?.autoSettlementEnabled ?? false) ? "bg-emerald-500" : "bg-slate-300"
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                "inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform duration-200",
                                                (settings.paymentControl?.autoSettlementEnabled ?? false) ? "translate-x-7" : "translate-x-1"
                                            )}
                                        />
                                    </button>
                                </div>
                            </div>
                        </Card>
                    )}

                    {/* Booking Configuration Engine */}
                    {activeTab === 'booking' && (
                        <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-xl overflow-hidden">
                            <div className="p-6 border-b border-slate-50 bg-slate-50/30">
                                <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest flex items-center gap-3">
                                    Booking Configuration Engine
                                </h3>
                            </div>
                            <div className="p-8 grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Max Advance Booking (Days)</label>
                                    <input
                                        type="number"
                                        value={settings.bookingControl?.bookingWindowDays ?? 365}
                                        onChange={(e) => handleBookingControlChange('bookingWindowDays', Number(e.target.value))}
                                        className="w-full px-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                    />
                                </div>
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Advance Booking Limit (%)</label>
                                    <input
                                        type="number"
                                        value={settings.bookingControl?.advanceBookingLimitPercent ?? 20}
                                        onChange={(e) => handleBookingControlChange('advanceBookingLimitPercent', Number(e.target.value))}
                                        className="w-full px-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                    />
                                </div>
                                <div className="md:col-span-2 rounded-2xl bg-slate-50 border border-slate-200 px-5 py-4 flex items-center justify-between gap-4 mt-2">
                                    <div>
                                        <p className="text-sm font-black text-slate-900">Seller Confirmation Required</p>
                                        <p className="text-xs font-bold text-slate-500 mt-1">
                                            Booking remains pending until seller manually accepts it.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={Boolean(settings.bookingControl?.sellerConfirmationRequired ?? true)}
                                        onClick={() => handleBookingControlToggle('sellerConfirmationRequired')}
                                        className={cn(
                                            "relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-200",
                                            (settings.bookingControl?.sellerConfirmationRequired ?? true) ? "bg-emerald-500" : "bg-slate-300"
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                "inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform duration-200",
                                                (settings.bookingControl?.sellerConfirmationRequired ?? true) ? "translate-x-7" : "translate-x-1"
                                            )}
                                        />
                                    </button>
                                </div>
                            </div>
                        </Card>
                    )}

                    {/* AI Configuration Engine */}
                    {activeTab === 'ai' && (
                        <Card className="border-none shadow-sm shadow-slate-200/50 bg-white/70 backdrop-blur-xl mb-6 overflow-hidden">
                            <div className="bg-slate-50/50 p-6 border-b border-slate-100">
                                <h2 className="text-lg font-black text-slate-800 tracking-tight uppercase flex items-center gap-2">
                                    AI Configuration Engine
                                </h2>
                            </div>
                            <div className="p-8 space-y-8">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                                    <div className="space-y-2">
                                        <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">AI Greeting Message</label>
                                        <input
                                            type="text"
                                            value={settings.aiControl?.aiGreeting || ''}
                                            onChange={(e) => handleAiControlChange('aiGreeting', e.target.value)}
                                            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-700 focus:outline-none focus:border-slate-400 focus:bg-white transition-colors"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">AI Tone</label>
                                        <select
                                            value={settings.aiControl?.aiTone || 'Friendly'}
                                            onChange={(e) => handleAiControlChange('aiTone', e.target.value)}
                                            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-700 focus:outline-none focus:border-slate-400 focus:bg-white transition-colors"
                                        >
                                            <option value="Professional">Professional</option>
                                            <option value="Friendly">Friendly</option>
                                            <option value="Enthusiastic">Enthusiastic</option>
                                        </select>
                                    </div>
                                </div>

                                <div className="p-5 bg-slate-50 rounded-2xl border border-slate-100 flex items-center justify-between">
                                    <div>
                                        <h3 className="text-sm font-bold text-slate-800 mb-1">AI Copilot Enabled</h3>
                                        <p className="text-xs text-slate-500">Allow customers to use AI to plan events.</p>
                                    </div>
                                    <button
                                        onClick={() => handleAiControlToggle('aiEnabled')}
                                        className={cn(
                                            "w-12 h-6 rounded-full transition-colors relative",
                                            settings.aiControl?.aiEnabled ? "bg-emerald-500" : "bg-slate-300"
                                        )}
                                    >
                                        <div className={cn("w-5 h-5 bg-white rounded-full absolute top-0.5 transition-transform", settings.aiControl?.aiEnabled ? "translate-x-6" : "translate-x-0.5")} />
                                    </button>
                                </div>
                            </div>
                        </Card>
                    )}

                    {/* Notification Configuration Engine */}
                    {activeTab === 'notifications' && (
                        <Card className="border-none shadow-sm shadow-slate-200/50 bg-white/70 backdrop-blur-xl mb-6 overflow-hidden">
                            <div className="bg-slate-50/50 p-6 border-b border-slate-100">
                                <h2 className="text-lg font-black text-slate-800 tracking-tight uppercase flex items-center gap-2">
                                    Notification Configuration Engine
                                </h2>
                            </div>
                            <div className="p-8 space-y-8">
                                <div className="space-y-4">
                                    {['smsEnabled', 'whatsappEnabled', 'pushEnabled', 'emailEnabled'].map(field => (
                                        <div key={field} className="p-5 bg-slate-50 rounded-2xl border border-slate-100 flex items-center justify-between">
                                            <div>
                                                <h3 className="text-sm font-bold text-slate-800 mb-1 capitalize">{field.replace('Enabled', '')} Notifications</h3>
                                                <p className="text-xs text-slate-500">Enable or disable this notification channel globally.</p>
                                            </div>
                                            <button
                                                onClick={() => handleNotificationControlToggle(field)}
                                                className={cn(
                                                    "w-12 h-6 rounded-full transition-colors relative",
                                                    settings.notificationControl?.[field] ? "bg-emerald-500" : "bg-slate-300"
                                                )}
                                            >
                                                <div className={cn("w-5 h-5 bg-white rounded-full absolute top-0.5 transition-transform", settings.notificationControl?.[field] ? "translate-x-6" : "translate-x-0.5")} />
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </Card>
                    )}

                    {/* Subscriptions Configuration Engine */}
                    {activeTab === 'subscriptions' && (
                        <Card className="border-none shadow-sm shadow-slate-200/50 bg-white/70 backdrop-blur-xl mb-6 overflow-hidden">
                            <div className="bg-slate-50/50 p-6 border-b border-slate-100">
                                <h2 className="text-lg font-black text-slate-800 tracking-tight uppercase flex items-center gap-2">
                                    Subscription Configuration Engine
                                </h2>
                            </div>
                            <div className="p-4 sm:p-8 space-y-8">
                                <SellerPlansManager />
                            </div>
                        </Card>
                    )}

                    {/* Security & Analytics Configuration Engine */}
                    {activeTab === 'security' && (
                        <Card className="border-none shadow-sm shadow-slate-200/50 bg-white/70 backdrop-blur-xl mb-6 overflow-hidden">
                            <div className="bg-slate-50/50 p-6 border-b border-slate-100">
                                <h2 className="text-lg font-black text-slate-800 tracking-tight uppercase flex items-center gap-2">
                                    Security Configuration Engine
                                </h2>
                            </div>
                            <div className="p-8 space-y-8">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                                    <div className="space-y-2">
                                        <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">OTP Expiry (Minutes)</label>
                                        <input
                                            type="number"
                                            value={settings.securityControl?.otpExpiryMinutes || 5}
                                            onChange={(e) => handleSecurityControlChange('otpExpiryMinutes', Number(e.target.value))}
                                            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-700"
                                        />
                                    </div>
                                    <div className="space-y-2">
                                        <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">Session Timeout (Hours)</label>
                                        <input
                                            type="number"
                                            value={settings.securityControl?.sessionTimeoutHours || 24}
                                            onChange={(e) => handleSecurityControlChange('sessionTimeoutHours', Number(e.target.value))}
                                            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-700"
                                        />
                                    </div>
                                </div>
                            </div>
                        </Card>
                    )}

                    {/* Analytics Configuration Engine */}
                    {activeTab === 'analytics' && (
                        <Card className="border-none shadow-sm shadow-slate-200/50 bg-white/70 backdrop-blur-xl mb-6 overflow-hidden">
                            <div className="bg-slate-50/50 p-6 border-b border-slate-100">
                                <h2 className="text-lg font-black text-slate-800 tracking-tight uppercase flex items-center gap-2">
                                    Analytics Configuration Engine
                                </h2>
                            </div>
                            <div className="p-8 space-y-4">
                                {['revenueDashboardVisible', 'bookingDashboardVisible', 'sellerDashboardVisible', 'customerDashboardVisible'].map(field => (
                                    <div key={field} className="p-5 bg-slate-50 rounded-2xl border border-slate-100 flex items-center justify-between">
                                        <div>
                                            <h3 className="text-sm font-bold text-slate-800 mb-1 capitalize">{field.replace('Visible', '').replace(/([A-Z])/g, ' $1')} Visibility</h3>
                                            <p className="text-xs text-slate-500">Toggle visibility for this dashboard component.</p>
                                        </div>
                                        <button
                                            onClick={() => handleAnalyticsControlToggle(field)}
                                            className={cn(
                                                "w-12 h-6 rounded-full transition-colors relative",
                                                settings.analyticsControl?.[field] ? "bg-emerald-500" : "bg-slate-300"
                                            )}
                                        >
                                            <div className={cn("w-5 h-5 bg-white rounded-full absolute top-0.5 transition-transform", settings.analyticsControl?.[field] ? "translate-x-6" : "translate-x-0.5")} />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        </Card>
                    )}

                    {/* Knowledge Base Configuration Engine */}
                    {activeTab === 'knowledge' && (
                        <Card className="border-none shadow-sm shadow-slate-200/50 bg-white/70 backdrop-blur-xl mb-6 overflow-hidden">
                            <div className="bg-slate-50/50 p-6 border-b border-slate-100">
                                <h2 className="text-lg font-black text-slate-800 tracking-tight uppercase flex items-center gap-2">
                                    Knowledge Base Engine
                                </h2>
                            </div>
                            <div className="p-8 space-y-8">
                                <div className="space-y-2">
                                    <label className="text-xs font-bold text-slate-500 uppercase tracking-wider">SOP Visibility</label>
                                    <select
                                        value={settings.knowledgeBaseControl?.sopVisibility || 'Public'}
                                        onChange={(e) => handleKnowledgeBaseControlChange('sopVisibility', e.target.value)}
                                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 text-sm text-slate-700"
                                    >
                                        <option value="Public">Public</option>
                                        <option value="SellersOnly">Sellers Only</option>
                                        <option value="Hidden">Hidden</option>
                                    </select>
                                </div>
                                <div className="p-5 bg-slate-50 rounded-2xl border border-slate-100 flex items-center justify-between">
                                    <div>
                                        <h3 className="text-sm font-bold text-slate-800 mb-1">FAQ Enabled</h3>
                                        <p className="text-xs text-slate-500">Enable or disable the FAQ module.</p>
                                    </div>
                                    <button
                                        onClick={() => handleKnowledgeBaseControlToggle('faqEnabled')}
                                        className={cn(
                                            "w-12 h-6 rounded-full transition-colors relative",
                                            settings.knowledgeBaseControl?.faqEnabled ? "bg-emerald-500" : "bg-slate-300"
                                        )}
                                    >
                                        <div className={cn("w-5 h-5 bg-white rounded-full absolute top-0.5 transition-transform", settings.knowledgeBaseControl?.faqEnabled ? "translate-x-6" : "translate-x-0.5")} />
                                    </button>
                                </div>
                            </div>
                        </Card>
                    )}

                    {/* General Settings */}
                    {activeTab === 'general' && (
                        <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-xl overflow-hidden">
                            <div className="p-6 border-b border-slate-50 bg-slate-50/30">
                                <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest flex items-center gap-3">
                                    General Information
                                </h3>
                            </div>
                            <div className="p-8 grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">App Name</label>
                                    <input
                                        type="text"
                                        value={settings.appName}
                                        onChange={(e) => handleInputChange('appName', e.target.value)}
                                        className="w-full px-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                    />
                                </div>
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Support Email</label>
                                    <div className="relative group">
                                        <Mail className="absolute left-5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                                        <input
                                            type="email"
                                            value={settings.supportEmail}
                                            onChange={(e) => handleInputChange('supportEmail', e.target.value)}
                                            className="w-full pl-12 pr-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                        />
                                    </div>
                                </div>
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Support Phone</label>
                                    <div className="relative group">
                                        <Phone className="absolute left-5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                                        <input
                                            type="text"
                                            value={settings.supportPhone}
                                            onChange={(e) => handleInputChange('supportPhone', e.target.value)}
                                            className="w-full pl-12 pr-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                        />
                                    </div>
                                </div>
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Currency Symbol</label>
                                    <input
                                        type="text"
                                        value={settings.currencySymbol}
                                        onChange={(e) => handleInputChange('currencySymbol', e.target.value)}
                                        className="w-full px-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                    />
                                </div>
                                <div className="md:col-span-2 rounded-2xl bg-slate-50 border border-slate-200 px-5 py-4 flex items-center justify-between gap-4">
                                    <div>
                                        <p className="text-sm font-black text-slate-900">Auto Low Stock Alerts</p>
                                        <p className="text-xs font-bold text-slate-500 mt-1">
                                            Automatically notify sellers when any product stock drops to its low-stock threshold.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={settings.lowStockAlertsEnabled}
                                        onClick={() => handleInputChange('lowStockAlertsEnabled', !settings.lowStockAlertsEnabled)}
                                        className={cn(
                                            "relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-200",
                                            settings.lowStockAlertsEnabled ? "bg-emerald-500" : "bg-slate-300"
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                "inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform duration-200",
                                                settings.lowStockAlertsEnabled ? "translate-x-7" : "translate-x-1"
                                            )}
                                        />
                                    </button>
                                </div>
                                <div className="md:col-span-2 rounded-2xl bg-slate-50 border border-slate-200 px-5 py-4 flex items-center justify-between gap-4">
                                    <div>
                                        <p className="text-sm font-black text-slate-900">Require approval for new seller products</p>
                                        <p className="text-xs font-bold text-slate-500 mt-1">
                                            When enabled, newly added seller products remain hidden until approved by admin.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={Boolean(settings.productApproval?.sellerCreateRequiresApproval)}
                                        onClick={() => handleProductApprovalToggle('sellerCreateRequiresApproval')}
                                        className={cn(
                                            "relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-200",
                                            settings.productApproval?.sellerCreateRequiresApproval ? "bg-emerald-500" : "bg-slate-300"
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                "inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform duration-200",
                                                settings.productApproval?.sellerCreateRequiresApproval ? "translate-x-7" : "translate-x-1"
                                            )}
                                        />
                                    </button>
                                </div>
                                <div className="md:col-span-2 rounded-2xl bg-slate-50 border border-slate-200 px-5 py-4 flex items-center justify-between gap-4">
                                    <div>
                                        <p className="text-sm font-black text-slate-900">Require approval for seller product edits</p>
                                        <p className="text-xs font-bold text-slate-500 mt-1">
                                            When enabled, seller changes to existing products remain hidden until approved by admin.
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        role="switch"
                                        aria-checked={Boolean(settings.productApproval?.sellerEditRequiresApproval)}
                                        onClick={() => handleProductApprovalToggle('sellerEditRequiresApproval')}
                                        className={cn(
                                            "relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-200",
                                            settings.productApproval?.sellerEditRequiresApproval ? "bg-emerald-500" : "bg-slate-300"
                                        )}
                                    >
                                        <span
                                            className={cn(
                                                "inline-block h-6 w-6 transform rounded-full bg-white shadow transition-transform duration-200",
                                                settings.productApproval?.sellerEditRequiresApproval ? "translate-x-7" : "translate-x-1"
                                            )}
                                        />
                                    </button>
                                </div>
                            </div>
                        </Card>
                    )}

                    {/* Branding Settings */}
                    {activeTab === 'branding' && (
                        <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-xl overflow-hidden">
                            <div className="p-6 border-b border-slate-50 bg-slate-50/30">
                                <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest flex items-center gap-3">
                                    Visual Identity
                                </h3>
                            </div>
                            <div className="p-8 space-y-8">
                                <input type="file" ref={logoInputRef} accept="image/*" className="hidden" onChange={handleLogoUpload} />
                                <input type="file" ref={faviconInputRef} accept="image/*" className="hidden" onChange={handleFaviconUpload} />
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div className="space-y-3">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">App Logo</label>
                                        <div
                                            role="button"
                                            tabIndex={0}
                                            onClick={() => !logoUploading && logoInputRef.current?.click()}
                                            onKeyDown={(e) => e.key === 'Enter' && !logoUploading && logoInputRef.current?.click()}
                                            className={cn(
                                                "h-40 w-full rounded-2xl border-2 border-dashed flex flex-col items-center justify-center gap-2 transition-all group overflow-hidden",
                                                settings.logoUrl ? "border-slate-200 bg-slate-50/50" : "border-slate-200 hover:border-brand-500/50 hover:bg-brand-50/10 cursor-pointer"
                                            )}
                                        >
                                            {logoUploading ? (
                                                <Loader2 className="h-10 w-10 text-brand-600 animate-spin" />
                                            ) : settings.logoUrl ? (
                                                <>
                                                    <img src={settings.logoUrl} alt="App logo" className="max-h-24 w-auto object-contain" />
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-xs font-bold text-slate-500">Click to replace</span>
                                                        <button type="button" onClick={(e) => { e.stopPropagation(); handleInputChange('logoUrl', ''); }} className="p-1 rounded hover:bg-red-100 text-slate-400 hover:text-red-600" title="Remove logo"><X className="h-4 w-4" /></button>
                                                    </div>
                                                </>
                                            ) : (
                                                <>
                                                    <div className="h-10 w-10 rounded-full bg-slate-100 flex items-center justify-center group-hover:scale-110 transition-transform">
                                                        <Upload className="h-5 w-5 text-slate-400 group-hover:text-brand-600" />
                                                    </div>
                                                    <span className="text-xs font-bold text-slate-400 group-hover:text-brand-600">Click to upload logo</span>
                                                </>
                                            )}
                                        </div>
                                        <input type="url" value={settings.logoUrl} onChange={(e) => handleInputChange('logoUrl', e.target.value)} placeholder="Or paste logo URL" className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-500/20" />
                                    </div>
                                    <div className="space-y-3">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Favicon</label>
                                        <div
                                            role="button"
                                            tabIndex={0}
                                            onClick={() => !faviconUploading && faviconInputRef.current?.click()}
                                            onKeyDown={(e) => e.key === 'Enter' && !faviconUploading && faviconInputRef.current?.click()}
                                            className={cn(
                                                "h-40 w-full rounded-2xl border-2 border-dashed flex flex-col items-center justify-center gap-2 transition-all group overflow-hidden",
                                                settings.faviconUrl ? "border-slate-200 bg-slate-50/50" : "border-slate-200 hover:border-brand-500/50 hover:bg-brand-50/10 cursor-pointer"
                                            )}
                                        >
                                            {faviconUploading ? (
                                                <Loader2 className="h-10 w-10 text-brand-600 animate-spin" />
                                            ) : settings.faviconUrl ? (
                                                <>
                                                    <img src={settings.faviconUrl} alt="Favicon" className="max-h-16 w-auto object-contain" />
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-xs font-bold text-slate-500">Click to replace</span>
                                                        <button type="button" onClick={(e) => { e.stopPropagation(); handleInputChange('faviconUrl', ''); }} className="p-1 rounded hover:bg-red-100 text-slate-400 hover:text-red-600" title="Remove favicon"><X className="h-4 w-4" /></button>
                                                    </div>
                                                </>
                                            ) : (
                                                <>
                                                    <div className="h-10 w-10 rounded-full bg-slate-100 flex items-center justify-center group-hover:scale-110 transition-transform">
                                                        <Upload className="h-5 w-5 text-slate-400 group-hover:text-brand-600" />
                                                    </div>
                                                    <span className="text-xs font-bold text-slate-400 group-hover:text-brand-600">Click to upload favicon</span>
                                                </>
                                            )}
                                        </div>
                                        <input type="url" value={settings.faviconUrl} onChange={(e) => handleInputChange('faviconUrl', e.target.value)} placeholder="Or paste favicon URL" className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl outline-none focus:ring-2 focus:ring-brand-500/20" />
                                    </div>
                                </div>
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Primary Brand Color</label>
                                    <div className="flex items-center gap-4">
                                        <input
                                            type="color"
                                            value={settings.primaryColor}
                                            onChange={(e) => handleInputChange('primaryColor', e.target.value)}
                                            className="h-12 w-24 rounded-lg cursor-pointer bg-transparent"
                                        />
                                        <input
                                            type="text"
                                            value={settings.primaryColor}
                                            onChange={(e) => handleInputChange('primaryColor', e.target.value)}
                                            className="w-full px-5 py-3 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all font-mono"
                                        />
                                    </div>
                                </div>
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Secondary Brand Color</label>
                                    <div className="flex items-center gap-4">
                                        <input
                                            type="color"
                                            value={settings.secondaryColor}
                                            onChange={(e) => handleInputChange('secondaryColor', e.target.value)}
                                            className="h-12 w-24 rounded-lg cursor-pointer bg-transparent"
                                        />
                                        <input
                                            type="text"
                                            value={settings.secondaryColor}
                                            onChange={(e) => handleInputChange('secondaryColor', e.target.value)}
                                            className="w-full px-5 py-3 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all font-mono"
                                        />
                                    </div>
                                </div>
                            </div>
                        </Card>
                    )}

                    {/* Legal Settings */}
                    {activeTab === 'legal' && (
                        <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-xl overflow-hidden">
                            <div className="p-6 border-b border-slate-50 bg-slate-50/30">
                                <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest flex items-center gap-3">
                                    Legal Entity & Contact
                                </h3>
                            </div>
                            <div className="p-8 grid grid-cols-1 gap-4">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div className="space-y-3">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Company Legal Name</label>
                                        <input
                                            type="text"
                                            value={settings.companyName}
                                            onChange={(e) => handleInputChange('companyName', e.target.value)}
                                            className="w-full px-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                        />
                                    </div>
                                    <div className="space-y-3">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Tax ID / GSTIN / VAT</label>
                                        <div className="relative group">
                                            <CreditCard className="absolute left-5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                                            <input
                                                type="text"
                                                value={settings.taxId}
                                                onChange={(e) => handleInputChange('taxId', e.target.value)}
                                                className="w-full pl-12 pr-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                            />
                                        </div>
                                    </div>
                                </div>
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Registered Office Address</label>
                                    <div className="relative group">
                                        <MapPin className="absolute left-5 top-6 h-4 w-4 text-slate-400" />
                                        <textarea
                                            rows={3}
                                            value={settings.address}
                                            onChange={(e) => handleInputChange('address', e.target.value)}
                                            className="w-full pl-12 pr-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all resize-none"
                                        />
                                    </div>
                                </div>

                                {/* Return delivery commission input moved to Fees & Charges → Delivery Fee Settings */}
                            </div>
                        </Card>
                    )}

                    {/* Social & Apps */}
                    {activeTab === 'social' && (
                        <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-xl overflow-hidden">
                            <div className="p-6 border-b border-slate-50 bg-slate-50/30">
                                <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest flex items-center gap-3">
                                    Social Media & App Links
                                </h3>
                            </div>
                            <div className="p-8 space-y-8">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div className="space-y-3">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Facebook URL</label>
                                        <div className="relative group">
                                            <Facebook className="absolute left-5 top-1/2 -translate-y-1/2 h-4 w-4 text-brand-600" />
                                            <input
                                                type="url"
                                                value={settings.facebook}
                                                onChange={(e) => handleInputChange('facebook', e.target.value)}
                                                className="w-full pl-12 pr-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                            />
                                        </div>
                                    </div>
                                    <div className="space-y-3">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Twitter / X URL</label>
                                        <div className="relative group">
                                            <Twitter className="absolute left-5 top-1/2 -translate-y-1/2 h-4 w-4 text-brand-500" />
                                            <input
                                                type="url"
                                                value={settings.twitter}
                                                onChange={(e) => handleInputChange('twitter', e.target.value)}
                                                className="w-full pl-12 pr-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                            />
                                        </div>
                                    </div>
                                    <div className="space-y-3">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Instagram URL</label>
                                        <div className="relative group">
                                            <Instagram className="absolute left-5 top-1/2 -translate-y-1/2 h-4 w-4 text-pink-600" />
                                            <input
                                                type="url"
                                                value={settings.instagram}
                                                onChange={(e) => handleInputChange('instagram', e.target.value)}
                                                className="w-full pl-12 pr-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                            />
                                        </div>
                                    </div>
                                    <div className="space-y-3">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">YouTube URL</label>
                                        <div className="relative group">
                                            <Youtube className="absolute left-5 top-1/2 -translate-y-1/2 h-4 w-4 text-red-600" />
                                            <input
                                                type="url"
                                                value={settings.youtube}
                                                onChange={(e) => handleInputChange('youtube', e.target.value)}
                                                className="w-full pl-12 pr-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                            />
                                        </div>
                                    </div>
                                </div>
                                <div className="pt-6 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-6">
                                    <div className="space-y-3">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Play Store Link (Android)</label>
                                        <div className="relative group">
                                            <Smartphone className="absolute left-5 top-1/2 -translate-y-1/2 h-4 w-4 text-brand-600" />
                                            <input
                                                type="url"
                                                value={settings.playStoreLink}
                                                onChange={(e) => handleInputChange('playStoreLink', e.target.value)}
                                                className="w-full pl-12 pr-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                            />
                                        </div>
                                    </div>
                                    <div className="space-y-3">
                                        <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">App Store Link (iOS)</label>
                                        <div className="relative group">
                                            <Smartphone className="absolute left-5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-800" />
                                            <input
                                                type="url"
                                                value={settings.appStoreLink}
                                                onChange={(e) => handleInputChange('appStoreLink', e.target.value)}
                                                className="w-full pl-12 pr-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                            />
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </Card>
                    )}

                    {/* SEO Settings */}
                    {activeTab === 'seo' && (
                        <Card className="border-none shadow-xl ring-1 ring-slate-100 bg-white rounded-xl overflow-hidden">
                            <div className="p-6 border-b border-slate-50 bg-slate-50/30">
                                <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest flex items-center gap-3">
                                    SEO & Meta Information
                                </h3>
                            </div>
                            <div className="p-8 space-y-6">
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Default Meta Title</label>
                                    <input
                                        type="text"
                                        value={settings.metaTitle}
                                        onChange={(e) => handleInputChange('metaTitle', e.target.value)}
                                        className="w-full px-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                    />
                                </div>
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Default Meta Description</label>
                                    <textarea
                                        rows={3}
                                        value={settings.metaDescription}
                                        onChange={(e) => handleInputChange('metaDescription', e.target.value)}
                                        className="w-full px-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all resize-none"
                                    />
                                    <p className="text-[10px] font-bold text-slate-400 italic text-right">Recommended length: 150-160 characters</p>
                                </div>
                                <div className="space-y-3">
                                    <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Meta Keywords</label>
                                    <input
                                        type="text"
                                        value={settings.metaKeywords}
                                        onChange={(e) => handleInputChange('metaKeywords', e.target.value)}
                                        className="w-full px-5 py-4 bg-slate-50 border-none rounded-2xl text-sm font-bold text-slate-900 outline-none focus:ring-2 focus:ring-brand-500/10 transition-all"
                                        placeholder="keyword1, keyword2, keyword3"
                                    />
                                    <p className="text-[10px] font-bold text-slate-400 italic text-right">Separate keywords with commas</p>
                                </div>
                            </div>
                        </Card>
                    )}
                </div>
            </div>
        </div>
    );
};

export default AdminSettings;

