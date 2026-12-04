import express from 'express';
import * as authMiddleware from '../middlewares/auth.middleware.js';
import { createRateLimiter } from '../middlewares/rateLimit.middleware.js';
import UserDevice from '../models/user-device.model.js';
import * as sync from '../services/sync.service.js';

const router = express.Router();
const syncLimiter = createRateLimiter({ windowMs: 60_000, max: 120 });

router.use(authMiddleware.authUserMiddleware);
router.use(syncLimiter);

router.get('/devices', async (req, res) => {
    const userId = String(req.user.id);
    const devices = await UserDevice.find({ userId }).sort({ lastSeen: -1 }).lean();
    res.json({ devices, active: sync.getDevices(userId) });
});

router.patch('/devices/:deviceId/preference', async (req, res) => {
    try {
        const userId = String(req.user.id);
        const deviceId = String(req.params.deviceId || '').trim();
        if (!deviceId) {
            return res.status(400).json({ message: 'deviceId is required' });
        }
        if (typeof req.body?.syncEnabled !== 'boolean') {
            return res.status(400).json({ message: 'syncEnabled must be a boolean' });
        }

        const result = await sync.setSyncPreference(userId, deviceId, req.body.syncEnabled);
        const io = req.app.get('io');
        if (io) {
            io.to(sync.getAccountRoom(userId)).emit('DEVICE_STATUS', result.devices);
            if (result.leaderChange) {
                io.to(sync.getAccountRoom(userId)).emit('LEADER_CHANGED', {
                    oldLeaderDeviceId: result.leaderChange.oldLeaderDeviceId,
                    leaderDeviceId: result.leaderChange.leaderDeviceId,
                    leaderEpoch: result.leaderChange.leaderEpoch,
                    reason: result.leaderChange.reason
                });
                io.to(sync.getEnabledRoom(userId)).emit('SYNC_STATE', result.playback);
            }
            if (req.body.syncEnabled) {
                for (const sock of sync.getDeviceSockets(userId, deviceId)) {
                    sock.emit('SYNC_STATE', result.playback);
                    sock.emit('SYNC_REQUIRED', result.playback);
                }
            }
        }

        res.json({ device: result.saved, devices: result.devices, playback: result.playback });
    } catch (error) {
        const status = error.message === 'Device not found' ? 404 : 400;
        res.status(status).json({ message: error.message });
    }
});

router.post('/devices/:deviceId/disconnect', async (req, res) => {
    const userId = String(req.user.id);
    const deviceId = String(req.params.deviceId || '').trim();
    const result = await sync.disconnectDevice(userId, deviceId);
    const io = req.app.get('io');
    if (io && result) {
        io.to(sync.getAccountRoom(userId)).emit('DEVICE_STATUS', result.devices);
        if (result.wasLeader) {
            io.to(sync.getEnabledRoom(userId)).emit('LEADER_LOST', {
                leaderDeviceId: deviceId,
                leaderEpoch: result.leaderEpoch,
                reason: 'MANUAL_DISCONNECT'
            });
            sync.scheduleLeaderCheck(io, userId, deviceId);
        }
    }
    res.json({ message: 'Device marked offline' });
});

router.get('/state', (req, res) => {
    const userId = String(req.user.id);
    res.json({
        devices: sync.getDevices(userId),
        playback: sync.getPlaybackState(userId)
    });
});

export default router;
