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
    // Shown in the Offline Quotation list (blank when the seller did not fill them).
    eventType: { type: String, trim: true },
    bookingDate: { type: String, trim: true },
    notes: { type: String, trim: true },
    // "Generate Bill" done for this quotation -> list keeps only the customer details of the row.
    billGenerated: { type: Boolean, default: false },
    pdfData: { type: String, default: "" },
    draft: { type: String, default: "" }, // JSON text
  },
  { timestamps: true }
);

offlineQuotationSchema.index({ seller: 1, createdAt: -1 });

export default mongoose.models.OfflineQuotation || mongoose.model("OfflineQuotation", offlineQuotationSchema);
