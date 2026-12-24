import EventType from '../models/event/EventType.js';
import EventCategory from '../models/event/EventCategory.js';
import PreferenceForm from '../models/event/PreferenceForm.js';
import CategoryBusinessRule from '../models/event/CategoryBusinessRule.js';
import City from '../models/City.js';
import VenueFacility from '../models/event/VenueFacility.js';
import AppConfig from '../models/AppConfig.js';
import handleResponse from '../utils/helper.js';

const DEFAULT_PAYMENT_MODES = [
    { id: 'full', label: 'Full Payment', desc: 'Complete payment upfront' },
    { id: 'advance', label: 'Advance Payment', desc: 'Pay a portion in advance' },
    { id: 'milestone', label: 'Milestone Payment', desc: 'Advanced Payment System' },
];

const DEFAULT_DELIVERY_COVERAGE_TYPES = [
    { id: 'hyperlocal', label: 'Hyperlocal service delivery', desc: 'Nearby area delivery' },
    { id: 'pan_india', label: 'Pan India (Courier Delivery)', desc: 'Courier delivery all over India' },
    { id: 'zone_wise', label: 'Zone Wise', desc: 'Specific delivery zones' },
];

const DEFAULT_PRODUCT_COLORS = [
    'Red', 'Blue', 'Green', 'Black', 'White', 'Yellow', 'Pink', 'Purple',
    'Brown', 'Grey', 'Gold', 'Silver', 'Multicolor',
];

export const getPaymentModes = async (req, res) => {
    try {
        const config = await AppConfig.findOne({ key: 'paymentModes' });
        return handleResponse(res, 200, 'Payment modes fetched successfully', config?.value?.length ? config.value : DEFAULT_PAYMENT_MODES);
    } catch (error) {
        console.error('Error fetching payment modes:', error);
        return handleResponse(res, 200, 'Payment modes fetched (fallback)', DEFAULT_PAYMENT_MODES);
    }
};

export const getDeliveryCoverageTypes = async (req, res) => {
    try {
        const config = await AppConfig.findOne({ key: 'deliveryCoverageTypes' });
        return handleResponse(res, 200, 'Delivery coverage types fetched successfully', config?.value?.length ? config.value : DEFAULT_DELIVERY_COVERAGE_TYPES);
    } catch (error) {
        console.error('Error fetching delivery coverage types:', error);
        return handleResponse(res, 200, 'Delivery coverage types fetched (fallback)', DEFAULT_DELIVERY_COVERAGE_TYPES);
    }
};

export const getProductColors = async (req, res) => {
    try {
        const config = await AppConfig.findOne({ key: 'productColors' });
        return handleResponse(res, 200, 'Product colors fetched successfully', config?.value?.length ? config.value : DEFAULT_PRODUCT_COLORS);
    } catch (error) {
        console.error('Error fetching product colors:', error);
        return handleResponse(res, 200, 'Product colors fetched (fallback)', DEFAULT_PRODUCT_COLORS);
    }
};


export const getCities = async (req, res) => {
    try {
        const cities = await City.find({ isActive: true }).select('state cityName readinessStatus retailEnabled planMyEventEnabled wholesaleEnabled bookingMode').sort({ state: 1, cityName: 1 });
        return handleResponse(res, 200, 'Cities fetched successfully', cities);
    } catch (error) {
        return handleResponse(res, 500, 'Failed to fetch cities');
    }
};

// Get all active facilities
export const getFacilities = async (req, res) => {
    try {
        const facilities = await VenueFacility.find({ isActive: true }).sort({ name: 1 });
        return handleResponse(res, 200, 'Facilities fetched successfully', facilities);
    } catch (error) {
        console.error('Error fetching facilities:', error);
        return handleResponse(res, 500, 'Failed to fetch facilities');
    }
};

// Get all active event types
export const getEventTypes = async (req, res) => {
    try {
        // Sort alphabetically A-Z by name
        const types = await EventType.find({ isActive: true }).sort({ name: 1 });
        return handleResponse(res, 200, 'Event types fetched successfully', types);
    } catch (error) {
        console.error('Error fetching event types:', error);
        return handleResponse(res, 500, 'Failed to fetch event types');
    }
};

