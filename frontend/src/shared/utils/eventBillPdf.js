import { toast } from 'sonner';
import { resolveImageUrl } from '@/core/utils/imageUtils';

// Image (DB link) -> JPEG for the PDF (white background). null if it can't be loaded.
export const loadBillImage = (path, maxSide = 1200, quality = 0.75) => new Promise((resolve) => {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        const timer = setTimeout(() => resolve(null), 15000);
        img.onload = () => {
            clearTimeout(timer);
            try {
                const s = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
                const c = document.createElement('canvas');
                c.width = Math.max(1, Math.round(img.naturalWidth * s));
                c.height = Math.max(1, Math.round(img.naturalHeight * s));
                const ctx = c.getContext('2d');
                ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height);
                ctx.drawImage(img, 0, 0, c.width, c.height);
                resolve({ data: c.toDataURL('image/jpeg', quality), w: c.width, h: c.height });
            } catch { resolve(null); } // photo server does not allow it
        };
        img.onerror = () => { clearTimeout(timer); resolve(null); };
        img.src = String(path).startsWith('data:') ? path : resolveImageUrl(path);
});

// Bill / quotation PDF: each product's main cover photo (DB), once per product, on pages after the bill.
// small: lighter photos (quotation PDF is saved in the DB). Returns how many photos could not be added.
export const addProductCoverPages = async (doc, items = [], { small = false } = {}) => {
    const seen = new Set();
    const list = items.filter(it => it?.url && !seen.has(it.key || it.url) && seen.add(it.key || it.url));
    if (!list.length) return 0;
    const maxSide = small ? 800 : 1200;
    const quality = small ? 0.6 : 0.75;
    const load = (path) => loadBillImage(path, maxSide, quality);
    const loaded = await Promise.all(list.map(async it => ({ ...it, img: await load(it.url) })));
    const W = doc.internal.pageSize.getWidth();
    const H = doc.internal.pageSize.getHeight();
    const M = 14;
    let total = 0;
    let missed = 0;
    loaded.forEach((it) => {
        // Quotation: the saved PDF must stay small enough for the server.
        if (!it.img || (small && total + it.img.data.length > 600000)) { missed += 1; return; }
        total += it.img.data.length;
        doc.addPage();
        doc.setFont('helvetica', 'bold'); doc.setFontSize(12); doc.setTextColor(0, 0, 0);
        const title = doc.splitTextToSize(String(it.name || 'Product'), W - M * 2);
        doc.text(title, M, 18);
        const top = 18 + title.length * 6;
        const r = Math.min((W - M * 2) / it.img.w, (H - top - 14) / it.img.h);
        const w = it.img.w * r;
        const h = it.img.h * r;
        doc.addImage(it.img.data, 'JPEG', (W - w) / 2, top, w, h);
    });
    return missed;
};

// Offline booking bill: seller's logo (Profile, DB) on the top left. Returns the logo, or null.
export const addBillLogo = async (doc, url, x, top) => {
    const img = url ? await loadBillImage(url, 400, 0.85) : null;
    if (!img) return null;
    const r = Math.min(22 / img.w, 22 / img.h);
    doc.addImage(img.data, 'JPEG', x, top, img.w * r, img.h * r);
    return { bottom: top + img.h * r };
};

// Offline booking bill: seller's notes (Profile, DB) below the totals. Returns the new y (same y when there are no notes).
export const addBillNotes = (doc, notes, y) => {
    const text = String(notes || '').trim();
    if (!text) return y;
    const W = doc.internal.pageSize.getWidth();
    const H = doc.internal.pageSize.getHeight();
    const M = 14;
    let yy = y + 6;
    if (yy + 10 > H - 16) { doc.addPage(); yy = 16; }
    doc.setTextColor(0, 0, 0); doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
    doc.text('NOTES', M + 2, yy); yy += 5;
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
    doc.splitTextToSize(text, W - M * 2 - 4).forEach((line) => {
        if (yy > H - 16) { doc.addPage(); yy = 16; }
        doc.text(line, M + 2, yy); yy += 4.3;
    });
    return yy;
};

