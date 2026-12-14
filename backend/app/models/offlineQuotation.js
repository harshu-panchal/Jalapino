import mongoose from "mongoose";

// Seller panel "Offline Booking": quotations made with "Generate Quotation" (per seller).
// pdfData = the quotation PDF (base64) for Download / Print; draft = what the seller filled, for Edit.
const offlineQuotationSchema = new mongoose.Schema(
  {
    seller: { type: mongoose.Schema.Types.ObjectId, ref: "Seller", required: true, index: true },
    quotationNo: { type: String, trim: true, required: true, unique: true },
    customerName: { type: String, trim: true, default: "" },
    mobile: { type: String, trim: true, default: "" },
    address: { type: String, trim: true, default: "" },
    amount: { type: Number, default: 0 },
    pdfData: { type: String, default: "" },
    draft: { type: String, default: "" }, // JSON text
  },
  { timestamps: true }
);

offlineQuotationSchema.index({ seller: 1, createdAt: -1 });

export default mongoose.models.OfflineQuotation || mongoose.model("OfflineQuotation", offlineQuotationSchema);
