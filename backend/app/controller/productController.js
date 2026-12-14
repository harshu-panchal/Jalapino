import mongoose from "mongoose";
import Product from "../models/product.js";
import { handleResponse } from "../utils/helper.js";
import { slugify } from "../utils/slugify.js";
import getPagination from "../utils/pagination.js";
import {
  parseCustomerCoordinates,
  getNearbySellerIdsForCustomer,
  getZoneSellerIdsForCustomer,
  getRetailVisibleSellerGroups,
  buildRetailCoverageConditions,
  isProductVisibleForRetailCustomer,
} from "../services/customerVisibilityService.js";
import {
  enqueueProductIndex,
  enqueueProductRemoval,
} from "../services/searchSyncService.js";
import { buildKey, getOrSet, getTTL, invalidate } from "../services/cacheService.js";
import logger from "../services/logger.js";
import { resolveCategoryName, resolveSellerName } from "../services/entityNameCache.js";
import {
  PRODUCT_APPROVAL_STATUS,
  getProductApprovalConfig,
  getApprovedOrLegacyFilter,
  buildApprovalStatusFilter,
  normalizeProductModerationFields,
  sanitizeApprovalNote,
  resolveProductApprovalStatus,
} from "../services/productModerationService.js";
import { buildSearchRegex } from "../utils/regex.js";

// Phase 3 P3-5: when search term is reasonably specific and the env flag
// is enabled, prefer Mongo's `name + tags` text index over case-insensitive
// regex. Default OFF — keeps existing substring-search semantics so the
// behavior of the customer-facing search bar is unchanged unless explicitly
// opted in by ops.
function isProductTextSearchEnabled() {
  return (
    String(process.env.PRODUCT_SEARCH_USE_TEXT || "false").toLowerCase() === "true"
  );
}

function buildProductListKey(queryParams) {
  const sorted = Object.keys(queryParams)
    .sort()
    .reduce((acc, k) => {
      acc[k] = String(queryParams[k] ?? "").trim().toLowerCase();
      return acc;
    }, {});
  return buildKey("catalog", "productList", JSON.stringify(sorted));
}

// Cancellation refund slabs from the seller form (FormData sends JSON string).
// Keeps only valid rows, clamps %, removes duplicate hours, sorts high -> low.
function normalizeCancellationRules(value) {
  let rows = value;
  if (typeof rows === "string") {
    try { rows = JSON.parse(rows); } catch { return []; }
  }
  if (!Array.isArray(rows)) return [];
  const byHours = new Map();
  for (const row of rows) {
    const hoursBefore = Number(row?.hoursBefore);
    const refundPercent = Number(row?.refundPercent);
    if (!Number.isFinite(hoursBefore) || hoursBefore < 0 || !Number.isFinite(refundPercent)) continue;
    byHours.set(hoursBefore, {
      refundPercent: Math.min(100, Math.max(0, refundPercent)),
      unit: row?.unit === "days" ? "days" : "hours",
    });
  }
  return [...byHours.entries()]
    .map(([hoursBefore, v]) => ({ hoursBefore, refundPercent: v.refundPercent, unit: v.unit }))
    .sort((a, b) => b.hoursBefore - a.hoursBefore);
}

function isCustomerVisibilityRequest(req) {
  const role = String(req.user?.role || "").toLowerCase();
  // Admin and seller should not be subject to location filtering
  return !role || (role !== "admin" && role !== "seller" && role !== "delivery");
}

function parseSellerIdFilters({ sellerId, sellerIds }) {
  if (typeof sellerIds === "string" && sellerIds.trim()) {
    return sellerIds
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean)
      .map(String);
  }

  if (sellerId) {
    return [String(sellerId)];
  }

  return [];
}

function makeProductSku(name, index = 1) {
  const prefix = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 5) || "item";
  return `${prefix}-${String(index).padStart(3, "0")}`;
}

async function makeUniqueProductIdentifiers({ name, slug, sku, excludeId } = {}) {
  const slugBase = slugify(slug || name) || "product";
  const skuBase = String(sku || makeProductSku(name, 1)).trim() || "item-001";
  const exclusion = excludeId ? { _id: { $ne: excludeId } } : {};
  let uniqueSlug = slugBase;
  let uniqueSku = skuBase;
  let suffix = 2;

  while (await Product.exists({ slug: uniqueSlug, ...exclusion })) {
    uniqueSlug = `${slugBase}-${suffix}`;
    suffix += 1;
  }

  suffix = 2;
  while (await Product.exists({ sku: uniqueSku, ...exclusion })) {
    uniqueSku = `${skuBase}-${suffix}`;
    suffix += 1;
  }

  return { slug: uniqueSlug, sku: uniqueSku };
}

