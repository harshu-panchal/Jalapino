import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import EditIcon from '@mui/icons-material/Edit';
import DeleteIcon from '@mui/icons-material/Delete';
import { useNavigate } from 'react-router-dom';
import axiosInstance from '@core/api/axios';
import { State, City } from 'country-state-city';

const CityManagementPage = () => {
    const navigate = useNavigate();
    const [cities, setCities] = useState([]);
    const [isLoading, setIsLoading] = useState(true);

    const [newCity, setNewCity] = useState({
        state: '',
        district: '',
        cityName: '',
        readinessStatus: 'Ready',
        isActive: true,
        retailEnabled: true,
        planMyEventEnabled: false,
        wholesaleEnabled: false,
        bookingMode: 'both'
    });
    const [editingId, setEditingId] = useState(null);
    const [errors, setErrors] = useState({});
    const [isVerifyingCity, setIsVerifyingCity] = useState(false);

    // Real city/town in this state? Uses the existing server geocode API.
    // Accepts only: a city/town-level result, in the same state, with the same name
    // (a corrected spelling like "gayaa" -> "Gaya" is rejected).
    const verifyCityWithGoogle = async (typedCity, stateName) => {
        try {
            const res = await axiosInstance.get('/maps/geocode', {
                params: { address: `${typedCity}, ${stateName}, India`, country: 'IN' },
            });
            const result = res.data?.result || res.data?.data || {};
            const types = Array.isArray(result.types) ? result.types : [];
            const formatted = String(result.formattedAddress || '').toLowerCase();
            const cityLevelTypes = ['locality', 'sublocality', 'sublocality_level_1', 'administrative_area_level_2', 'administrative_area_level_3', 'administrative_area_level_4', 'postal_town', 'neighborhood', 'colloquial_area'];
            const isCityLevel = types.some(t => cityLevelTypes.includes(t));
            const inSameState = formatted.includes(stateName.toLowerCase());
            const firstPart = formatted.split(',')[0].trim();
            const sameName = firstPart === typedCity || firstPart.replace(/\s+(city|town|ji)$/, '') === typedCity;
            return isCityLevel && inSameState && sameName;
        } catch {
            return false;
        }
    };

    // City suggestions for the typed state (from the library).
    const stateCitySuggestions = (() => {
        const st = State.getStatesOfCountry('IN').find(s => s.name.toLowerCase() === newCity.state.toLowerCase().trim());
        return st ? City.getCitiesOfState('IN', st.isoCode).map(c => c.name) : [];
    })();

    useEffect(() => {
        fetchCities();
    }, []);

    const fetchCities = async () => {
        try {
            const res = await axiosInstance.get('/admin/event-config/cities');
            setCities(res.data?.result || res.data?.results || res.data?.data || []);
        } catch (error) {
            console.error(error);
        } finally {
            setIsLoading(false);
        }
    };

    const handleCreateCity = async (e) => {
        e.preventDefault();
        
        let validationErrors = {};
        
        // validate state
        const allStates = State.getStatesOfCountry('IN');
        const stateMatch = allStates.find(s => s.name.toLowerCase() === newCity.state.toLowerCase().trim());
        
        if (!stateMatch) {
            validationErrors.state = "Please enter a valid Indian state name";
        } else {
            // validate city
            const allCities = City.getCitiesOfState('IN', stateMatch.isoCode);
            
            // We do a strict match to avoid allowing fake names like "gayaa".
            // If user typed "gaya ji", we can check if it matches after removing " ji" (special case for respect suffixes if needed)
            let typedCity = newCity.cityName.toLowerCase().trim();
            if (typedCity.endsWith(" ji")) {
                typedCity = typedCity.replace(/ ji$/, "").trim();
            }

            const cityMatch = allCities.find(c => c.name.toLowerCase() === typedCity);

            // Allow certain valid cities that might be missing or spelled differently in the library
            const allowedCustomCities = ['mhow'];

            if (!cityMatch && !allowedCustomCities.includes(typedCity)) {
                // The library only has bigger cities. For smaller cities/towns, confirm with
                // Google (existing /maps/geocode API) that this place really exists in this state.
                setIsVerifyingCity(true);
                const isRealCity = await verifyCityWithGoogle(typedCity, stateMatch.name);
                setIsVerifyingCity(false);
                if (!isRealCity) {
                    validationErrors.cityName = "Please enter a valid city name for the given state";
                }
            }
        }

        if (!newCity.district.trim()) {
            validationErrors.district = "Please enter the district";
        }

        if (Object.keys(validationErrors).length > 0) {
            setErrors(validationErrors);
            return;
        }

        // State + District + City must match each other (city inside this district, district inside this state).
        setIsVerifyingCity(true);
        try {
            const res = await axiosInstance.get('/admin/event-config/cities/verify-location', {
                params: { state: stateMatch.name, district: newCity.district.trim(), cityName: newCity.cityName.trim() },
            });
            const check = res.data?.result || res.data?.data || {};
            const isCustomCity = ['mhow'].includes(newCity.cityName.toLowerCase().trim());
            if (!check.stateOk || !check.districtOk) {
                validationErrors.district = check.foundDistrict
                    ? `District does not match. This city is in ${check.foundDistrict} district`
                    : "District does not match this state and city";
            } else if (!check.cityOk && !isCustomCity) {
                validationErrors.cityName = "City does not match this district";
            }
        } catch {
            validationErrors.district = "Could not verify district right now. Please try again";
        } finally {
            setIsVerifyingCity(false);
        }
        if (Object.keys(validationErrors).length > 0) {
            setErrors(validationErrors);
            return;
        }
        setErrors({});

        try {
            if (editingId) {
                await axiosInstance.put(`/admin/event-config/cities/${editingId}`, newCity);
                alert('City updated successfully');
                fetchCities();
                // We keep the form in edit mode so the user sees their updated toggles
            } else {
                await axiosInstance.post('/admin/event-config/cities', newCity);
                alert('City added successfully');
                fetchCities();
                setEditingId(null);
                setNewCity({ state: '', district: '', cityName: '', readinessStatus: 'Ready', isActive: true, retailEnabled: true, planMyEventEnabled: false, wholesaleEnabled: false, bookingMode: 'both' });
            }
        } catch (error) {
            alert('Failed to save city');
        }
    };

    const handleEditClick = (city) => {
        setErrors({});
        setEditingId(city._id);
        setNewCity({
            state: city.state,
            district: city.district || '',
            cityName: city.cityName,
            readinessStatus: city.readinessStatus,
            isActive: city.isActive,
            retailEnabled: city.retailEnabled ?? true,
            planMyEventEnabled: city.planMyEventEnabled ?? false,
            wholesaleEnabled: city.wholesaleEnabled ?? false,
            bookingMode: city.bookingMode || 'both'
        });
    };

    const handleDeleteCity = async (id) => {
        if (!window.confirm("Are you sure you want to delete this city?")) return;
        try {
            await axiosInstance.delete(`/admin/event-config/cities/${id}`);
            alert('City deleted');
            fetchCities();
        } catch (error) {
            alert('Failed to delete city');
        }
    };

    return (
        <div className="p-6 bg-slate-50 min-h-screen">
            <div className="flex items-center gap-4 mb-6">
                <button onClick={() => navigate('/admin/events/config')} className="p-2 bg-white rounded-full shadow-sm hover:bg-slate-100">
                    <ArrowBackIcon />
                </button>
                <div>
                    <h1 className="text-2xl font-bold text-slate-800">City Management</h1>
                    <p className="text-slate-500">Configure City Readiness Engine for Plan My Event</p>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {/* Form */}
                <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-100 h-fit">
                    <div className="flex justify-between items-center mb-4">
                        <h2 className="text-lg font-bold text-slate-800">{editingId ? 'Edit City' : 'Add New City'}</h2>
                        {editingId && (
                            <button 
                                onClick={() => { setEditingId(null); setNewCity({ state: '', district: '', cityName: '', readinessStatus: 'Ready', isActive: true, retailEnabled: true, planMyEventEnabled: false, wholesaleEnabled: false, bookingMode: 'both' }); setErrors({}); }}
                                className="text-xs text-blue-600 hover:underline"
                            >
                                Cancel Edit
                            </button>
                        )}
                    </div>
                    <form onSubmit={handleCreateCity} className="space-y-4">
                        <div>
                            <label className="block text-sm font-semibold text-slate-700 mb-1">State</label>
                            <input 
                                required
                                type="text"
                                className={`w-full border rounded-xl p-2 ${errors.state ? 'border-red-500' : ''}`}
                                value={newCity.state}
                                onChange={(e) => {
                                    setNewCity({...newCity, state: e.target.value});
                                    if(errors.state) setErrors({...errors, state: null});
                                }}
                            />
                            {errors.state && <p className="text-red-500 text-xs mt-1">{errors.state}</p>}
                        </div>
                        <div>
                            <label className="block text-sm font-semibold text-slate-700 mb-1">District</label>
                            <input 
                                required
                                type="text"
                                className={`w-full border rounded-xl p-2 ${errors.district ? 'border-red-500' : ''}`}
                                value={newCity.district}
                                onChange={(e) => {
                                    setNewCity({...newCity, district: e.target.value});
                                    if(errors.district) setErrors({...errors, district: null});
                                }}
                            />
                            {errors.district && <p className="text-red-500 text-xs mt-1">{errors.district}</p>}
                        </div>
                        <div>
                            <label className="block text-sm font-semibold text-slate-700 mb-1">City Name</label>
                            <input 
                                required
                                type="text"
                                className={`w-full border rounded-xl p-2 ${errors.cityName ? 'border-red-500' : ''}`}
                                value={newCity.cityName}
                                list="city-suggestions"
                                onChange={(e) => {
                                    setNewCity({...newCity, cityName: e.target.value});
                                    if(errors.cityName) setErrors({...errors, cityName: null});
                                }}
                            />
                            {/* Suggestions from the selected state; smaller towns can still be typed */}
                            <datalist id="city-suggestions">
                                {stateCitySuggestions.map(name => <option key={name} value={name} />)}
                            </datalist>
                            {errors.cityName && <p className="text-red-500 text-xs mt-1">{errors.cityName}</p>}
                        </div>
                        <div>
                            <label className="block text-sm font-semibold text-slate-700 mb-1">Readiness Status</label>
                            <select 
                                className="w-full border rounded-xl p-2"
                                value={newCity.readinessStatus}
                                onChange={(e) => setNewCity({...newCity, readinessStatus: e.target.value})}
                            >
                                <option value="Ready">Ready</option>
                                <option value="Partially Ready">Partially Ready</option>
                                <option value="Not Ready">Not Ready</option>
                            </select>
                        </div>
                        
                        <div className="pt-2 pb-2 border-t border-slate-100">
                            <p className="text-xs font-bold text-slate-600 mb-2 uppercase">Module Permissions</p>
                            
                            <label className="flex items-center justify-between mb-3 cursor-pointer">
                                <div>
                                    <span className="text-sm font-semibold text-slate-800">Retail Module</span>
                                    <p className="text-[10px] text-slate-500">Enable Quick Commerce Retail</p>
                                </div>
                                <div className="relative">
                                    <input type="checkbox" className="sr-only peer" checked={newCity.retailEnabled} onChange={(e) => setNewCity({...newCity, retailEnabled: e.target.checked})} />
                                    <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-purple-600"></div>
                                </div>
                            </label>

                            <label className="flex items-center justify-between cursor-pointer">
                                <div>
                                    <span className="text-sm font-semibold text-slate-800">Plan My Event</span>
                                    <p className="text-[10px] text-slate-500">Enable Event Commerce</p>
                                </div>
                                <div className="relative">
                                    <input type="checkbox" className="sr-only peer" checked={newCity.planMyEventEnabled} onChange={(e) => setNewCity({...newCity, planMyEventEnabled: e.target.checked})} />
                                    <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-purple-600"></div>
                                </div>
                            </label>

                            {/* Plan My Event booking mode: Online = customer app only, Offline = seller Offline Booking only, Both = both */}
                            <div className="mt-3">
                                <label className="block text-sm font-semibold text-slate-800 mb-1">Booking Mode</label>
                                <select
                                    className="w-full border rounded-xl p-2"
                                    value={newCity.bookingMode || 'both'}
                                    onChange={(e) => setNewCity({...newCity, bookingMode: e.target.value})}
                                >
                                    <option value="both">Both (Online + Offline)</option>
                                    <option value="online">Online</option>
                                    <option value="offline">Offline</option>
                                </select>
                            </div>

                            <label className="flex items-center justify-between cursor-pointer mt-3">
                                <div>
                                    <span className="text-sm font-semibold text-slate-800">Wholesale Module</span>
                                    <p className="text-[10px] text-slate-500">Enable Wholesale Marketplace</p>
                                </div>
                                <div className="relative">
                                    <input type="checkbox" className="sr-only peer" checked={newCity.wholesaleEnabled} onChange={(e) => setNewCity({...newCity, wholesaleEnabled: e.target.checked})} />
                                    <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-purple-600"></div>
                                </div>
                            </label>
                        </div>

                        <button type="submit" disabled={isVerifyingCity} className="w-full bg-purple-600 text-white rounded-xl p-3 font-bold hover:bg-purple-700 disabled:opacity-60">
                            {isVerifyingCity ? 'Checking city...' : (editingId ? 'Update City' : 'Add City')}
                        </button>
                    </form>
                </div>

                {/* List */}
                <div className="md:col-span-2 space-y-4">
                    {cities.map(city => (
                        <div key={city._id} className="bg-white p-4 rounded-xl border border-slate-100 shadow-sm flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                            <div>
                                <h3 className="font-bold text-slate-800 text-lg">{city.cityName}</h3>
                                <p className="text-sm text-slate-500">{city.district ? `${city.district}, ${city.state}` : city.state}</p>
                                <div className="flex flex-wrap items-center gap-2 mt-2">
                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${city.retailEnabled ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-400'}`}>
                                        RETAIL {city.retailEnabled ? 'ON' : 'OFF'}
                                    </span>
                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${city.wholesaleEnabled ? 'bg-amber-50 text-amber-700' : 'bg-slate-100 text-slate-400'}`}>
                                        WHOLESALE {city.wholesaleEnabled ? 'ON' : 'OFF'}
                                    </span>
                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${city.planMyEventEnabled ? 'bg-purple-50 text-purple-700' : 'bg-slate-100 text-slate-400'}`}>
                                        EVENT {city.planMyEventEnabled ? 'ON' : 'OFF'}
                                    </span>
                                </div>
                            </div>
                            <div className="flex items-center gap-3 w-full sm:w-auto justify-between sm:justify-end">
                                <div className="flex gap-2">
                                    <span className={`px-3 py-1 rounded-full text-xs font-bold ${city.readinessStatus === 'Ready' ? 'bg-green-100 text-green-700' : 'bg-yellow-100 text-yellow-700'}`}>
                                        {city.readinessStatus}
                                    </span>
                                    <span className={`px-3 py-1 rounded-full text-xs font-bold ${city.isActive ? 'bg-blue-100 text-blue-700' : 'bg-red-100 text-red-700'}`}>
                                        {city.isActive ? 'Active' : 'Inactive'}
                                    </span>
                                </div>
                                <div className="flex items-center ml-2 border-l pl-2">
                                    <button onClick={() => handleEditClick(city)} className="p-1 text-slate-400 hover:text-blue-600">
                                        <EditIcon fontSize="small" />
                                    </button>
                                    <button onClick={() => handleDeleteCity(city._id)} className="p-1 text-slate-400 hover:text-red-600">
                                        <DeleteIcon fontSize="small" />
                                    </button>
                                </div>
                            </div>
                        </div>
                    ))}
                    {cities.length === 0 && !isLoading && (
                        <div className="p-10 text-center text-slate-500">No cities added yet.</div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default CityManagementPage;
