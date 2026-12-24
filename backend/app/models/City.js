import mongoose from 'mongoose';

const citySchema = new mongoose.Schema({
    state: {
        type: String,
        required: true,
        trim: true
    },
    // District of the city (inside the state). Checked together with state + city in admin.
    district: {
        type: String,
        trim: true,
        default: ''
    },
    cityName: {
        type: String,
        required: true,
        trim: true,
        unique: true
    },
    pinCodes: [{
        type: String
    }],
    isActive: {
        type: Boolean,
        default: true
    },
    readinessStatus: {
        type: String,
        enum: ['Ready', 'Partially Ready', 'Not Ready'],
        default: 'Not Ready'
    },
    retailEnabled: {
        type: Boolean,
        default: true
    },
    planMyEventEnabled: {
        type: Boolean,
        default: false
    },
    // Plan My Event booking mode in this city: online = customer app only, offline = seller Offline Booking only, both = both.
    bookingMode: {
        type: String,
        enum: ['online', 'offline', 'both'],
        default: 'both'
    },
    wholesaleEnabled: {
        type: Boolean,
        default: false
    }
}, {
    timestamps: true
});

const City = mongoose.model('City', citySchema);
export default City;
