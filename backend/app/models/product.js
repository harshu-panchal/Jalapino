import mongoose from "mongoose";

const productSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true,
        },
        slug: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            lowercase: true,
        },
        sku: {
            type: String,
            unique: true,
            trim: true,
        },
        description: {
            type: String,
            trim: true,
        },
        price: {
            type: Number,
            required: true,
            min: 0,
        },
        salePrice: {
            type: Number,
            default: 0,
            min: 0,
        },
        stock: {
            type: Number,
            required: true,
            default: 0,
        },
        lowStockAlert: {
            type: Number,
            default: 5,
        },
        brand: {
            type: String,
            trim: true,
        },
        ingredients: {
            type: String,
            trim: true,
        },
        weight: {
            type: String,
            trim: true,
        },
        tags: [{
            type: String,
            trim: true,
        }],
        mainImage: {
            type: String, // Cloudinary URL
        },
        galleryImages: [{
            type: String, // Array of Cloudinary URLs
        }],
        hsnId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "HSN",
            default: null,
        },
        // Plan My Event: "inclusive" = GST already inside the price, "exclusive" = HSN GST is added on top of the price.
        gstType: {
            type: String,
            enum: ["inclusive", "exclusive"],
            default: "inclusive",
        },
        headerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Category",
            default: null,
        },
        categoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Category",
            default: null,
        },
        subcategoryId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Category",
            default: null,
        },
        sellerId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Seller",
            required: true,
        },
        status: {
            type: String,
            enum: ["active", "inactive"],
            default: "active",
        },
        approvalStatus: {
            type: String,
            enum: ["pending", "approved", "rejected"],
            default: "approved",
        },
        approvalRequestedAt: {
            type: Date,
            default: null,
        },
        approvalReviewedAt: {
            type: Date,
            default: null,
        },
        approvalReviewedBy: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "Admin",
            default: null,
        },
        approvalNote: {
            type: String,
            trim: true,
            default: "",
        },
        lastSubmittedByRole: {
            type: String,
            enum: ["seller", "admin"],
            default: null,
        },
        variants: [
            {
                name: String,
                price: Number,
                salePrice: Number,
                stock: Number,
                sku: String,
                uniqueCode: { type: String, trim: true, default: "" },
                shopNo: { type: String, trim: true, default: "" },
                minimum: { type: Number, default: 0 },
                maximum: { type: Number, default: 0 },
                capacityType: { type: String, default: "" },
                totalCapacity: { type: Number, default: 0 },
                bookingType: { type: String, default: "" },
                hasBrandName: { type: Boolean, default: false },
                brand: { type: String, trim: true, default: "" },
                hasIngredients: { type: Boolean, default: false },
                ingredients: { type: String, trim: true, default: "" },
                hasAddOn: { type: Boolean, default: false },
                addOnType: { type: String, enum: ["fixed", "click_box"], default: "fixed" },
                addOns: [
                    {
                        name: { type: String, trim: true, default: "" },
                        price: { type: Number, default: 0 }
                    }
                ],
                fixedAddOns: [
                    {
                        name: { type: String, trim: true, default: "" },
                        price: { type: Number, default: 0 }
                    }
                ],
                clickBoxAddOns: [
                    {
                        name: { type: String, trim: true, default: "" },
                        price: { type: Number, default: 0 }
                    }
                ],
            }
        ],
        tickets: [
            {
                name: String,
                price: Number,
                salePrice: Number,
                capacity: Number,
                instructions: String,
                timeSlotsEnabled: { type: Boolean, default: false },
                timeSlots: [{
                    date: String,
                    startTime: String,
                    endTime: String,
                }],
            }
        ],
        isFeatured: {
            type: Boolean,
            default: false,
        },
        videoUrl: {
            type: String,
            trim: true,
            default: "",
        },
        videos: [{
            url: { type: String, required: true },
            sizeMB: { type: Number, default: 0 },
            uploadedAt: { type: Date, default: Date.now }
        }],
        shelfLife: {
            type: String,
            trim: true,
            default: "",
        },
        colors: [{
            type: String,
            trim: true,
        }],
        deliveryCoverage: [{
            type: String,
        }],
        isDelivery: {
            type: Boolean,
            default: false
        },
        isService: {
            type: Boolean,
            default: false
        },
        isRental: {
            type: Boolean,
            default: false
        },
        countryOfOrigin: {
            type: String,
            trim: true,
            default: "",
        },
        fssaiLicense: {
            type: String,
            trim: true,
            default: "",
        },
        // --- Food Transparency Engine ---
        paymentMode: {
            type: String,
            default: "",
        },
        remainingPaymentTiming: {
            type: String,
            trim: true,
            default: "",
        },
        decorationUploadTime: {
            type: String,
            trim: true,
            default: "",
        },
        minOrderQty: {
            type: Number,
            default: 1,
        },
        maxOrderQty: {
            type: Number,
            default: null,
        },
        advanceOrderSetting: {
            type: String,
            trim: true,
            default: "",
        },
        cancellationPolicy: {
            type: String,
            trim: true,
            default: "",
        },
        // RedBus-style refund slabs: cancel at least `hoursBefore` hours before
        // the event start => `refundPercent` % refund. Below the smallest slab => 0%.
        cancellationRules: [{
            _id: false,
            hoursBefore: { type: Number, min: 0, default: 0 },
            refundPercent: { type: Number, min: 0, max: 100, default: 0 },
            // Only how the seller typed it (hours / days). hoursBefore is always in hours.
            unit: { type: String, enum: ["hours", "days"], default: "hours" },
        }],
        ticketingSystem: {
            type: String,
            trim: true,
            default: "",
        },
        // Customization product: made by the seller for ONE customer's approved
        // Customization & Quotation request. Shown only to that customer (on the
        // seller's Plan My Event page) until that customer's event is completed.
        customizationRequest: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "CustomizationRequest",
            default: null,
            index: true,
        },
        customizationCustomer: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            default: null,
        },
        hasExtraDetails: {
            type: Boolean,
            default: false,
        },
        hasBrandName: {
            type: Boolean,
            default: false,
        },
        hasIngredients: {
            type: Boolean,
            default: false,
        },
        hasShelfLife: {
            type: Boolean,
            default: false,
        },
        hasFssaiLicense: {
            type: Boolean,
            default: false,
        },
        ingredients: {
            type: String,
            trim: true,
            default: "",
        },
        ingredientBrands: [{
            type: String,
            trim: true,
        }],
        vegNonVeg: {
            type: String,
            enum: ["Veg", "Non-Veg", "Jain", "Egg", ""],
            default: "",
        },
        allergenInfo: [{
            type: String,
            trim: true,
        }],
        spiceLevel: {
            type: String,
            enum: ["Mild", "Medium", "Spicy", "Extra Spicy", ""],
            default: "",
        },
        preparationTime: {
            type: Number, // in minutes
            default: 0,
        },
        storageInstructions: {
            type: String,
            trim: true,
            default: "",
        },
        safetyInstructions: {
            type: String,
            trim: true,
            default: "",
        },
        transparencyEnabled: {
            type: Boolean,
            default: true,
        },
        capacityMin: {
            type: Number,
            default: 0,
        },
        capacityMax: {
            type: Number,
            default: 0,
        },
        venueAddress: {
            type: String,
            trim: true,
            default: "",
        },
        venueState: {
            type: String,
            trim: true,
            default: "",
        },
        venueCity: {
            type: String,
            trim: true,
            default: "",
        },
        facilities: [{
            type: String,
            trim: true,
        }]
    },
    { timestamps: true }
);

// Optimize performance for common queries on home/search pages
productSchema.index({ status: 1, isFeatured: 1, createdAt: -1 });
productSchema.index({ status: 1, createdAt: -1, _id: -1 });
productSchema.index({ approvalStatus: 1, status: 1, createdAt: -1 });
productSchema.index({ headerId: 1, status: 1 });
productSchema.index({ categoryId: 1, status: 1 });
productSchema.index({ subcategoryId: 1, status: 1 });
productSchema.index({ sellerId: 1, status: 1 });
productSchema.index({ sellerId: 1, approvalStatus: 1, createdAt: -1 });
productSchema.index({ sellerId: 1, createdAt: -1, _id: -1 });
productSchema.index({ name: "text", tags: "text" }); // For better search if regex is too slow

export default mongoose.model("Product", productSchema);