function parseJsonIfString(value) {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

function normalizeUrl(value) {
  const normalized = String(value || "").trim();
  if (!normalized) return "";
  if (normalized.startsWith("/") || normalized.startsWith("images/") || normalized.startsWith("uploads/")) {
    return normalized;
  }
  if (!/^https?:\/\//i.test(normalized)) return "";
  return normalized;
}

function parseImageList(input) {
  const candidate = parseJsonIfString(input);
  if (Array.isArray(candidate)) {
    return candidate.map((item) => normalizeUrl(item)).filter(Boolean);
  }
  if (typeof candidate === "string" && candidate.includes(",")) {
    return candidate
      .split(",")
      .map((item) => normalizeUrl(item))
      .filter(Boolean);
  }
  const single = normalizeUrl(candidate);
  return single ? [single] : [];
}

function applyMediaFields(productData) {
  const explicitMainImage = normalizeUrl(productData.mainImage || productData.mainImageUrl);
  const galleryImages = parseImageList(productData.galleryImages);
  const genericImages = parseImageList(productData.images);

  const mergedGallery = [...galleryImages, ...genericImages].filter(Boolean);
  if (explicitMainImage) {
    productData.mainImage = explicitMainImage;
  } else if (mergedGallery.length > 0) {
    productData.mainImage = mergedGallery[0];
    mergedGallery.shift();
  } else {
    delete productData.mainImage;
  }

  if (mergedGallery.length > 0) {
    productData.galleryImages = mergedGallery;
  } else if (!Array.isArray(productData.galleryImages)) {
    productData.galleryImages = [];
  }
}

const RESTRICTED_MODERATION_FIELDS = [
  "approvalStatus",
  "approvalRequestedAt",
  "approvalReviewedAt",
  "approvalReviewedBy",
  "approvalNote",
  "lastSubmittedByRole",
];

function stripRestrictedModerationFields(payload = {}) {
  for (const field of RESTRICTED_MODERATION_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      delete payload[field];
    }
  }
}

function normalizeProductDocumentModeration(product) {
  if (!product) return product;
  return normalizeProductModerationFields(product);
}

function normalizeProductListModeration(items = []) {
  if (!Array.isArray(items)) return [];
  return items.map((item) => normalizeProductDocumentModeration(item));
}

function buildSellerPendingModerationUpdate() {
  return {
    approvalStatus: PRODUCT_APPROVAL_STATUS.PENDING,
    approvalRequestedAt: new Date(),
    approvalReviewedAt: null,
    approvalReviewedBy: null,
    approvalNote: "",
    lastSubmittedByRole: "seller",
  };
}

function buildSellerApprovedModerationUpdate() {
  return {
    approvalStatus: PRODUCT_APPROVAL_STATUS.APPROVED,
    approvalRequestedAt: null,
    approvalReviewedAt: null,
    approvalReviewedBy: null,
    approvalNote: "",
    lastSubmittedByRole: "seller",
  };
}

function buildAdminApprovedModerationUpdate(adminId, note = "") {
  return {
    approvalStatus: PRODUCT_APPROVAL_STATUS.APPROVED,
    approvalRequestedAt: null,
    approvalReviewedAt: new Date(),
    approvalReviewedBy: adminId || null,
    approvalNote: sanitizeApprovalNote(note),
    lastSubmittedByRole: "admin",
  };
}

function buildAdminRejectedModerationUpdate(adminId, note = "") {
  return {
    approvalStatus: PRODUCT_APPROVAL_STATUS.REJECTED,
    approvalRequestedAt: null,
    approvalReviewedAt: new Date(),
    approvalReviewedBy: adminId || null,
    approvalNote: sanitizeApprovalNote(note),
    lastSubmittedByRole: "admin",
  };
}

/* ===============================
   GET ALL PRODUCTS (Public/Admin)
================================ */
export const getProducts = async (req, res) => {
  try {
    const {
      search,
      category,
      subcategory,
      header,
      status,
      approvalStatus,
      sellerId,
      featured,
      categoryId,
      subcategoryId,
      headerId,
      categoryIds,
      sellerIds,
      sort,
      lat,
      lng,
      location,
      hasVideo,
      module,
    } = req.query;
    const enforceRadius = isCustomerVisibilityRequest(req);

    const query = {};
    if (search) {
      const term = String(search).trim();
      if (term) {
        if (isProductTextSearchEnabled() && term.length >= 3) {
          query.$text = { $search: term };
        } else {
          // P3-5: substring search is preserved (so customer-facing UX
          // doesn't shift) but the term is now regex-escaped to avoid
          // injection and runtime errors on `(`, `*`, etc.
          query.name = buildSearchRegex(term, { anchored: false });
        }
      }
    }

    // Support both field names for flexibility (backward compatibility)
    const finalHeaderId = header || headerId;
    const finalCategoryId = category || categoryId;
    const finalSubcategoryId = subcategory || subcategoryId;

    if (finalHeaderId && finalHeaderId !== "all") query.headerId = finalHeaderId;
    if (finalCategoryId && finalCategoryId !== "all") query.categoryId = finalCategoryId;
    if (finalSubcategoryId && finalSubcategoryId !== "all") query.subcategoryId = finalSubcategoryId;

    const requestedSellerIds = parseSellerIdFilters({ sellerId, sellerIds });
    const coords = parseCustomerCoordinates({ lat, lng });
    const isSellerSpecificRequest = requestedSellerIds.length > 0;
    
    const isPlanEventSellerProducts =
      String(module || "").toLowerCase() === "plan_my_event" && isSellerSpecificRequest;
    const shouldApplyLocationFilter =
      (enforceRadius && !isSellerSpecificRequest) || (coords.valid && !isPlanEventSellerProducts);
    
    if (enforceRadius && !isSellerSpecificRequest && !coords.valid) {
      return handleResponse(
        res,
        400,
        "lat and lng are required for customer product visibility",
      );
    }
    // Retail: who sees a product depends on the Location Coverage Type + Delivery Type
    // the seller chose for that product (from DB). Plan My Event keeps its own rules below.
    const isRetailCoverageRequest =
      shouldApplyLocationFilter && coords.valid &&
      (String(module || "").toLowerCase() !== "plan_my_event" || hasVideo === "true");
    let retailNearbySet = null;
    if (isRetailCoverageRequest) {
      const nearbySellerIds = await getNearbySellerIdsForCustomer(coords.lat, coords.lng);
      retailNearbySet = new Set(nearbySellerIds.map(String));
      const groups = await getRetailVisibleSellerGroups({ nearbySellerIds, location });
      query.$and = [...(query.$and || []), ...buildRetailCoverageConditions(groups, requestedSellerIds)];
    } else if (shouldApplyLocationFilter) {
      const nearbySellerIds = await getNearbySellerIdsForCustomer(
        coords.lat,
        coords.lng,
      );

      if (!nearbySellerIds.length) {
        return handleResponse(res, 200, "No sellers found in your area", {
          items: [],
          page: 1,
          limit: 24,
          total: 0,
          totalPages: 1,
        });
      }

      const nearbySet = new Set(nearbySellerIds.map(String));
      const finalSellerIds = requestedSellerIds.length
        ? requestedSellerIds.filter((id) => nearbySet.has(String(id)))
        : nearbySellerIds;

      if (!finalSellerIds.length) {
        return handleResponse(res, 200, "No products available in your area", {
          items: [],
          page: 1,
          limit: 24,
          total: 0,
          totalPages: 1,
        });
      }

      query.sellerId = { $in: finalSellerIds };
    }

    if (categoryIds && typeof categoryIds === "string") {
      const ids = categoryIds
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id && id !== "all");
      if (ids.length) query.categoryId = { $in: ids };
    }
    // Multiple sellers: sellerIds=id1,id2 (or single sellerId)
    if (!query.sellerId) {
      if (sellerIds && typeof sellerIds === "string") {
        const ids = sellerIds
          .split(",")
          .map((id) => id.trim())
          .filter((id) => id && id !== "all");
        if (ids.length) query.sellerId = { $in: ids };
      } else if (sellerId) {
        query.sellerId = sellerId;
      }
    }

    if (featured !== undefined) query.isFeatured = featured === "true";
    if (hasVideo === "true") {
      query.videoUrl = { $exists: true, $ne: "" };
    }

    let requestedModule = module;
    if (enforceRadius && !requestedModule) {
      requestedModule = 'retail';
    }

    // Plan My Event header search must also find ticket products (e.g. "FUN TICKET"),
    // the same way a seller's Plan My Event product list already includes them.
    const isPlanEventSearch =
      String(requestedModule || "").toLowerCase() === "plan_my_event" && Boolean(String(search || "").trim());

    if (requestedModule) {
      const Category = (await import("../models/category.js")).default;
      const targetCategories = await Category.find({ applicableModules: requestedModule }).select('_id').lean();
      const targetCatIds = targetCategories.map(c => String(c._id));
      if (targetCatIds.length > 0) {
        if (query.categoryId && query.categoryId.$in) {
          query.categoryId.$in = query.categoryId.$in.filter(id => targetCatIds.includes(id));
        } else if (query.categoryId) {
          if (!targetCatIds.includes(String(query.categoryId))) query.categoryId = "000000000000000000000000";
        } else if (requestedModule === "plan_my_event" && (isSellerSpecificRequest || isPlanEventSearch)) {
          query.$and = [
            ...(query.$and || []),
            {
              $or: [
                { categoryId: { $in: targetCatIds } },
                { tickets: { $exists: true, $ne: [] } },
              ],
            },
          ];
        } else {
          query.categoryId = { $in: targetCatIds };
        }
      } else {
        if (requestedModule === "plan_my_event" && (isSellerSpecificRequest || isPlanEventSearch)) {
          query.tickets = { $exists: true, $ne: [] };
        } else {
          query.categoryId = "000000000000000000000000";
        }
      }
    }

    // Plan My Event products must have a selected delivery type and coverage.
    // Hyperlocal products are limited to nearby sellers; Pan India products
    // are available regardless of distance.
    if (requestedModule === "plan_my_event" && isSellerSpecificRequest) {
      const nearbySellerIds = coords.valid
        ? await getNearbySellerIdsForCustomer(coords.lat, coords.lng)
        : [];
      const zoneSellerIds = location ? await getZoneSellerIdsForCustomer(location) : [];
      query.$and = [
        ...(query.$and || []),
        {
          $or: [
            { deliveryCoverage: "pan_india" },
            { deliveryCoverage: "hyperlocal", sellerId: { $in: nearbySellerIds } },
            { deliveryCoverage: "zone_wise", sellerId: { $in: zoneSellerIds } },
            { tickets: { $exists: true, $ne: [] } },
          ],
        },
        { $or: [{ isDelivery: true }, { isService: true }, { isRental: true }, { tickets: { $exists: true, $ne: [] } }] },
      ];
    }

    let finalQuery = { ...query };
    if (enforceRadius) {
      finalQuery.status = "active";
      // Customization products are private to one customer -> never in normal customer
      // lists (that customer gets them separately on the seller page).
      finalQuery.customizationRequest = null;
      finalQuery = { $and: [finalQuery, getApprovedOrLegacyFilter()] };
    } else {
      if (status && status !== "all") {
        finalQuery.status = status;
      }
      if (approvalStatus && String(approvalStatus).trim().toLowerCase() !== "all") {
        const moderationFilter = buildApprovalStatusFilter(approvalStatus);
        if (Object.keys(moderationFilter).length > 0) {
          finalQuery = { $and: [finalQuery, moderationFilter] };
        }
      }
    }

    const { page, limit, skip } = getPagination(req, {
      defaultLimit: 24,
      maxLimit: 100,
    });

    const sortMap = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      "name-asc": { name: 1, createdAt: -1 },
      "name-desc": { name: -1, createdAt: -1 },
      "price-asc": { price: 1, createdAt: -1 },
      "price-desc": { price: -1, createdAt: -1 },
      "stock-asc": { stock: 1, createdAt: -1 },
      "stock-desc": { stock: -1, createdAt: -1 },
    };
    const sortQuery = sortMap[String(sort || "newest").toLowerCase()] || sortMap.newest;

    const fetchFn = async () => {
      const [rawProducts, total] = await Promise.all([
        Product.find(finalQuery)
        .select(
            "name slug description sku price salePrice stock brand weight mainImage galleryImages headerId categoryId subcategoryId sellerId status approvalStatus approvalRequestedAt approvalReviewedAt approvalReviewedBy approvalNote lastSubmittedByRole isFeatured variants tickets ticketingSystem videoUrl createdAt deliveryCoverage isDelivery isService isRental colors cancellationPolicy cancellationRules hsnId gstType",
          )
          // No .populate() — names resolved via cache-backed entityNameCache
          // (HSN only: GST % for Plan My Event prices — inclusive / exclusive)
          .populate("hsnId", "hsnCode gstPercentage status")
          .sort(sortQuery)
          .skip(skip)
          .limit(limit)
          .lean(),
        Product.countDocuments(finalQuery),
      ]);

      // Collect unique category IDs (headerId, categoryId, subcategoryId) and seller IDs
      const categoryIdSet = new Set();
      const sellerIdSet = new Set();
      for (const p of rawProducts) {
        if (p.headerId) categoryIdSet.add(String(p.headerId));
        if (p.categoryId) categoryIdSet.add(String(p.categoryId));
        if (p.subcategoryId) categoryIdSet.add(String(p.subcategoryId));
        if (p.sellerId) sellerIdSet.add(String(p.sellerId));
      }

      // Resolve names in parallel via cache-backed service
      const [categoryEntries, sellerEntries] = await Promise.all([
        Promise.all(
          [...categoryIdSet].map(async (id) => [id, await resolveCategoryName(id)]),
        ),
        Promise.all(
          [...sellerIdSet].map(async (id) => [id, await resolveSellerName(id)]),
        ),
      ]);

      const nameMap = Object.fromEntries([...categoryEntries, ...sellerEntries]);

      // Enrich products to match the shape previously returned by .populate()
      const products = rawProducts.map((p) => ({
        ...p,
        headerId: p.headerId
          ? { _id: p.headerId, name: nameMap[String(p.headerId)] ?? null }
          : null,
        categoryId: p.categoryId
          ? { _id: p.categoryId, name: nameMap[String(p.categoryId)] ?? null }
          : null,
        subcategoryId: p.subcategoryId
          ? { _id: p.subcategoryId, name: nameMap[String(p.subcategoryId)] ?? null }
          : null,
        sellerId: p.sellerId
          ? { _id: p.sellerId, shopName: nameMap[String(p.sellerId)] ?? null }
          : null,
        // Shown by coverage (Pan India / Zone) but the seller is outside the customer's
        // delivery radius: normal rider delivery can't book it yet (courier not live).
        ...(retailNearbySet ? { courierDeliveryComingSoon: Boolean(p.sellerId) && !retailNearbySet.has(String(p.sellerId)) } : {}),
      }));

      // If a search query is present and sorting is default/newest, sort by brand relevance (Flipkart style)
      if (search && (!sort || sort === "newest")) {
        const queryLower = String(search).toLowerCase().trim();
        const words = queryLower.split(/\s+/).filter(Boolean);
        if (words.length > 0) {
          const brand = words[0];
          const restWords = words.slice(1);

          products.sort((a, b) => {
            const nameA = (a.name || "").toLowerCase();
            const nameB = (b.name || "").toLowerCase();

            const getScore = (name) => {
              let score = 0;
              if (words.length > 1) {
                const hasBrand = name.includes(brand);
                const matchesRest = restWords.every((w) => name.includes(w));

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
                  const matchedCount = words.filter((w) => name.includes(w)).length;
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
        }
      }

      return {
        items: normalizeProductListModeration(products),
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
      };
    };

    const role = String(req.user?.role || "").toLowerCase();
    const shouldCache = !role || (role !== "admin" && role !== "seller");

    const result = shouldCache
      ? await getOrSet(buildProductListKey(req.query), fetchFn, getTTL("productList"))
      : await fetchFn();

    return handleResponse(res, 200, "Products fetched successfully", result);
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   GET SELLER PRODUCTS
================================ */
export const getSellerProducts = async (req, res) => {
  try {
    const sellerId = req.user.id;
    const { stockStatus, sort, approvalStatus } = req.query;
    const { page, limit, skip } = getPagination(req, {
      defaultLimit: 20,
      maxLimit: 100,
    });

    // Customization products whose customer's event is completed leave the product list
    // (they stay in the seller's Customizations section).
    const completedCustomizationIds = await getCompletedCustomizationProductIds({ sellerId });
    const baseSellerQuery = completedCustomizationIds.length
      ? { sellerId, _id: { $nin: completedCustomizationIds } }
      : { sellerId };
    const query = { ...baseSellerQuery };
    if (stockStatus === "in") {
      query.stock = { $gt: 0 };
    } else if (stockStatus === "out") {
      query.stock = 0;
    }

    if (approvalStatus && String(approvalStatus).trim().toLowerCase() !== "all") {
      const approvalFilter = buildApprovalStatusFilter(approvalStatus);
      if (Object.keys(approvalFilter).length > 0) {
        Object.assign(query, approvalFilter);
      }
    }

    const sortMap = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      "name-asc": { name: 1, createdAt: -1 },
      "name-desc": { name: -1, createdAt: -1 },
      "price-asc": { price: 1, createdAt: -1 },
      "price-desc": { price: -1, createdAt: -1 },
      "stock-asc": { stock: 1, createdAt: -1 },
      "stock-desc": { stock: -1, createdAt: -1 },
    };
    const sortQuery = sortMap[String(sort || "newest").toLowerCase()] || sortMap.newest;

    const [
      products,
      total,
      totalAll,
      activeCount,
      lowStockCount,
      outOfStockCount,
      pendingCount,
      approvedCount,
      rejectedCount,
    ] = await Promise.all([
      Product.find(query)
        .select(
          "name slug description sku price salePrice stock lowStockAlert brand weight mainImage galleryImages headerId categoryId subcategoryId sellerId status approvalStatus approvalRequestedAt approvalReviewedAt approvalReviewedBy approvalNote lastSubmittedByRole isFeatured variants tickets ticketingSystem videoUrl createdAt customizationRequest customizationCustomer",
        )
        .populate("headerId", "name")
        .populate("categoryId", "name")
        .populate("subcategoryId", "name")
        .populate("sellerId", "shopName")
        .sort(sortQuery)
        .skip(skip)
        .limit(limit)
        .lean(),
      Product.countDocuments(query),
      Product.countDocuments(baseSellerQuery),
      Product.countDocuments({ ...baseSellerQuery, status: "active" }),
      Product.countDocuments({
        ...baseSellerQuery,
        $expr: {
          $and: [
            {
              $gt: [
                {
                  $convert: {
                    input: "$stock",
                    to: "double",
                    onError: 0,
                    onNull: 0,
                  },
                },
                0,
              ],
            },
            {
              $lte: [
                {
                  $convert: {
                    input: "$stock",
                    to: "double",
                    onError: 0,
                    onNull: 0,
                  },
                },
                {
                  $let: {
                    vars: {
                      rawThreshold: {
                        $convert: {
                          input: "$lowStockAlert",
                          to: "double",
                          onError: 0,
                          onNull: 0,
                        },
                      },
                    },
                    in: {
                      $cond: [{ $gt: ["$$rawThreshold", 0] }, "$$rawThreshold", 5],
                    },
                  },
                },
              ],
            },
          ],
        },
      }),
      Product.countDocuments({ ...baseSellerQuery, stock: 0 }),
      Product.countDocuments({
        ...baseSellerQuery,
        approvalStatus: PRODUCT_APPROVAL_STATUS.PENDING,
      }),
      Product.countDocuments({
        ...baseSellerQuery,
        $and: [
          { ...baseSellerQuery },
          buildApprovalStatusFilter(PRODUCT_APPROVAL_STATUS.APPROVED),
        ],
      }),
      Product.countDocuments({
        ...baseSellerQuery,
        approvalStatus: PRODUCT_APPROVAL_STATUS.REJECTED,
      }),
    ]);

    return handleResponse(res, 200, "Seller products fetched", {
      items: normalizeProductListModeration(products),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
      summary: {
        total: totalAll,
        active: activeCount,
        lowStock: lowStockCount,
        outOfStock: outOfStockCount,
        pending: pendingCount,
        approved: approvedCount,
        rejected: rejectedCount,
      },
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   CREATE PRODUCT
================================ */
// Customization products (matching productFilter) whose event is COMPLETED, i.e. a completed
// booking contains them. Used to remove them from the customer app and the seller's list.
export const getCompletedCustomizationProductIds = async (productFilter = {}) => {
  const customizationProducts = await Product.find({ ...productFilter, customizationRequest: { $ne: null } }).select("_id").lean();
  if (customizationProducts.length === 0) return [];
  const ids = customizationProducts.map((p) => p._id);
  const EventBooking = (await import("../models/event/EventBooking.js")).default;
  const completed = await EventBooking.distinct("selectedProducts.productId", {
    overallStatus: "COMPLETED",
    "selectedProducts.productId": { $in: ids },
  });
  const completedSet = new Set(completed.map(String));
  return ids.filter((id) => completedSet.has(String(id)));
};

// Customization product: link to the seller's APPROVED Customization & Quotation request.
// rawId undefined -> not sent (keep as is); "" -> remove the link; id -> link (validated).
const resolveCustomizationLink = async (rawId, sellerId) => {
  if (rawId === undefined) return { skip: true };
  const id = String(rawId || "").trim();
  if (!id || id === "null" || id === "undefined") return { clear: true };
  if (!mongoose.Types.ObjectId.isValid(id)) return { error: "Invalid customization request" };
  const CustomizationRequest = (await import("../models/event/CustomizationRequest.js")).default;
  const request = await CustomizationRequest.findById(id).select("seller customer status").lean();
  if (!request || String(request.seller) !== String(sellerId)) {
    return { error: "Customization request not found for this seller" };
  }
  if (!["APPROVED", "CONFIRMED", "COMPLETED"].includes(request.status)) {
    return { error: "The customer has not approved the quotation for this customization request yet." };
  }
  return { request };
};

export const createProduct = async (req, res) => {
  try {
    const role = String(req.user?.role || "").toLowerCase();
    const productData = { ...req.body };
    stripRestrictedModerationFields(productData);
    // Customization link is set only from a validated request (never directly from the client).
    delete productData.customizationRequest;
    delete productData.customizationCustomer;
    const customizationRequestId = productData.customizationRequestId;
    delete productData.customizationRequestId;

    if (role === "admin") {
      if (!productData.sellerId) {
        return handleResponse(res, 400, "sellerId is required for admin-created products");
      }
    } else {
      productData.sellerId = req.user.id;
    }

    // Handle multipart files (mainImage and galleryImages)
    const files = req.files || [];
    if (files.length > 0) {
      const galleryUrls = [];
      for (const file of files) {
        const imageUrl = `/images/products/${file.filename}`;
        if (file.fieldname === "mainImage") productData.mainImage = imageUrl;
        else if (file.fieldname === "galleryImages") galleryUrls.push(imageUrl);
      }
      if (galleryUrls.length > 0) {
        productData.galleryImages = galleryUrls;
      }
    }

    // Parse JSON fields if they come as strings from FormData
    if (typeof productData.variants === "string") {
      try {
        productData.variants = JSON.parse(productData.variants);
      } catch (e) {
        logger.error("Failed to parse variants JSON", {
          scope: "createProduct",
          error: e,
        });
      }
    }
    if (typeof productData.tags === "string" && productData.tags.startsWith("[")) {
      try {
        productData.tags = JSON.parse(productData.tags);
      } catch (e) {
        // Not JSON, keep as is
      }
    }
    if (productData.cancellationRules !== undefined) {
      productData.cancellationRules = normalizeCancellationRules(productData.cancellationRules);
    }

    if (!productData.name) {
      return handleResponse(res, 400, "Product name is required");
    }

    // Auto-generate slug
    if (!productData.slug || productData.slug.trim() === "") {
      productData.slug = slugify(productData.name);
    } else {
      productData.slug = slugify(productData.slug);
    }

    productData.description =
      typeof productData.description === "string"
        ? productData.description.trim()
        : productData.description || "";

    // Auto-generate product SKU if missing
    if (!productData.sku || String(productData.sku).trim() === "") {
      productData.sku = makeProductSku(productData.name, 1);
    }

    Object.assign(productData, await makeUniqueProductIdentifiers(productData));

    applyMediaFields(productData);

    // Handle tags if string
    if (typeof productData.tags === "string") {
      productData.tags = productData.tags.split(",").map((tag) => tag.trim());
    }

    // Handle deliveryCoverage if string (multipart/form-data sends as string)
    if (typeof productData.deliveryCoverage === "string") {
      try {
        productData.deliveryCoverage = JSON.parse(productData.deliveryCoverage);
      } catch (e) {
        productData.deliveryCoverage = [];
      }
    }

    // Handle colors if string
    if (typeof productData.colors === "string") {
      try {
        productData.colors = JSON.parse(productData.colors);
      } catch (e) {
        productData.colors = [];
      }
    }

    if (typeof productData.facilities === "string") {
      try {
        productData.facilities = JSON.parse(productData.facilities);
      } catch (e) {
        productData.facilities = [];
      }
    }

    // Handle variants if string (multipart/form-data sends as string)
    if (typeof productData.variants === "string") {
      try {
        productData.variants = JSON.parse(productData.variants);
      } catch (e) {
        productData.variants = [];
      }
    }

    // Handle tickets if string
    if (typeof productData.tickets === "string") {
      try {
        productData.tickets = JSON.parse(productData.tickets);
      } catch (e) {
        productData.tickets = [];
      }
    }

    if (Array.isArray(productData.variants)) {
      productData.variants = productData.variants.map((variant, idx) => ({
        ...variant,
        sku:
          variant?.sku && String(variant.sku).trim()
            ? variant.sku
            : makeProductSku(productData.name, idx + 1),
      }));
    }

    let moderationUpdate = {};
    let successMessage = "Product created successfully";

    if (role === "admin") {
      moderationUpdate = buildAdminApprovedModerationUpdate(req.user?.id || null);
    } else {
      const approvalConfig = await getProductApprovalConfig();
      if (approvalConfig.sellerCreateRequiresApproval) {
        moderationUpdate = buildSellerPendingModerationUpdate();
        successMessage = "Product submitted for admin approval";
      } else {
        moderationUpdate = buildSellerApprovedModerationUpdate();
      }
    }
    Object.assign(productData, moderationUpdate);

    // Customization product (for one customer's approved quotation): linked + shown to that
    // customer right away (no admin approval wait - it is private to that customer).
    const customizationLink = await resolveCustomizationLink(customizationRequestId, productData.sellerId);
    if (customizationLink.error) return handleResponse(res, 400, customizationLink.error);
    if (customizationLink.request) {
      productData.customizationRequest = customizationLink.request._id;
      productData.customizationCustomer = customizationLink.request.customer;
      if (role !== "admin") Object.assign(productData, buildSellerApprovedModerationUpdate());
      successMessage = "Customization product created. It is shown only to this customer.";
    }

    const product = await Product.create(productData);

    // Customization product ready -> tell that customer (opens the seller's Plan My Event page).
    if (product && customizationLink.request) {
      try {
        const [{ emitCustomerNotification }, Seller] = await Promise.all([
          import("../modules/notifications/notification.service.js"),
          import("../models/seller.js").then((m) => m.default),
        ]);
        const seller = await Seller.findById(product.sellerId).select("shopName name").lean();
        emitCustomerNotification("EVENT_CUSTOMIZATION_CUSTOMER", {
          userId: customizationLink.request.customer,
          requestId: customizationLink.request._id,
          message: `Your customization product "${product.name}" is ready. Add it and book it on the seller's page.`,
          data: { sellerId: String(product.sellerId), sellerName: seller?.shopName || seller?.name || "" },
        });
      } catch (notifyErr) {
        logger.error("Customization product notification failed", { scope: "createProduct", error: notifyErr });
      }
    }

    if (product && product._id) {
      // Enqueue search indexing asynchronously
      await enqueueProductIndex(product._id.toString());
      await invalidate(`cache:catalog:product:${product._id.toString()}`);
    }

    try {
      await invalidate(buildKey("catalog", "productList", "*"));
      await invalidate("cache:offersections:public:*");
    } catch (cacheErr) {
      logger.error("Cache invalidation error", {
        scope: "createProduct",
        error: cacheErr,
      });
    }

    return handleResponse(
      res,
      201,
      successMessage,
      normalizeProductDocumentModeration(product?.toObject?.() || product),
    );
  } catch (error) {
    logger.error("Create Product Error", { scope: "createProduct", error });
    if (error.code === 11000) {
      return handleResponse(res, 400, "Slug or SKU already exists");
    }
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   UPDATE PRODUCT
================================ */
export const updateProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const sellerId = req.user.id;
    const role = String(req.user.role || "").toLowerCase();
    const productData = { ...req.body };
    stripRestrictedModerationFields(productData);
    if (Object.prototype.hasOwnProperty.call(productData, "sellerId")) {
      delete productData.sellerId;
    }
    // Customization link is set only from a validated request (never directly from the client).
    delete productData.customizationRequest;
    delete productData.customizationCustomer;
    const customizationRequestId = productData.customizationRequestId;
    delete productData.customizationRequestId;

    // Handle multipart files (mainImage and galleryImages)
    const files = req.files || [];
    if (files.length > 0) {
      const galleryUrls = [];
      for (const file of files) {
        const imageUrl = `/images/products/${file.filename}`;
        if (file.fieldname === "mainImage") productData.mainImage = imageUrl;
        else if (file.fieldname === "galleryImages") galleryUrls.push(imageUrl);
      }
      if (galleryUrls.length > 0) productData.galleryImages = galleryUrls;
    }

    // Parse JSON fields
    if (typeof productData.variants === "string") {
      try {
        productData.variants = JSON.parse(productData.variants);
      } catch (e) {
        logger.error("Failed to parse variants JSON during update", {
          scope: "updateProduct",
          error: e,
        });
      }
    }
    if (typeof productData.tags === "string" && productData.tags.startsWith("[")) {
      try {
        productData.tags = JSON.parse(productData.tags);
      } catch (e) {
        // Not JSON, keep as is
      }
    }
    if (productData.cancellationRules !== undefined) {
      productData.cancellationRules = normalizeCancellationRules(productData.cancellationRules);
    }

    // Handle deliveryCoverage if string (multipart/form-data sends as string)
    if (typeof productData.deliveryCoverage === "string") {
      try {
        productData.deliveryCoverage = JSON.parse(productData.deliveryCoverage);
      } catch (e) {
        productData.deliveryCoverage = [];
      }
    }

    // Handle colors if string
    if (typeof productData.colors === "string") {
      try {
        productData.colors = JSON.parse(productData.colors);
      } catch (e) {
        productData.colors = [];
      }
    }

    if (typeof productData.facilities === "string") {
      try {
        productData.facilities = JSON.parse(productData.facilities);
      } catch (e) {
        productData.facilities = [];
      }
    }

    // Admin bypasses sellerId check
    const query = role === "admin" ? { _id: id } : { _id: id, sellerId };
    const product = await Product.findOne(query);

    if (!product) {
      return handleResponse(res, 404, "Product not found or unauthorized");
    }

    if (productData.name) {
      if (!productData.slug || productData.slug.trim() === "") {
        productData.slug = slugify(productData.name);
      } else {
        productData.slug = slugify(productData.slug);
      }
    }

    if (productData.description !== undefined) {
      productData.description =
        typeof productData.description === "string"
          ? productData.description.trim()
          : productData.description || "";
    }

    const skuBaseName = productData.name || product.name;
    if (!productData.sku || String(productData.sku).trim() === "") {
      productData.sku = product.sku || makeProductSku(skuBaseName, 1);
    }

    Object.assign(productData, await makeUniqueProductIdentifiers({
      name: skuBaseName,
      slug: productData.slug || product.slug,
      sku: productData.sku || product.sku,
      excludeId: product._id,
    }));

    if (productData.mainImage === undefined) productData.mainImage = product.mainImage;
    if (productData.galleryImages === undefined) {
      productData.galleryImages = product.galleryImages || [];
    } else if ((req.files || []).some((file) => file.fieldname === "galleryImages")) {
      productData.galleryImages = [...(product.galleryImages || []), ...productData.galleryImages];
    }
    applyMediaFields(productData);

    if (typeof productData.tags === "string") {
      productData.tags = productData.tags.split(",").map((tag) => tag.trim());
    }

    if (typeof productData.variants === "string") {
      try {
        productData.variants = JSON.parse(productData.variants);
      } catch (e) {
        // keep existing if invalid?
      }
    }

    if (typeof productData.tickets === "string") {
      try {
        productData.tickets = JSON.parse(productData.tickets);
      } catch (e) {
        // keep existing
      }
    }

    if (Array.isArray(productData.variants)) {
      productData.variants = productData.variants.map((variant, idx) => ({
        ...variant,
        sku:
          variant?.sku && String(variant.sku).trim()
            ? variant.sku
            : makeProductSku(skuBaseName, idx + 1),
      }));
    }

    let moderationUpdate = {};
    let successMessage = "Product updated successfully";

    if (role === "admin") {
      moderationUpdate = buildAdminApprovedModerationUpdate(req.user?.id || null);
    } else {
      const approvalConfig = await getProductApprovalConfig();
      if (approvalConfig.sellerEditRequiresApproval) {
        moderationUpdate = buildSellerPendingModerationUpdate();
        successMessage = "Product changes submitted for admin approval";
      } else {
        moderationUpdate = buildSellerApprovedModerationUpdate();
      }
    }
    Object.assign(productData, moderationUpdate);

    // Customization product link (toggle ON + request chosen / toggle OFF).
    const customizationLink = await resolveCustomizationLink(customizationRequestId, product.sellerId);
    if (customizationLink.error) return handleResponse(res, 400, customizationLink.error);
    if (customizationLink.clear) {
      productData.customizationRequest = null;
      productData.customizationCustomer = null;
    } else if (customizationLink.request) {
      productData.customizationRequest = customizationLink.request._id;
      productData.customizationCustomer = customizationLink.request.customer;
    }
    const staysCustomization = Boolean(customizationLink.request || (customizationLink.skip && product.customizationRequest));
    if (staysCustomization && role !== "admin") Object.assign(productData, buildSellerApprovedModerationUpdate());

    const updatedProduct = await Product.findByIdAndUpdate(
      id,
      { $set: productData },
      { new: true, runValidators: true },
    );

    // Enqueue search indexing asynchronously
    await enqueueProductIndex(id);
    await invalidate(`cache:catalog:product:${id}`);

    try {
      await invalidate(buildKey("catalog", "productList", "*"));
      await invalidate("cache:offersections:public:*");
    } catch (cacheErr) {
      logger.error("Cache invalidation error", {
        scope: "updateProduct",
        error: cacheErr,
      });
    }

    return handleResponse(
      res,
      200,
      successMessage,
      normalizeProductDocumentModeration(updatedProduct?.toObject?.() || updatedProduct),
    );
  } catch (error) {
    logger.error("Update Product Error", { scope: "updateProduct", error });
    if (error.name === "ValidationError") {
      return handleResponse(
        res,
        400,
        Object.values(error.errors)
          .map((e) => e.message)
          .join(", "),
      );
    }
    if (error.name === "CastError") {
      return handleResponse(res, 400, `Invalid ${error.path}: ${error.value}`);
    }
    if (error.code === 11000) {
      return handleResponse(res, 400, "Slug or SKU already exists");
    }
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   DELETE PRODUCT
================================ */
export const deleteProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const sellerId = req.user.id;
    const role = req.user.role;

    const query = role === "admin" ? { _id: id } : { _id: id, sellerId };
    const product = await Product.findOneAndDelete(query);

    if (!product) {
      return handleResponse(res, 404, "Product not found or unauthorized");
    }

    // Enqueue search index removal asynchronously
    await enqueueProductRemoval(id);
    await invalidate(`cache:catalog:product:${id}`);

    try {
      await invalidate(buildKey("catalog", "productList", "*"));
      await invalidate("cache:offersections:public:*");
    } catch (cacheErr) {
      logger.error("Cache invalidation error", {
        scope: "deleteProduct",
        error: cacheErr,
      });
    }

    return handleResponse(res, 200, "Product deleted successfully");
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   GET SINGLE PRODUCT
================================ */
export const getSellerProductById = async (req, res) => {
  try {
    const product = await Product.findOne({ _id: req.params.id, sellerId: req.user.id })
      .populate("headerId", "name")
      .populate("categoryId", "name")
      .populate("subcategoryId", "name")
      .lean();

    if (!product) {
      return handleResponse(res, 404, "Product not found or unauthorized");
    }

    return handleResponse(
      res,
      200,
      "Seller product details fetched",
      normalizeProductDocumentModeration(product),
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const getProductById = async (req, res) => {
  try {
    const { id } = req.params;
    const enforceRadius = isCustomerVisibilityRequest(req);

    let nearbySellerSet = null;
    let retailGroups = null;
    const coords = parseCustomerCoordinates(req.query || {});
    if (enforceRadius) {
      if (!coords.valid) {
        return handleResponse(
          res,
          400,
          "lat and lng are required for customer product visibility",
        );
      }
      const nearbySellerIds = await getNearbySellerIdsForCustomer(
        coords.lat,
        coords.lng,
      );
      nearbySellerSet = new Set(nearbySellerIds.map(String));
      retailGroups = await getRetailVisibleSellerGroups({ nearbySellerIds, location: req.query?.location || "" });
    }

    const cacheKey = buildKey("catalog", "product", id);
    const product = await getOrSet(
      cacheKey,
      async () =>
        Product.findById(id)
          .select(
            "name slug description sku price salePrice stock lowStockAlert brand weight mainImage galleryImages headerId categoryId subcategoryId sellerId status approvalStatus approvalRequestedAt approvalReviewedAt approvalReviewedBy approvalNote lastSubmittedByRole isFeatured variants tickets ticketingSystem videoUrl createdAt deliveryCoverage isDelivery isService isRental",
          )
          .populate("headerId", "name")
          .populate("categoryId", "name")
          .populate("subcategoryId", "name")
          .populate("sellerId", "shopName name address ticketSystemEnabled addonDecorationEnabled addonDecorationPrice addonBridalEnabled addonBridalPrice addonCateringEnabled addonCateringPrice acceptsCOD acceptsRazorpay physicalPaymentEnabled paymentQrCode paymentUpiId shopTimingsEnabled shopOpeningTime shopClosingTime shopClosedDates childTicketPolicyEnabled childFreeAgeLimit childMaxAge childTicketPrice ticketCancellationBufferEnabled ticketCancellationBuffer ticketCancellationBufferUnit advanceBookingBufferEnabled advanceBookingBuffer advanceBookingBufferUnit advanceBookingBufferTime")
          .lean(),
      getTTL("product"),
    );

    if (!product) {
      return handleResponse(res, 404, "Product not found");
    }

    if (enforceRadius) {
      const approvalState = resolveProductApprovalStatus(product);
      if (product.status !== "active" || approvalState !== PRODUCT_APPROVAL_STATUS.APPROVED) {
        return handleResponse(res, 404, "Product not found");
      }
    }

    if (enforceRadius) {
      const sellerIdForProduct = String(product?.sellerId?._id || product?.sellerId);
      // Ticket / event products keep the old radius rule; retail products follow their coverage type.
      const isTicketProduct = Array.isArray(product?.tickets) && product.tickets.length > 0;
      const visible = isTicketProduct
        ? Boolean(nearbySellerSet && nearbySellerSet.has(sellerIdForProduct))
        : Boolean(retailGroups && isProductVisibleForRetailCustomer(product, retailGroups));
      if (!visible) {
        return handleResponse(res, 404, "Product not available in your area");
      }
    }

    const productPayload = { ...normalizeProductDocumentModeration(product) }; // copy: never change the cached product
    if (enforceRadius && nearbySellerSet && !(Array.isArray(product?.tickets) && product.tickets.length > 0)) {
      productPayload.courierDeliveryComingSoon = !nearbySellerSet.has(String(product?.sellerId?._id || product?.sellerId));
    }
    return handleResponse(
      res,
      200,
      "Product details fetched",
      productPayload,
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   ADMIN MODERATION LIST
================================ */
export const getModerationProducts = async (req, res) => {
  try {
    const {
      approvalStatus = "all",
      status = "all",
      search = "",
      sellerId,
      category,
      categoryId,
      subcategory,
      subcategoryId,
      header,
      headerId,
      sort = "newest",
    } = req.query;
    const { page, limit, skip } = getPagination(req, {
      defaultLimit: 25,
      maxLimit: 100,
    });

    const baseQuery = {};
    if (status && status !== "all") {
      baseQuery.status = status;
    }
    if (sellerId && sellerId !== "all") {
      baseQuery.sellerId = sellerId;
    }

    const finalHeaderId = header || headerId;
    const finalCategoryId = category || categoryId;
    const finalSubcategoryId = subcategory || subcategoryId;
    if (finalHeaderId && finalHeaderId !== "all") {
      baseQuery.headerId = finalHeaderId;
    }
    if (finalCategoryId && finalCategoryId !== "all") {
      baseQuery.categoryId = finalCategoryId;
    }
    if (finalSubcategoryId && finalSubcategoryId !== "all") {
      baseQuery.subcategoryId = finalSubcategoryId;
    }

    if (search && String(search).trim()) {
      const term = String(search).trim();
      if (isProductTextSearchEnabled() && term.length >= 3) {
        baseQuery.$text = { $search: term };
      } else {
        // P3-5: same substring semantics, now safely escaped.
        const safe = buildSearchRegex(term, { anchored: false });
        baseQuery.$or = [
          { name: safe },
          { slug: safe },
          { sku: safe },
        ];
      }
    }

    let moderatedQuery = { ...baseQuery };
    const approvalFilter = buildApprovalStatusFilter(approvalStatus);
    if (Object.keys(approvalFilter).length > 0) {
      moderatedQuery = { $and: [moderatedQuery, approvalFilter] };
    }

    const sortMap = {
      newest: { createdAt: -1 },
      oldest: { createdAt: 1 },
      "name-asc": { name: 1, createdAt: -1 },
      "name-desc": { name: -1, createdAt: -1 },
      "price-asc": { price: 1, createdAt: -1 },
      "price-desc": { price: -1, createdAt: -1 },
    };
    const sortQuery = sortMap[String(sort || "newest").toLowerCase()] || sortMap.newest;

    const [items, total, allCount, pendingCount, approvedCount, rejectedCount] =
      await Promise.all([
        Product.find(moderatedQuery)
          .select(
            "name slug description sku price salePrice stock lowStockAlert brand weight mainImage galleryImages headerId categoryId subcategoryId sellerId status approvalStatus approvalRequestedAt approvalReviewedAt approvalReviewedBy approvalNote lastSubmittedByRole isFeatured variants tickets ticketingSystem videoUrl createdAt",
          )
          .populate("headerId", "name")
          .populate("categoryId", "name")
          .populate("subcategoryId", "name")
          .populate("sellerId", "shopName name")
          .populate("approvalReviewedBy", "name email")
          .sort(sortQuery)
          .skip(skip)
          .limit(limit)
          .lean(),
        Product.countDocuments(moderatedQuery),
        Product.countDocuments(baseQuery),
        Product.countDocuments({
          ...baseQuery,
          approvalStatus: PRODUCT_APPROVAL_STATUS.PENDING,
        }),
        Product.countDocuments({
          $and: [
            { ...baseQuery },
            buildApprovalStatusFilter(PRODUCT_APPROVAL_STATUS.APPROVED),
          ],
        }),
        Product.countDocuments({
          ...baseQuery,
          approvalStatus: PRODUCT_APPROVAL_STATUS.REJECTED,
        }),
      ]);

    return handleResponse(res, 200, "Moderation products fetched", {
      items: normalizeProductListModeration(items),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
      counts: {
        all: allCount,
        pending: pendingCount,
        approved: approvedCount,
        rejected: rejectedCount,
      },
    });
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

/* ===============================
   ADMIN MODERATION ACTIONS
================================ */
export const approveProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const note = req.body?.approvalNote ?? req.body?.note ?? "";
    const moderationUpdate = buildAdminApprovedModerationUpdate(
      req.user?.id || null,
      note,
    );

    const updated = await Product.findByIdAndUpdate(
      id,
      { $set: moderationUpdate },
      { new: true, runValidators: true },
    )
      .populate("headerId", "name")
      .populate("categoryId", "name")
      .populate("subcategoryId", "name")
      .populate("sellerId", "shopName name")
      .populate("approvalReviewedBy", "name email");

    if (!updated) {
      return handleResponse(res, 404, "Product not found");
    }

    await enqueueProductIndex(id);
    await invalidate(`cache:catalog:product:${id}`);
    await invalidate(buildKey("catalog", "productList", "*"));
    await invalidate("cache:offersections:public:*");

    return handleResponse(
      res,
      200,
      "Product approved successfully",
      normalizeProductDocumentModeration(updated?.toObject?.() || updated),
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};

export const rejectProduct = async (req, res) => {
  try {
    const { id } = req.params;
    const note = req.body?.approvalNote ?? req.body?.note ?? "";
    const moderationUpdate = buildAdminRejectedModerationUpdate(
      req.user?.id || null,
      note,
    );

    const updated = await Product.findByIdAndUpdate(
      id,
      { $set: moderationUpdate },
      { new: true, runValidators: true },
    )
      .populate("headerId", "name")
      .populate("categoryId", "name")
      .populate("subcategoryId", "name")
      .populate("sellerId", "shopName name")
      .populate("approvalReviewedBy", "name email");

    if (!updated) {
      return handleResponse(res, 404, "Product not found");
    }

    await enqueueProductIndex(id);
    await invalidate(`cache:catalog:product:${id}`);
    await invalidate(buildKey("catalog", "productList", "*"));
    await invalidate("cache:offersections:public:*");

    return handleResponse(
      res,
      200,
      "Product rejected successfully",
      normalizeProductDocumentModeration(updated?.toObject?.() || updated),
    );
  } catch (error) {
    return handleResponse(res, 500, error.message);
  }
};