// Get all active event categories with their preference forms and business rules
export const getEventCategories = async (req, res) => {
    try {
        // 1. Fetch legacy Event Categories (Service Categories)
        const categories = await EventCategory.find({ isActive: true }).lean();
        
        categories.sort((a, b) => (a.name || '').localeCompare(b.name || ''));

        const forms = await PreferenceForm.find({ isActive: true }).lean();
        const businessRules = await CategoryBusinessRule.find().lean();

        // Attach forms and rules to their respective categories
        const categoriesWithForms = categories.map(cat => {
            const form = forms.find(f => f.category && f.category.toString() === cat._id.toString());
            const rules = businessRules.find(r => r.category && r.category.toString() === cat._id.toString());
            return {
                ...cat,
                fields: form ? form.fields : [],
                businessRules: rules || {}
            };
        });

        // Customer app (Plan My Event): with the customer's location, only categories that have a seller
        // available there (same seller + location rule as the seller list). No location sent = all, as before.
        const { location, lat, lng } = req.query || {};
        if ((location || (lat && lng)) && req.query?.offline !== '1') {
            const { getPlanMyEventSellerQuery, getPlanMyEventLocationCondition } = await import('./eventSellerController.js');
            const Seller = (await import('../models/seller.js')).default;
            const locationCondition = await getPlanMyEventLocationCondition({ location: location ? String(location) : '', lat, lng });
            const visible = await Promise.all(categoriesWithForms.map(async (cat) => {
                const reg = new RegExp(String(cat.name || '').replace(/[-\/\\^$*+?.()|[\]{}]/g, "\\$&"), "i");
                const query = getPlanMyEventSellerQuery(false);
                query.$and.push({ $or: [{ serviceCategories: { $in: [String(cat._id)] } }, ...(cat.name ? [{ category: reg }, { mainProducts: reg }] : [])] });
                if (locationCondition) query.$and.push(locationCondition);
                return Boolean(await Seller.exists(query));
            }));
            return handleResponse(res, 200, 'Event categories fetched successfully', categoriesWithForms.filter((cat, i) => visible[i]));
        }

        return handleResponse(res, 200, 'Event categories fetched successfully', categoriesWithForms);
    } catch (error) {
        console.error('Error fetching event categories:', error);
        return handleResponse(res, 500, 'Failed to fetch event categories');
    }
};

// Seed initial event configs (Temporary for development)
export const seedEventConfig = async (req, res) => {
    try {
        // Seed Event Types
        const eventTypesData = [
            { name: 'Wedding / Pre-Wedding', value: 'wedding', sortOrder: 1 },
            { name: 'Birthday Party', value: 'birthday', sortOrder: 2 },
            { name: 'Corporate Event', value: 'corporate', sortOrder: 3 },
            { name: 'House Party', value: 'house_party', sortOrder: 4 },
            { name: 'Religious Event', value: 'religious', sortOrder: 5 }
        ];

        for (const type of eventTypesData) {
            await EventType.findOneAndUpdate({ value: type.value }, type, { upsert: true });
        }

        // Seed Event Categories and Forms
        const categoriesData = [
            {
                name: 'Catering',
                icon: '🍱',
                sortOrder: 1,
                fields: [
                    { fieldName: 'Food Preference', fieldType: 'SELECT', options: ['Veg Only', 'Non-Veg', 'Both'], isRequired: true, sortOrder: 1 },
                    { fieldName: 'Special Menu Requests', fieldType: 'TEXTAREA', isRequired: false, sortOrder: 2 }
                ]
            },
            {
                name: 'Decoration',
                icon: '🎈',
                sortOrder: 2,
                fields: [
                    { fieldName: 'Theme Color', fieldType: 'TEXT', isRequired: true, sortOrder: 1 },
                    { fieldName: 'Reference Image URL', fieldType: 'TEXT', isRequired: false, sortOrder: 2 }
                ]
            },
            {
                name: 'Photography',
                icon: '📸',
                sortOrder: 3,
                fields: [
                    { fieldName: 'Drone Required?', fieldType: 'SELECT', options: ['Yes', 'No'], isRequired: true, sortOrder: 1 }
                ]
            }
        ];

        for (const catData of categoriesData) {
            // Upsert Category
            let cat = await EventCategory.findOne({ name: catData.name });
            if (!cat) {
                cat = await EventCategory.create({ name: catData.name, icon: catData.icon, sortOrder: catData.sortOrder });
            }

            // Upsert Form
            let form = await PreferenceForm.findOne({ category: cat._id });
            if (!form) {
                await PreferenceForm.create({ category: cat._id, fields: catData.fields });
            } else {
                form.fields = catData.fields;
                await form.save();
            }
        }

        // Seed Venue Facilities
        const defaultFacilities = [
            "Air Conditioning",
            "Valet Parking",
            "Catering Available",
            "DJ Allowed",
            "Stage Setup",
            "Decorations Included",
            "Audio System"
        ];
        for (const facName of defaultFacilities) {
            await VenueFacility.findOneAndUpdate({ name: facName }, { name: facName, isActive: true }, { upsert: true });
        }

        return handleResponse(res, 200, 'Seed successful');
    } catch (error) {
        console.error('Error seeding event config:', error);
        return handleResponse(res, 500, 'Failed to seed event config');
    }
};