// Offline booking bill: every amount received with its payment mode and date & time (DB). Returns the new y (same y when there is none).
export const addPaymentHistory = (doc, history, y) => {
    const rows = (Array.isArray(history) ? history : []).filter(p => Number(p?.amount) > 0);
    if (!rows.length) return y;
    const W = doc.internal.pageSize.getWidth();
    const H = doc.internal.pageSize.getHeight();
    const M = 14;
    const modeName = { Cash: 'Cash', UPI: 'Physical Payment UPI', Online: 'Online (Razorpay)' };
    const x = [M + 2, M + 12, M + 62, W - M - 2]; // #, Date & Time, Payment Mode, Amount
    let yy = y + 6;
    if (yy + 16 > H - 16) { doc.addPage(); yy = 16; }
    doc.setTextColor(0, 0, 0); doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
    doc.text('PAYMENT HISTORY', M + 2, yy); yy += 5;
    const head = () => {
        doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
        doc.text('#', x[0], yy); doc.text('Date & Time', x[1], yy); doc.text('Payment Mode', x[2], yy); doc.text('Amount', x[3], yy, { align: 'right' });
        doc.setDrawColor(200, 200, 200); doc.line(M + 2, yy + 1.5, W - M - 2, yy + 1.5); yy += 5.5;
        doc.setFont('helvetica', 'normal');
    };
    head();
    rows.forEach((p, i) => {
        if (yy > H - 16) { doc.addPage(); yy = 16; head(); }
        const at = p.at ? new Date(p.at) : null;
        doc.text(String(i + 1), x[0], yy);
        doc.text(at && !Number.isNaN(at.getTime()) ? at.toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }) : '-', x[1], yy);
        doc.text(modeName[p.mode] || String(p.mode || '-'), x[2], yy);
        doc.text(`Rs. ${(Math.round(Number(p.amount) * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, x[3], yy, { align: 'right' });
        yy += 4.8;
    });
    return yy;
};

// Offline booking bill: seller's signature (Profile, DB) at the bottom right with "AUTHORISED SIGNATORY FOR <shop>".
// Returns the new y (same y when there is no signature).
export const addBillSignature = async (doc, url, shopName, y) => {
    const img = url ? await loadBillImage(url, 600, 0.85) : null;
    if (!img) return y;
    const W = doc.internal.pageSize.getWidth();
    const H = doc.internal.pageSize.getHeight();
    const right = W - 14 - 2;
    const r = Math.min(45 / img.w, 18 / img.h);
    const w = img.w * r;
    const h = img.h * r;
    let top = y + 6;
    if (top + h + 14 > H - 12) { doc.addPage(); top = 16; }
    doc.addImage(img.data, 'JPEG', right - w, top, w, h);
    let yy = top + h + 5;
    doc.setTextColor(0, 0, 0); doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5);
    doc.text('AUTHORISED SIGNATORY FOR', right, yy, { align: 'right' }); yy += 4;
    doc.setFont('helvetica', 'normal');
    doc.text(doc.splitTextToSize(String(shopName || ''), 80)[0] || '', right, yy, { align: 'right' });
    return yy + 4;
};

// "Your Event Details" as [label, value] rows, ONLY for fields the customer filled
// (same rows as the Plan Summary and Checkout).
export const getEventDetailRows = (info = {}) => {
    const type = String(info?.bookingType || '').toLowerCase();
    const fmtDate = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || ''))
        ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN')
        : (v || ''));
    const cap = (v) => (v ? String(v).charAt(0).toUpperCase() + String(v).slice(1) : '');
    const isSellerLocation = info?.serviceLocationType === 'seller';
    const rows = [
        ['Booking Type', cap(type)],
        ...(type === 'corporate' ? [
            ['Company Name', info?.corporateCompanyName],
            ['Contact Person', info?.corporateContactPerson],
            ['Mobile', info?.corporateMobile],
            ['GST Number', info?.corporateGstNumber],
        ] : type === 'couple' ? [
            ['Couple Names', info?.coupleNames || info?.primaryContactName],
            ['Marriage/Anniversary Date', fmtDate(info?.anniversaryDate)],
        ] : [
            ['Event Person Name', info?.primaryContactName || info?.name],
            ['Gender', cap(info?.gender)],
            ['Date of Birth', fmtDate(info?.dateOfBirth)],
        ]),
        ['Phone', type !== 'corporate' ? info?.primaryPhone : ''],
        ['No. of Guests', info?.noOfGuests],
        [isSellerLocation ? 'Seller Location' : 'Function Location', isSellerLocation ? (info?.sellerLocation || info?.functionLocation) : info?.functionLocation],
    ];
    return rows.filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '' && String(value).trim() !== '0');
};

// RedBus-style refund slabs -> readable rows ("48+ hrs: 100% refund", ...).
const formatRefundRules = (rules = []) => {
    const sorted = [...rules].sort((a, b) => b.hoursBefore - a.hoursBefore);
    if (sorted.length === 0) return [];
    const rows = sorted.map((r, i) => `${i === 0 ? `${r.hoursBefore}+ hrs` : `${r.hoursBefore}–${sorted[i - 1].hoursBefore} hrs`} before event: ${Number(r.refundPercent) > 0 ? `${r.refundPercent}% refund` : 'No refund'}`);
    const last = sorted[sorted.length - 1];
    if (Number(last.hoursBefore) > 0) rows.push(`Less than ${last.hoursBefore} hrs before event: No refund`);
    return rows;
};

// Event bookings carry the seller's configured advance percentage.
// Fall back to the global setting only for legacy bookings without it.
const getEventAdvancePercentage = (booking, settings) => {
    const bookingPercentage = Number(booking?.advancePaymentPercentage);
    if (Number.isFinite(bookingPercentage) && bookingPercentage >= 0) return bookingPercentage;
    return Number(settings?.bookingControl?.advanceBookingLimitPercent ?? 20);
};
// Booking ke saare hall/area (selectedShop + har hall wala variant) -> "HALL NO A, HALL NO B".
export const getBookingShopLabel = (booking) => {
    const labels = [];
    const main = booking?.selectedShop?.uniqueCode || (booking?.selectedShop?.shopNo ? `Shop ${booking.selectedShop.shopNo}` : '');
    if (main) labels.push(main);
    (Array.isArray(booking?.selectedProducts) ? booking.selectedProducts : []).forEach(line => {
        if (!String(line?.selectedVariant?.capacityType || '').toUpperCase().includes('SHOP')) return;
        const code = String(line.uniqueCode || line.selectedVariant?.uniqueCode || '').trim();
        if (code && !labels.some(l => l.toUpperCase() === code.toUpperCase())) labels.push(code);
    });
    return labels.join(', ');
};

// Offline booking: Physical Payment part of the money with the seller; the rest is Cash (same rule as the backend).
export const getOfflineUpiPart = (booking) => {
    const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
    const withSeller = Math.min(r2(booking?.amountPaid), r2(booking?.codAmountCollected));
    return booking?.paymentMode === 'PHYSICAL' && booking.physicalPaymentRef
        ? r2(Math.max(0, withSeller - r2(booking.offlineBill?.cash)))
        : Math.min(withSeller, r2(booking?.offlineBill?.upi));
};

// Bill PDF of one event booking, always from the DB booking.
// sellerCopy = seller panel download (offline booking): same labels and rows as the bill on the offline checkout page.
// print = Udhar "View / Print Bill": same PDF opened to print (download if the browser blocks the new tab).
export const downloadEventBill = async (booking, { user = null, settings = null, sellerCopy = false, print = false } = {}) => {
    try {
        const { jsPDF } = await import('jspdf');
        const doc = new jsPDF('p', 'mm', 'a4');
        const W = doc.internal.pageSize.getWidth();
        const H = doc.internal.pageSize.getHeight();
        const M = 14;
        let y = 16;
        const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
        const num = (v) => Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const money = (v) => `Rs. ${num(v)}`;
        const ensure = (h) => { if (y + h > H - 16) { doc.addPage(); y = 16; } };
        const fmtDate = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || ''))
            ? new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' })
            : String(v || ''));
        // Amount in words (Indian system): rupees + paise
        const toWords = (amount) => {
            const ones = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
            const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
            const two = (n) => (n < 20 ? ones[n] : `${tens[Math.floor(n / 10)]}${n % 10 ? ` ${ones[n % 10]}` : ''}`);
            const three = (n) => `${n >= 100 ? `${ones[Math.floor(n / 100)]} Hundred${n % 100 ? ' ' : ''}` : ''}${n % 100 ? two(n % 100) : ''}`;
            const words = (n) => {
                if (n === 0) return 'Zero';
                const parts = [];
                const crore = Math.floor(n / 10000000); n %= 10000000;
                const lakh = Math.floor(n / 100000); n %= 100000;
                const thousand = Math.floor(n / 1000); n %= 1000;
                if (crore) parts.push(`${words(crore)} Crore`);
                if (lakh) parts.push(`${two(lakh)} Lakh`);
                if (thousand) parts.push(`${two(thousand)} Thousand`);
                if (n) parts.push(three(n));
                return parts.join(' ');
            };
            const t = r2(amount);
            const rupees = Math.floor(t);
            const paise = Math.round((t - rupees) * 100);
            return `${words(rupees)} Rupees${paise ? ` and ${two(paise)} Paise` : ''}`;
        };

        const total = Number(booking.totalAmount) || 0;
        const advance = Math.round((total * getEventAdvancePercentage(booking, settings)) / 100);
        const paid = Number(booking.amountPaid) > 0
            ? Math.min(total, Number(booking.amountPaid))
            : booking.paymentStatus === 'PAID' ? total : booking.paymentStatus === 'ADVANCE_PAID' ? advance : 0;
        const service = (booking.services || [])[0] || {};
        const seller = service.seller || {};
        const ob = booking.offlineBill || null; // only on bookings the seller made with Offline Booking

        // Lines: products (same amounts as before) + offline additional charges
        const lines = (booking.selectedProducts || []).flatMap((p, index) => {
            const qty = Number(p.quantity || 1);
            const rate = Number(p.price || p.unitPrice || 0);
            const addOns = (p.selectedAddOns || []).reduce((s, a) => s + (Number(a.price) || 0), 0);
            const amount = r2((rate * qty) + addOns + (Number(p.gstAmount) || 0)); // + GST when 'exclusive'
            const gst = Number(p.gstPercentage) || 0;
            const taxable = p.gstType === 'exclusive' ? r2(amount - (Number(p.gstAmount) || 0)) : r2(amount / (1 + gst / 100));
            const name = `${(sellerCopy && p.productName) || p.productId?.name || p.productName || 'Product'}${p.selectedVariant?.name ? ` (${p.selectedVariant.name})` : ''}`;
            const notes = [];
            if (!ob && p.selectedAddOns?.length > 0) notes.push([`Add-ons: ${p.selectedAddOns.map(a => `${a.name} (${money(a.price)})`).join(', ')}`, [100, 116, 139]]);
            const refundRows = formatRefundRules(p.cancellationRules);
            const policy = String(p.cancellationPolicy || '').trim();
            if (!sellerCopy && (refundRows.length > 0 || policy)) notes.push([`Cancellation & Refund: ${[refundRows.join(' | '), policy].filter(Boolean).join(' - ')}`, [159, 18, 57]]);
            // Offline booking: add-ons (e.g. Hall charge) on their own lines, same as the seller's bill.
            const addOnLines = !ob ? [] : (p.selectedAddOns || []).filter(a => Number(a.price) > 0).map((a) => {
                const price = Number(a.price);
                const addOnAmount = r2(price + (p.gstType === 'exclusive' ? Math.round(price * gst) / 100 : 0));
                const addOnTaxable = p.gstType === 'exclusive' ? r2(price) : r2(addOnAmount / (1 + gst / 100));
                return { name: String(a.name || '').trim() || 'Add-on', notes: [], qty: '1', qtyNum: 1, rate: r2(price), tax: r2(addOnAmount - addOnTaxable), gst, amount: addOnAmount, taxable: addOnTaxable };
            });
            const less = (field) => addOnLines.reduce((s, l) => s + l[field], 0);
            return [{ sr: index + 1, name, notes, qty: `${qty} PCS`, qtyNum: qty, rate: ob ? r2(rate) : r2(p.gstType === 'exclusive' ? rate : rate / (1 + gst / 100)), tax: r2(amount - taxable - less('tax')), gst, amount: r2(amount - less('amount')), taxable: r2(taxable - less('taxable')) }, ...addOnLines];
        });
        (Array.isArray(ob?.charges) ? ob.charges : []).filter(c => Number(c.amount) > 0).forEach(c => lines.push({
            name: String(c.name || '').trim() || 'Additional Charge', notes: [], qty: '1', qtyNum: 1,
            rate: r2(c.amount), tax: r2(c.gstAmount), gst: Number(c.gst) || 0, amount: r2(c.total), taxable: r2(c.amount),
        }));
        const totalQty = lines.reduce((s, l) => s + l.qtyNum, 0);
        const totalTax = r2(lines.reduce((s, l) => s + l.tax, 0));
        const totalAmountLines = r2(lines.reduce((s, l) => s + l.amount, 0));
        const taxableTotal = r2(totalAmountLines - totalTax);
        const byRate = {};
        lines.filter(l => l.gst > 0).forEach(l => { byRate[l.gst] = r2((byRate[l.gst] || 0) + l.tax); });

        // ── Header ──
        doc.setFont('helvetica', 'bold'); doc.setFontSize(10); doc.setTextColor(0, 0, 0);
        doc.text('TAX INVOICE', M, y);
        const tw = doc.getTextWidth('TAX INVOICE');
        doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(120, 120, 130);
        const tag = 'ORIGINAL FOR RECIPIENT';
        doc.setDrawColor(120, 120, 130); doc.rect(M + tw + 3, y - 3.6, doc.getTextWidth(tag) + 4, 5);
        doc.text(tag, M + tw + 5, y);
        y += 10;
        const logo = sellerCopy && ob ? await addBillLogo(doc, seller.shopLogo, M, y - 6) : null;
        const hx = logo ? M + 26 : M; // shop details next to the logo
        doc.setTextColor(0, 0, 0); doc.setFont('helvetica', 'bold'); doc.setFontSize(18);
        const companyName = seller.shopName || seller.businessName || seller.name || service.category?.name || settings?.appName || 'Jalpaino';
        doc.text(doc.splitTextToSize(String(companyName), W - M - hx)[0], hx, y);
        y += 6;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
        const sellerAddress = sellerCopy ? String(seller.address || '').trim() : [seller.address, seller.locality, seller.city, seller.pincode]
            .map(v => String(v || '').trim())
            .filter((v, i, arr) => v && !arr.slice(0, i).some(prev => prev.toLowerCase().includes(v.toLowerCase())))
            .join(', ');
        const addrLines = doc.splitTextToSize(sellerAddress, W - M - hx);
        if (sellerAddress) { doc.text(addrLines, hx, y); y += addrLines.length * 4.3; }
        if (seller.phone || seller.mobile) { doc.text(`Mobile: ${seller.phone || seller.mobile}`, hx, y); y += 4.3; }
        if (String(seller.gstNumber || '').trim()) {
            doc.setFont('helvetica', 'bold'); doc.text('GSTIN:', hx, y);
            doc.setFont('helvetica', 'normal'); doc.text(String(seller.gstNumber).trim(), hx + 13, y); y += 4.3;
        }
        if (logo) y = Math.max(y, logo.bottom + 2);
        y += 2;
        doc.setFillColor(0, 0, 0); doc.rect(M, y, W - M * 2, 2, 'F'); y += 2;
        doc.setFillColor(229, 229, 229); doc.rect(M, y, W - M * 2, 10, 'F');
        doc.setFontSize(9.5);
        const billNo = `${sellerCopy ? '' : '#'}${booking.bookingId || booking._id}`;
        doc.setFont('helvetica', 'bold'); doc.text('Invoice No.:', M + 4, y + 6.3);
        doc.setFont('helvetica', 'normal'); doc.text(billNo, M + 26, y + 6.3);
        const dateText = booking.createdAt ? new Date(booking.createdAt).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
        doc.text(dateText, W - M - 4, y + 6.3, { align: 'right' });
        doc.setFont('helvetica', 'bold'); doc.text('Invoice Date:', W - M - 4 - doc.getTextWidth(dateText) - 2, y + 6.3, { align: 'right' });
        // Seller's offline bill: booking status (same as the bill on the offline checkout).
        if (sellerCopy && booking.offlineBill) doc.text(`Status: ${booking.overallStatus === 'CANCELLED' ? 'Cancelled' : booking.overallStatus === 'COMPLETED' ? 'Completed' : 'Confirmed'}`, W / 2, y + 6.3, { align: 'center' });
        y += 16;
        if (sellerCopy && booking.overallStatus === 'CANCELLED') {
            doc.setTextColor(200, 0, 0); doc.setFontSize(11);
            doc.text('BOOKING CANCELLED', M, y); y += 5;
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
            if (ob?.cancelReason) {
                const reasonLines = doc.splitTextToSize(`Reason: ${ob.cancelReason}`, W - M * 2);
                doc.text(reasonLines, M, y); y += reasonLines.length * 4.5;
            }
            y += 4;
            doc.setTextColor(0, 0, 0);
        }

        // ── Bill To / Ship To ──
        const half = (W - M * 2) / 2;
        const colX = M + half + 4;
        let yL = y; let yR = y;
        const custName = String(ob?.customer?.name || user?.name || 'Customer');
        const custMobile = ob?.customer?.mobile || user?.phone || user?.mobile || '';
        const location = typeof booking.location === 'string' ? booking.location : booking.location?.address;
        const custAddress = String(ob?.customer?.address || (!sellerCopy && location && !['Pending Address', 'Pending Location'].includes(location) ? location : '') || '').trim();
        doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
        doc.text('BILL TO', M, yL); doc.text('SHIP TO', colX, yR);
        yL += 6; yR += 6;
        doc.text(doc.splitTextToSize(custName, half - 6)[0], M, yL); doc.text(doc.splitTextToSize(custName, half - 6)[0], colX, yR);
        yL += 5; yR += 5;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
        if (custMobile) { doc.text(`Mobile: ${custMobile}`, M, yL); yL += 4.5; }
        if (!sellerCopy) { doc.text(`Status: ${booking.overallStatus || ''}`, M, yL); yL += 4.5; }
        else if (seller.state) { doc.text(`Place of Supply: ${seller.state}`, M, yL); yL += 4.5; }
        if (custAddress) {
            const a = doc.splitTextToSize(custAddress, half - 6);
            doc.text(a, colX, yR); yR += a.length * 4.5;
        }
        const hasEventType = booking.eventType && booking.eventType !== 'Offline Booking';
        const eventLines = [
            hasEventType ? `Event: ${booking.eventType}` : '',
            ...(Array.isArray(booking.multipleEvents) && booking.multipleEvents.length > 0
                ? booking.multipleEvents.map(item => `Date: ${item.typeName && !sellerCopy ? `${item.typeName}: ` : ''}${fmtDate(item.date)}${item.time ? ` at ${item.time}` : ''}`)
                : [booking.eventDate && (hasEventType || !ob) ? `Date: ${new Date(booking.eventDate).toLocaleDateString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' })}${booking.eventTime ? ` at ${booking.eventTime}` : ''}` : '']),
        ].filter(Boolean);
        eventLines.forEach(t => { const l = doc.splitTextToSize(t, half - 6); doc.text(l, colX, yR); yR += l.length * 4.5; });
        y = Math.max(yL, yR) + 4;

        // ── Event details (only what was filled) ──
        const detailRows = getEventDetailRows(booking.eventInfo || {})
            .filter(([label]) => !(ob && label === 'Booking Type' && getEventDetailRows(booking.eventInfo || {}).length === 1));
        if (!sellerCopy && (booking.selectedShop?.uniqueCode || booking.selectedShop?.shopNo)) {
            detailRows.push(['Shop / Area', `${getBookingShopLabel(booking)}${booking.selectedShop.bookingType ? ` (${booking.selectedShop.bookingType})` : ''}`]);
        }
        if (Array.isArray(booking.multipleEvents) && booking.multipleEvents.length > 0) {
            booking.multipleEvents.filter(item => String(item?.remarks || '').trim()).forEach(item => detailRows.push([`Remarks (${fmtDate(item.date)})`, String(item.remarks).trim()]));
        } else if (String(booking.remarks || '').trim()) {
            detailRows.push([sellerCopy ? 'Event Remarks' : 'Remarks / Occasion', String(booking.remarks).trim()]);
        }
        if (detailRows.length > 0) {
            ensure(12);
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
            doc.text('EVENT DETAILS', M, y); y += 5.5;
            doc.setFontSize(9);
            const colW = (W - M * 2) / 2;
            for (let i = 0; i < detailRows.length; i += 2) {
                const pair = detailRows.slice(i, i + 2).map(([label, value]) => doc.splitTextToSize(`${label}: ${value}`, colW - 6));
                const h = Math.max(...pair.map(p => p.length)) * 4.3;
                ensure(h + 1);
                doc.setFont('helvetica', 'normal');
                pair.forEach((p, idx) => doc.text(p, idx === 0 ? M : M + colW + 4, y));
                y += h;
            }
            y += 4;
        }

        // ── Items table ──
        const cQty = M + 105; const cRate = M + 130; const cTax = M + 155; const cAmt = W - M - 2;
        const nameX = ob ? M + 17 : M + 2; // offline bill: Sr No. column first, same as the seller's bill
        const tableHead = () => {
            doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.5); doc.line(M, y, W - M, y);
            y += 6;
            doc.setFont('helvetica', 'bold'); doc.setFontSize(9.5);
            if (ob) doc.text('SR NO.', M + 2, y);
            doc.text('ITEMS/SERVICES', nameX, y);
            doc.text('QTY.', cQty, y, { align: 'right' }); doc.text('RATE', cRate, y, { align: 'right' });
            doc.text('TAX', cTax, y, { align: 'right' }); doc.text('AMOUNT', cAmt, y, { align: 'right' });
            y += 3; doc.line(M, y, W - M, y); doc.setLineWidth(0.2);
            y += 6;
        };
        tableHead();
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
        lines.forEach((l) => {
            const nameLines = doc.splitTextToSize(l.name, cQty - nameX - 20);
            doc.setFontSize(7.5);
            const noteLines = l.notes.map(([t, color]) => [doc.splitTextToSize(t, cQty - nameX - 20), color]);
            doc.setFontSize(9.5);
            const notesH = noteLines.reduce((s, [t]) => s + t.length * 3.5, 0);
            const h = Math.max(nameLines.length * 4.5 + notesH, l.gst > 0 ? 8 : 4.5) + 3;
            if (y + h > H - 20) { doc.addPage(); y = 16; tableHead(); doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); }
            if (ob && l.sr) doc.text(String(l.sr), M + 2, y);
            doc.text(nameLines, nameX, y);
            doc.text(l.qty, cQty, y, { align: 'right' });
            doc.text(num(sellerCopy && ob && l.qtyNum > 0 ? r2(l.taxable / l.qtyNum) : l.rate), cRate, y, { align: 'right' }); // offline bill: rate without tax, same as the seller's bill
            doc.text(num(l.tax), cTax, y, { align: 'right' });
            if (l.gst > 0) { doc.setFontSize(7.5); doc.setTextColor(100, 100, 100); doc.text(`(${l.gst}%)`, cTax, y + 3.8, { align: 'right' }); doc.setFontSize(9.5); doc.setTextColor(0, 0, 0); }
            doc.text(num(l.amount), cAmt, y, { align: 'right' });
            let yn = y + nameLines.length * 4.5 - 0.5;
            noteLines.forEach(([t, color]) => {
                doc.setFontSize(7.5); doc.setTextColor(...color);
                doc.text(t, nameX + 1, yn); yn += t.length * 3.5;
            });
            doc.setFontSize(9.5); doc.setTextColor(0, 0, 0);
            y += h - 3;
            doc.setDrawColor(220, 220, 220); doc.line(M, y, W - M, y);
            y += 6;
        });
        ensure(14);
        y += 2;
        doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.5); doc.line(M, y, W - M, y);
        y += 6;
        doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
        doc.text(ob && booking.selectedProducts?.length > 0 ? `SUBTOTAL (Total Products: ${booking.selectedProducts.length})` : 'SUBTOTAL', M + 2, y);
        doc.text(String(totalQty), cQty, y, { align: 'right' });
        doc.text(money(totalTax), cTax, y, { align: 'right' });
        doc.text(money(totalAmountLines), cAmt, y, { align: 'right' });
        y += 3; doc.line(M, y, W - M, y); doc.setLineWidth(0.2);
        y += 6;

        // ── Left: remarks · Right: tax summary, totals & payment (same numbers as the booking card) ──
        ensure(60);
        const startY = y;
        const lx = M + 2; const rLabel = W - M - 40; const rVal = W - M - 2;
        let yr = startY;
        const sumRow = (label, value, bold = false) => {
            doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(bold ? 10 : 9.5);
            doc.text(label, rLabel, yr, { align: 'right' }); doc.text(value, rVal, yr, { align: 'right' });
            yr += 5;
        };
        sumRow('Taxable Amount', money(taxableTotal));
        Object.keys(byRate).map(Number).sort((a, b) => a - b).forEach(rate => {
            const cgst = r2(byRate[rate] / 2);
            const sgst = r2(byRate[rate] - cgst);
            sumRow(`CGST @${rate / 2}%`, money(cgst));
            sumRow(`SGST @${rate / 2}%`, money(sgst));
        });
        if (Number(ob?.discount?.amount) > 0) sumRow(sellerCopy ? `Discount After Tax (${r2((ob.discount.amount / ob.subTotal) * 100)}%)` : `Discount After Tax${ob.discount.type === 'percent' ? ` (${ob.discount.value}%)` : ''}`, `- ${money(ob.discount.amount)}`);
        if (Number(ob?.tcs?.amount) > 0) sumRow(`TCS @${ob.tcs.percent}%`, money(ob.tcs.amount));
        if (Number(ob?.roundOff)) sumRow('Round Off', `${Number(ob.roundOff) > 0 ? '+' : '-'} ${money(Math.abs(Number(ob.roundOff)))}`);
        doc.setDrawColor(120, 120, 120); doc.line(rLabel - 45, yr - 2.5, rVal, yr - 2.5); yr += 2;
        sumRow('Total Amount', money(total), true);
        doc.line(rLabel - 45, yr - 2.5, rVal, yr - 2.5); yr += 2;
        if (sellerCopy && !(paid > 0)) {
            sumRow('Payment Status', 'Pending');
            sumRow('Received', money(0));
        } else if (ob && paid > 0 && !['REFUNDED', 'FAILED'].includes(booking.paymentStatus)) {
            // Offline booking: received mode wise, same rule as the seller's bill (backend getOfflineBookingPayment).
            const withSeller = Math.min(paid, r2(booking.codAmountCollected));
            const upi = getOfflineUpiPart(booking);
            const paidRows = [['Cash', 'Paid in Cash', r2(withSeller - upi)], ['Physical Payment UPI', 'Physical Payment UPI', upi], ['Online', 'Paid Online', r2(paid - withSeller)]].filter(([, , v]) => v > 0);
            sumRow('Payment Status', paid >= total ? 'Paid' : 'Partially Paid');
            sumRow(paidRows.length > 1 ? 'Received' : `Received (${paidRows[0][0]})`, money(paid));
            if (paidRows.length > 1) paidRows.forEach(([, label, value]) => sumRow(label, money(value)));
            if (sellerCopy) (booking.razorpayPayments || []).map(p => p.paymentId).filter(Boolean).forEach(id => sumRow('Razorpay Ref', String(id)));
            // Date & time of the last amount received (DB, from the seller's bill API)
            if (booking.lastPaidAt) sumRow('Payment Date & Time', new Date(booking.lastPaidAt).toLocaleString('en-IN', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }));
            if (sellerCopy && Number(ob.excess) > 0) sumRow('Excess Amount', money(r2(ob.excess))); // more than the total was given; the extra was returned
        } else {
            sumRow('Payment Mode', String(booking.paymentMode || 'ONLINE'));
            sumRow('Payment Status', String(booking.paymentStatus || 'PENDING'));
            sumRow('Amount Paid', money(paid));
        }
        if (sellerCopy) {
            const balance = r2(total - paid);
            if (balance > 0) sumRow('Balance Amount', money(balance), true);
            if (balance > 0 && !(paid > 0) && hasEventType && seller.advanceBookingEnabled && Number(booking.advancePaymentPercentage) > 0) sumRow(`Advance Token (${Number(booking.advancePaymentPercentage)}%)`, money(advance));
        } else if (booking.overallStatus !== 'CANCELLED') sumRow('Balance Due', money(Math.max(0, total - paid)), true);
        yr += 4;
        doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
        doc.text('Total Amount (in words)', rVal, yr, { align: 'right' }); yr += 5;
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
        doc.splitTextToSize(toWords(total), 85).forEach(t => { doc.text(t, rVal, yr, { align: 'right' }); yr += 4.5; });

        let yl = startY;
        const remarks = String(ob?.remarks || '').trim();
        if (remarks) {
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
            doc.text('REMARKS', lx, yl); yl += 5;
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
            const r = doc.splitTextToSize(remarks, 80);
            doc.text(r, lx, yl); yl += r.length * 4.5;
        }
        y = Math.max(yr, yl);
        // Customer's bill (Orders): each amount received with its payment mode and date & time
        if (!sellerCopy) y = addPaymentHistory(doc, booking.paymentHistory, y);
        // Seller's offline bill: signature at the bottom (Profile, DB)
        if (sellerCopy && ob) {
            y = addPaymentHistory(doc, booking.paymentHistory, y);
            y = addBillNotes(doc, seller.billNotes, y);
            y = await addBillSignature(doc, seller.signatureImage, companyName, y);
        }

        const cr = booking.cancellationRefund;
        if (booking.overallStatus === 'CANCELLED' && cr?.cancelledAt) {
            ensure(30); y += 4;
            doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.5); doc.line(M, y, W - M, y); doc.setLineWidth(0.2);
            y += 6;
            doc.setFont('helvetica', 'bold'); doc.setFontSize(10);
            doc.text('CANCELLATION & REFUND', M, y); y += 5.5;
            const status = {
                CREDITED_TO_WALLET: 'Refunded to wallet',
                REFUNDED_TO_ACCOUNT: `Refunded to original payment method (${money(cr.accountRefundAmount)})`,
                ACCOUNT_AND_WALLET: `${money(cr.accountRefundAmount)} to account + ${money(cr.walletRefundAmount)} to wallet`,
                PROCESSING: 'Refund is being processed',
                PENDING_REVIEW: 'Refund under review',
            }[cr.refundStatus] || 'No refund';
            doc.setFont('helvetica', 'normal'); doc.setFontSize(9);
            [['Cancelled on', new Date(cr.cancelledAt).toLocaleString('en-IN')], ['Refund Amount', money(cr.refundAmount)], ['Refund Status', status]].forEach(([label, value]) => {
                const t = doc.splitTextToSize(`${label}: ${value}`, W - M * 2);
                ensure(t.length * 4.5); doc.text(t, M, y); y += t.length * 4.5;
            });
        }

        if (!sellerCopy) {
            ensure(14); y += 8;
            doc.setFont('helvetica', 'italic'); doc.setFontSize(8); doc.setTextColor(148, 163, 184);
            doc.text('This is a computer-generated bill and does not need a signature.', W / 2, y, { align: 'center' });
        }

        // Seller's offline bill: each product's main cover photo, only when the booking was made with Booking Mode ON (event type chosen).
        if (sellerCopy && booking.offlineBill && booking.eventType && booking.eventType !== 'Offline Booking') {
            await addProductCoverPages(doc, (booking.selectedProducts || []).map(l => ({ key: String(l.productId), name: l.productName, url: booking.productImages?.[String(l.productId)] })));
        }
        if (print) {
            const win = window.open(URL.createObjectURL(doc.output('blob')), '_blank');
            if (win) {
                try { win.addEventListener('load', () => { try { win.print(); } catch { /* viewer prints */ } }); } catch { /* viewer prints */ }
                return;
            }
        }
        doc.save(`Bill_${booking.bookingId || booking._id}.pdf`);
        toast.success('Bill downloaded');
    } catch (error) {
        console.error('Bill PDF failed:', error);
        toast.error('Failed to download bill');
    }
};
