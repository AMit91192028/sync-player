import mongoose from 'mongoose';

const userDeviceSchema = new mongoose.Schema({
    userId: { type: String, required: true, index: true },
    deviceId: { type: String, required: true },
    deviceName: { type: String, required: true },
    deviceType: { type: String, default: 'browser' },
    syncEnabled: { type: Boolean, default: true },
    connectionStatus: { type: String, enum: ['online', 'offline'], default: 'offline' },
    lastSeen: { type: Date, default: Date.now }
}, { timestamps: true });

userDeviceSchema.index({ userId: 1, deviceId: 1 }, { unique: true });

export default mongoose.model('UserDevice', userDeviceSchema);
