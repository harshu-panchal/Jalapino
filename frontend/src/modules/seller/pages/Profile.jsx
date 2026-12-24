import React, { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import {
  User,
  Mail,
  Phone,
  Store,
  Shield,
  Edit2,
  Save,
  X,
  Rocket,
  Globe,
  MapPin,
  CheckCircle,
  ChevronRight,
  AlertTriangle,
  FileText,
  Clock,
  RefreshCw,
  Camera,
  Upload,
} from "lucide-react";
import { sellerApi } from "../services/sellerApi";
import { toast } from "sonner";
import Card from "@shared/components/ui/Card";
import Button from "@shared/components/ui/Button";
import MapPicker from "../../../shared/components/MapPicker";
import { resolveSocketBaseUrl } from "@core/api/resolveApiBaseUrl";

// Same as admin Pending Sellers: open the uploaded document from the right server.
const getNormalizedDocUrl = (url) => {
  if (!url) return "";
  if (url.includes("localhost") || url.includes("127.0.0.1")) {
    const baseServerUrl = resolveSocketBaseUrl();
    try {
      const parsedUrl = new URL(url);
      return `${baseServerUrl}${parsedUrl.pathname}${parsedUrl.search}`;
    } catch (e) {
      return url.replace(/https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i, baseServerUrl);
    }
  }
  return url;
};

const SellerProfile = () => {
  const navigate = useNavigate();
  const [profile, setProfile] = useState(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [isMapOpen, setIsMapOpen] = useState(false);
  const [termsAgreed, setTermsAgreed] = useState(false);
  const [isAcceptingTerms, setIsAcceptingTerms] = useState(false);
  const [resubmitDocs, setResubmitDocs] = useState({});
  const [isUploadingDocs, setIsUploadingDocs] = useState(false);
  const [formData, setFormData] = useState({
    name: "",
    shopName: "",
    phone: "",
    email: "",
    gstNumber: "",
    lat: null,
    lng: null,
    radius: 5,
    address: "",
    serviceCoverage: ["hyperlocal"],
    customZones: [],
    advancePaymentPercentage: 0,
    physicalPaymentEnabled: false,
    paymentQrCode: "",
    paymentUpiId: "",
    shopLogo: "",
    signatureImage: "",
    billNotes: "",
    minGuestCapacity: 1,
    maxGuestCapacity: 500,
    totalCapacity: 100,
    bookingType: 'multiple_time',
    numberOfShops: 1,
    shopsAtLocation: [],
    isShopActive: true,
    shopTimingsEnabled: false,
    shopOpeningTime: "09:00 AM",
    shopClosingTime: "09:00 PM",
    advanceBookingBuffer: 0,
    childTicketPolicyEnabled: false,
    childFreeAgeLimit: 5,
    childMaxAgeLimit: 12,
    childTicketPrice: 0,
    advanceBookingBufferUnit: "days",
    ticketCancellationBuffer: 1,
    ticketCancellationBufferUnit: "days",
    shopClosedDates: [],
    customTimeSlots: [],
  });

  const [newZoneName, setNewZoneName] = useState("");
  const [newSlotFrom, setNewSlotFrom] = useState("10:00");
  const [newSlotTo, setNewSlotTo] = useState("11:00");
  const syncCapacitiesFromShops = (shops) => {
    if (!Array.isArray(shops) || shops.length === 0) return { shopsAtLocation: shops };
    let prodCapTotal = 0;
    let hasProdCap = false;
    let shopCapMax = 0;
    let shopCapMin = 0;
    let hasShopCap = false;

    // For each row, row capacity is its maximum
    const updatedShops = shops.map(s => {
      const isProd = String(s.capacityType || '').trim().toUpperCase() === 'PRODUCT CAPECITY';
      const maxVal = Number(s.maximum ?? 0);
      const minVal = Number(s.minimum ?? 0);
      const rowTotal = maxVal > 0 ? maxVal : (Number(s.totalCapacity) || 0);

      if (isProd) {
        hasProdCap = true;
        prodCapTotal += rowTotal; // Product capacity: sum of all product rows (e.g. 500 + 50 = 550)
      } else {
        hasShopCap = true;
        if (rowTotal > shopCapMax) {
          shopCapMax = rowTotal; // Store capacity: only the maximum of all store rows (e.g. max of 500 & 50 is 500)
        }
        if (minVal > 0 && (shopCapMin === 0 || minVal < shopCapMin)) {
          shopCapMin = minVal;
        }
      }

      return {
        ...s,
        totalCapacity: rowTotal
      };
    });

    const updates = { shopsAtLocation: updatedShops };
    if (hasProdCap) {
      updates.totalCapacity = prodCapTotal;
    }
    if (hasShopCap) {
      updates.maxGuestCapacity = shopCapMax;
      if (shopCapMin > 0) {
        updates.minGuestCapacity = shopCapMin;
      }
    }
    return updates;
  };
  const [newZoneCity, setNewZoneCity] = useState("");
  const [newAreaInput, setNewAreaInput] = useState("");
  const [editingZoneIndex, setEditingZoneIndex] = useState(null);
  const [uploadedBanners, setUploadedBanners] = useState([]);
  // Payment QR image picked from the device (uploaded with the profile, like banners).
  const [paymentQrFile, setPaymentQrFile] = useState(null);
  // Offline booking bill: shop logo (top) and signature (bottom), uploaded with the profile.
  const [shopLogoFile, setShopLogoFile] = useState(null);
  const [signatureFile, setSignatureFile] = useState(null);
  const [keptBanners, setKeptBanners] = useState([]);
  const [activeDocAction, setActiveDocAction] = useState(null);
  const fileInputRefs = React.useRef({});

  useEffect(() => {
    fetchProfile();
  }, []);

  const fetchProfile = async () => {
    try {
      const response = await sellerApi.getProfile();
      const data = response.data.result;
      setProfile(data);
      setFormData({
        name: data.name,
        shopName: data.shopName,
        description: data.description || "",
        phone: data.phone,
        email: data.email,
        gstNumber: data.gstNumber || "",
        lat: data.location?.coordinates[1] || null,
        lng: data.location?.coordinates[0] || null,
        radius: data.serviceRadius || 5,
        address: data.address || "",
        city: data.city || "",
        state: data.state || "",
        locality: data.locality || "",
        pincode: data.pincode || "",
        serviceCoverage: data.serviceCoverage || ["hyperlocal"],
        customZones: data.customZones || [],
        advancePaymentPercentage: data.advancePaymentPercentage || 0,
        physicalPaymentEnabled: data.physicalPaymentEnabled || false,
        paymentQrCode: data.paymentQrCode || "",
        paymentUpiId: data.paymentUpiId || "",
        shopLogo: data.shopLogo || "",
        signatureImage: data.signatureImage || "",
        billNotes: data.billNotes || "",
        minGuestCapacity: data.minGuestCapacity || 1,
        maxGuestCapacity: data.maxGuestCapacity || 500,
        totalCapacity: data.totalCapacity || 100,
        bookingType: data.bookingType || 'multiple_time',
        numberOfShops: data.numberOfShops || 1,
        shopsAtLocation: Array.isArray(data.shopsAtLocation) ? data.shopsAtLocation : [],
        isShopActive: data.isShopActive ?? true,
        shopTimingsEnabled: data.shopTimingsEnabled ?? false,
        shopOpeningTime: data.shopOpeningTime || "09:00 AM",
        shopClosingTime: data.shopClosingTime || "09:00 PM",
        advanceBookingBuffer: data.advanceBookingBuffer || 0,
        advanceBookingBufferUnit: data.advanceBookingBufferUnit || "days",
        advanceBookingBufferTime: data.advanceBookingBufferTime || "12:00",
        advanceBookingBufferAfter: data.advanceBookingBufferAfter || 0,
        childTicketPolicyEnabled: data.childTicketPolicyEnabled ?? false,
        childFreeAgeLimit: data.childFreeAgeLimit ?? 5,
        childMaxAgeLimit: data.childMaxAgeLimit ?? 12,
        childTicketPrice: data.childTicketPrice ?? 0,
        ticketCancellationBuffer: data.ticketCancellationBuffer ?? 1,
        ticketCancellationBufferUnit: data.ticketCancellationBufferUnit || "days",
        shopClosedDates: data.shopClosedDates || [],
        customTimeSlots: Array.isArray(data.customTimeSlots) ? data.customTimeSlots : [],
      });
      setKeptBanners(data.banners || []);
      if (Array.isArray(data.shopsAtLocation) && data.shopsAtLocation.length > 0) {
        const synced = syncCapacitiesFromShops(data.shopsAtLocation);
        setFormData(prev => ({ ...prev, ...synced }));
      }
    } catch (error) {
      toast.error("Failed to fetch profile");
    } finally {
      setIsLoading(false);
    }
  };

  const docsRequiringReupload = profile?.documentFiles?.filter(
    (doc) => profile?.documentStatuses?.[doc.key] === "pending_reupload"
  ) || [];

  const handleFileChange = (key, file) => {
    setResubmitDocs(prev => ({ ...prev, [key]: file }));
  };

  const handleReuploadSubmit = async () => {
    if (Object.keys(resubmitDocs).length === 0) {
      toast.error("Please select at least one file to upload");
      return;
    }

    setIsUploadingDocs(true);
    try {
      const formData = new FormData();
      Object.entries(resubmitDocs).forEach(([key, file]) => {
        if (file) {
          formData.append(key, file);
        }
      });

      const res = await sellerApi.reuploadDocuments(formData);
      toast.success(res.data?.message || "Documents reuploaded successfully!");
      setResubmitDocs({});
      fetchProfile();
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to reupload documents");
    } finally {
      setIsUploadingDocs(false);
    }
  };

  const uploadReuploadDocument = async (file, docKey) => {
    const formData = new FormData();
    formData.append(docKey, file);
    formData.append('documentKey', docKey);
    const loadingToast = toast.loading('Uploading document...');
    try {
      await sellerApi.updateProfile(formData);
      toast.dismiss(loadingToast);
      toast.success('Document reuploaded successfully!');
      fetchProfile();
    } catch (error) {
      toast.dismiss(loadingToast);
      toast.error('Failed to reupload document');
    }
  };

  const handleCameraCapture = async (docKey) => {
    setActiveDocAction(null);
    try {
      if (window.flutter_inappwebview && window.flutter_inappwebview.callHandler) {
        const result = await window.flutter_inappwebview.callHandler('openCamera');
        if (result && result.success && result.base64) {
          const byteCharacters = atob(result.base64);
          const byteNumbers = new Array(byteCharacters.length);
          for (let i = 0; i < byteCharacters.length; i++) {
            byteNumbers[i] = byteCharacters.charCodeAt(i);
          }
          const byteArray = new Uint8Array(byteNumbers);
          const file = new File([byteArray], result.fileName || `camera_${docKey}_${Date.now()}.jpg`, { type: result.mimeType || 'image/jpeg' });
          await uploadReuploadDocument(file, docKey);
        } else {
          toast.error("Failed to capture photo.");
        }
      } else {
        // Web browser fallback: if no flutter, just use the file input's capture attribute if we wanted to
        toast.error("Camera not supported on this device. Please use gallery upload.");
      }
    } catch (e) {
      console.error(e);
      toast.error("Error opening camera.");
    }
  };

  const handleLocationSelect = (location) => {
    setFormData((prev) => ({
      ...prev,
      lat: location.lat,
      lng: location.lng,
      radius: location.radius,
      address: location.address,
      // Also update city, state, locality, pincode from geocoded result
      ...(location.city && { city: location.city }),
      ...(location.state && { state: location.state }),
      ...(location.locality && { locality: location.locality }),
      ...(location.pincode && { pincode: location.pincode }),
    }));
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    if (name === "name") {
      // Disallow numbers in seller name
      const cleaned = value.replace(/[0-9]/g, "");
      setFormData({ ...formData, [name]: cleaned });
    } else if (name === "phone") {
      // Allow only digits, max 10 characters
      const digitsOnly = value.replace(/[^0-9]/g, "").slice(0, 10);
      setFormData({ ...formData, [name]: digitsOnly });
    } else if (name === "email") {
      // Trim spaces, keep as-is otherwise; HTML5 type=email will help validate shape
      setFormData({ ...formData, [name]: value.trimStart() });
    } else {
      setFormData({ ...formData, [name]: value });
    }
  };

  const getCleanCoverage = (val) => {
    if (Array.isArray(val)) return val;
    if (typeof val === 'string') {
      try {
        const parsed = JSON.parse(val);
        if (Array.isArray(parsed)) return parsed;
        if (typeof parsed === 'string') return [parsed];
      } catch (e) {
        if (val.includes(",")) return val.split(",").map(s => s.trim().replace(/['"\[\]]/g, ''));
        if (val) return [val.replace(/['"\[\]]/g, '')];
      }
    }
    return [];
  };

  const handleCoverageToggle = (coverageType) => {
    setFormData((prev) => {
      let updatedCoverage = getCleanCoverage(prev.serviceCoverage);

      if (coverageType === "all") {
        if (updatedCoverage.includes("all")) {
          updatedCoverage = [];
        } else {
          updatedCoverage = ["hyperlocal", "pan_india", "zone_wise", "all"];
        }
      } else {
        if (updatedCoverage.includes(coverageType)) {
          updatedCoverage = updatedCoverage.filter((t) => t !== coverageType && t !== "all");
        } else {
          updatedCoverage = [...updatedCoverage.filter(t => t !== "all"), coverageType];
        }
      }

      return {
        ...prev,
        serviceCoverage: updatedCoverage,
      };
    });
  };

  const handleAddZone = () => {
    if (!newZoneName.trim() || !newZoneCity.trim()) {
      toast.error("Zone Name and City are required.");
      return;
    }
    setFormData((prev) => {
      const updatedZones = [...(prev.customZones || [])];
      updatedZones.push({
        name: newZoneName.trim(),
        city: newZoneCity.trim(),
        areas: [],
      });
      return { ...prev, customZones: updatedZones };
    });
    setNewZoneName("");
    setNewZoneCity("");
  };

  const handleRemoveZone = (index) => {
    setFormData((prev) => {
      const updatedZones = (prev.customZones || []).filter((_, i) => i !== index);
      return { ...prev, customZones: updatedZones };
    });
    if (editingZoneIndex === index) {
      setEditingZoneIndex(null);
    }
  };

  const handleAddAreaToZone = (zoneIndex) => {
    if (!newAreaInput.trim()) return;
    setFormData((prev) => {
      const updatedZones = [...(prev.customZones || [])];
      if (updatedZones[zoneIndex]) {
        const areaList = [...(updatedZones[zoneIndex].areas || [])];
        if (!areaList.includes(newAreaInput.trim())) {
          areaList.push(newAreaInput.trim());
        }
        updatedZones[zoneIndex] = { ...updatedZones[zoneIndex], areas: areaList };
      }
      return { ...prev, customZones: updatedZones };
    });
    setNewAreaInput("");
  };

  const handleRemoveAreaFromZone = (zoneIndex, areaIndex) => {
    setFormData((prev) => {
      const updatedZones = [...(prev.customZones || [])];
      if (updatedZones[zoneIndex]) {
        const areaList = (updatedZones[zoneIndex].areas || []).filter((_, i) => i !== areaIndex);
        updatedZones[zoneIndex] = { ...updatedZones[zoneIndex], areas: areaList };
      }
      return { ...prev, customZones: updatedZones };
    });
  };

  const handleBannerChange = (e) => {
    const files = Array.from(e.target.files);
    if (keptBanners.length + uploadedBanners.length + files.length > 5) {
      toast.error("You can only have up to 5 banners total.");
      return;
    }
    setUploadedBanners(prev => [...prev, ...files].slice(0, 5 - keptBanners.length));
  };

  const removeUploadedBanner = (index) => {
    setUploadedBanners(prev => prev.filter((_, i) => i !== index));
  };

  const removeKeptBanner = (index) => {
    setKeptBanners(prev => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    // Basic phone validation: must be exactly 10 digits
    if (!/^[0-9]{10}$/.test(formData.phone)) {
      toast.error("Please enter a valid 10-digit phone number.");
      return;
    }
    // Basic email validation
    if (!formData.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(formData.email)) {
      toast.error("Please enter a valid email address.");
      return;
    }
    setIsSaving(true);
    try {
      const payload = new FormData();
      Object.entries({
        ...formData,
        lat: formData.lat,
        lng: formData.lng,
        radius: formData.radius,
        serviceCoverage: formData.serviceCoverage?.filter(c => c !== "all"),
        advancePaymentPercentage: Number(formData.advancePaymentPercentage) || 0,
        physicalPaymentEnabled: String(formData.physicalPaymentEnabled),
        isShopActive: String(formData.isShopActive),
        shopTimingsEnabled: String(formData.shopTimingsEnabled),
        paymentQrCode: formData.paymentQrCode,
      }).forEach(([key, value]) => {
        if (value !== null && value !== undefined && value !== "") {
          if (key === "serviceCoverage" || key === "customZones" || key === "shopClosedDates" || key === "shopsAtLocation" || key === "customTimeSlots") {
            payload.append(key, JSON.stringify(value));
          } else {
            payload.append(key, value);
          }
        }
      });
      // Always send GST number (even empty, so seller can clear it).
      payload.set("gstNumber", String(formData.gstNumber || "").trim());

      payload.set("advanceBookingBuffer", String(Number(formData.advanceBookingBuffer) || 0));
      payload.set("advanceBookingBufferUnit", String(formData.advanceBookingBufferUnit || "days"));
      payload.set("advanceBookingBufferTime", String(formData.advanceBookingBufferTime || "12"));
      payload.set("advanceBookingBufferAfter", String(Number(formData.advanceBookingBufferAfter) || 0));
      payload.set("keptBanners", JSON.stringify(keptBanners));
      // Always send description (even empty, so seller can clear it) when admin enabled it.
      if (profile?.sellerDescriptionEnabled) {
        payload.set("description", String(formData.description || ""));
      } else {
        payload.delete("description");
      }
      uploadedBanners.forEach(file => {
        payload.append("banners", file);
      });
      if (paymentQrFile) payload.append("paymentQrCodeFile", paymentQrFile);
      if (shopLogoFile) payload.append("shopLogoFile", shopLogoFile);
      if (signatureFile) payload.append("signatureFile", signatureFile);
      // Bill notes always sent (empty clears them).
      payload.set("billNotes", String(formData.billNotes || ""));
      // UPI ID always sent (empty clears it) when admin enabled Physical Payment.
      if (profile?.physicalPaymentEnabled || profile?.physicalPaymentOfflineEnabled) payload.set("paymentUpiId", String(formData.paymentUpiId || "").trim());
      else payload.delete("paymentUpiId");

      await sellerApi.updateProfile(payload);
      toast.success("Profile updated successfully");
      setIsEditing(false);
      setUploadedBanners([]);
      setPaymentQrFile(null);
      setShopLogoFile(null);
      setSignatureFile(null);
      fetchProfile();
    } catch (error) {
      toast.error(error.response?.data?.message || "Failed to update profile");
    } finally {
      setIsSaving(false);
    }
  };

  const toggleStatus = async () => {
    try {
      const newStatus = !profile.isActive;
      await sellerApi.updateProfile({ isActive: newStatus });
      setProfile((prev) => ({ ...prev, isActive: newStatus }));
      toast.success(`Shop is now ${newStatus ? "Active" : "Inactive"}`);
    } catch (error) {
      toast.error("Failed to update shop status");
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-slate-900"></div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto p-4 md:p-8 font-sans">
      {/* Header Section */}
      <div className="relative mb-24 px-4">
        {/* Banner Background */}
        <div className="bg-linear-to-r from-slate-900 via-slate-950 to-black h-64 rounded-lg shadow-2xl relative overflow-hidden">
          <div className="absolute inset-0 opacity-20">
            <div className="absolute top-0 left-0 w-64 h-64 bg-white/10 rounded-full blur-3xl -translate-x-1/2 -translate-y-1/2" />
            <div className="absolute bottom-0 right-0 w-96 h-96 bg-slate-500/10 rounded-full blur-3xl translate-x-1/2 translate-y-1/2" />
          </div>
        </div>

        {/* Profile Info Row */}
        <div className="absolute bottom-8 left-4 right-4 md:left-8 md:right-8 lg:left-12 lg:right-12 grid grid-cols-1 md:grid-cols-[176px_minmax(0,1fr)_auto] items-center md:items-end gap-6 md:gap-8">
          {/* Avatar Container */}
          <div className="h-44 w-44 rounded-full bg-white p-2 shadow-[0_30px_70px_rgba(0,0,0,0.15)] flex-shrink-0 mx-auto md:mx-0">
            <div className="h-full w-full rounded-full bg-slate-50 flex items-center justify-center border-4 border-slate-50">
              <span className="text-7xl font-black text-slate-900">
                {profile?.name?.charAt(0)}
              </span>
            </div>
          </div>

          {/* Info Block */}
          <div className="min-w-0 pb-2 md:pb-4 text-center md:text-left">
            <div className="flex flex-wrap items-center justify-center md:justify-start gap-4 mb-3">
              <span className="px-4 py-1.5 bg-white/10 backdrop-blur-xl text-white text-[10px] font-black uppercase tracking-[2px] rounded-full border border-white/20">
                {profile?.role}
              </span>
              <button
                onClick={toggleStatus}
                className={`group flex items-center gap-2 px-4 py-1.5 text-[10px] font-black uppercase tracking-[2px] rounded-full border transition-all hover:scale-105 active:scale-95 ${profile?.isActive
                  ? "bg-emerald-500 text-white border-emerald-400 shadow-[0_0_20px_rgba(16,185,129,0.4)]"
                  : "bg-rose-500 text-white border-rose-400 shadow-[0_0_20px_rgba(244,63,94,0.4)]"
                  }`}>
                <div
                  className={`w-2 h-2 rounded-full animate-pulse ${profile?.isActive ? "bg-emerald-200" : "bg-rose-200"
                    }`}
                />
                {profile?.isActive ? "Active" : "Inactive"}
              </button>
            </div>
            <h1 className="text-4xl md:text-5xl lg:text-6xl font-black text-white tracking-tighter drop-shadow-sm mb-1 break-words">
              {profile?.name}
            </h1>
            <p className="text-white/60 font-black tracking-[1px] text-lg">
              {profile?.shopName}
            </p>
          </div>

          {/* Action Button */}
          <div className="pb-2 md:pb-4 w-full md:w-auto">
            {!isEditing ? (
              <Button
                onClick={() => setIsEditing(true)}
                className="w-full md:w-auto bg-white/10 backdrop-blur-md text-white border border-white/20 hover:bg-white hover:text-slate-950 transition-all rounded-lg px-6 lg:px-12 py-4 md:py-5 flex items-center justify-center gap-3 md:gap-4 font-black tracking-[2px] md:tracking-[3px] text-xs shadow-[0_20px_40px_rgba(0,0,0,0.1)] hover:scale-[1.03] active:scale-[0.95] whitespace-nowrap">
                <Edit2 size={18} /> EDIT PROFILE
              </Button>
            ) : (
              <div className="w-full md:w-auto flex gap-3 md:gap-4 justify-center md:justify-end">
                <Button
                  onClick={() => setIsEditing(false)}
                  variant="outline"
                  className="h-[64px] w-[64px] flex items-center justify-center bg-white/5 text-white border border-white/20 hover:bg-white hover:text-slate-900 rounded-lg shadow-lg transition-all backdrop-blur-md">
                  <X size={24} className="stroke-[2.5]" />
                </Button>
                <Button
                  onClick={handleSubmit}
                  disabled={isSaving}
                  className="min-w-0 max-w-full bg-white text-slate-950 hover:bg-slate-100 rounded-lg px-5 md:px-8 lg:px-12 py-4 md:py-5 font-black tracking-[2px] md:tracking-[3px] text-xs flex items-center gap-3 md:gap-4 shadow-[0_25px_50px_rgba(0,0,0,0.15)] h-[64px] whitespace-nowrap">
                  {isSaving ? (
                    "UPDATING..."
                  ) : (
                    <>
                      <Save size={20} /> SAVE CHANGES
                    </>
                  )}
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
        {/* Main Info Card */}
        <div className="md:col-span-2 space-y-8">
          <Card className="p-8 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-lg">
            <h3 className="text-xl font-black text-slate-900 mb-8 border-b border-slate-50 pb-4">
              Business Profile
            </h3>

            <form className="space-y-8">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Seller Identity
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-900 transition-colors">
                      <User size={18} />
                    </div>
                    <input
                      type="text"
                      name="name"
                      value={formData.name}
                      onChange={handleChange}
                      disabled={!isEditing}
                      className="w-full pl-14 pr-6 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Store Name
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-900 transition-colors">
                      <Store size={18} />
                    </div>
                    <input
                      type="text"
                      name="shopName"
                      value={formData.shopName}
                      onChange={handleChange}
                      disabled={!isEditing}
                      className="w-full pl-14 pr-6 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                {/* Shown only when admin has enabled "Seller Description" for this seller */}
                {Boolean(profile?.sellerDescriptionEnabled) && (
                  <div className="space-y-3 md:col-span-2">
                    <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                      Shop Description
                    </label>
                    <textarea
                      name="description"
                      rows={4}
                      maxLength={1000}
                      value={formData.description || ""}
                      onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                      disabled={!isEditing}
                      placeholder="Tell customers about your shop, services and specialities"
                      className="w-full px-5 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-medium text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70 resize-y"
                    />
                    <p className="text-[10px] font-semibold text-slate-400 ml-1">This description is shown to customers on your Plan My Event page.</p>
                  </div>
                )}

                {/* Offline booking bill (PDF invoice): logo on top, signature at the bottom. Click "Save" to update. */}
                {[
                  ["Shop Logo (Bill)", "shopLogo", shopLogoFile, setShopLogoFile, "Shown on top of your offline booking bill."],
                  ["Signature (Bill)", "signatureImage", signatureFile, setSignatureFile, "Shown at the bottom of your offline booking bill."],
                ].map(([label, key, file, setFile, hint]) => (
                  <div key={key} className="space-y-3">
                    <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                      {label}
                    </label>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={!isEditing}
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (!f) return;
                        if (!f.type.startsWith("image/")) { toast.error("Please choose an image file."); return; }
                        if (f.size > 5 * 1024 * 1024) { toast.error("Image must be under 5 MB."); return; }
                        setFile(f);
                      }}
                      className="block w-full text-sm text-slate-600 file:mr-4 file:rounded-lg file:border-0 file:bg-slate-900 file:px-4 file:py-2 file:text-xs file:font-bold file:text-white disabled:opacity-60"
                    />
                    <p className="text-[11px] text-slate-500">{isEditing ? `${hint} Choose an image, then click Save.` : 'Click Edit to upload or change the image.'}</p>
                    {(file || formData[key]) && (
                      <div className="mt-2 border border-slate-200 rounded-xl p-2 bg-white inline-block">
                        <img src={file ? URL.createObjectURL(file) : formData[key]} alt={label} className="h-20 w-32 object-contain" />
                      </div>
                    )}
                  </div>
                ))}

                {/* Notes shown on the offline booking bill (PDF invoice). Click "Save" to update. */}
                <div className="space-y-3 md:col-span-2">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Notes (Bill)
                  </label>
                  <textarea
                    name="billNotes"
                    rows={4}
                    maxLength={1000}
                    value={formData.billNotes || ""}
                    onChange={(e) => setFormData({ ...formData, billNotes: e.target.value })}
                    disabled={!isEditing}
                    placeholder="e.g. Goods once sold will not be taken back."
                    className="w-full px-5 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-medium text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70 resize-y"
                  />
                  <p className="text-[10px] font-semibold text-slate-400 ml-1">These notes are shown on your offline booking bill.</p>
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Contact Number
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 group-focus-within:text-slate-900 transition-colors">
                      <Phone size={18} />
                    </div>
                    <input
                      type="tel"
                      name="phone"
                      value={formData.phone}
                      onChange={handleChange}
                      disabled={!isEditing}
                      className="w-full pl-14 pr-6 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Email Address
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300">
                      <Mail size={18} />
                    </div>
                    <input
                      type="email"
                      name="email"
                      value={formData.email}
                      onChange={handleChange}
                      disabled={!isEditing}
                      className="w-full pl-14 pr-6 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    GST Number
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300 text-xs font-black">
                      GST
                    </div>
                    <input
                      type="text"
                      name="gstNumber"
                      value={formData.gstNumber || ""}
                      onChange={(e) => setFormData({ ...formData, gstNumber: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 15) })}
                      disabled={!isEditing}
                      placeholder="e.g. 10ABCDE1234F1Z5"
                      className="w-full pl-14 pr-6 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                {profile?.advanceBookingEnabled && (
                <div className="space-y-3">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Advance Payment (%)
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300">
                      💰
                    </div>
                    <input
                      type="number"
                      name="advancePaymentPercentage"
                      min="0"
                      max="100"
                      value={formData.advancePaymentPercentage}
                      onChange={handleChange}
                      disabled={!isEditing}
                      placeholder="0"
                      className="w-full pl-14 pr-6 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>
                )}


                <div className="space-y-3 hidden">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Min Guest Capacity
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300">
                      👥
                    </div>
                    <input
                      type="number"
                      name="minGuestCapacity"
                      min="1"
                      value={formData.minGuestCapacity}
                      onChange={handleChange}
                      disabled={!isEditing}
                      placeholder="e.g. 50"
                      className="w-full pl-14 pr-6 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                <div className="space-y-3 hidden">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Max Guest Capacity
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300">
                      👥
                    </div>
                    <input
                      type="number"
                      name="maxGuestCapacity"
                      min="1"
                      value={formData.maxGuestCapacity}
                      onChange={handleChange}
                      disabled={!isEditing}
                      placeholder="e.g. 500"
                      className="w-full pl-14 pr-6 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                <div className="space-y-3 hidden">
                  <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                    Total Product Capacity
                  </label>
                  <div className="relative group">
                    <div className="absolute left-5 top-1/2 -translate-y-1/2 text-slate-300">
                      📦
                    </div>
                    <input
                      type="number"
                      name="totalCapacity"
                      min="1"
                      value={formData.totalCapacity}
                      onChange={handleChange}
                      disabled={!isEditing}
                      placeholder="e.g. 1000"
                      className="w-full pl-14 pr-6 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70"
                    />
                  </div>
                </div>

                {profile?.capacityEnabled ? (
                  <div className="col-span-1 md:col-span-2 space-y-3">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-black uppercase tracking-widest text-slate-700 ml-1">
                        NO. OF SHOP (AT SAME LOCATION)
                      </label>
                      {isEditing && (
                        <button
                          type="button"
                          onClick={() => {
                            const current = formData.shopsAtLocation || [];
                            const nextIndex = current.length + 1;
                            const newShop = {
                              uniqueCode: "",
                              shopNo: nextIndex,
                              minimum: "",
                              maximum: "",
                              capacityType: "SHOP CAPECITY",
                              totalCapacity: "",
                              bookingType: "MULTIPLE"
                            };
                            setFormData(prev => ({
                              ...prev,
                              shopsAtLocation: [...(prev.shopsAtLocation || []), newShop],
                              numberOfShops: (prev.shopsAtLocation?.length || 0) + 1
                            }));
                          }}
                          className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-black text-xs rounded-lg transition-all flex items-center gap-1 shadow-sm"
                        >
                          + Add Shop
                        </button>
                      )}
                    </div>

                    <div className="border border-slate-300 rounded-2xl overflow-hidden shadow-md bg-white">
                      <div className="bg-[#b4c6e7] py-3.5 px-4 text-center font-black text-xs sm:text-sm md:text-base text-slate-800 tracking-wider border-b border-slate-300">
                        NO. OF SHOP (AT SAME LOCATION)
                      </div>
                      <div className="overflow-x-auto w-full">
                        <table className="w-full text-xs sm:text-sm border-collapse min-w-[620px]">
                          <thead>
                            <tr className="text-center font-black uppercase text-[11px] sm:text-xs">
                              <th className="bg-[#ffff00] border border-slate-300 px-4 py-3 text-slate-900 min-w-[170px]">UNIQUE CODE NO. GENARATE</th>
                              <th className="bg-[#5b9bd5] text-white border border-slate-300 px-3 py-3 min-w-[100px]">SHOP NO.</th>
                              <th className="bg-[#ed7d31] text-white border border-slate-300 px-3 py-3 min-w-[110px]">MINIMUM</th>
                              <th className="bg-[#ffc000] border border-slate-300 px-3 py-3 text-slate-900 min-w-[110px]">MAXIMUM</th>
                              <th className="bg-[#fce4d6] border border-slate-300 px-4 py-3 text-slate-900 min-w-[210px] whitespace-nowrap">P CAPECITY/S CAPECITY</th>
                              <th className="bg-[#fce4d6] border border-slate-300 px-3 py-3 text-slate-900 min-w-[130px]">TOTAL CAPECITY</th>
                              <th className="bg-[#d9e1f2] border border-slate-300 px-3 py-3 text-slate-900 min-w-[140px]">SINGLE/MULTIPLE</th>
                              {isEditing && (
                                <th className="bg-slate-200 border border-slate-300 px-2 py-3 text-slate-700 w-14 text-center">ACTION</th>
                              )}
                            </tr>
                          </thead>
                          <tbody>
                            {(!formData.shopsAtLocation || formData.shopsAtLocation.length === 0) ? (
                              <tr>
                                <td colSpan={isEditing ? 8 : 7} className="py-6 text-center text-slate-400 font-semibold italic border border-slate-300">
                                  No shops configured yet. {isEditing ? "Click '+ Add Shop' above to add." : ""}
                                </td>
                              </tr>
                            ) : (
                              formData.shopsAtLocation.map((shop, idx) => (
                                <tr key={idx} className="hover:bg-slate-50 text-center font-bold text-slate-800 text-xs sm:text-sm">
                                  <td className="border border-slate-300 py-3 px-3">
                                    {isEditing ? (
                                      <input
                                        type="text"
                                        value={shop.uniqueCode || ""}
                                        placeholder={`HALL${String(idx + 1).padStart(2, '0')}`}
                                        onChange={(e) => {
                                          const val = e.target.value.toUpperCase();
                                          setFormData(prev => {
                                            const list = [...(prev.shopsAtLocation || [])];
                                            list[idx] = { ...list[idx], uniqueCode: val };
                                            return { ...prev, shopsAtLocation: list };
                                          });
                                        }}
                                        className="w-full text-center py-2 px-3 border border-slate-300 rounded-lg font-bold uppercase text-purple-700 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white"
                                      />
                                    ) : (
                                      <span className="uppercase text-purple-700 tracking-wider font-extrabold text-xs sm:text-sm">
                                        {shop.uniqueCode || `HALL${String(idx + 1).padStart(2, '0')}`}
                                      </span>
                                    )}
                                  </td>
                                  <td className="border border-slate-300 py-3 px-3">
                                    {isEditing ? (
                                      <input
                                        type="number"
                                        value={shop.shopNo || idx + 1}
                                        onChange={(e) => {
                                          const val = Number(e.target.value);
                                          setFormData(prev => {
                                            const list = [...(prev.shopsAtLocation || [])];
                                            list[idx] = { ...list[idx], shopNo: val };
                                            return { ...prev, shopsAtLocation: list };
                                          });
                                        }}
                                        className="w-full text-center py-2 px-3 border border-slate-300 rounded-lg font-bold text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white"
                                      />
                                    ) : (
                                      <span className="font-bold text-xs sm:text-sm">{shop.shopNo || idx + 1}</span>
                                    )}
                                  </td>
                                  <td className="border border-slate-300 py-3 px-3">
                                    {isEditing ? (
                                      <input
                                        type="number"
                                        value={shop.minimum ?? ""}
                                        placeholder="Min"
                                        onChange={(e) => {
                                          const val = e.target.value === "" ? "" : Number(e.target.value);
                                          setFormData(prev => {
                                            const list = [...(prev.shopsAtLocation || [])];
                                            list[idx] = { ...list[idx], minimum: val };
                                            return { ...prev, shopsAtLocation: list };
                                          });
                                        }}
                                        className="w-full text-center py-2 px-3 border border-slate-300 rounded-lg font-bold text-slate-700 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white"
                                      />
                                    ) : (
                                      <span className="font-semibold text-slate-700 text-xs sm:text-sm">{shop.minimum ?? 0}</span>
                                    )}
                                  </td>
                                  <td className="border border-slate-300 py-3 px-3">
                                    {isEditing ? (
                                      <input
                                        type="number"
                                        value={shop.maximum ?? ""}
                                        placeholder="Max"
                                        onChange={(e) => {
                                          const val = e.target.value === "" ? "" : Number(e.target.value);
                                          setFormData(prev => {
                                            const list = [...(prev.shopsAtLocation || [])];
                                            list[idx] = { 
                                              ...list[idx], 
                                              maximum: val,
                                              totalCapacity: val
                                            };
                                            const synced = syncCapacitiesFromShops(list);
                                            return { ...prev, ...synced };
                                          });
                                        }}
                                        className="w-full text-center py-2 px-3 border border-slate-300 rounded-lg font-bold text-slate-700 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white"
                                      />
                                    ) : (
                                      <span className="font-semibold text-slate-700 text-xs sm:text-sm">{shop.maximum ?? 0}</span>
                                    )}
                                  </td>
                                  <td className="border border-slate-300 py-3 px-2 min-w-[210px]">
                                    {isEditing ? (
                                      <select
                                        value={shop.capacityType || "SHOP CAPECITY"}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setFormData(prev => {
                                            const list = [...(prev.shopsAtLocation || [])];
                                            list[idx] = { ...list[idx], capacityType: val };
                                            const synced = syncCapacitiesFromShops(list);
                                            return { ...prev, ...synced };
                                          });
                                        }}
                                        className="w-full text-center py-2 px-2 border border-slate-300 rounded-lg font-bold text-[11px] sm:text-xs focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white uppercase tracking-tight whitespace-nowrap cursor-pointer"
                                      >
                                        <option value="SHOP CAPECITY">SHOP CAPECITY</option>
                                        <option value="PRODUCT CAPECITY">PRODUCT CAPECITY</option>
                                      </select>
                                    ) : (
                                      <span className="font-bold text-xs sm:text-sm text-slate-800 uppercase tracking-wide whitespace-nowrap">
                                        {shop.capacityType || "SHOP CAPECITY"}
                                      </span>
                                    )}
                                  </td>
                                  <td className="border border-slate-300 py-3 px-3">
                                    {isEditing ? (
                                      <input
                                        type="number"
                                        value={shop.totalCapacity ?? shop.maximum ?? 0}
                                        readOnly
                                        className="w-full text-center py-2 px-3 border border-slate-300 rounded-lg font-bold text-slate-700 text-xs sm:text-sm bg-slate-50 cursor-not-allowed select-none"
                                      />
                                    ) : (
                                      <span className="font-semibold text-slate-700 text-xs sm:text-sm">{shop.totalCapacity ?? 0}</span>
                                    )}
                                  </td>
                                  <td className="border border-slate-300 py-3 px-3">
                                    {isEditing ? (
                                      <select
                                        value={shop.bookingType || "MULTIPLE"}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setFormData(prev => {
                                            const list = [...(prev.shopsAtLocation || [])];
                                            list[idx] = { ...list[idx], bookingType: val };
                                            return { ...prev, shopsAtLocation: list };
                                          });
                                        }}
                                        className="w-full text-center py-2 px-3 border border-slate-300 rounded-lg font-bold text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white"
                                      >
                                        <option value="MULTIPLE">MULTIPLE</option>
                                        <option value="SINGLE">SINGLE</option>
                                      </select>
                                    ) : (
                                      <span className={`inline-block px-3 py-1 rounded-md text-xs font-black uppercase tracking-wider ${
                                        shop.bookingType === 'SINGLE'
                                          ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                          : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                      }`}>
                                        {shop.bookingType || 'MULTIPLE'}
                                      </span>
                                    )}
                                  </td>
                                  {isEditing && (
                                    <td className="border border-slate-300 py-1.5 px-2 text-center">
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setFormData(prev => {
                                            const list = (prev.shopsAtLocation || []).filter((_, i) => i !== idx);
                                            const synced = syncCapacitiesFromShops(list);
                                            return {
                                              ...prev,
                                              shopsAtLocation: list,
                                              numberOfShops: list.length,
                                              ...synced
                                            };
                                          });
                                        }}
                                        className="text-red-500 hover:text-red-700 font-black text-sm px-1.5 py-0.5 hover:bg-red-50 rounded"
                                        title="Delete Shop"
                                      >
                                        ✕
                                      </button>
                                    </td>
                                  )}
                                </tr>
                              ))
                            )}
                          </tbody>
                          {formData.shopsAtLocation && formData.shopsAtLocation.length > 0 && (
                            <tfoot>
                              <tr className="bg-gradient-to-r from-amber-50 to-orange-50 font-black border-t-2 border-slate-300 text-xs sm:text-sm text-slate-800">
                                <td colSpan={4} className="border border-slate-300 py-3 px-4 text-right uppercase tracking-wider text-slate-700">
                                  Calculated Totals:
                                </td>
                                <td colSpan={isEditing ? 4 : 3} className="border border-slate-300 py-3 px-4 text-left">
                                  <div className="flex flex-wrap items-center gap-4">
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-100/80 text-amber-900 border border-amber-300 rounded-md font-extrabold text-xs">
                                      📦 Total Product Capacity: <strong className="text-sm text-black">{formData.totalCapacity ?? 0}</strong>
                                    </span>
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-blue-100/80 text-blue-900 border border-blue-300 rounded-md font-extrabold text-xs">
                                      👥 Total Store Capacity: <strong className="text-sm text-black">{formData.maxGuestCapacity ?? 0}</strong>
                                    </span>
                                  </div>
                                </td>
                              </tr>
                            </tfoot>
                          )}
                        </table>
                      </div>
                    </div>
                  </div>
                ) : null /* "Number of Shops" and "Booking Type" removed from the profile (values in DB unchanged) */}
              </div>

              {/* Physical Payment Settings: Only shown in profile IF Admin has enabled it for this seller */}
              {Boolean(profile?.physicalPaymentEnabled || profile?.physicalPaymentOfflineEnabled) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-8 border-t border-slate-100 pt-6">
                  <div className="space-y-3">
                    <div className="flex items-center gap-2">
                      <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                        Physical Payment UPI
                      </label>
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                        Enabled by Admin
                      </span>
                    </div>
                    <p className="text-xs text-slate-500 font-medium">
                      Admin has enabled physical / QR payment for your shop. Customers can pay physically at your venue or scan your QR code.
                    </p>
                  </div>

                  <div className="space-y-3">
                    <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                      Payment QR Code Image
                    </label>
                    {/* Upload the QR image (saved on the server like other images); click "Save" to update. */}
                    <input
                      type="file"
                      accept="image/*"
                      disabled={!isEditing}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        if (!file.type.startsWith("image/")) { toast.error("Please choose an image file."); return; }
                        if (file.size > 5 * 1024 * 1024) { toast.error("QR image must be under 5 MB."); return; }
                        setPaymentQrFile(file);
                      }}
                      className="block w-full text-sm text-slate-600 file:mr-4 file:rounded-lg file:border-0 file:bg-slate-900 file:px-4 file:py-2 file:text-xs file:font-bold file:text-white disabled:opacity-60"
                    />
                    <p className="text-[11px] text-slate-500">{isEditing ? 'Choose your UPI / bank QR image, then click Save.' : 'Click Edit to upload or change the QR image.'}</p>
                    {(paymentQrFile || formData.paymentQrCode) && (
                      <div className="mt-2 border border-slate-200 rounded-xl p-2 bg-white inline-block">
                        <img src={paymentQrFile ? URL.createObjectURL(paymentQrFile) : formData.paymentQrCode} alt="QR Preview" className="h-24 w-24 object-contain" />
                      </div>
                    )}
                    {/* UPI ID: customers on mobile get a "Pay with UPI App" button (PhonePe / GPay / Paytm opens with the amount). */}
                    <label className="block pt-2 text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                      UPI ID
                    </label>
                    <input
                      type="text"
                      value={formData.paymentUpiId || ""}
                      onChange={(e) => setFormData({ ...formData, paymentUpiId: e.target.value })}
                      disabled={!isEditing}
                      placeholder="e.g. shopname@okaxis"
                      className="w-full px-6 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70"
                    />
                    <p className="text-[11px] text-slate-500">Customers on mobile will get a "Pay with UPI App" button that opens PhonePe / GPay / Paytm with the amount filled. Money goes directly to this UPI ID.</p>
                  </div>
                </div>
              )}

              {/* Optional Add-on Services: Only shown in profile IF Admin has enabled them for this seller */}
              {(Boolean(profile?.addonDecorationEnabled) || Boolean(profile?.addonBridalEnabled) || Boolean(profile?.addonCateringEnabled)) && (
                <div className="border-t border-slate-100 pt-6 mt-4">
                  <div className="flex items-center gap-2 mb-3">
                    <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                      Optional Add-on Services
                    </label>
                    <span className="text-[10px] font-bold text-brand-700 bg-brand-50 px-2.5 py-0.5 rounded-full border border-brand-200">
                      Enabled by Admin
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {Boolean(profile?.addonDecorationEnabled) && (
                      <div className="bg-purple-50/60 border border-purple-200 rounded-xl p-3.5">
                        <span className="text-[10px] font-bold text-purple-600 uppercase block">Decoration Add-on</span>
                        <span className="text-sm font-black text-purple-900">+₹{profile.addonDecorationPrice || 0}</span>
                      </div>
                    )}
                    {Boolean(profile?.addonBridalEnabled) && (
                      <div className="bg-pink-50/60 border border-pink-200 rounded-xl p-3.5">
                        <span className="text-[10px] font-bold text-pink-600 uppercase block">Bridal Add-on</span>
                        <span className="text-sm font-black text-pink-900">+₹{profile.addonBridalPrice || 0}</span>
                      </div>
                    )}
                    {Boolean(profile?.addonCateringEnabled) && (
                      <div className="bg-amber-50/60 border border-amber-200 rounded-xl p-3.5">
                        <span className="text-[10px] font-bold text-amber-600 uppercase block">Catering Add-on</span>
                        <span className="text-sm font-black text-amber-900">+₹{profile.addonCateringPrice || 0}</span>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </form>
          </Card>

          {/* Shop Operation Settings Card */}
          <Card className="p-8 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-lg">
            <div className="flex justify-between items-center mb-8 border-b border-slate-50 pb-4">
              <h3 className="text-xl font-black text-slate-900">
                Shop Operation Settings
              </h3>

            </div>

            <div className="space-y-6">
              <div className="hidden">
                <div>
                  <h4 className="text-sm font-bold text-slate-800">Seller Shop Off & On</h4>
                  <p className="text-xs text-slate-500 mt-1">If OFF, shop will not be visible on Customer App</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    className="sr-only peer"
                    checked={formData.isShopActive}
                    disabled={!isEditing}
                    onChange={(e) => setFormData({ ...formData, isShopActive: e.target.checked })}
                  />
                  <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-fuchsia-600"></div>
                </label>
              </div>

              <div className="hidden">
                <div>
                  <h4 className="text-sm font-bold text-slate-800">Seller Shop Timing</h4>
                  <p className="text-xs text-slate-500 mt-1">Enable to enforce strict shop opening/closing hours</p>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    className="sr-only peer"
                    checked={formData.shopTimingsEnabled}
                    disabled={!isEditing}
                    onChange={(e) => setFormData({ ...formData, shopTimingsEnabled: e.target.checked })}
                  />
                  <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-fuchsia-600"></div>
                </label>
              </div>

              {formData.shopTimingsEnabled && (
                <div className="bg-slate-50 p-5 rounded-xl border border-slate-100">
                  <div className="mb-4">
                    <h4 className="text-sm font-bold text-slate-800">Strict Operating Hours</h4>
                    <p className="text-[10px] text-fuchsia-600 font-bold uppercase tracking-wider mt-1">Enabled by Admin</p>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 border-t border-slate-200 mt-2">
                    <div className="space-y-3">
                      <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                        Opening Time ({formData.shopOpeningTime || "10:00 AM"})
                      </label>
                      <input
                        type="time"
                        value={
                          (() => {
                            if (!formData.shopOpeningTime) return "";
                            // Convert "09:00 AM" to "09:00" for input type="time"
                            const [time, modifier] = formData.shopOpeningTime.split(' ');
                            if (!modifier) return time;
                            let [hours, minutes] = time.split(':');
                            hours = parseInt(hours, 10);
                            if (hours === 12 && modifier.toUpperCase() === 'AM') hours = 0;
                            else if (modifier.toUpperCase() === 'PM' && hours < 12) hours += 12;
                            return `${hours.toString().padStart(2, '0')}:${minutes}`;
                          })()
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          if (!val) return setFormData({ ...formData, shopOpeningTime: "" });
                          let [hours, minutes] = val.split(':');
                          hours = parseInt(hours, 10);
                          const ampm = hours >= 12 ? 'PM' : 'AM';
                          hours = hours % 12;
                          hours = hours ? hours : 12; // the hour '0' should be '12'
                          setFormData({ ...formData, shopOpeningTime: `${hours.toString().padStart(2, '0')}:${minutes} ${ampm}` });
                        }}
                        disabled={!isEditing}
                        className="w-full px-6 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70"
                      />
                    </div>
                    <div className="space-y-3">
                      <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                        Closing Time ({formData.shopClosingTime || "11:00 PM"})
                      </label>
                      <input
                        type="time"
                        value={
                          (() => {
                            if (!formData.shopClosingTime) return "";
                            const [time, modifier] = formData.shopClosingTime.split(' ');
                            if (!modifier) return time;
                            let [hours, minutes] = time.split(':');
                            hours = parseInt(hours, 10);
                            if (hours === 12 && modifier.toUpperCase() === 'AM') hours = 0;
                            else if (modifier.toUpperCase() === 'PM' && hours < 12) hours += 12;
                            return `${hours.toString().padStart(2, '0')}:${minutes}`;
                          })()
                        }
                        onChange={(e) => {
                          const val = e.target.value;
                          if (!val) return setFormData({ ...formData, shopClosingTime: "" });
                          let [hours, minutes] = val.split(':');
                          hours = parseInt(hours, 10);
                          const ampm = hours >= 12 ? 'PM' : 'AM';
                          hours = hours % 12;
                          hours = hours ? hours : 12; // the hour '0' should be '12'
                          setFormData({ ...formData, shopClosingTime: `${hours.toString().padStart(2, '0')}:${minutes} ${ampm}` });
                        }}
                        disabled={!isEditing}
                        className="w-full px-6 py-4 bg-slate-50 border-2 border-transparent rounded-lg text-sm font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70"
                      />
                    </div>
                  </div>
                </div>
              )}

              {profile?.advanceBookingBufferEnabled && (
                <div className="flex flex-col gap-2 mt-4 pt-4 border-t border-slate-100">
                  <label className="text-sm font-bold text-slate-800 flex items-center justify-between">
                    Advance Booking Buffer
                    <span className="text-[10px] font-normal text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">Minimum time before booking</span>
                  </label>
                  <div className="flex gap-4 w-full md:max-w-xs mt-2 items-center">
                    <input type="number" min="0" step="0.01"
                      name="advanceBookingBuffer"
                      value={formData.advanceBookingBuffer ?? ""}
                      onChange={(e) => setFormData(prev => ({ ...prev, advanceBookingBuffer: e.target.value === "" ? "" : Number(e.target.value) }))}
                      disabled={!isEditing}
                      className="flex-1 border-2 border-transparent bg-slate-50 rounded-lg px-4 py-3 text-sm focus:bg-white focus:border-slate-100 outline-none transition-all disabled:opacity-70 font-bold text-slate-700"
                    />
                    <select
                      value={formData.advanceBookingBufferUnit || "days"}
                      onChange={(e) => setFormData({ ...formData, advanceBookingBufferUnit: e.target.value })}
                      disabled={!isEditing}
                      className="border-2 border-transparent bg-slate-50 rounded-lg px-3 py-3 text-sm font-bold text-slate-700 outline-none disabled:opacity-70"
                    >
                      <option value="days">Days</option>
                      <option value="hours">Hours</option>
                    </select>
                    {formData.advanceBookingBufferUnit === "days" && (
                      <input
                        type="number"
                        min="0"
                        max="23"
                        step="0.01"
                        placeholder="Hrs"
                        title="Additional hours buffer"
                        value={formData.advanceBookingBufferTime ?? "12"}
                        onChange={(e) => setFormData({ ...formData, advanceBookingBufferTime: e.target.value })}
                        disabled={!isEditing}
                        className="w-20 border-2 border-transparent bg-slate-50 rounded-lg px-3 py-3 text-sm font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-100 transition-all disabled:opacity-70"
                      />
                    )}
                  </div>
                  <div className="flex gap-4 w-full md:max-w-xs mt-2 items-center">
                    <div className="flex-1 flex flex-col gap-1">
                      <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">After Date (Max Days Advance)</span>
                      <input
                        type="number"
                        min="0"
                        placeholder="e.g. 60"
                        name="advanceBookingBufferAfter"
                        value={formData.advanceBookingBufferAfter ?? ""}
                        onChange={(e) => setFormData(prev => ({ ...prev, advanceBookingBufferAfter: e.target.value === "" ? "" : Number(e.target.value) }))}
                        disabled={!isEditing}
                        className="w-full border-2 border-transparent bg-slate-50 rounded-lg px-4 py-3 text-sm focus:bg-white focus:border-slate-100 outline-none transition-all disabled:opacity-70 font-bold text-slate-700"
                      />
                    </div>
                    <div className="pt-5">
                      <span className="px-3 py-3 bg-slate-100 rounded-lg text-xs font-bold text-slate-600 block">
                        Days
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {profile?.ticketCancellationBufferEnabled && (
                <div className="flex flex-col gap-2 mt-4 pt-4 border-t border-slate-100">
                  <label className="text-sm font-bold text-slate-800 flex items-center justify-between">
                    Ticket Cancellation Window
                    <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 border border-indigo-100 px-2.5 py-0.5 rounded-full">Customer can cancel before event</span>
                  </label>
                  <p className="text-xs text-slate-500">Allow customers to cancel their ticket up to this much time before the booked event date/time.</p>
                  <div className="flex gap-4 w-full md:max-w-xs mt-1 items-center">
                    <input type="number" min="0"
                      value={formData.ticketCancellationBuffer ?? 1}
                      onChange={(e) => setFormData({ ...formData, ticketCancellationBuffer: Number(e.target.value) })}
                      disabled={!isEditing}
                      className="flex-1 border-2 border-transparent bg-slate-50 rounded-lg px-4 py-3 text-sm focus:bg-white focus:border-slate-100 outline-none transition-all disabled:opacity-70 font-bold text-slate-700"
                    />
                    <select
                      value={formData.ticketCancellationBufferUnit || "days"}
                      onChange={(e) => setFormData({ ...formData, ticketCancellationBufferUnit: e.target.value })}
                      disabled={!isEditing}
                      className="border-2 border-transparent bg-slate-50 rounded-lg px-3 py-3 text-sm font-bold text-slate-700 outline-none disabled:opacity-70"
                    >
                      <option value="hours">Hours</option>
                      <option value="days">Days</option>
                    </select>
                  </div>
                </div>
              )}

              {Boolean(profile?.shopHolidaysEnabled) && (
                <div className="flex flex-col gap-2 mt-4 pt-4 border-t border-slate-100">
                  <label className="text-sm font-bold text-slate-800 flex items-center justify-between">
                    Shop Closed Dates / Holidays
                    <span className="text-[10px] font-bold text-fuchsia-600 bg-fuchsia-50 border border-fuchsia-100 px-2.5 py-0.5 rounded-full">Dates when shop is closed</span>
                  </label>
                  <div className="flex gap-2 mt-2">
                    <input
                      type="date"
                      id="seller-holiday-input"
                      min={new Date().toISOString().split('T')[0]}
                      className="px-4 py-2 border border-slate-200 rounded-lg text-sm font-medium outline-none focus:border-purple-600 bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const input = document.getElementById('seller-holiday-input');
                        if (!input || !input.value) return;
                        const dateVal = input.value;
                        const currentDates = formData.shopClosedDates || profile?.shopClosedDates || [];
                        if (currentDates.includes(dateVal)) {
                          toast.error("Date already added");
                          return;
                        }
                        const newDates = [...currentDates, dateVal].sort();
                        setFormData({ ...formData, shopClosedDates: newDates });
                        input.value = '';
                      }}
                      className="px-4 py-2 bg-purple-600 text-white rounded-lg text-xs font-black uppercase hover:bg-purple-700 transition-colors shadow-sm"
                    >
                      Add Date
                    </button>
                  </div>


                  {Boolean(profile?.shopClosedDates?.length > 0 || formData?.shopClosedDates?.length > 0) && (
                    <div className="flex flex-wrap gap-2 mt-1">
                      {(formData.shopClosedDates?.length > 0 ? formData.shopClosedDates : (profile?.shopClosedDates || [])).map((date, idx) => (
                        <span key={idx} className="px-3 py-1 bg-rose-50 text-rose-700 border border-rose-200 rounded-full text-xs font-medium">
                          📅 {date}
                          <button
                            type="button"
                            onClick={() => {
                              const base = formData.shopClosedDates?.length > 0 ? formData.shopClosedDates : (profile?.shopClosedDates || []);
                              const newDates = base.filter((_, i) => i !== idx);
                              setFormData({ ...formData, shopClosedDates: newDates });
                            }}
                            className="ml-1 text-rose-500 hover:text-rose-800 font-bold"
                          >
                            ✕
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {Boolean(formData.shopTimingsEnabled || profile?.shopTimingsEnabled) && (
                <div className="flex flex-col gap-3 mt-4 pt-4 border-t border-slate-100">
                  <div className="flex items-center justify-between">
                    <div>
                      <h4 className="text-sm font-bold text-slate-800">Child Ticket Policy</h4>
                      <p className="text-xs text-slate-500 mt-0.5">Define free age limit and child rules for event bookings</p>
                    </div>
                    <label className="relative inline-flex items-center cursor-pointer">
                      <input
                        type="checkbox"
                        className="sr-only peer"
                        checked={formData.childTicketPolicyEnabled}
                        disabled={!isEditing}
                        onChange={(e) => setFormData({ ...formData, childTicketPolicyEnabled: e.target.checked })}
                      />
                      <div className="w-11 h-6 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-purple-600"></div>
                    </label>
                  </div>

                  {formData.childTicketPolicyEnabled && (
                    <div className="bg-purple-50/40 p-4 rounded-xl border border-purple-100 grid grid-cols-1 sm:grid-cols-3 gap-4 mt-1">
                      <div>
                        <label className="block text-[11px] font-black uppercase text-slate-600 mb-1">
                          Free Ticket Till Age (Years)
                        </label>
                        <input
                          type="number"
                          min="0"
                          max="18"
                          disabled={!isEditing}
                          value={formData.childFreeAgeLimit ?? 5}
                          onChange={(e) => setFormData({ ...formData, childFreeAgeLimit: Number(e.target.value) })}
                          className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm font-bold text-slate-700 outline-none focus:border-purple-600 disabled:opacity-70"
                        />
                        <p className="text-[10px] text-slate-400 mt-1">Children ≤ this age enter FREE (₹0 ticket)</p>
                      </div>

                      <div>
                        <label className="block text-[11px] font-black uppercase text-slate-600 mb-1">
                          Child Max Age Limit (Years)
                        </label>
                        <input
                          type="number"
                          min="1"
                          max="18"
                          disabled={!isEditing}
                          value={formData.childMaxAgeLimit ?? 12}
                          onChange={(e) => setFormData({ ...formData, childMaxAgeLimit: Number(e.target.value) })}
                          className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm font-bold text-slate-700 outline-none focus:border-purple-600 disabled:opacity-70"
                        />
                        <p className="text-[10px] text-slate-400 mt-1">Age ≤ this categorized as Child</p>
                      </div>

                      <div>
                        <label className="block text-[11px] font-black uppercase text-slate-600 mb-1">
                          Child Ticket Price (₹)
                        </label>
                        <input
                          type="number"
                          min="0"
                          disabled={!isEditing}
                          value={formData.childTicketPrice ?? 0}
                          onChange={(e) => setFormData({ ...formData, childTicketPrice: Number(e.target.value) })}
                          className="w-full px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm font-bold text-slate-700 outline-none focus:border-purple-600 disabled:opacity-70"
                        />
                        <p className="text-[10px] text-slate-400 mt-1">Leave 0 to use standard ticket price for paid children</p>
                      </div>
                    </div>
                  )}
                </div>
              )}
              </div>

          </Card>


          {/* Location & Radius Settings Card */}
          <Card className="p-8 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-lg">
            <div className="flex justify-between items-center mb-8 border-b border-slate-50 pb-4">
              <h3 className="text-xl font-black text-slate-900">
                Location & Service Settings
              </h3>
              {!isEditing && (
                <Button
                  onClick={() => setIsEditing(true)}
                  className="bg-slate-900 text-white hover:bg-black rounded-lg px-6 py-2 text-[10px] font-black tracking-[2px]">
                  MANAGE
                </Button>
              )}
            </div>

            <div className="space-y-6">
              {/* Service Coverage & Zones Settings */}
              <div className="space-y-4 pt-2">
                <label className="text-xs font-black uppercase tracking-widest text-slate-600 ml-1">
                  Service Coverage Type
                </label>

                {isEditing ? (
                  <>
                    <div className="grid grid-cols-2 gap-3 mb-4">
                      {[
                        { id: "hyperlocal", label: "Hyperlocal (Near Shop)" },
                        { id: "pan_india", label: "Pan India" },
                        { id: "zone_wise", label: "Zone-wise" },
                        { id: "all", label: "All Coverage Options" },
                      ].map((option) => {
                        const isSelected = getCleanCoverage(formData.serviceCoverage).includes(option.id);

                        return (
                          <button
                            key={option.id}
                            type="button"
                            onClick={() => handleCoverageToggle(option.id)}
                            className={`flex items-center gap-3 p-3.5 rounded-xl border-2 transition-all text-left ${isSelected
                              ? "border-brand-500 bg-brand-50/50 text-brand-900 shadow-sm"
                              : "border-slate-100 bg-slate-50 hover:border-slate-200 text-slate-600"
                              }`}
                          >
                            <div
                              className={`w-4 h-4 rounded-md border flex items-center justify-center transition-colors ${isSelected
                                ? "bg-brand-600 border-brand-600 text-white"
                                : "border-slate-300 bg-white"
                                }`}
                            >
                              {isSelected && (
                                <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="4">
                                  <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                </svg>
                              )}
                            </div>
                            <span className="text-xs font-bold leading-tight">{option.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {/* Custom Zones Builder Section */}
                    {formData.serviceCoverage?.includes("zone_wise") && (
                      <div className="border border-slate-200 rounded-xl p-4 bg-white space-y-4 mb-4 shadow-sm animate-in fade-in duration-200">
                        <p className="text-xs font-black text-slate-700 uppercase tracking-wider">
                          Manage Dynamic Zones
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="text"
                            placeholder="Zone Name (e.g. East Delhi)"
                            value={newZoneName}
                            onChange={(e) => setNewZoneName(e.target.value)}
                            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all"
                          />
                          <input
                            type="text"
                            placeholder="City"
                            value={newZoneCity}
                            onChange={(e) => setNewZoneCity(e.target.value)}
                            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-700 outline-none focus:bg-white focus:border-slate-300 transition-all"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={handleAddZone}
                          className="w-full py-2 bg-slate-900 text-white hover:bg-black rounded-lg text-xs font-black uppercase tracking-wider transition-colors"
                        >
                          Add New Zone
                        </button>

                        {/* Render Added Zones */}
                        {formData.customZones?.length > 0 ? (
                          <div className="space-y-3 pt-2">
                            {formData.customZones.map((zone, zIdx) => (
                              <div key={zIdx} className="border border-slate-100 rounded-lg p-3 bg-slate-50/50 space-y-2 relative">
                                <button
                                  type="button"
                                  onClick={() => handleRemoveZone(zIdx)}
                                  className="absolute right-2 top-2 text-slate-400 hover:text-red-500 transition-colors"
                                >
                                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                                </button>
                                <div>
                                  <p className="text-xs font-bold text-slate-800">{zone.name}</p>
                                  <p className="text-[10px] font-medium text-slate-500">{zone.city}</p>
                                </div>

                                {/* Areas tag list */}
                                <div className="flex flex-wrap gap-1">
                                  {(zone.areas || []).map((area, aIdx) => (
                                    <span key={aIdx} className="inline-flex items-center gap-1 bg-white border border-slate-200 text-slate-700 px-2 py-0.5 rounded-full text-[10px] font-bold">
                                      {area}
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveAreaFromZone(zIdx, aIdx)}
                                        className="text-slate-400 hover:text-red-500"
                                      >
                                        &times;
                                      </button>
                                    </span>
                                  ))}
                                </div>

                                {/* Add Area/Pincode to Zone */}
                                <div className="flex gap-1.5 mt-2">
                                  <input
                                    type="text"
                                    placeholder="Add area or pincode..."
                                    value={editingZoneIndex === zIdx ? newAreaInput : ""}
                                    onChange={(e) => {
                                      setEditingZoneIndex(zIdx);
                                      setNewAreaInput(e.target.value);
                                    }}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        handleAddAreaToZone(zIdx);
                                      }
                                    }}
                                    className="flex-1 px-2.5 py-1 bg-white border border-slate-200 rounded-md text-[11px] font-bold text-slate-700 outline-none"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleAddAreaToZone(zIdx)}
                                    className="px-3 py-1 bg-slate-800 text-white rounded-md text-[10px] font-bold hover:bg-black transition-colors"
                                  >
                                    Add
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-400 text-center py-2 font-medium">
                            No custom zones added yet. Add one above.
                          </p>
                        )}
                      </div>
                    )}
                  </>
                ) : (
                  <div className="space-y-3 bg-slate-50 p-4 rounded-xl border border-slate-100">
                    <div className="flex flex-wrap gap-2">
                      {(formData.serviceCoverage || []).length > 0 ? (
                        (formData.serviceCoverage || []).map((cov) => (
                          <span key={cov} className="bg-slate-200/60 text-slate-800 text-[10px] font-black uppercase tracking-wider px-3 py-1 rounded-full border border-slate-300/40">
                            {cov === "hyperlocal" ? "Hyperlocal" : cov === "pan_india" ? "Pan India" : "Zone-wise"}
                          </span>
                        ))
                      ) : (
                        <span className="text-xs text-slate-500 font-bold">No coverage selected</span>
                      )}
                    </div>

                    {formData.serviceCoverage?.includes("zone_wise") && (
                      <div className="pt-2 border-t border-slate-200/40 space-y-2">
                        <p className="text-[11px] font-black text-slate-600 uppercase tracking-wider">Active Zones</p>
                        {formData.customZones?.length > 0 ? (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            {formData.customZones.map((zone, zIdx) => (
                              <div key={zIdx} className="bg-white border border-slate-200/60 rounded-lg p-2.5 text-xs">
                                <p className="font-bold text-slate-800">{zone.name} ({zone.city})</p>
                                <p className="text-[10px] text-slate-500 font-semibold mt-1">
                                  Areas: {(zone.areas || []).join(", ") || "None"}
                                </p>
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="text-[11px] text-slate-400 font-medium">No zones configured.</p>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="bg-slate-50 p-6 rounded-2xl border-2 border-slate-100/50 space-y-6">
                <div className="flex items-center justify-between gap-6">
                  <div className="flex items-center gap-4">
                    <div
                      className={`h-12 w-12 rounded-xl flex items-center justify-center transition-all ${formData.lat
                        ? "bg-brand-100 text-brand-600 shadow-[0_8px_20px_-6px_rgba(16,185,129,0.3)]"
                        : "bg-white text-slate-400 shadow-sm"
                        }`}>
                      <MapPin size={24} />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-black text-slate-900">
                        {formData.lat
                          ? "Store Location Pin"
                          : "Location Not Defined"}
                      </p>
                      <p className="text-xs text-slate-500 font-medium max-w-[400px] leading-relaxed">
                        {formData.address ||
                          "Click change to precisely mark your shop location on the map for delivery accuracy."}
                      </p>
                    </div>
                  </div>
                  {isEditing && (
                    <Button
                      type="button"
                      onClick={() => setIsMapOpen(true)}
                      className="bg-white text-slate-900 border-2 border-slate-200 hover:border-slate-900 rounded-lg px-8 py-3 text-[10px] font-black tracking-[2px] shadow-sm hover:shadow-md transition-all whitespace-nowrap">
                      CHANGE PIN
                    </Button>
                  )}
                </div>

                {formData.lat && (
                  <div className="pt-6 border-t border-slate-200/60 flex flex-wrap gap-8">
                    <div className="space-y-2">
                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">
                        Service Radius
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="text-lg font-black text-slate-900">
                          {formData.radius}
                        </span>
                        <span className="text-xs font-bold text-slate-500 bg-slate-200/50 px-2 py-0.5 rounded-md">
                          KM
                        </span>
                      </div>
                    </div>
                    <div className="space-y-2">
                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">
                        Latitude
                      </span>
                      <span className="text-sm font-bold text-slate-700 tabular-nums">
                        {formData.lat.toFixed(6)}
                      </span>
                    </div>
                    <div className="space-y-2">
                      <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">
                        Longitude
                      </span>
                      <span className="text-sm font-bold text-slate-700 tabular-nums">
                        {formData.lng.toFixed(6)}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex items-start gap-3 p-4 bg-amber-50 rounded-xl border border-amber-100">
                <Shield size={16} className="text-amber-600 mt-0.5" />
                <p className="text-xs text-amber-700 font-medium leading-relaxed">
                  Your shop location and service radius determine which
                  customers can view your products. Ensure the marker is placed
                  exactly at your physical storefront for accurate delivery
                  assignments.
                </p>
              </div>
            </div>
          </Card>

          {/* Promotional Banners Card */}
          <Card className="p-8 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-lg">
            <div className="flex justify-between items-center mb-8 border-b border-slate-50 pb-4">
              <h3 className="text-xl font-black text-slate-900">
                Promotional Banners
              </h3>
              {!isEditing && (
                <Button
                  onClick={() => setIsEditing(true)}
                  className="bg-slate-900 text-white hover:bg-black rounded-lg px-6 py-2 text-[10px] font-black tracking-[2px]">
                  MANAGE
                </Button>
              )}
            </div>
            <div className="space-y-4">
              <p className="text-[11px] font-black text-slate-400 uppercase tracking-widest">
                Upload up to 5 banners to display on your storefront
              </p>

              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-4">
                {/* Kept Banners */}
                {keptBanners.map((url, idx) => (
                  <div key={`kept-${idx}`} className="relative group aspect-video rounded-xl overflow-hidden bg-slate-100 border border-slate-200">
                    <img src={url} alt="Banner" className="w-full h-full object-cover" />
                    {isEditing && (
                      <button
                        type="button"
                        onClick={() => removeKeptBanner(idx)}
                        className="absolute top-2 right-2 p-1.5 bg-red-500 text-white rounded-md opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                ))}

                {/* Uploaded Banners */}
                {uploadedBanners.map((file, idx) => (
                  <div key={`new-${idx}`} className="relative group aspect-video rounded-xl overflow-hidden bg-slate-100 border border-slate-200">
                    <img src={URL.createObjectURL(file)} alt="Banner" className="w-full h-full object-cover" />
                    {isEditing && (
                      <button
                        type="button"
                        onClick={() => removeUploadedBanner(idx)}
                        className="absolute top-2 right-2 p-1.5 bg-red-500 text-white rounded-md opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                ))}

                {/* Upload Button */}
                {isEditing && (keptBanners.length + uploadedBanners.length) < 5 && (
                  <label className="aspect-video rounded-xl border-2 border-dashed border-slate-300 hover:border-brand-500 bg-slate-50 flex flex-col items-center justify-center cursor-pointer transition-colors">
                    <input
                      type="file"
                      multiple
                      accept="image/*"
                      className="hidden"
                      onChange={handleBannerChange}
                    />
                    <span className="text-2xl text-slate-400">+</span>
                    <span className="text-[10px] font-bold text-slate-500 mt-1">Add Banner</span>
                  </label>
                )}
              </div>
            </div>
          </Card>
        </div>

        {/* Sidebar Card */}
        <div className="space-y-8">
          <Card className="p-8 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-[40px] bg-gradient-to-br from-slate-900 via-slate-900/95 to-slate-800 text-white">
            <h4 className="text-[10px] font-black uppercase tracking-[4px] text-white/40 mb-6">
              Security & Trust
            </h4>
            <div className="space-y-6">
              <div className="flex items-center gap-4">
                <div className="h-10 w-10 rounded-xl bg-white/10 flex items-center justify-center">
                  <Shield size={20} className="text-white" />
                </div>
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-white/60">
                    Verification
                  </p>
                  <p className="text-sm font-bold">
                    {profile?.isVerified
                      ? "Verified Merchant"
                      : "Verification Pending"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-4">
                <div className="h-10 w-10 rounded-xl bg-white/10 flex items-center justify-center">
                  <Rocket size={20} className="text-white" />
                </div>
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-white/60">
                    Partner Tier
                  </p>
                  <p className="text-sm font-bold">Standard Growth</p>
                </div>
              </div>
              <div className="flex items-center gap-4">
                <div className="h-10 w-10 rounded-xl bg-white/10 flex items-center justify-center">
                  <Globe size={20} className="text-white" />
                </div>
                <div>
                  <p className="text-xs font-black uppercase tracking-widest text-white/60">
                    Region
                  </p>
                  <p className="text-sm font-bold">Pan India Reach</p>
                </div>
              </div>
            </div>
          </Card>

          {/* Admin Note Card - only if remark exists */}
          {profile?.adminRemark && (
            <Card className="p-6 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-[28px] bg-amber-50 border border-amber-100 mb-4">
              <div className="flex items-center gap-2 mb-3">
                <div className="h-8 w-8 rounded-xl bg-amber-100 flex items-center justify-center text-amber-700 text-base">
                  📋
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[3px] text-amber-700">Platform Note</p>
                  <p className="text-[10px] text-amber-600 font-medium">From Admin Team</p>
                </div>
              </div>
              <p className="text-xs font-medium text-amber-900 leading-relaxed whitespace-pre-wrap">
                {profile.adminRemark}
              </p>
            </Card>
          )}

          {/* Admin Terms Card - only if terms exist */}
          {profile?.adminTerms && (
            <Card className="p-6 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-[28px] bg-indigo-50 border border-indigo-200 mb-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <div className="h-8 w-8 rounded-xl bg-indigo-100 flex items-center justify-center text-indigo-700 text-base">
                    📝
                  </div>
                  <div>
                    <p className="text-[10px] font-black uppercase tracking-[3px] text-indigo-700">Platform Terms & Conditions</p>
                    <p className="text-[10px] text-indigo-600 font-medium">Admin Policy Agreement</p>
                  </div>
                </div>
                {profile?.termsAccepted && profile?.termsAcceptedVersionText === profile?.adminTerms ? (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black bg-emerald-100 text-emerald-800 border border-emerald-300">
                    <CheckCircle className="h-3.5 w-3.5 text-emerald-600" />
                    Accepted {profile?.termsAcceptedAt ? `on ${new Date(profile.termsAcceptedAt).toLocaleDateString()}` : ''}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[10px] font-black bg-amber-100 text-amber-800 border border-amber-300 animate-pulse">
                    ⚠️ Acceptance Pending
                  </span>
                )}
              </div>
              <div className="p-4 bg-white/80 rounded-2xl border border-indigo-100 mb-3 max-h-48 overflow-y-auto">
                <p className="text-xs font-medium text-indigo-950 leading-relaxed whitespace-pre-wrap">
                  {profile.adminTerms}
                </p>
              </div>

              {(!profile?.termsAccepted || profile?.termsAcceptedVersionText !== profile?.adminTerms) && (
                <div className="mt-3 pt-3 border-t border-indigo-200/60 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={termsAgreed}
                      onChange={(e) => setTermsAgreed(e.target.checked)}
                      className="h-4 w-4 rounded border-indigo-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span className="text-xs font-bold text-indigo-900">
                      I have read and agree to these Terms & Conditions
                    </span>
                  </label>
                  <Button
                    type="button"
                    disabled={!termsAgreed || isSaving}
                    onClick={async () => {
                      try {
                        await sellerApi.acceptTerms();
                        toast.success("Terms & Conditions accepted successfully!");
                        fetchProfile();
                      } catch (err) {
                        toast.error(err.response?.data?.message || "Failed to accept terms");
                      }
                    }}
                    className="w-full sm:w-auto px-5 py-2 rounded-xl text-xs font-black bg-indigo-600 hover:bg-indigo-700 text-white disabled:opacity-50 transition-all shadow-sm"
                  >
                    Accept & Confirm
                  </Button>
                </div>
              )}
            </Card>
          )}

          {/* Advance Payment Card */}
          {Boolean(profile?.advanceBookingEnabled) && profile?.advancePaymentPercentage > 0 && (
            <Card className="p-6 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-[28px] bg-emerald-50 border border-emerald-100 mb-4">
              <div className="flex items-center gap-2 mb-3">
                <div className="h-8 w-8 rounded-xl bg-emerald-100 flex items-center justify-center text-emerald-700 text-base">
                  💰
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[3px] text-emerald-700">Advance Payment</p>
                  <p className="text-[10px] text-emerald-600 font-medium">Order Requirement</p>
                </div>
              </div>
              <p className="text-xs font-medium text-emerald-900 leading-relaxed whitespace-pre-wrap">
                You are required to collect a {profile.advancePaymentPercentage}% advance payment on your orders.
              </p>
            </Card>
          )}

          {/* Date & Time Slot Settings — seller-wise, only show what admin enabled */}
          {profile && (profile.showStandardDateTime || profile.showStandardDateTimeSlot || profile.showAdvancedDateTime || profile.showAdvancedDateTimeSlot || profile.showMultipleDateTime) && (
            <Card className="p-6 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-[28px] bg-white border border-gray-100">
              <div className="flex items-center gap-2 mb-4">
                <div className="h-8 w-8 rounded-xl bg-violet-100 flex items-center justify-center text-violet-700 text-base">
                  📅
                </div>
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[3px] text-violet-700">Date &amp; Time Settings</p>
                  <p className="text-[10px] text-violet-500 font-medium">Enabled by admin for your account</p>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2">
                {[
                  { key: 'showStandardDateTime', label: 'Standard Date & Time', desc: 'Single date and time selection', icon: '🗓️' },
                  { key: 'showStandardDateTimeSlot', label: 'Standard Date & Time Slot', desc: 'Single date with time slot selection', icon: '⏰' },
                  { key: 'showAdvancedDateTime', label: 'Advanced Date Range & Time', desc: 'Date range and time selection', icon: '📆' },
                  { key: 'showAdvancedDateTimeSlot', label: 'Advanced Date Range & Time Slot', desc: 'Date range with multiple time slots', icon: '🕐' },
                  { key: 'showMultipleDateTime', label: 'Multiple Date & Time & Remarks', desc: 'Multiple date, time and remarks', icon: '📝' },
                ].filter(item => !!profile[item.key]).map(item => (
                  <div key={item.key} className="flex items-center gap-3 p-3 bg-violet-50 rounded-xl border border-violet-100">
                    <span className="text-lg">{item.icon}</span>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-bold text-violet-900 leading-tight">{item.label}</p>
                      <p className="text-[10px] text-violet-500 font-medium">{item.desc}</p>
                    </div>
                    <span className="text-[9px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-green-100 text-green-700">Active</span>
                  </div>
                ))}
              </div>
              {/* Seller Configured Time Slots */}
              {(profile?.showStandardDateTimeSlot || profile?.showAdvancedDateTimeSlot) && (
                <div className="mt-4 pt-4 border-t border-violet-100 space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <p className="text-xs font-black text-violet-950 uppercase tracking-wider">Your Time Slots</p>
                      <p className="text-[10px] text-violet-600 font-medium">Slots available for customers to book</p>
                    </div>
                    <span className="text-[10px] font-bold text-violet-700 bg-violet-100 px-2 py-0.5 rounded-full">
                      {(formData.customTimeSlots || []).length} slots
                    </span>
                  </div>

                  {/* List of Slots */}
                  <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto p-1">
                    {(formData.customTimeSlots && formData.customTimeSlots.length > 0) ? (
                      formData.customTimeSlots.map((slot, sIdx) => (
                        <div key={sIdx} className="flex items-center gap-1.5 bg-white border border-violet-200 text-violet-900 px-2.5 py-1 rounded-lg text-xs font-bold shadow-sm">
                          <span>🕐 {slot}</span>
                          {isEditing && (
                            <button
                              type="button"
                              onClick={() => {
                                setFormData(prev => ({
                                  ...prev,
                                  customTimeSlots: prev.customTimeSlots.filter((_, idx) => idx !== sIdx)
                                }));
                              }}
                              className="text-red-500 hover:text-red-700 hover:bg-red-50 rounded p-0.5 text-xs font-black ml-1 transition-colors"
                            >
                              ✕
                            </button>
                          )}
                        </div>
                      ))
                    ) : (
                      <p className="text-xs text-slate-400 italic">No custom slots added yet (using default store hours).</p>
                    )}
                  </div>

                  {/* Add Slot Controls when Editing */}
                  {isEditing && (
                    <div className="bg-white p-3 rounded-xl border border-violet-200 space-y-2 mt-2">
                      <p className="text-[10px] font-black uppercase tracking-wider text-violet-800">+ Add Time Slot</p>
                      <div className="flex items-center gap-2">
                        <div className="flex-1 flex flex-col gap-0.5">
                          <span className="text-[9px] text-slate-500 font-bold uppercase">From</span>
                          <input
                            type="time"
                            value={newSlotFrom}
                            onChange={(e) => setNewSlotFrom(e.target.value)}
                            className="w-full text-xs font-bold p-1.5 border border-slate-200 rounded-lg outline-none focus:border-violet-400"
                          />
                        </div>
                        <span className="text-slate-400 font-bold mt-3">-</span>
                        <div className="flex-1 flex flex-col gap-0.5">
                          <span className="text-[9px] text-slate-500 font-bold uppercase">To</span>
                          <input
                            type="time"
                            value={newSlotTo}
                            onChange={(e) => setNewSlotTo(e.target.value)}
                            className="w-full text-xs font-bold p-1.5 border border-slate-200 rounded-lg outline-none focus:border-violet-400"
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (!newSlotFrom || !newSlotTo) return;
                          const formatTime = (t24) => {
                            let [h, m] = t24.split(':');
                            h = parseInt(h, 10);
                            const ampm = h >= 12 ? 'PM' : 'AM';
                            h = h % 12;
                            h = h ? h : 12;
                            return `${h.toString().padStart(2, '0')}:${m} ${ampm}`;
                          };
                          const slotStr = `${formatTime(newSlotFrom)} - ${formatTime(newSlotTo)}`;
                          if ((formData.customTimeSlots || []).includes(slotStr)) {
                            toast.error("This slot already exists");
                            return;
                          }
                          setFormData(prev => ({
                            ...prev,
                            customTimeSlots: [...(prev.customTimeSlots || []), slotStr]
                          }));
                        }}
                        className="w-full mt-2 py-1.5 bg-violet-600 hover:bg-violet-700 text-white rounded-lg text-xs font-bold shadow-sm transition-all flex items-center justify-center gap-1"
                      >
                        + Add Slot
                      </button>
                    </div>
                  )}
                </div>
              )}
            </Card>
          )}

          {/* Privacy Policy Link Card */}
          <Card
            onClick={() => navigate('/seller/privacy-policy')}
            className="p-6 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-[28px] bg-white border border-gray-100 hover:border-brand-300 hover:shadow-lg transition-all cursor-pointer group flex items-center justify-between"
          >
            <div className="flex items-center gap-4">
              <div className="h-12 w-12 rounded-xl bg-gray-50 group-hover:bg-brand-50 flex items-center justify-center text-gray-400 group-hover:text-brand-500 transition-colors">
                <Shield size={24} />
              </div>
              <div>
                <h4 className="text-sm font-black text-slate-900 group-hover:text-brand-600 transition-colors">Privacy Policy</h4>
                <p className="text-xs text-slate-500 font-medium">Read our terms and data policy</p>
              </div>
            </div>
            <div className="w-8 h-8 rounded-full bg-gray-50 group-hover:bg-brand-50 flex items-center justify-center text-gray-400 group-hover:text-brand-500 transition-colors">
              <ChevronRight size={18} />
            </div>
          </Card>

          {/* ── Admin Information Section ── */}
          {profile && (profile.adminTerms || profile.adminRemark || profile.rejectionReason || profile.applicationStatus === 'bounced_back' || (profile.documents && Object.keys(profile.documents).length > 0)) && (
            <Card className="p-6 border-none shadow-[0_20px_50px_rgba(0,0,0,0.05)] rounded-[28px] bg-white border border-gray-100 space-y-5">
              <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
                <div className="h-10 w-10 rounded-xl bg-amber-50 flex items-center justify-center text-amber-500">
                  <FileText size={20} />
                </div>
                <div>
                  <h4 className="text-sm font-black text-slate-900">Admin Information</h4>
                  <p className="text-xs text-slate-500 font-medium">Platform communication & document status</p>
                </div>
              </div>

              {/* Bounce Back Reason */}
              {profile.applicationStatus === 'bounced_back' && (
                <div className="bg-amber-50 rounded-2xl p-4 border border-amber-100">
                  <div className="flex items-center gap-2 mb-2">
                    <AlertTriangle size={14} className="text-amber-600" />
                    <span className="text-[10px] font-black uppercase tracking-widest text-amber-700">Application Bounced Back</span>
                  </div>
                  {profile.rejectionReason && (
                    <div className="mb-3">
                      <p className="text-[10px] font-bold text-amber-600 uppercase mb-1">Reason</p>
                      <p className="text-xs font-semibold text-amber-900 leading-relaxed">{profile.rejectionReason}</p>
                    </div>
                  )}
                  {profile.adminRemark && (
                    <div>
                      <p className="text-[10px] font-bold text-amber-600 uppercase mb-1">Admin Remarks</p>
                      <p className="text-xs font-semibold text-amber-900 leading-relaxed whitespace-pre-wrap">{profile.adminRemark}</p>
                    </div>
                  )}
                </div>
              )}

              {/* Admin Terms & Conditions */}
              {profile.adminTerms && (
                <div className="bg-slate-50 rounded-2xl p-4 border border-slate-100">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <FileText size={14} className="text-slate-500" />
                      <span className="text-[10px] font-black uppercase tracking-widest text-slate-700">Terms &amp; Conditions</span>
                    </div>
                    {profile.termsAccepted && profile.termsAcceptedVersionText === profile.adminTerms ? (
                      <span className="flex items-center gap-1 text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-1 rounded-full border border-emerald-200">
                        <CheckCircle size={10} /> Accepted
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-[10px] font-bold text-amber-700 bg-amber-100 px-2 py-1 rounded-full border border-amber-200">
                        <Clock size={10} /> Action Needed
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-700 font-medium leading-relaxed whitespace-pre-wrap mb-4">{profile.adminTerms}</p>
                  {!(profile.termsAccepted && profile.termsAcceptedVersionText === profile.adminTerms) && (
                    <button
                      onClick={async () => {
                        setIsAcceptingTerms(true);
                        try {
                          await sellerApi.acceptTerms();
                          setProfile(prev => ({
                            ...prev,
                            termsAccepted: true,
                            termsAcceptedVersionText: prev.adminTerms,
                          }));
                          toast.success('Terms & Conditions accepted!');
                        } catch (err) {
                          toast.error('Failed to accept terms');
                        } finally {
                          setIsAcceptingTerms(false);
                        }
                      }}
                      disabled={isAcceptingTerms}
                      className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 transition-all disabled:opacity-50 flex items-center justify-center gap-2"
                    >
                      {isAcceptingTerms ? (
                        <><RefreshCw size={12} className="animate-spin" /> Accepting...</>
                      ) : (
                        <><CheckCircle size={12} /> I Accept These Terms</>
                      )}
                    </button>
                  )}
                </div>
              )}

              {/* Document Reupload Section */}
              {docsRequiringReupload.length > 0 && (
                <div className="bg-rose-50/50 rounded-2xl p-5 border border-rose-100">
                  <div className="flex items-center gap-2 mb-4">
                    <AlertTriangle size={16} className="text-rose-500" />
                    <h5 className="text-xs font-black uppercase tracking-widest text-rose-700">Documents Require Re-upload</h5>
                  </div>
                  <div className="space-y-4">
                    {docsRequiringReupload.map((doc) => (
                      <div key={doc.key} className="bg-white p-4 rounded-xl border border-rose-100/50 shadow-sm">
                        <p className="text-sm font-bold text-slate-800 mb-3">{doc.label}</p>

                        <div className="flex flex-col sm:flex-row gap-3">
                          {/* Camera Option */}
                          <div className="flex-1 relative">
                            <input
                              type="file"
                              accept="image/*"
                              capture="environment"
                              onChange={(e) => handleFileChange(doc.key, e.target.files[0])}
                              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                              title="Take Photo"
                            />
                            <div className="flex items-center justify-center gap-2 w-full py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-100 transition-colors pointer-events-none">
                              <Camera size={14} /> Open Camera
                            </div>
                          </div>

                          {/* File Gallery Option */}
                          <div className="flex-1 relative">
                            <input
                              type="file"
                              accept="image/*,.pdf"
                              onChange={(e) => handleFileChange(doc.key, e.target.files[0])}
                              className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                              title="Choose File"
                            />
                            <div className="flex items-center justify-center gap-2 w-full py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-slate-600 text-xs font-bold hover:bg-slate-100 transition-colors pointer-events-none">
                              <Upload size={14} /> Choose File
                            </div>
                          </div>
                        </div>

                        {resubmitDocs[doc.key] && (
                          <div className="mt-3 text-[11px] font-semibold text-emerald-600 flex items-center gap-1 bg-emerald-50 p-2 rounded-lg border border-emerald-100">
                            <CheckCircle size={12} /> Selected: {resubmitDocs[doc.key].name}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="mt-5 flex justify-end">
                    <button
                      type="button"
                      disabled={isUploadingDocs || Object.keys(resubmitDocs).length === 0}
                      onClick={handleReuploadSubmit}
                      className="px-6 py-2.5 rounded-xl text-sm font-black bg-rose-500 hover:bg-rose-600 text-white disabled:opacity-50 transition-all shadow-md flex items-center gap-2"
                    >
                      {isUploadingDocs ? (
                        <><RefreshCw size={14} className="animate-spin" /> Uploading...</>
                      ) : (
                        "Submit Documents"
                      )}
                    </button>
                  </div>
                </div>
              )}

              {/* GST: sales crossed ₹10 lakh in 12 months and no certificate yet */}
              {profile.gstCertificateRequired && (
                <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3">
                  <p className="text-xs font-black text-amber-900">⚠ GST Certificate Required</p>
                  <p className="text-[11px] font-semibold text-amber-800 mt-1">
                    Your transactions in the last 12 months are ₹{Number(profile.gstTurnover12Months || 0).toLocaleString('en-IN')} (above ₹{Number(profile.gstLimit || 1000000).toLocaleString('en-IN')}). Please upload your GST Certificate.
                  </p>
                  <label className="mt-2 inline-flex cursor-pointer items-center rounded-lg bg-amber-600 px-3 py-1.5 text-[11px] font-black text-white hover:bg-amber-700">
                    Upload GST Certificate
                    <input
                      type="file"
                      className="hidden"
                      accept="image/*,.pdf"
                      onChange={async (e) => {
                        if (e.target.files && e.target.files[0]) {
                          await uploadReuploadDocument(e.target.files[0], 'gstCertificate');
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              )}

              {/* Document Statuses */}
              {profile.documents && Object.keys(profile.documents).length > 0 && (
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-3">Document Status</p>
                  <div className="space-y-2">
                    {Object.entries(profile.documents).map(([key, url]) => {
                      const status = profile.documentStatuses?.[key] || 'pending';
                      const statusConfig = {
                        approved: { label: 'Approved', bg: 'bg-emerald-50', border: 'border-emerald-100', text: 'text-emerald-700', badge: 'bg-emerald-100 text-emerald-700', icon: '✓' },
                        reuploaded: { label: 'Reuploaded', bg: 'bg-blue-50', border: 'border-blue-100', text: 'text-blue-700', badge: 'bg-blue-100 text-blue-700', icon: '↑' },
                        pending: { label: 'Pending', bg: 'bg-slate-50', border: 'border-slate-100', text: 'text-slate-600', badge: 'bg-slate-100 text-slate-600', icon: '…' },
                        rejected: { label: 'Rejected', bg: 'bg-red-50', border: 'border-red-100', text: 'text-red-700', badge: 'bg-red-100 text-red-700', icon: '✗' },
                        pending_reupload: { label: 'Action Required', bg: 'bg-rose-50', border: 'border-rose-100', text: 'text-rose-700', badge: 'bg-rose-100 text-rose-700', icon: '⚠' },
                      };
                      const cfg = statusConfig[status] || statusConfig.pending;
                      const formattedLabel = key.replace(/([A-Z])/g, ' $1').replace(/^./, str => str.toUpperCase());

                      return (
                        <div key={key} className={`flex items-center justify-between px-3 py-2.5 rounded-xl border ${cfg.bg} ${cfg.border}`}>
                          <div className="flex flex-col">
                            <span className={`text-xs font-bold ${cfg.text}`}>{formattedLabel}</span>
                            {profile.documentExpiries?.[key] && (
                              <span className={`text-[9px] font-semibold mt-0.5 ${new Date(profile.documentExpiries[key]) < new Date() ? 'text-rose-500' : 'text-slate-400'
                                }`}>
                                Expires: {new Date(profile.documentExpiries[key]).toLocaleDateString('en-IN')}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-3">
                            {url && (
                              <button
                                type="button"
                                onClick={() => window.open(getNormalizedDocUrl(url), "_blank", "noopener,noreferrer")}
                                className="text-[10px] font-bold text-slate-700 underline"
                              >
                                View
                              </button>
                            )}
                            {(status === 'pending_reupload' || status === 'rejected') && (
                              <label className="cursor-pointer text-[10px] font-bold text-blue-600 underline" onClick={(e) => { e.preventDefault(); setActiveDocAction(key); }}>
                                Reupload
                                <input
                                  type="file"
                                  className="hidden"
                                  accept="image/*,.pdf"
                                  ref={(el) => fileInputRefs.current[key] = el}
                                  onChange={async (e) => {
                                    if (e.target.files && e.target.files[0]) {
                                      await uploadReuploadDocument(e.target.files[0], key);
                                    }
                                  }}
                                />
                              </label>
                            )}
                            <span className={`text-[10px] font-black uppercase px-2 py-0.5 rounded-full ${cfg.badge}`}>
                              {cfg.icon} {cfg.label}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </Card>
          )}
        </div>
      </div>
      {isMapOpen && (
        <MapPicker
          isOpen={isMapOpen}
          onClose={() => setIsMapOpen(false)}
          onConfirm={handleLocationSelect}
          initialLocation={
            formData.lat ? { lat: formData.lat, lng: formData.lng } : null
          }
          initialRadius={formData.radius}
        />
      )}

      {/* Document Upload Modal (Camera/File) */}
      {activeDocAction && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 backdrop-blur-sm sm:items-center p-4"
          onClick={() => setActiveDocAction(null)}
        >
          <motion.div
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm overflow-hidden rounded-t-2xl sm:rounded-2xl bg-white shadow-2xl"
          >
            <div className="p-4 border-b text-center border-slate-100">
              <h3 className="font-bold text-slate-800">Select Upload Option</h3>
            </div>
            <div className="p-2 space-y-2">
              <button
                type="button"
                onClick={() => handleCameraCapture(activeDocAction)}
                className="w-full p-4 flex items-center justify-center gap-3 text-brand-600 bg-brand-50 hover:bg-brand-100 rounded-xl font-bold transition-colors"
              >
                <Camera className="w-5 h-5" />
                Take Photo
              </button>
              <button
                type="button"
                onClick={() => {
                  fileInputRefs.current[activeDocAction]?.click();
                  setActiveDocAction(null);
                }}
                className="w-full p-4 flex items-center justify-center gap-3 text-slate-700 bg-slate-50 hover:bg-slate-100 rounded-xl font-bold transition-colors"
              >
                <Upload className="w-5 h-5" />
                Upload from Gallery
              </button>
              <button
                type="button"
                onClick={() => setActiveDocAction(null)}
                className="w-full p-4 mt-2 flex items-center justify-center gap-3 text-red-500 hover:bg-red-50 rounded-xl font-bold transition-colors"
              >
                Cancel
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </div>
  );
};

export default SellerProfile;
