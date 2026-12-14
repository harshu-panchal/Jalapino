import React, { useState } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import { CheckCircle2, Clock3, ShieldAlert, Store, CheckCircle, Camera, Upload } from "lucide-react";
import { useAuth } from "@core/context/AuthContext";
import { useSettings } from "@core/context/SettingsContext";
import { sellerApi } from "../services/sellerApi";
import { toast } from "sonner";

const ApplicationPending = () => {
  const location = useLocation();
  const { isAuthenticated, role, user, isLoading } = useAuth();
  const { settings } = useSettings();

  const appName = settings?.appName || "App";
  const logoUrl = '/logo2.png';

  const applicationStatus =
    location.state?.applicationStatus ||
    user?.applicationStatus ||
    (user?.isVerified ? "approved" : "pending");
  const rejectionReason = location.state?.rejectionReason || user?.rejectionReason || "";
  const adminRemark = location.state?.adminRemark || user?.adminRemark || "";
  const adminTerms = location.state?.adminTerms || user?.adminTerms || "";

  const [hasAcceptedTerms, setHasAcceptedTerms] = useState(
    Boolean(user?.termsAccepted && user?.termsAcceptedVersionText === adminTerms)
  );
  const [termsAgreedCheckbox, setTermsAgreedCheckbox] = useState(false);
  const [isSubmittingTerms, setIsSubmittingTerms] = useState(false);

  const [resubmitDocs, setResubmitDocs] = useState({});
  const [isUploadingDocs, setIsUploadingDocs] = useState(false);

  const REQUIRED_DOCUMENT_CONFIG = {
    tradeLicense: "Trade License",
    gstCertificate: "GST Certificate",
    idProof: "ID Proof",
    aadharCardFront: "Aadhar Card (Front)",
    aadharCardBack: "Aadhar Card (Back)",
    panCard: "PAN Card",
    businessRegistration: "Business Registration",
    fssaiLicense: "FSSAI License",
    other: "Other Documents"
  };

  const docsRequiringReupload = Object.entries(user?.documentStatuses || {})
    .filter(([key, status]) => status === "pending_reupload")
    .map(([key]) => ({
      key,
      label: REQUIRED_DOCUMENT_CONFIG[key] || key
    }));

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
      // Reset state or trigger reload
      setTimeout(() => {
        window.location.reload();
      }, 1500);
    } catch (err) {
      toast.error(err.response?.data?.message || "Failed to reupload documents");
    } finally {
      setIsUploadingDocs(false);
    }
  };

  if (isLoading) {
    return (
      <div className="flex h-screen w-full items-center justify-center bg-slate-950">
        <div className="h-12 w-12 animate-spin rounded-full border-4 border-amber-400 border-t-transparent"></div>
      </div>
    );
  }

  if (isAuthenticated && role === "seller") {
    const isApproved =
      user?.isVerified === true &&
      user?.isActive === true &&
      applicationStatus === "approved";

    if (isApproved) {
      return <Navigate to="/seller" replace />;
    }
  }

  const isRejected = applicationStatus === "rejected";
  const isBouncedBack = applicationStatus === "bounced_back";
  const isNeedsAction = isRejected || isBouncedBack;

  return (
    <div className="min-h-screen bg-slate-950 relative overflow-hidden font-sans">
      <div className="absolute inset-0">
        <div className="absolute top-[-20%] right-[-10%] h-[420px] w-[420px] rounded-full bg-amber-400/10 blur-3xl" />
        <div className="absolute bottom-[-20%] left-[-10%] h-[420px] w-[420px] rounded-full bg-brand-400/10 blur-3xl" />
      </div>

      <div className="relative mx-auto flex min-h-screen w-full max-w-4xl items-center justify-center px-4 py-10">
        <motion.div
          initial={{ opacity: 0, y: 20, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.4 }}
          className="w-full rounded-3xl border border-white/10 bg-white/[0.04] p-6 md:p-10 shadow-2xl backdrop-blur-xl"
        >
          <div className="mb-8 flex items-center justify-between gap-4">
            <div className="inline-flex items-center gap-3 rounded-xl border border-white/15 bg-white/5 px-4 py-2">
              {logoUrl ? (
                <img src={logoUrl} alt={`${appName} logo`} className="h-8 w-8 object-contain" />
              ) : (
                <Store className="h-5 w-5 text-white/80" />
              )}
              <span className="text-sm font-bold text-white/90">{appName} Seller</span>
            </div>
            <div
              className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-black uppercase tracking-widest ${
                isRejected
                  ? "bg-rose-500/20 text-rose-200"
                  : isBouncedBack
                  ? "bg-amber-500/20 text-amber-200"
                  : "bg-amber-400/20 text-amber-100"
              }`}
            >
              {isNeedsAction ? <ShieldAlert className="h-4 w-4" /> : <Clock3 className="h-4 w-4" />}
              {isRejected ? "Application Rejected" : isBouncedBack ? "Application Bounced Back" : "Application Pending"}
            </div>
          </div>

          <h1 className="text-3xl md:text-4xl font-black text-white leading-tight">
            {isBouncedBack
              ? "Your seller application requires revision."
              : isRejected
              ? "Your seller application was rejected."
              : "Your seller application is under review."}
          </h1>
          <p className="mt-4 text-base md:text-lg text-slate-200/90 font-medium max-w-2xl">
            {isBouncedBack
              ? "Admin has reviewed your application and sent it back for revision. Please review the admin remarks below to see what is pending or needs completion before approval."
              : isRejected
              ? "You cannot access the seller dashboard. Please check the rejection reason below and contact support."
              : "Dashboard access unlocks automatically once admin approves your account."}
          </p>

          {rejectionReason ? (
            <div className="mt-6 rounded-2xl border border-rose-300/25 bg-rose-400/10 px-4 py-3 text-sm text-rose-100">
              <span className="font-black uppercase tracking-widest text-[11px]">Reason</span>
              <p className="mt-1 font-medium">{rejectionReason}</p>
            </div>
          ) : null}

          {/* Admin Remark / Platform Note */}
          {adminRemark ? (
            <div className="mt-4 rounded-2xl border border-amber-400/25 bg-amber-400/10 px-4 py-3 text-sm text-amber-100">
              <span className="font-black uppercase tracking-widest text-[11px] text-amber-300">
                📋 Admin Remarks (Action Needed)
              </span>
              <p className="mt-1 font-medium whitespace-pre-wrap">{adminRemark}</p>
            </div>
          ) : null}

          {/* Admin Terms and Conditions */}
          {adminTerms ? (
            <div className="mt-4 rounded-2xl border border-indigo-400/30 bg-indigo-500/10 p-5 text-sm text-indigo-100 shadow-lg">
              <div className="flex items-center justify-between gap-3 mb-2">
                <span className="font-black uppercase tracking-widest text-[11px] text-indigo-300 flex items-center gap-2">
                  📝 Terms & Conditions (Platform Policy)
                </span>
                {hasAcceptedTerms ? (
                  <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[10px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                    <CheckCircle className="h-3.5 w-3.5" />
                    Terms Accepted
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full text-[10px] font-black bg-amber-500/20 text-amber-300 border border-amber-400/30 animate-pulse">
                    ⚠️ Acceptance Pending
                  </span>
                )}
              </div>
              <p className="mt-1 font-medium whitespace-pre-wrap text-indigo-100/90 leading-relaxed bg-black/20 p-3.5 rounded-xl border border-white/5 max-h-40 overflow-y-auto">
                {adminTerms}
              </p>

              {!hasAcceptedTerms && (
                <div className="mt-4 pt-3 border-t border-indigo-400/20 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <label className="flex items-center gap-2.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={termsAgreedCheckbox}
                      onChange={(e) => setTermsAgreedCheckbox(e.target.checked)}
                      className="h-4 w-4 rounded border-indigo-400/50 bg-black/40 text-indigo-500 focus:ring-indigo-400"
                    />
                    <span className="text-xs font-bold text-indigo-200">
                      I have read and agree to these Terms & Conditions
                    </span>
                  </label>
                  <button
                    type="button"
                    disabled={!termsAgreedCheckbox || isSubmittingTerms}
                    onClick={async () => {
                      setIsSubmittingTerms(true);
                      try {
                        await sellerApi.acceptTerms();
                        setHasAcceptedTerms(true);
                        toast.success("Terms & Conditions accepted successfully!");
                      } catch (err) {
                        toast.error(err.response?.data?.message || "Failed to accept terms");
                      } finally {
                        setIsSubmittingTerms(false);
                      }
                    }}
                    className="w-full sm:w-auto px-5 py-2.5 rounded-xl text-xs font-black bg-indigo-500 hover:bg-indigo-600 text-white disabled:opacity-40 transition-all shadow-md"
                  >
                    Accept & Confirm
                  </button>
                </div>
              )}
            </div>
          ) : null}

          {/* Document Reupload Section */}
          {docsRequiringReupload.length > 0 && (
            <div className="mt-6 rounded-2xl border border-rose-400/30 bg-rose-500/10 p-5 text-sm shadow-lg">
              <div className="flex items-center gap-3 mb-4">
                <ShieldAlert className="h-5 w-5 text-rose-400" />
                <span className="font-black uppercase tracking-widest text-[13px] text-rose-300">
                  Documents Require Re-upload
                </span>
              </div>
              <div className="space-y-4">
                {docsRequiringReupload.map((doc) => (
                  <div key={doc.key} className="bg-black/20 p-4 rounded-xl border border-white/5">
                    <p className="text-white font-medium mb-2">{doc.label}</p>
                    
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
                      <div className="mt-3 text-[11px] font-semibold text-emerald-600 flex items-center gap-1 bg-emerald-50 p-2 rounded-lg border border-emerald-100 w-fit">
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
                    <>
                      <div className="h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent"></div>
                      Uploading...
                    </>
                  ) : (
                    "Submit Documents"
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Advance Payment Percentage */}
          {user?.advancePaymentPercentage > 0 ? (
            <div className="mt-4 rounded-2xl border border-emerald-400/25 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-100">
              <span className="font-black uppercase tracking-widest text-[11px] text-emerald-300">💰 Advance Payment Requirement</span>
              <p className="mt-1 font-medium whitespace-pre-wrap">
                You are required to collect a {user.advancePaymentPercentage}% advance payment on orders.
              </p>
            </div>
          ) : null}




          {!isNeedsAction ? (
            <div className="mt-6 rounded-2xl border border-brand-400/30 bg-brand-500/10 px-4 py-3 text-sm text-brand-200 flex items-start gap-3">
              <CheckCircle2 className="h-5 w-5 mt-0.5 shrink-0 text-brand-400" />
              <p className="font-semibold">
                Approval usually takes less than 24 hours. You can return to login and try again later.
              </p>
            </div>
          ) : null}

          <div className="mt-8 flex flex-col sm:flex-row gap-3">
            <Link
              to="/seller/auth"
              className="inline-flex items-center justify-center rounded-xl bg-white text-slate-900 px-5 py-3 text-sm font-black tracking-wide hover:bg-slate-100 transition-colors"
            >
              Back To Seller Login
            </Link>
            <Link
              to="/"
              className="inline-flex items-center justify-center rounded-xl border border-white/20 bg-white/5 text-white px-5 py-3 text-sm font-bold hover:bg-white/10 transition-colors"
            >
              Go To Home
            </Link>
          </div>
        </motion.div>
      </div>
    </div>
  );
};

export default ApplicationPending;
