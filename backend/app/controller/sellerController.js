import Seller from "../models/seller.js";
import Transaction from "../models/transaction.js";
import { handleResponse, calculateDistance } from "../utils/helper.js";
import mongoose from "mongoose";
import { invalidateSellerName } from "../services/entityNameCache.js";
import { saveRawFile } from "../services/localStorageService.js";

/* ===============================
   GET NEARBY SELLERS
================================ */
export const getNearbySellers = async (req, res) => {
  try {
    const { lat, lng } = req.query;

    if (!lat || !lng) {
      return handleResponse(res, 400, "Latitude and longitude are required");
    }

    const customerLat = Number(lat);
    const customerLng = Number(lng);

    // Fetch all active/verified sellers
    // We could use $geoNear, but to strictly follow the requirement of individual radii,
    // we'll fetch sellers within a reasonable max distance (e.g. 100km) and then filter.
    const sellers = await Seller.find({
      isActive: true,
      isVerified: true,
      isShopActive: { $ne: false },
      location: {
        $near: {
          $geometry: {
            type: "Point",
            coordinates: [customerLng, customerLat],
          },
          $maxDistance: 100000, // 100km max search area for performance
        },
      },
    }).lean();

    // Helper to check if current time is within open/close hours
    const isWithinOperatingHours = (openingTime, closingTime) => {
        if (!openingTime || !closingTime) return true; // Fail safe
        
        const now = new Date();
        const istOffset = 5.5 * 60 * 60 * 1000;
        const istTime = new Date(now.getTime() + (now.getTimezoneOffset() * 60000) + istOffset);
        
        const currentHours = istTime.getHours();
        const currentMinutes = istTime.getMinutes();
        const currentTotalMinutes = currentHours * 60 + currentMinutes;

        const parseTimeStr = (timeStr) => {
            const [time, modifier] = timeStr.split(' ');
            let [hours, minutes] = time.split(':');
            hours = parseInt(hours, 10);
            minutes = parseInt(minutes, 10);
            
            if (hours === 12) {
                hours = modifier.toUpperCase() === 'PM' ? 12 : 0;
            } else if (modifier.toUpperCase() === 'PM') {
                hours += 12;
            }
            return hours * 60 + minutes;
        };

        const openTotalMinutes = parseTimeStr(openingTime);
        const closeTotalMinutes = parseTimeStr(closingTime);

        if (closeTotalMinutes > openTotalMinutes) {
            return currentTotalMinutes >= openTotalMinutes && currentTotalMinutes <= closeTotalMinutes;
        } else {
            // Closes next day (e.g. 10 PM to 2 AM)
            return currentTotalMinutes >= openTotalMinutes || currentTotalMinutes <= closeTotalMinutes;
        }
    };

    // Filter based on individual service radius and timings
    const nearbySellers = sellers.filter((seller) => {
      // Check timings
      if (seller.shopTimingsEnabled) {
          if (!isWithinOperatingHours(seller.shopOpeningTime, seller.shopClosingTime)) {
              return false; // Skip this seller if outside operating hours
          }
      }

      const sellerLng = seller.location.coordinates[0];
      const sellerLat = seller.location.coordinates[1];
      const distance = calculateDistance(
        customerLat,
        customerLng,
        sellerLat,
        sellerLng,
      );

      // Add distance to seller object for frontend
      seller.distance = distance;

      return distance <= (seller.serviceRadius || 5);
    });

    // --- RELIABILITY ENGINE: Sort by score descending ---
    nearbySellers.sort((a, b) => {
      const scoreA = a.reliabilityScore !== undefined ? a.reliabilityScore : 100;
      const scoreB = b.reliabilityScore !== undefined ? b.reliabilityScore : 100;
      return scoreB - scoreA;
    });

    return handleResponse(
      res,
      200,
      "Nearby sellers fetched successfully",
      nearbySellers,
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   REQUEST WITHDRAWAL (Seller)
================================ */
export const requestWithdrawal = async (req, res) => {
  try {
    const sellerId = req.user.id;
    const { amount } = req.body;

    if (!amount || amount <= 0) {
      return handleResponse(res, 400, "Please enter a valid amount");
    }

    // 1. Calculate current available balance
    // Consistent with getSellerEarnings logic in sellerStatsController.js
    const transactions = await Transaction.find({
      user: sellerId,
      userModel: "Seller",
    })
      .select("status amount type")
      .lean();

    const settledBalance = transactions
      .filter((t) => t.status === "Settled")
      .reduce((acc, t) => acc + (t.amount || 0), 0);

    const pendingPayouts = transactions
      .filter(
        (t) =>
          t.type === "Withdrawal" &&
          (t.status === "Pending" || t.status === "Processing"),
      )
      .reduce((acc, t) => acc + Math.abs(t.amount || 0), 0);

    const availableBalance = settledBalance - pendingPayouts;

    if (amount > availableBalance) {
      return handleResponse(
        res,
        400,
        `Insufficient balance. Available: ₹${availableBalance}`,
      );
    }

    // 2. Create Withdrawal Transaction
    // Withdrawals have negative amounts per the model comment
    const withdrawal = await Transaction.create({
      user: sellerId,
      userModel: "Seller",
      type: "Withdrawal",
      amount: -Math.abs(amount),
      status: "Pending",
      reference: `WDR-${Date.now()}`,
    });

    return handleResponse(
      res,
      201,
      "Withdrawal request submitted successfully",
      withdrawal,
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   GET SELLER PROFILE
================================ */

export const getSellerProfile = async (req, res) => {
  try {
    let seller = await Seller.findById(req.user.id)
      .populate('allowedRetailCategories', 'name icon type')
      .populate('allowedEventCategories', 'name icon')
      .populate('allowedWholesaleCategories', 'name icon type')
      .populate('serviceCategories', 'name icon type')
      .lean();

    if (!seller) {
      return handleResponse(res, 404, "Seller not found");
    }

    console.log("=== GET SELLER PROFILE DEBUG ===");
    console.log("Seller ID:", seller._id);
    console.log("Name:", seller.name);
    console.log("ShopName:", seller.shopName);
    console.log("isVerified:", seller.isVerified);
    console.log("isActive:", seller.isActive);
    console.log("applicationStatus:", seller.applicationStatus);
    console.log("================================");

    // Populate any unpopulated IDs in allowedEventCategories from EventCategory model
    if (Array.isArray(seller.allowedEventCategories) && seller.allowedEventCategories.length > 0) {
      const unpopulatedIds = seller.allowedEventCategories.filter(
        c => typeof c === 'string' || (c && !c.name)
      );
      if (unpopulatedIds.length > 0) {
        try {
          const Category = (await import('../models/category.js')).default;
          const eventCats = await Category.find({ _id: { $in: unpopulatedIds } }).select('name icon').lean();
          const eventCatMap = new Map(eventCats.map(c => [c._id.toString(), c]));
          seller.allowedEventCategories = seller.allowedEventCategories.map(c => {
            if (c && typeof c === 'object' && c.name) return c;
            const idStr = String(c);
            return eventCatMap.get(idStr) || c;
          });
        } catch (err) {
          console.error("Failed to populate Category references:", err.message);
        }
      }
    }

    // Populate category if it's an ObjectId
    if (seller.category && mongoose.Types.ObjectId.isValid(seller.category)) {
      try {
        const Category = (await import('../models/category.js')).default;
        const cat = await Category.findById(seller.category).select('name icon').lean();
        if (cat && cat.name) {
          seller.category = cat.name;
        }
      } catch (err) {
        console.error("Failed to populate category:", err.message);
      }
    }

    // Purchased subscription plan: the Subscription menu stays, also if the admin turns the plan OFF later.
    try {
      const SellerPlanPurchase = (await import('../models/sellerPlanPurchase.js')).default;
      seller.hasSubscriptionPurchase = Boolean(await SellerPlanPurchase.exists({ sellerId: seller._id, status: 'paid' }));
    } catch (err) {
      console.error("Subscription purchase check failed:", err.message);
    }

    // GST: sales in last 12 months (from DB) and whether the certificate is required now.
    try {
      const { getSellerTwelveMonthTurnover, hasGstCertificate, GST_TURNOVER_LIMIT } = await import("../jobs/documentExpiryNotificationJob.js");
      seller.gstTurnover12Months = await getSellerTwelveMonthTurnover(seller._id);
      seller.gstLimit = GST_TURNOVER_LIMIT;
      seller.gstCertificateRequired = !hasGstCertificate(seller) && seller.gstTurnover12Months >= GST_TURNOVER_LIMIT;
    } catch (gstError) {
      console.error("GST turnover check failed:", gstError.message);
    }

    // City Management: Plan My Event booking mode of the seller's city (Online only -> no Offline Booking).
    try {
      const { getCityBookingMode } = await import("./adminCityController.js");
      seller.cityBookingMode = await getCityBookingMode(seller.city, seller.state);
    } catch (cityError) {
      console.error("City booking mode check failed:", cityError.message);
    }

    return handleResponse(
      res,
      200,
      "Seller profile fetched successfully",
      seller,
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   UPDATE SELLER PROFILE
================================ */
export const updateSellerProfile = async (req, res) => {
  try {
    const { name, shopName, phone, address, locality, pincode, city, state, lat, lng, radius, serviceCoverage, customZones, advancePaymentPercentage, isShopActive, shopTimingsEnabled, shopOpeningTime, shopClosingTime } = req.body;

    // Find seller
    const seller = await Seller.findById(req.user.id);
    import('fs').then(fs => fs.appendFileSync('update.log', JSON.stringify(req.body) + '\n'));
    if (!seller) {
      return handleResponse(res, 404, "Seller not found");
    }

    const documentFiles = req.files || [];
    const uploadedBanners = [];
    // Payment QR image uploaded from the profile (Physical / QR payment), same upload as other images.
    let uploadedPaymentQr = '';
    // Bill logo / signature images uploaded from the profile (same upload as the Payment QR image).
    const uploadedBillImages = {};

    if (Array.isArray(documentFiles) && documentFiles.length > 0) {
        for (const file of documentFiles) {
            try {
                const fieldName = file.fieldname;
                const isBanner = fieldName === 'banners' || fieldName.startsWith('banner');
                if (fieldName === 'shopLogoFile' || fieldName === 'signatureFile') {
                    let url = await saveRawFile(file.buffer, "docs", file.originalname);
                    const reqDomain = `${req.protocol}://${req.get("host")}`;
                    const envDomain = process.env.API_DOMAIN || "http://localhost:7000";
                    if (url.startsWith("/")) url = `${reqDomain}${url}`;
                    if (url.includes("localhost") || url.includes("host:7000") || url.startsWith("http://10.0.2.2")) {
                        if (url.startsWith(envDomain)) url = url.replace(envDomain, reqDomain);
                        else if (url.startsWith("host:7000")) url = url.replace("host:7000", reqDomain);
                        else if (url.startsWith("http://host:7000")) url = url.replace("http://host:7000", reqDomain);
                    }
                    uploadedBillImages[fieldName === 'shopLogoFile' ? 'shopLogo' : 'signatureImage'] = url;
                } else if (fieldName === 'paymentQrCodeFile') {
                    let url = await saveRawFile(file.buffer, "docs", file.originalname);
                    const reqDomain = `${req.protocol}://${req.get("host")}`;
                    const envDomain = process.env.API_DOMAIN || "http://localhost:7000";
                    if (url.startsWith("/")) url = `${reqDomain}${url}`;
                    if (url.includes("localhost") || url.includes("host:7000") || url.startsWith("http://10.0.2.2")) {
                        if (url.startsWith(envDomain)) url = url.replace(envDomain, reqDomain);
                        else if (url.startsWith("host:7000")) url = url.replace("host:7000", reqDomain);
                        else if (url.startsWith("http://host:7000")) url = url.replace("http://host:7000", reqDomain);
                    }
                    uploadedPaymentQr = url;
                } else if (isBanner) {
                    let url = await saveRawFile(file.buffer, "banners", file.originalname);
                    const reqDomain = `${req.protocol}://${req.get("host")}`;
                    const envDomain = process.env.API_DOMAIN || "http://localhost:7000";
                    if (url.startsWith("/")) url = `${reqDomain}${url}`;
                    
                    if (url.includes("localhost") || url.includes("host:7000") || url.startsWith("http://10.0.2.2")) {
                        if (url.startsWith(envDomain)) url = url.replace(envDomain, reqDomain);
                        else if (url.startsWith("host:7000")) url = url.replace("host:7000", reqDomain);
                        else if (url.startsWith("http://host:7000")) url = url.replace("http://host:7000", reqDomain);
                    }
                    uploadedBanners.push(url);
                } else {
                    let url = await saveRawFile(file.buffer, "documents", file.originalname);
                    const reqDomain = `${req.protocol}://${req.get("host")}`;
                    const envDomain = process.env.API_DOMAIN || "http://localhost:7000";
                    if (url.startsWith("/")) url = `${reqDomain}${url}`;
                    if (url.includes("localhost") || url.includes("host:7000") || url.startsWith("http://10.0.2.2")) {
                        if (url.startsWith(envDomain)) url = url.replace(envDomain, reqDomain);
                        else if (url.startsWith("host:7000")) url = url.replace("host:7000", reqDomain);
                        else if (url.startsWith("http://host:7000")) url = url.replace("http://host:7000", reqDomain);
                    }
                    
                    if (!seller.documents) seller.documents = {};
                    seller.documents[fieldName] = url;
                    
                    if (!seller.documentStatuses) seller.documentStatuses = new Map();
                    seller.documentStatuses.set(fieldName, 'reuploaded');
                }
            } catch (err) {
                console.error("Failed to upload file", err);
            }
        }
    }

    // In updateProfile, we either replace existing banners or append.
    // If the client sends `keptBanners` (JSON string array), we keep those, and add the new `uploadedBanners`.
    let finalBanners = [...(seller.banners || [])];
    
    if (req.body.keptBanners !== undefined) {
      try {
        finalBanners = JSON.parse(req.body.keptBanners);
      } catch (e) {
        console.error("Failed to parse keptBanners", e);
      }
    }
    
    seller.banners = [...finalBanners, ...uploadedBanners];
    if (uploadedBillImages.shopLogo) seller.shopLogo = uploadedBillImages.shopLogo;
    if (uploadedBillImages.signatureImage) seller.signatureImage = uploadedBillImages.signatureImage;

    // Update fields if provided
    if (name) seller.name = name;
    if (shopName) seller.shopName = shopName;
    if (phone) seller.phone = phone;
    if (address !== undefined) seller.address = address;
    if (locality !== undefined) seller.locality = locality;
    if (pincode !== undefined) seller.pincode = pincode;
    if (city !== undefined) {
      seller.city = city;
      // Also sync city into address object if it's an object (keeps display consistent)
      if (seller.address && typeof seller.address === 'object') {
        seller.address.city = city;
      }
    }
    if (state !== undefined) seller.state = state;
    if (advancePaymentPercentage !== undefined) seller.advancePaymentPercentage = Number(advancePaymentPercentage);
    if (req.body.minGuestCapacity !== undefined) seller.minGuestCapacity = Number(req.body.minGuestCapacity);
    if (req.body.maxGuestCapacity !== undefined) seller.maxGuestCapacity = Number(req.body.maxGuestCapacity);
    if (req.body.totalCapacity !== undefined) seller.totalCapacity = Number(req.body.totalCapacity);
    if (req.body.bookingType !== undefined) seller.bookingType = req.body.bookingType;
    if (req.body.numberOfShops !== undefined) seller.numberOfShops = Number(req.body.numberOfShops);
    if (req.body.shopsAtLocation !== undefined) {
      try {
        seller.shopsAtLocation = typeof req.body.shopsAtLocation === 'string'
          ? JSON.parse(req.body.shopsAtLocation)
          : req.body.shopsAtLocation;

        if (Array.isArray(seller.shopsAtLocation) && seller.shopsAtLocation.length > 0) {
          let prodCapTotal = 0;
          let hasProdCap = false;
          let shopCapMax = 0;
          let shopCapMin = 0;
          let hasShopCap = false;

          seller.shopsAtLocation.forEach(s => {
            const isProd = String(s.capacityType || '').trim().toUpperCase() === 'PRODUCT CAPECITY';
            const capVal = Number(s.totalCapacity ?? s.maximum ?? 0);
            const maxVal = Number(s.maximum ?? 0);
            const minVal = Number(s.minimum ?? 0);
            const rowVal = capVal || maxVal || 0;

            if (isProd) {
              hasProdCap = true;
              prodCapTotal += rowVal;
            } else {
              hasShopCap = true;
              if (rowVal > shopCapMax) shopCapMax = rowVal;
              if (minVal > 0 && (shopCapMin === 0 || minVal < shopCapMin)) {
                shopCapMin = minVal;
              }
            }
          });

          if (hasProdCap) {
            seller.totalCapacity = prodCapTotal;
          }
          if (hasShopCap) {
            seller.maxGuestCapacity = shopCapMax;
            if (shopCapMin > 0) {
              seller.minGuestCapacity = shopCapMin;
            }
          }
        }
      } catch (e) {
        seller.shopsAtLocation = [];
      }
    }

    // physicalPaymentEnabled and Add-ons are strictly managed by Admin. 
    // Seller can only update paymentQrCode if Physical Payment (Online or Offline) is ON.
    const physicalPaymentOn = seller.physicalPaymentEnabled || seller.physicalPaymentOfflineEnabled;
    if (uploadedPaymentQr && physicalPaymentOn) {
      // New QR image uploaded -> its saved link (from DB) is shown to customers.
      seller.paymentQrCode = uploadedPaymentQr;
    } else if (req.body.paymentQrCode !== undefined && physicalPaymentOn) {
      seller.paymentQrCode = req.body.paymentQrCode;
    }
    // UPI ID for the "Pay with UPI App" button (empty = remove). Only when Physical Payment is ON.
    if (req.body.paymentUpiId !== undefined && physicalPaymentOn) {
      const upiId = String(req.body.paymentUpiId || "").trim();
      if (upiId && !/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,63}$/.test(upiId)) {
        return handleResponse(res, 400, "Please enter a valid UPI ID (for example: shopname@okaxis).");
      }
      seller.paymentUpiId = upiId;
    }

    // Seller GST number (shown to customers on booking pages, checkout, orders and invoice).
    if (req.body.gstNumber !== undefined) {
      seller.gstNumber = String(req.body.gstNumber || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 15);
    }

    // Shop description: seller can edit it only when admin has enabled the toggle.
    // Notes for the offline booking bill (empty = remove).
    if (req.body.billNotes !== undefined) seller.billNotes = String(req.body.billNotes || '').trim().slice(0, 1000);
    if (req.body.description !== undefined && seller.sellerDescriptionEnabled) {
      seller.description = String(req.body.description || '').trim();
    }

    // Shop Operation Settings
    if (isShopActive !== undefined) seller.isShopActive = isShopActive === 'true' || isShopActive === true;
    if (shopTimingsEnabled !== undefined) seller.shopTimingsEnabled = shopTimingsEnabled === 'true' || shopTimingsEnabled === true;
    if (shopOpeningTime !== undefined) seller.shopOpeningTime = shopOpeningTime;
    if (shopClosingTime !== undefined) seller.shopClosingTime = shopClosingTime;
    if (req.body.advanceBookingBuffer !== undefined) {
      const bufVal = Array.isArray(req.body.advanceBookingBuffer) ? req.body.advanceBookingBuffer[req.body.advanceBookingBuffer.length - 1] : req.body.advanceBookingBuffer;
      seller.advanceBookingBuffer = isNaN(Number(bufVal)) ? 0 : Number(bufVal);
    }
    if (req.body.advanceBookingBufferUnit !== undefined) {
      const unitVal = Array.isArray(req.body.advanceBookingBufferUnit) ? req.body.advanceBookingBufferUnit[req.body.advanceBookingBufferUnit.length - 1] : req.body.advanceBookingBufferUnit;
      seller.advanceBookingBufferUnit = String(unitVal || "days");
    }
    if (req.body.advanceBookingBufferTime !== undefined) {
      const timeVal = Array.isArray(req.body.advanceBookingBufferTime) ? req.body.advanceBookingBufferTime[req.body.advanceBookingBufferTime.length - 1] : req.body.advanceBookingBufferTime;
      seller.advanceBookingBufferTime = String(timeVal || "12");
    }
    if (req.body.advanceBookingBufferAfter !== undefined) {
      const afterVal = Array.isArray(req.body.advanceBookingBufferAfter) ? req.body.advanceBookingBufferAfter[req.body.advanceBookingBufferAfter.length - 1] : req.body.advanceBookingBufferAfter;
      seller.advanceBookingBufferAfter = isNaN(Number(afterVal)) ? 0 : Number(afterVal);
    }
    if (req.body.customTimeSlots !== undefined) {
      try {
        seller.customTimeSlots = typeof req.body.customTimeSlots === 'string'
          ? JSON.parse(req.body.customTimeSlots)
          : req.body.customTimeSlots;
        if (!Array.isArray(seller.customTimeSlots)) seller.customTimeSlots = [];
      } catch (e) {
        seller.customTimeSlots = [];
      }
    }
    if (req.body.shopClosedDates !== undefined) {
      try {
        seller.shopClosedDates = typeof req.body.shopClosedDates === 'string' 
          ? JSON.parse(req.body.shopClosedDates) 
          : req.body.shopClosedDates;
      } catch (e) {
        seller.shopClosedDates = [];
      }
    }

    // Child Ticket Policy
    if (req.body.childTicketPolicyEnabled !== undefined) seller.childTicketPolicyEnabled = req.body.childTicketPolicyEnabled === 'true' || req.body.childTicketPolicyEnabled === true;
    if (req.body.childFreeAgeLimit !== undefined) seller.childFreeAgeLimit = Number(req.body.childFreeAgeLimit);
    if (req.body.childMaxAgeLimit !== undefined) seller.childMaxAgeLimit = Number(req.body.childMaxAgeLimit);
    if (req.body.childTicketPrice !== undefined) seller.childTicketPrice = Number(req.body.childTicketPrice);

    // Ticket Cancellation Buffer (Seller defined)
    if (req.body.ticketCancellationBuffer !== undefined) seller.ticketCancellationBuffer = Number(req.body.ticketCancellationBuffer);
    if (req.body.ticketCancellationBufferUnit !== undefined) seller.ticketCancellationBufferUnit = req.body.ticketCancellationBufferUnit;

    if (serviceCoverage !== undefined) {
      if (typeof serviceCoverage === "string") {
        try {
          seller.serviceCoverage = JSON.parse(serviceCoverage);
        } catch (e) {
          seller.serviceCoverage = serviceCoverage.split(",").map(s => s.trim());
        }
      } else {
        seller.serviceCoverage = serviceCoverage;
      }
    }

    if (customZones !== undefined) {
      if (typeof customZones === "string") {
        try {
          seller.customZones = JSON.parse(customZones);
        } catch (e) {
          console.error("Failed to parse customZones", e);
        }
      } else {
        seller.customZones = customZones;
      }
    }

    // Validate and update geo data
    if (lat !== undefined && lng !== undefined) {
      if (lat < -90 || lat > 90)
        return handleResponse(res, 400, "Invalid latitude");
      if (lng < -180 || lng > 180)
        return handleResponse(res, 400, "Invalid longitude");

      seller.location = {
        type: "Point",
        coordinates: [Number(lng), Number(lat)],
      };
    }

    if (radius !== undefined) {
      if (radius < 1 || radius > 100)
        return handleResponse(res, 400, "Radius must be between 1 and 100 km");
      seller.serviceRadius = Number(radius);
    }

    const updatedSeller = await seller.save();

    // Invalidate cached seller name in case shopName changed
    invalidateSellerName(req.user.id).catch((err) => {
      console.warn("[Seller] Name cache invalidation failed:", err.message);
    });

    return handleResponse(
      res,
      200,
      "Profile updated successfully",
      updatedSeller,
    );
  } catch (error) {
    // Handle duplicate phone error
    if (error.code === 11000) {
      return handleResponse(res, 400, "Phone number already in use");
    }
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   ACCEPT SELLER TERMS & CONDITIONS
================================ */
export const acceptSellerTerms = async (req, res) => {
  try {
    const sellerId = req.user.id;
    const seller = await Seller.findById(sellerId);
    if (!seller) {
      return handleResponse(res, 404, "Seller not found");
    }

    seller.termsAccepted = true;
    seller.termsAcceptedAt = new Date();
    seller.termsAcceptedVersionText = seller.adminTerms || "";

    await seller.save();

    return handleResponse(res, 200, "Terms & Conditions accepted successfully", {
      termsAccepted: seller.termsAccepted,
      termsAcceptedAt: seller.termsAcceptedAt,
      termsAcceptedVersionText: seller.termsAcceptedVersionText,
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};



// Offline Booking: walk-in customers of this seller.
// GET  /seller/offline-customers?q=<digits>  -> matching customers (4+ digits of mobile)
// POST /seller/offline-customers {name, mobile, address} -> save / update by mobile
export const searchOfflineCustomers = async (req, res) => {
  try {
    const OfflineCustomer = (await import("../models/offlineCustomer.js")).default;
    const digits = String(req.query.q || "").replace(/\D/g, "").slice(0, 10);
    if (digits.length < 4) return handleResponse(res, 200, "Offline customers", []);
    const customers = await OfflineCustomer.find({ seller: req.user.id, mobile: { $regex: digits } })
      .select("name mobile address")
      .sort({ updatedAt: -1 })
      .limit(10)
      .lean();
    return handleResponse(res, 200, "Offline customers", customers);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const saveOfflineCustomer = async (req, res) => {
  try {
    const OfflineCustomer = (await import("../models/offlineCustomer.js")).default;
    const name = String(req.body?.name || "").trim();
    const mobile = String(req.body?.mobile || "").replace(/\D/g, "");
    const address = String(req.body?.address || "").trim();
    if (!name || !/^\d{10}$/.test(mobile)) {
      return handleResponse(res, 400, "Customer name and a valid 10-digit mobile number are required");
    }
    const customer = await OfflineCustomer.findOneAndUpdate(
      { seller: req.user.id, mobile },
      { $set: { name, address } },
      { new: true, upsert: true, setDefaultsOnInsert: true }
    ).lean();
    return handleResponse(res, 200, "Offline customer saved", customer);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

// Offline Booking: quotations of this seller ("Generate Quotation" -> "Offline Quotation" list).
// GET  /seller/offline-quotations?q=<mobile or quotation no>&from=YYYY-MM-DD&to=YYYY-MM-DD
// GET  /seller/offline-quotations/:id   -> one quotation with PDF + draft (Download / Print / Edit)
// POST /seller/offline-quotations {id?, quotationNo, customer, amount, pdfData, draft} -> save / update
// Event type, booking date(s) and bill notes of a quotation, from what the seller filled (blank if not filled).
const getQuotationListDetails = (draftText) => {
  let draft = {};
  try { draft = JSON.parse(draftText || "{}") || {}; } catch { /* not readable -> blank */ }
  const checkout = draft.checkout || {};
  const event = checkout.offlineEventDetailsOff ? {} : checkout.eventData || {};
  const multiple = Array.isArray(event.multipleEvents) ? event.multipleEvents.filter(Boolean) : [];
  const unique = (list) => [...new Set(list.map((v) => String(v || "").trim()).filter(Boolean))].join(", ");
  const day = (v) => String(v || "").trim().slice(0, 10).replace(/^(\d{4})-(\d{2})-(\d{2})$/, "$3/$2/$1");
  const types = unique(multiple.filter((item) => item.typeId).map((item) => item.typeName));
  const eventType = types || String(event.eventType || "").trim();
  return {
    eventType: eventType === "Not selected" ? "" : eventType,
    bookingDate: unique(multiple.map((item) => day(item.date))) || day(event.date),
    notes: String(draft.bill?.remarks || "").trim(),
  };
};

export const listOfflineQuotations = async (req, res) => {
  try {
    const OfflineQuotation = (await import("../models/offlineQuotation.js")).default;
    const filter = { seller: req.user.id };
    const q = String(req.query.q || "").trim().slice(0, 40);
    if (q) {
      const safe = q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const digits = q.replace(/\D/g, "");
      filter.$or = [
        { quotationNo: { $regex: safe, $options: "i" } },
        ...(digits.length > 0 && digits === q ? [{ mobile: { $regex: digits } }] : []),
      ];
    }
    const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
    if (isDay(req.query.from) || isDay(req.query.to)) {
      filter.createdAt = {};
      if (isDay(req.query.from)) filter.createdAt.$gte = new Date(`${req.query.from}T00:00:00.000+05:30`);
      if (isDay(req.query.to)) filter.createdAt.$lte = new Date(`${req.query.to}T23:59:59.999+05:30`);
    }
    const quotations = await OfflineQuotation.find(filter)
      .select("quotationNo customerName mobile address amount eventType bookingDate notes billGenerated createdAt updatedAt")
      .sort({ createdAt: -1 })
      .limit(500)
      .lean()
      // Same mobile number: only its latest quotation is shown (one row per customer number).
      .then((list) => { const seen = new Set(); return list.filter((item) => { const key = String(item.mobile || "").trim() || String(item._id); if (seen.has(key)) return false; seen.add(key); return true; }); });
    // Quotations saved before these columns existed: read them from their saved details.
    const older = quotations.filter((item) => item.eventType === undefined);
    if (older.length > 0) {
      const drafts = await OfflineQuotation.find({ _id: { $in: older.map((item) => item._id) } }).select("draft").lean();
      const draftById = new Map(drafts.map((item) => [String(item._id), item.draft]));
      older.forEach((item) => Object.assign(item, getQuotationListDetails(draftById.get(String(item._id)))));
    }
    return handleResponse(res, 200, "Offline quotations", quotations);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getOfflineQuotation = async (req, res) => {
  try {
    const OfflineQuotation = (await import("../models/offlineQuotation.js")).default;
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return handleResponse(res, 404, "Quotation not found");
    const quotation = await OfflineQuotation.findOne({ _id: req.params.id, seller: req.user.id }).lean();
    if (!quotation) return handleResponse(res, 404, "Quotation not found");
    return handleResponse(res, 200, "Offline quotation", quotation);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const saveOfflineQuotation = async (req, res) => {
  try {
    const OfflineQuotation = (await import("../models/offlineQuotation.js")).default;
    const body = req.body || {};
    // "Generate Bill" clicked for this quotation: only marked, nothing else changes.
    if (body.billGenerated === true) {
      if (!mongoose.Types.ObjectId.isValid(body.id)) return handleResponse(res, 404, "Quotation not found");
      const billed = await OfflineQuotation.findOneAndUpdate(
        { _id: body.id, seller: req.user.id },
        { $set: {
          billGenerated: true,
          // Customer details as on the bill (they can change when the bill is edited).
          ...(body.customer ? {
            customerName: String(body.customer.name || "").trim(),
            mobile: String(body.customer.mobile || "").replace(/\D/g, "").slice(0, 15),
            address: String(body.customer.address || "").trim(),
          } : {}),
        } },
        { new: true }
      ).select("quotationNo billGenerated").lean();
      if (!billed) return handleResponse(res, 404, "Quotation not found");
      return handleResponse(res, 200, "Quotation updated", billed);
    }
    const pdfData = String(body.pdfData || "");
    if (!pdfData) return handleResponse(res, 400, "Quotation PDF is missing");
    const values = {
      customerName: String(body.customer?.name || "").trim(),
      mobile: String(body.customer?.mobile || "").replace(/\D/g, "").slice(0, 15),
      address: String(body.customer?.address || "").trim(),
      amount: Math.max(0, Number(body.amount) || 0),
      pdfData,
      draft: typeof body.draft === "string" ? body.draft : JSON.stringify(body.draft || {}),
    };
    Object.assign(values, getQuotationListDetails(values.draft));
    // Edit of an existing quotation -> same quotation number, updated details.
    if (body.id && mongoose.Types.ObjectId.isValid(body.id)) {
      const updated = await OfflineQuotation.findOneAndUpdate(
        { _id: body.id, seller: req.user.id },
        { $set: values },
        { new: true }
      ).select("quotationNo customerName mobile address amount eventType bookingDate notes createdAt updatedAt").lean();
      if (updated) return handleResponse(res, 200, "Quotation updated", updated);
    }
    const quotationNo = String(body.quotationNo || "").trim() || `QUO-${Date.now()}`;
    const created = await OfflineQuotation.create({ ...values, seller: req.user.id, quotationNo });
    const { pdfData: _pdf, draft: _draft, ...result } = created.toObject();
    return handleResponse(res, 201, "Quotation saved", result);
  } catch (error) {
    if (error?.code === 11000) return handleResponse(res, 409, "Quotation number already used. Please try again.");
    return handleResponse(res, 500, error.message);
  }
};

// Udhar (Credit Ledger) of this seller: read only, made from the seller's own offline bookings in the DB.
// Only offline bills put in Udhar by the seller ("Udhar" button) are counted; Cancelled are not.
// GET /seller/udhar-ledger?q=<name or mobile>&from=YYYY-MM-DD&to=YYYY-MM-DD
// GET /seller/udhar-ledger/:mobile?from&to      -> one customer: bills + payment statement
// PUT /seller/udhar-ledger/:mobile/limit {creditLimit}
const udharRound2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
// Admin "Credit Ledger" toggle (DB): only the sellers it is ON for can use it.
const creditLedgerOff = async (sellerId) => (await Seller.findById(sellerId).select("creditLedgerEnabled").lean())?.creditLedgerEnabled !== true;
const CREDIT_LEDGER_OFF = "Credit Ledger is not enabled for your shop.";
const getUdharBookings = async (sellerId, query = {}, mobile = "") => {
  const EventBooking = (await import("../models/event/EventBooking.js")).default;
  const filter = {
    "services.seller": sellerId,
    bookingSource: "OFFLINE",
    overallStatus: { $in: ["CONFIRMED", "COMPLETED"] },
    offlineBill: { $exists: true },
    inUdharLedger: true, // only bills the seller put in Udhar ("Udhar" button on the bill), paid or not yet paid
  };
  if (mobile) filter["offlineBill.customer.mobile"] = mobile;
  const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ""));
  if (isDay(query.from) || isDay(query.to)) {
    filter.createdAt = {};
    if (isDay(query.from)) filter.createdAt.$gte = new Date(`${query.from}T00:00:00.000+05:30`);
    if (isDay(query.to)) filter.createdAt.$lte = new Date(`${query.to}T23:59:59.999+05:30`);
  }
  return EventBooking.find(filter)
    .select("bookingId totalAmount amountPaid overallStatus offlineBill razorpayPayments codAmountCollected paymentMode physicalPaymentRef createdAt")
    .sort({ createdAt: 1 })
    .lean();
};
const getUdharBill = (b) => {
  const total = udharRound2(b.totalAmount);
  const paid = udharRound2(Math.min(total, Number(b.amountPaid) || 0));
  return { _id: b._id, bookingId: b.bookingId, createdAt: b.createdAt, overallStatus: b.overallStatus, total, paid, balance: udharRound2(Math.max(0, total - paid)), excess: udharRound2(b.offlineBill?.excess) };
};

export const getUdharLedger = async (req, res) => {
  try {
    if (await creditLedgerOff(req.user.id)) return handleResponse(res, 403, CREDIT_LEDGER_OFF);
    const OfflineCustomer = (await import("../models/offlineCustomer.js")).default;
    const bookings = await getUdharBookings(req.user.id, req.query);
    const byMobile = new Map();
    bookings.forEach((b) => {
      const mobile = String(b.offlineBill?.customer?.mobile || "").replace(/\D/g, "");
      if (!mobile) return;
      const bill = getUdharBill(b);
      const row = byMobile.get(mobile) || { mobile, name: "", address: "", startDate: b.createdAt, sales: 0, received: 0, outstanding: 0, excess: 0, bills: 0 };
      row.sales = udharRound2(row.sales + bill.total);
      row.received = udharRound2(row.received + bill.paid);
      // Latest bill's name / address
      row.name = String(b.offlineBill.customer.name || row.name || "").trim();
      row.address = String(b.offlineBill.customer.address || row.address || "").trim();
      row.outstanding = udharRound2(row.outstanding + bill.balance);
      row.excess = udharRound2(row.excess + bill.excess);
      row.bills += 1;
      byMobile.set(mobile, row);
    });
    const limits = await OfflineCustomer.find({ seller: req.user.id, mobile: { $in: [...byMobile.keys()] } }).select("mobile creditLimit").lean();
    const limitBy = new Map(limits.map((c) => [c.mobile, Number(c.creditLimit) || 0]));
    let customers = [...byMobile.values()].map((row) => {
      const creditLimit = limitBy.get(row.mobile) || 0;
      return { ...row, creditLimit, creditBalance: creditLimit > 0 ? udharRound2(creditLimit - row.outstanding) : null };
    });
    const q = String(req.query.q || "").trim().toLowerCase().slice(0, 40);
    if (q) {
      const digits = q.replace(/\D/g, "");
      customers = customers.filter((c) => c.name.toLowerCase().includes(q) || (digits && digits === q && c.mobile.includes(digits)));
    }
    customers.sort((a, b) => b.outstanding - a.outstanding || new Date(b.startDate) - new Date(a.startDate));
    return handleResponse(res, 200, "Udhar ledger", {
      totalSales: udharRound2(customers.reduce((s, c) => s + c.sales, 0)),
      totalReceived: udharRound2(customers.reduce((s, c) => s + c.received, 0)),
      totalOutstanding: udharRound2(customers.reduce((s, c) => s + c.outstanding, 0)),
      totalExcess: udharRound2(customers.reduce((s, c) => s + c.excess, 0)),
      customers,
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getUdharCustomer = async (req, res) => {
  try {
    if (await creditLedgerOff(req.user.id)) return handleResponse(res, 403, CREDIT_LEDGER_OFF);
    const mobile = String(req.params.mobile || "").replace(/\D/g, "");
    if (!/^\d{10}$/.test(mobile)) return handleResponse(res, 400, "A valid 10-digit mobile number is required");
    const OfflineCustomer = (await import("../models/offlineCustomer.js")).default;
    const { getOfflinePaymentLog } = await import("./eventBookingController.js");
    const [bookings, saved] = await Promise.all([
      getUdharBookings(req.user.id, req.query, mobile),
      OfflineCustomer.findOne({ seller: req.user.id, mobile }).select("name address creditLimit").lean(),
    ]);
    const bills = bookings.map(getUdharBill);
    const last = bookings[bookings.length - 1]?.offlineBill?.customer || {};
    const outstanding = udharRound2(bills.reduce((s, b) => s + b.balance, 0));
    const creditLimit = Number(saved?.creditLimit) || 0;
    // Payment Statement: every amount received on these bills (mode, date & time, transaction ID), oldest first.
    // Same list as the bill's payment history; Razorpay rows show their payment id.
    const payments = bookings.flatMap((b) => [
      ...getOfflinePaymentLog(b).map((p) => ({ mode: p.mode, amount: udharRound2(p.amount), at: p.at || null, txnId: p.txnId || "" })),
      ...(b.razorpayPayments || []).filter((p) => Number(p.amount) > 0).map((p) => ({ mode: "Online", amount: udharRound2(p.amount), at: p.paidAt || null, txnId: p.paymentId || "" })),
    ].map((p) => ({ ...p, bookingId: b.bookingId })))
      .sort((a, b) => new Date(a.at || 0) - new Date(b.at || 0));
    return handleResponse(res, 200, "Udhar customer", {
      mobile,
      name: String(last.name || saved?.name || "").trim(),
      address: String(last.address || saved?.address || "").trim(),
      startDate: bookings[0]?.createdAt || null,
      creditLimit,
      creditBalance: creditLimit > 0 ? udharRound2(creditLimit - outstanding) : null,
      totalSales: udharRound2(bills.reduce((s, b) => s + b.total, 0)),
      totalReceived: udharRound2(bills.reduce((s, b) => s + b.paid, 0)),
      outstanding,
      excess: udharRound2(bills.reduce((s, b) => s + b.excess, 0)),
      bills,
      payments,
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

// POST /seller/udhar-ledger/bills/:id -> "Udhar" clicked on this offline bill: the bill is put in the Credit Ledger.
export const addBillToUdhar = async (req, res) => {
  try {
    if (await creditLedgerOff(req.user.id)) return handleResponse(res, 403, CREDIT_LEDGER_OFF);
    const id = String(req.params.id || "");
    if (!/^[a-f\d]{24}$/i.test(id)) return handleResponse(res, 400, "Invalid booking");
    const EventBooking = (await import("../models/event/EventBooking.js")).default;
    const booking = await EventBooking.findOneAndUpdate(
      { _id: id, "services.seller": req.user.id, bookingSource: "OFFLINE", offlineBill: { $exists: true } },
      { $set: { inUdharLedger: true } },
      { new: true }
    ).select("_id bookingId amountPaid overallStatus offlineBill.customer.mobile").lean();
    if (!booking) return handleResponse(res, 404, "Booking not found");
    return handleResponse(res, 200, "Bill added to Udhar", {
      _id: booking._id,
      bookingId: booking.bookingId,
      mobile: String(booking.offlineBill?.customer?.mobile || "").replace(/\D/g, ""),
      // Shown in the ledger right away (a cancelled bill is not counted).
      shown: ["CONFIRMED", "COMPLETED"].includes(booking.overallStatus),
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

// POST /seller/udhar-ledger/:mobile/receive { amount, mode: Cash | UPI | Online, razorpay?: { razorpay_order_id, razorpay_payment_id, razorpay_signature } }
// Credit Ledger "Payment Receive": one amount for the customer's whole account. It is adjusted on the due bills,
// oldest first; each bill gets its part saved the same way as a bill payment (amount paid, payment history, status).
export const receiveUdharPayment = async (req, res) => {
  try {
    if (await creditLedgerOff(req.user.id)) return handleResponse(res, 403, CREDIT_LEDGER_OFF);
    const mobile = String(req.params.mobile || "").replace(/\D/g, "");
    if (!/^\d{10}$/.test(mobile)) return handleResponse(res, 400, "A valid 10-digit mobile number is required");
    const amount = udharRound2(req.body?.amount);
    if (!(amount > 0)) return handleResponse(res, 400, "Please enter the amount received");
    const mode = ["Cash", "UPI", "Online"].includes(req.body?.mode) ? req.body.mode : "";
    if (!mode) return handleResponse(res, 400, "Please choose the payment mode");
    // Payment options from the admin (same as the offline booking checkout): Cash always; Physical Payment UPI / Razorpay only when ON.
    const seller = await Seller.findById(req.user.id).select("physicalPaymentOfflineEnabled razorpayOfflineEnabled acceptsRazorpay").lean();
    if (mode === "UPI" && !seller?.physicalPaymentOfflineEnabled) return handleResponse(res, 400, "Physical Payment UPI (Offline) is not enabled for this seller.");
    if (mode === "Online" && (seller?.razorpayOfflineEnabled ?? seller?.acceptsRazorpay) === false) return handleResponse(res, 400, "Online payment (Razorpay) is not enabled for this seller.");

    const EventBooking = (await import("../models/event/EventBooking.js")).default;
    const { getOfflineUpiPart, getOfflinePaymentLog, closeConflictingUnpaidBookings } = await import("./eventBookingController.js");
    const ids = (await getUdharBookings(req.user.id, {}, mobile)).filter((b) => getUdharBill(b).balance > 0).map((b) => b._id);
    const bills = ids.length ? await EventBooking.find({ _id: { $in: ids } }).sort({ createdAt: 1 }) : [];
    const outstanding = udharRound2(bills.reduce((s, b) => s + Math.max(0, udharRound2(b.totalAmount) - udharRound2(b.amountPaid)), 0));
    if (!(outstanding > 0)) return handleResponse(res, 400, "No balance is due for this customer");
    if (amount > outstanding + 0.01) return handleResponse(res, 400, `Amount is more than the total outstanding ₹${outstanding}`);

    // Online: the Razorpay payment is checked (this seller's order, signature, captured, same amount, not used before).
    let rzp = null;
    if (mode === "Online") {
      const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body?.razorpay || {};
      if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) return handleResponse(res, 400, "Please collect the amount with Razorpay first.");
      const crypto = (await import("crypto")).default;
      const expected = crypto.createHmac("sha256", process.env.RAZORPAY_KEY_SECRET).update(`${razorpay_order_id}|${razorpay_payment_id}`).digest("hex");
      if (expected !== razorpay_signature) return handleResponse(res, 400, "Invalid Razorpay signature");
      if (await EventBooking.exists({ "razorpayPayments.paymentId": razorpay_payment_id })) return handleResponse(res, 409, "This Razorpay payment is already used.");
      const Razorpay = (await import("razorpay")).default;
      const razorpay = new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET });
      let [order, payment] = await Promise.all([razorpay.orders.fetch(razorpay_order_id), razorpay.payments.fetch(razorpay_payment_id)]);
      if (String(order?.notes?.offlineSellerId || "") !== String(req.user.id) || payment?.order_id !== razorpay_order_id) return handleResponse(res, 400, "This payment does not belong to this seller");
      if (payment.status === "authorized" && Math.abs(udharRound2(Number(payment.amount) / 100) - amount) <= 0.01) {
        try { payment = await razorpay.payments.capture(razorpay_payment_id, payment.amount, payment.currency || "INR"); } catch { payment = await razorpay.payments.fetch(razorpay_payment_id); }
      }
      if (payment.status !== "captured") return handleResponse(res, 400, "Razorpay payment is not completed yet");
      if (Math.abs(udharRound2(Number(payment.amount) / 100) - amount) > 0.01) return handleResponse(res, 400, `Razorpay paid ₹${udharRound2(Number(payment.amount) / 100)} but the amount is ₹${amount}`);
      rzp = { paymentId: razorpay_payment_id, orderId: razorpay_order_id };
    }

    // Transaction ID of this receipt (Razorpay: its payment id), shown in the Payment Statement.
    const txnId = rzp ? rzp.paymentId : `CL-${Date.now()}`;
    const at = new Date();
    let left = amount;
    const adjusted = [];
    for (const b of bills) {
      if (!(left > 0)) break;
      const total = udharRound2(b.totalAmount);
      const before = udharRound2(b.amountPaid);
      const part = udharRound2(Math.min(left, total - before));
      if (!(part > 0)) continue;
      const upiBefore = getOfflineUpiPart(b);
      const log = getOfflinePaymentLog(b);
      b.amountPaid = udharRound2(before + part);
      if (mode === "Online") {
        b.razorpayPayments = [...(b.razorpayPayments || []), { paymentId: rzp.paymentId, orderId: rzp.orderId, amount: part, paidAt: at }];
      } else {
        b.codAmountCollected = udharRound2((Number(b.codAmountCollected) || 0) + part);
      }
      const withSeller = Math.min(b.amountPaid, udharRound2(b.codAmountCollected));
      const upi = udharRound2(upiBefore + (mode === "UPI" ? part : 0));
      b.offlineBill = {
        ...(b.offlineBill || {}),
        received: b.amountPaid,
        cash: udharRound2(withSeller - upi),
        upi,
        online: udharRound2(b.amountPaid - withSeller),
        balance: udharRound2(Math.max(0, total - b.amountPaid)),
        lastPaidAt: at,
        payments: mode === "Online" ? log : [...log, { mode, amount: part, at, txnId }],
      };
      b.markModified("offlineBill");
      if (mode !== "Online") b.paymentMode = upi > 0 && Math.abs(upi - b.amountPaid) < 0.01 ? "PHYSICAL" : "COD";
      b.paymentStatus = b.amountPaid >= total - 0.5 ? "PAID" : "ADVANCE_PAID";
      if (!b.refundBaseEventDate) { b.refundBaseEventDate = b.eventDate; b.refundBaseEventTime = b.eventTime; }
      await b.save();
      // First payment of a Requested bill: other unpaid offline bookings of that date / slot are closed (same as a bill payment).
      if (before <= 0) await closeConflictingUnpaidBookings(b, { offlineOnly: true });
      adjusted.push({ bookingId: b.bookingId, amount: part, balance: b.offlineBill.balance });
      left = udharRound2(left - part);
    }
    return handleResponse(res, 200, `₹${amount} received`, { txnId, mode, amount, adjusted });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const saveUdharCreditLimit = async (req, res) => {
  try {
    if (await creditLedgerOff(req.user.id)) return handleResponse(res, 403, CREDIT_LEDGER_OFF);
    const mobile = String(req.params.mobile || "").replace(/\D/g, "");
    if (!/^\d{10}$/.test(mobile)) return handleResponse(res, 400, "A valid 10-digit mobile number is required");
    const creditLimit = Number(req.body?.creditLimit);
    if (!Number.isFinite(creditLimit) || creditLimit < 0) return handleResponse(res, 400, "Please enter a valid credit limit");
    const OfflineCustomer = (await import("../models/offlineCustomer.js")).default;
    let customer = await OfflineCustomer.findOneAndUpdate({ seller: req.user.id, mobile }, { $set: { creditLimit: udharRound2(creditLimit) } }, { new: true }).select("mobile creditLimit").lean();
    if (!customer) {
      // Not saved as an offline customer yet: saved with the name from the latest bill.
      const [latest] = (await getUdharBookings(req.user.id, {}, mobile)).slice(-1);
      if (!latest) return handleResponse(res, 404, "Customer not found");
      const c = latest.offlineBill.customer || {};
      customer = (await OfflineCustomer.create({ seller: req.user.id, mobile, name: String(c.name || "Customer").trim() || "Customer", address: String(c.address || "").trim(), creditLimit: udharRound2(creditLimit) })).toObject();
    }
    return handleResponse(res, 200, "Credit limit saved", { mobile: customer.mobile, creditLimit: customer.creditLimit });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};
