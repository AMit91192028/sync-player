import { Server } from 'socket.io';
import jwt from 'jsonwebtoken';
import config from '../config/config.js';
import cookie from 'cookie';
import * as sync from '../services/sync.service.js';

function isTokenExpired(socket) {
    const exp = socket.user?.exp;
    return Boolean(exp && exp * 1000 < Date.now());
}

function createSocketRateGuard() {
    const buckets = new Map();
    return function allow(socket, eventType, max = 30, windowMs = 5000) {
        const key = `${socket.id}:${eventType}`;
        const now = Date.now();
        let entry = buckets.get(key);
        if (!entry || entry.resetAt <= now) {
            entry = { count: 0, resetAt: now + windowMs };
            buckets.set(key, entry);
        }
        entry.count += 1;
        if (entry.count > max) {
            socket.emit('SYNC_ERROR', { code: 'RATE_LIMITED', message: 'Too many sync events' });
            return false;
        }
        return true;
    };
}

function initSocketServer(httpServer, app = null) {
    const io = new Server(httpServer, {
        cors: {
            origin: config.FRONTEND_URL,
            credentials: true
        }
    });

    if (app) {
        app.set('io', io);
    }

    const allowEvent = createSocketRateGuard();
    sync.startHealthMonitor(io);

    io.use((socket, next) => {
        const cookies = cookie.parse(socket.handshake.headers.cookie || '');
        const token = cookies.token;
        if (!token || !config.JWT_SECRET) return next(new Error('Authentication error'));
        try {
            const decoded = jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] });
            socket.user = decoded;
            next();
        } catch {
            return next(new Error('Authentication error'));
        }
    });

    io.on('connection', (socket) => {
        const guard = (eventType, max = 40, windowMs = 5000) => {
            if (isTokenExpired(socket)) {
                socket.emit('SYNC_ERROR', { code: 'AUTH_EXPIRED', message: 'Session expired' });
                socket.disconnect(true);
                return false;
            }
            return allowEvent(socket, eventType, max, windowMs);
        };

        const handleRegister = async (payload = {}, ack) => {
            if (!guard('REGISTER', 20, 5000)) return;
            try {
                const userId = sync.userIdFrom(socket);
                const result = await sync.registerDevice(socket, payload);

                socket.emit('DEVICE_REGISTERED', {
                    device: result,
                    devices: result.devices
                });

                if (result.syncEnabled) {
                    socket.emit('INITIAL_SYNC_STATE', result.playback);
                }

                io.to(sync.getAccountRoom(userId)).emit('DEVICE_STATUS', result.devices);

                if (result.restoredLeadership) {
                    io.to(sync.getEnabledRoom(userId)).emit('LEADER_RESTORED', {
                        leaderDeviceId: result.deviceId,
                        leaderEpoch: result.playback.leaderEpoch,
                        playback: result.playback
                    });
                    io.to(sync.getAccountRoom(userId)).emit('LEADER_CHANGED', {
                        oldLeaderDeviceId: result.deviceId,
                        leaderDeviceId: result.deviceId,
                        leaderEpoch: result.playback.leaderEpoch,
                        reason: 'LEADER_RESTORED'
                    });
                }

                ack?.({ ok: true, ...result });
            } catch (error) {
                socket.emit('SYNC_ERROR', { code: 'REGISTER_FAILED', message: error.message });
                ack?.({ ok: false, message: error.message });
            }
        };

        socket.on('DEVICE_REGISTERED', handleRegister);
        socket.on('DEVICE_CONNECTED', handleRegister);

        const handleCommand = async (payload = {}, ack) => {
            if (!guard('COMMAND', 60, 5000)) return;
            try {
                const userId = sync.userIdFrom(socket);
                const result = await sync.acceptCommand(socket, payload);

                if (result.becameLeader) {
                    io.to(sync.getAccountRoom(userId)).emit('LEADER_CHANGED', {
                        oldLeaderDeviceId: null,
                        leaderDeviceId: result.playback.leaderDeviceId,
                        leaderEpoch: result.playback.leaderEpoch,
                        reason: 'AUTO_ASSIGN'
                    });
                    io.to(sync.getAccountRoom(userId)).emit('DEVICE_STATUS', result.devices);
                }

                if (!result.deduplicated) {
                    io.to(sync.getEnabledRoom(userId)).emit('PLAYBACK_UPDATE', result.playback);
                } else {
                    socket.emit('PLAYBACK_UPDATE', result.playback);
                }

                ack?.({ ok: true, playback: result.playback });
            } catch (error) {
                socket.emit('SYNC_ERROR', { code: 'COMMAND_REJECTED', message: error.message });
                ack?.({ ok: false, message: error.message });
            }
        };

        for (const eventName of ['PLAY', 'PAUSE', 'RESUME', 'SEEK', 'NEXT', 'PREVIOUS', 'QUEUE_UPDATE']) {
            socket.on(eventName, (payload = {}, ack) => handleCommand({ ...payload, type: eventName }, ack));
        }
        socket.on('SYNC_COMMAND', handleCommand);
        socket.on('play', (payload = {}, ack) => handleCommand({
            ...payload,
            type: 'PLAY',
            musicId: payload.musicId,
            commandId: payload.commandId || `${Date.now()}-${socket.id}`
        }, ack));

        socket.on('SYNC_ACK', (payload = {}) => {
            if (!guard('SYNC_ACK', 120, 5000)) return;
            sync.ackDevice(socket, payload.status, payload.driftMs);
            if (payload.status === 'ERROR' && socket.data?.deviceId) {
                const userId = sync.userIdFrom(socket);
                io.to(sync.getAccountRoom(userId)).emit('DEVICE_STATUS', sync.getDevices(userId));
            }
        });

        socket.on('LEADER_TRANSFER_REQUEST', async (payload = {}, ack) => {
            if (!guard('TRANSFER', 15, 5000)) return;
            try {
                const userId = sync.userIdFrom(socket);
                const result = await sync.transferLeadership(
                    userId,
                    socket.data.deviceId,
                    payload?.targetDeviceId || null
                );

                io.to(sync.getAccountRoom(userId)).emit('LEADER_CHANGED', {
                    oldLeaderDeviceId: result.oldLeader,
                    leaderDeviceId: result.leaderDeviceId,
                    leaderEpoch: result.playback.leaderEpoch,
                    reason: 'TRANSFER'
                });
                io.to(sync.getAccountRoom(userId)).emit('DEVICE_STATUS', result.devices);
                io.to(sync.getEnabledRoom(userId)).emit('SYNC_STATE', result.playback);

                ack?.({ ok: true, ...result });
            } catch (error) {
                ack?.({ ok: false, message: error.message });
                socket.emit('SYNC_ERROR', { code: 'TRANSFER_FAILED', message: error.message });
            }
        });

        socket.on('SYNC_PREFERENCE_UPDATE', async (payload = {}, ack) => {
            if (!guard('PREFERENCE', 20, 5000)) return;
            try {
                const userId = sync.userIdFrom(socket);
                const deviceId = socket.data?.deviceId || payload?.deviceId;
                if (typeof payload?.syncEnabled !== 'boolean') {
                    throw new Error('syncEnabled must be a boolean');
                }
                const result = await sync.setSyncPreference(userId, deviceId, payload.syncEnabled);
                io.to(sync.getAccountRoom(userId)).emit('DEVICE_STATUS', result.devices);
                if (result.leaderChange) {
                    io.to(sync.getAccountRoom(userId)).emit('LEADER_CHANGED', result.leaderChange);
                    io.to(sync.getEnabledRoom(userId)).emit('SYNC_STATE', result.playback);
                }
                if (payload.syncEnabled) {
                    socket.emit('SYNC_STATE', result.playback);
                    socket.emit('SYNC_REQUIRED', result.playback);
                }
                ack?.({ ok: true, device: result.device, playback: result.playback });
            } catch (error) {
                ack?.({ ok: false, message: error.message });
                socket.emit('SYNC_ERROR', { code: 'PREFERENCE_FAILED', message: error.message });
            }
        });

        socket.on('HEARTBEAT', async (payload = {}) => {
            if (!guard('HEARTBEAT', 60, 10000)) return;
            if (!socket.data?.deviceId) return;
            const ackPayload = await sync.heartbeatDevice(socket);
            if (ackPayload) {
                socket.emit('HEARTBEAT_ACK', {
                    ...ackPayload,
                    clientSendTime: payload?.clientSendTime
                });
            }
        });

        const handleDisconnect = async () => {
            const result = await sync.disconnectSocket(socket);
            if (!result || !result.wentOffline) return;

            io.to(sync.getAccountRoom(result.userId)).emit('DEVICE_STATUS', result.devices);
            if (result.wasLeader) {
                io.to(sync.getEnabledRoom(result.userId)).emit('LEADER_LOST', {
                    leaderDeviceId: result.deviceId,
                    leaderEpoch: result.leaderEpoch,
                    gracePeriodMs: config.LEADER_GRACE_PERIOD_MS,
                    reason: 'SOCKET_DISCONNECTED'
                });
                sync.scheduleLeaderCheck(io, result.userId, result.deviceId);
            }
        };

        socket.on('DEVICE_DISCONNECTED', async (payload = {}, ack) => {
            if (!guard('DISCONNECT', 15, 5000)) return;
            await handleDisconnect();
            ack?.({ ok: true });
        });

        socket.on('disconnect', handleDisconnect);
    });

    return io;
}

export default initSocketServer;
