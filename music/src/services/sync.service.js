import mongoose from 'mongoose';
import UserDevice from '../models/user-device.model.js';
import musicModel from '../models/music.model.js';
import * as defaultRedisSync from './redis.service.js';
import config from '../config/config.js';

const users = new Map();
const commandResults = new Map();
const userLocks = new Map();
let healthTimer = null;

const deps = {
    UserDevice,
    musicModel,
    redisSync: defaultRedisSync,
    songValidator: null
};

export function configureSyncDependencies(overrides = {}) {
    Object.assign(deps, overrides);
}

export function resetSyncStateForTests() {
    for (const account of users.values()) {
        for (const timer of account.disconnectTimers.values()) {
            clearTimeout(timer);
        }
    }
    users.clear();
    commandResults.clear();
    userLocks.clear();
    stopHealthMonitor();
}

export function getAccountRoom(userId) {
    return `sync:${userId}`;
}

export function getEnabledRoom(userId) {
    return `sync:${userId}:enabled`;
}

function withUserLock(userId, fn) {
    const key = String(userId);
    const prev = userLocks.get(key) || Promise.resolve();
    const next = prev.then(fn, fn);
    const tracked = next.catch(() => {});
    userLocks.set(key, tracked);
    tracked.finally(() => {
        if (userLocks.get(key) === tracked) {
            userLocks.delete(key);
        }
    });
    return next;
}

function createEmptyPlayback(userId) {
    return {
        userId,
        leaderDeviceId: null,
        leaderEpoch: 0,
        songId: null,
        status: 'PAUSED',
        positionMs: 0,
        serverTimestamp: Date.now(),
        scheduledStartTime: null,
        version: 0,
        queue: [],
        queueIndex: -1
    };
}

function getUser(userId) {
    const key = String(userId);
    if (!users.has(key)) {
        users.set(key, {
            devices: new Map(),
            playback: createEmptyPlayback(key),
            disconnectTimers: new Map(),
            hydrated: false
        });
    }
    return users.get(key);
}

async function hydrateAccountFromRedis(userId, account) {
    if (account.hydrated) return;
    account.hydrated = true;

    const [storedPlayback, storedLeader] = await Promise.all([
        deps.redisSync.getPlayback?.(userId),
        deps.redisSync.getLeader?.(userId)
    ]);

    if (storedPlayback && (storedPlayback.version || 0) > account.playback.version) {
        account.playback = {
            ...createEmptyPlayback(userId),
            ...storedPlayback,
            userId
        };
    }

    if (storedLeader && storedLeader.deviceId) {
        if ((storedLeader.epoch || 0) >= account.playback.leaderEpoch) {
            account.playback.leaderDeviceId = storedLeader.deviceId;
            account.playback.leaderEpoch = storedLeader.epoch || account.playback.leaderEpoch;
        }
    }
}

async function validateSongExists(songId) {
    const normalized = String(songId || '').trim();
    if (!normalized) return false;
    if (typeof deps.songValidator === 'function') {
        return Boolean(await deps.songValidator(normalized));
    }
    if (!mongoose.isValidObjectId(normalized)) {
        return false;
    }
    if (mongoose.connection.readyState !== 1) {
        return true;
    }
    const exists = await deps.musicModel.exists({ _id: normalized });
    return Boolean(exists);
}

function computeDeviceRole(account, device) {
    if (!device.syncEnabled) return 'INDEPENDENT';
    if (account.playback.leaderDeviceId === device.deviceId) return 'LEADER';
    return 'FOLLOWER';
}

function serializeDevice(account, device) {
    return {
        deviceId: device.deviceId,
        deviceName: device.deviceName,
        deviceType: device.deviceType,
        syncEnabled: device.syncEnabled,
        connectionStatus: device.connectionStatus,
        lastSeen: device.lastSeen,
        playbackStatus: device.playbackStatus,
        driftMs: device.driftMs || 0,
        tabCount: device.sockets ? device.sockets.size : (device.connectionStatus === 'online' ? 1 : 0),
        role: computeDeviceRole(account, device)
    };
}

function syncRoomMembership(userId, device) {
    if (!device.sockets) return;
    const enabledRoom = getEnabledRoom(userId);
    for (const sock of device.sockets.values()) {
        if (device.syncEnabled) {
            sock.join?.(enabledRoom);
        } else {
            sock.leave?.(enabledRoom);
        }
    }
}

function refreshDeviceRoles(account) {
    for (const device of account.devices.values()) {
        device.role = computeDeviceRole(account, device);
    }
}

export function userIdFrom(socket) {
    return String(socket.user.id);
}

export function getExpectedPlayback(state, now = Date.now()) {
    if (!state) return createEmptyPlayback('');
    if (!state.songId) return { ...state };
    if (state.status === 'PLAYING') {
        const startAnchor = Number.isFinite(state.scheduledStartTime) && state.scheduledStartTime > state.serverTimestamp
            ? state.scheduledStartTime
            : state.serverTimestamp;
        const elapsed = now > startAnchor ? now - startAnchor : 0;
        return {
            ...state,
            positionMs: Math.max(0, state.positionMs + elapsed),
            serverTimestamp: now,
            scheduledStartTime: now < startAnchor ? startAnchor : null
        };
    }
    return { ...state };
}

export async function registerDevice(socket, payload = {}) {
    const userId = userIdFrom(socket);
    const deviceId = String(payload.deviceId || '').trim().slice(0, 128);
    if (!deviceId) throw new Error('deviceId is required');

    const deviceName = String(payload.deviceName || 'Unknown device').trim().slice(0, 100) || 'Unknown device';
    const deviceType = String(payload.deviceType || 'browser').trim().slice(0, 50) || 'browser';

    return withUserLock(userId, async () => {
        const account = getUser(userId);
        await hydrateAccountFromRedis(userId, account);

        let saved = await deps.UserDevice.findOne({ userId, deviceId });
        if (!saved) {
            saved = await deps.UserDevice.create({
                userId,
                deviceId,
                deviceName,
                deviceType,
                syncEnabled: payload.syncEnabled !== false,
                connectionStatus: 'online',
                lastSeen: new Date()
            });
        } else {
            saved.deviceName = deviceName;
            saved.deviceType = deviceType;
            saved.connectionStatus = 'online';
            saved.lastSeen = new Date();
            await saved.save();
        }

        let device = account.devices.get(deviceId);
        if (!device) {
            device = {
                deviceId,
                deviceName,
                deviceType,
                syncEnabled: saved.syncEnabled,
                connectionStatus: 'online',
                lastSeen: new Date(),
                playbackStatus: 'IDLE',
                driftMs: 0,
                sockets: new Map(),
                role: 'FOLLOWER'
            };
            account.devices.set(deviceId, device);
        } else {
            device.deviceName = deviceName;
            device.deviceType = deviceType;
            device.syncEnabled = saved.syncEnabled;
            device.connectionStatus = 'online';
            device.lastSeen = new Date();
            if (!device.sockets) device.sockets = new Map();
        }

        device.sockets.set(socket.id, socket);
        socket.join?.(getAccountRoom(userId));
        syncRoomMembership(userId, device);
        socket.data.deviceId = deviceId;
        socket.data.userId = userId;

        const hadTimer = account.disconnectTimers.has(deviceId);
        clearDisconnectTimerInternal(account, deviceId);

        let restoredLeadership = false;
        if (account.playback.leaderDeviceId === deviceId && device.syncEnabled) {
            restoredLeadership = hadTimer;
            await deps.redisSync.acquireLeader?.(userId, deviceId, account.playback.leaderEpoch);
        }

        refreshDeviceRoles(account);
        await deps.redisSync.setDevicePresence?.(userId, deviceId, serializeDevice(account, device));

        return {
            ...serializeDevice(account, device),
            playback: getExpectedPlayback(account.playback),
            devices: getDevices(userId),
            restoredLeadership
        };
    });
}

export async function setSyncPreference(userId, deviceId, syncEnabled) {
    const uid = String(userId);
    const did = String(deviceId || '').trim();
    if (!did) throw new Error('deviceId is required');

    return withUserLock(uid, async () => {
        const account = getUser(uid);
        await hydrateAccountFromRedis(uid, account);

        const device = account.devices.get(did);
        const nextStatus = device?.sockets?.size > 0 ? 'online' : 'offline';

        const saved = await deps.UserDevice.findOneAndUpdate(
            { userId: uid, deviceId: did },
            { syncEnabled, connectionStatus: nextStatus, lastSeen: new Date() },
            { new: true }
        );
        if (!saved) throw new Error('Device not found');

        let leaderChange = null;
        if (device) {
            device.syncEnabled = syncEnabled;
            device.lastSeen = new Date();
            syncRoomMembership(uid, device);
        }

        if (!syncEnabled && account.playback.leaderDeviceId === did) {
            leaderChange = await clearLeaderInternal(uid, account, did, 'INDEPENDENT');
        }

        refreshDeviceRoles(account);
        if (device && device.connectionStatus === 'online') {
            await deps.redisSync.setDevicePresence?.(uid, did, serializeDevice(account, device));
        }

        return {
            saved,
            device: device ? serializeDevice(account, device) : null,
            devices: getDevices(uid),
            leaderChange,
            playback: getExpectedPlayback(account.playback)
        };
    });
}

export async function disconnectDevice(userId, deviceId) {
    const uid = String(userId);
    const did = String(deviceId || '').trim();
    if (!did) return null;

    return withUserLock(uid, async () => {
        const account = getUser(uid);
        await deps.UserDevice.findOneAndUpdate(
            { userId: uid, deviceId: did },
            { connectionStatus: 'offline', lastSeen: new Date() }
        );
        const device = account.devices.get(did);
        if (device) {
            device.connectionStatus = 'offline';
            device.lastSeen = new Date();
            device.sockets?.clear();
        }
        await deps.redisSync.removeDevicePresence?.(uid, did);
        refreshDeviceRoles(account);

        const wasLeader = account.playback.leaderDeviceId === did;
        return {
            userId: uid,
            deviceId: did,
            wentOffline: true,
            wasLeader,
            leaderEpoch: account.playback.leaderEpoch,
            devices: getDevices(uid)
        };
    });
}

export async function disconnectSocket(socket) {
    const userId = socket.data?.userId || (socket.user?.id ? String(socket.user.id) : null);
    const deviceId = socket.data?.deviceId;
    if (!userId || !deviceId) return null;

    return withUserLock(userId, async () => {
        const account = getUser(userId);
        const device = account.devices.get(deviceId);
        if (!device) return null;

        device.sockets?.delete(socket.id);
        if (device.sockets && device.sockets.size > 0) {
            // Another browser tab for the same persistent deviceId is still connected.
            return {
                userId,
                deviceId,
                wentOffline: false,
                wasLeader: account.playback.leaderDeviceId === deviceId,
                devices: getDevices(userId)
            };
        }

        device.connectionStatus = 'offline';
        device.lastSeen = new Date();
        await deps.UserDevice.findOneAndUpdate(
            { userId, deviceId },
            { connectionStatus: 'offline', lastSeen: device.lastSeen }
        );
        await deps.redisSync.removeDevicePresence?.(userId, deviceId);
        refreshDeviceRoles(account);

        return {
            userId,
            deviceId,
            wentOffline: true,
            wasLeader: account.playback.leaderDeviceId === deviceId,
            leaderEpoch: account.playback.leaderEpoch,
            devices: getDevices(userId)
        };
    });
}

export function getDevices(userId) {
    const account = getUser(userId);
    return Array.from(account.devices.values()).map((device) => serializeDevice(account, device));
}

export function getPlaybackState(userId) {
    const account = getUser(userId);
    return getExpectedPlayback(account.playback);
}

export function getDeviceSockets(userId, deviceId) {
    const account = getUser(userId);
    const device = account.devices.get(deviceId);
    return device?.sockets ? Array.from(device.sockets.values()) : [];
}

function cacheCommandResult(userId, commandId, result) {
    const key = `${userId}:${commandId}`;
    commandResults.set(key, result);
    if (commandResults.size > 5000) {
        commandResults.delete(commandResults.keys().next().value);
    }
    return deps.redisSync.saveCommandResult?.(userId, commandId, result);
}

export async function acceptCommand(socket, event = {}) {
    const userId = userIdFrom(socket);
    const deviceId = socket.data?.deviceId;
    if (!deviceId) throw new Error('Device is not registered');

    const commandId = String(event.commandId || '').trim();
    if (!commandId) throw new Error('commandId is required');

    return withUserLock(userId, async () => {
        const account = getUser(userId);
        await hydrateAccountFromRedis(userId, account);

        const device = account.devices.get(deviceId);
        if (!device || device.connectionStatus !== 'online') throw new Error('Device is offline');
        if (!device.syncEnabled) throw new Error('This device is independent');

        const cacheKey = `${userId}:${commandId}`;
        if (commandResults.has(cacheKey)) {
            return { playback: commandResults.get(cacheKey), deduplicated: true, becameLeader: false };
        }
        const redisCached = await deps.redisSync.getCommandResult?.(userId, commandId);
        if (redisCached) {
            commandResults.set(cacheKey, redisCached);
            return { playback: redisCached, deduplicated: true, becameLeader: false };
        }

        const type = String(event.type || '').trim().toUpperCase();
        if (!['PLAY', 'PAUSE', 'RESUME', 'SEEK', 'NEXT', 'PREVIOUS', 'QUEUE_UPDATE'].includes(type)) {
            throw new Error(`Unsupported playback command: ${type}`);
        }

        const state = account.playback;

        if (event.expectedVersion !== undefined && event.expectedVersion !== null && event.expectedVersion !== '') {
            const expectedVersion = Number(event.expectedVersion);
            if (!Number.isFinite(expectedVersion) || expectedVersion < state.version) {
                throw new Error('Stale playback version');
            }
        }
        if (event.version !== undefined && event.version !== null && event.version !== '') {
            const eventVersion = Number(event.version);
            if (!Number.isFinite(eventVersion) || eventVersion < state.version) {
                throw new Error('Stale playback version');
            }
        }

        if (event.leaderEpoch !== undefined) {
            if (event.leaderEpoch === null || event.leaderEpoch === '' || !Number.isInteger(Number(event.leaderEpoch))) {
                throw new Error('Invalid leader epoch');
            }
            const expectedEpoch = Number(event.leaderEpoch);
            if (expectedEpoch !== state.leaderEpoch) {
                throw new Error('Stale leader epoch');
            }
        }

        let becameLeader = false;
        let nextEpoch = state.leaderEpoch;

        if (!state.leaderDeviceId) {
            if (!['PLAY', 'RESUME'].includes(type)) throw new Error('No active leader');
            nextEpoch = state.leaderEpoch + 1;
            const acquired = await deps.redisSync.acquireLeader?.(userId, deviceId, nextEpoch);
            if (acquired === false) {
                const currentRedisLeader = await deps.redisSync.getLeader?.(userId);
                if (currentRedisLeader?.deviceId && currentRedisLeader.deviceId !== deviceId) {
                    state.leaderDeviceId = currentRedisLeader.deviceId;
                    state.leaderEpoch = currentRedisLeader.epoch || nextEpoch;
                    refreshDeviceRoles(account);
                    throw new Error('Only the current leader can issue playback commands');
                }
            }
            becameLeader = true;
        } else {
            if (state.leaderDeviceId !== deviceId) {
                throw new Error('Only the current leader can issue playback commands');
            }
            const renewed = await deps.redisSync.renewLeader?.(userId, deviceId, state.leaderEpoch);
            if (renewed === false) {
                const redisLeader = await deps.redisSync.getLeader?.(userId);
                if (redisLeader && (redisLeader.deviceId !== deviceId || (redisLeader.epoch || 0) > state.leaderEpoch)) {
                    state.leaderDeviceId = redisLeader.deviceId;
                    state.leaderEpoch = redisLeader.epoch || state.leaderEpoch;
                    refreshDeviceRoles(account);
                    throw new Error('Stale leader epoch');
                }
                await deps.redisSync.acquireLeader?.(userId, deviceId, state.leaderEpoch);
            }
        }

        const now = Date.now();
        const next = getExpectedPlayback(state, now);
        next.leaderDeviceId = deviceId;
        next.leaderEpoch = nextEpoch;

        const requestedSongId = event.songId || event.musicId ? String(event.songId || event.musicId).trim() : null;

        switch (type) {
            case 'PLAY': {
                const targetSongId = requestedSongId || next.songId;
                if (!targetSongId) throw new Error('songId is required');
                if (!(await validateSongExists(targetSongId))) {
                    throw new Error('Invalid or unavailable songId');
                }
                next.songId = targetSongId;
                next.status = 'PLAYING';
                next.positionMs = Number.isFinite(Number(event.positionMs))
                    ? Math.max(0, Number(event.positionMs))
                    : (requestedSongId && requestedSongId !== state.songId ? 0 : next.positionMs);
                if (Array.isArray(next.queue) && next.queue.length > 0) {
                    const idx = next.queue.indexOf(targetSongId);
                    if (idx !== -1) next.queueIndex = idx;
                }
                break;
            }
            case 'RESUME': {
                if (requestedSongId) {
                    if (!(await validateSongExists(requestedSongId))) {
                        throw new Error('Invalid or unavailable songId');
                    }
                    next.songId = requestedSongId;
                }
                if (!next.songId) throw new Error('No song loaded to resume');
                next.status = 'PLAYING';
                if (Number.isFinite(Number(event.positionMs))) {
                    next.positionMs = Math.max(0, Number(event.positionMs));
                }
                break;
            }
            case 'PAUSE': {
                next.status = 'PAUSED';
                if (Number.isFinite(Number(event.positionMs))) {
                    next.positionMs = Math.max(0, Number(event.positionMs));
                }
                break;
            }
            case 'SEEK': {
                if (!next.songId) throw new Error('No song loaded to seek');
                if (event.positionMs === undefined || event.positionMs === null || !Number.isFinite(Number(event.positionMs))) {
                    throw new Error('positionMs is required');
                }
                next.positionMs = Math.max(0, Number(event.positionMs));
                break;
            }
            case 'NEXT':
            case 'PREVIOUS': {
                let targetSongId = requestedSongId;
                if (!targetSongId && Array.isArray(next.queue) && next.queue.length > 0) {
                    const curIdx = next.queueIndex >= 0 ? next.queueIndex : next.queue.indexOf(next.songId);
                    const delta = type === 'NEXT' ? 1 : -1;
                    const candidateIdx = curIdx === -1 ? 0 : (curIdx + delta + next.queue.length) % next.queue.length;
                    targetSongId = next.queue[candidateIdx];
                    next.queueIndex = candidateIdx;
                }
                if (!targetSongId) throw new Error('songId or non-empty queue is required');
                if (!(await validateSongExists(targetSongId))) {
                    throw new Error('Invalid or unavailable songId');
                }
                next.songId = targetSongId;
                if (Array.isArray(next.queue) && next.queue.length > 0) {
                    const idx = next.queue.indexOf(targetSongId);
                    if (idx !== -1) next.queueIndex = idx;
                }
                next.positionMs = 0;
                const requestedStatus = event.status ? String(event.status).toUpperCase() : 'PLAYING';
                if (!['PLAYING', 'PAUSED'].includes(requestedStatus)) {
                    throw new Error('Invalid playback status');
                }
                next.status = requestedStatus;
                break;
            }
            case 'QUEUE_UPDATE': {
                if (!Array.isArray(event.queue)) throw new Error('queue must be an array');
                if (event.queue.length > 200) throw new Error('queue exceeds maximum length of 200');
                const normalizedQueue = [];
                for (const item of event.queue) {
                    const id = typeof item === 'string' ? item.trim() : String(item?.id || item?.songId || item?._id || '').trim();
                    if (!id || !(await validateSongExists(id))) {
                        throw new Error('Invalid song in queue');
                    }
                    normalizedQueue.push(id);
                }
                next.queue = normalizedQueue;
                next.queueIndex = next.songId ? normalizedQueue.indexOf(next.songId) : (normalizedQueue.length > 0 ? 0 : -1);
                break;
            }
        }

        const onlineFollowers = Array.from(account.devices.values()).filter(
            (d) => d.deviceId !== deviceId && d.syncEnabled && d.connectionStatus === 'online'
        ).length;

        const needsScheduledStart = next.status === 'PLAYING'
            && onlineFollowers > 0
            && ['PLAY', 'RESUME', 'SEEK', 'NEXT', 'PREVIOUS'].includes(type);

        next.serverTimestamp = now;
        next.scheduledStartTime = needsScheduledStart ? now + 120 : null;
        next.version = state.version + 1;

        account.playback = next;
        refreshDeviceRoles(account);

        await deps.redisSync.savePlayback?.(userId, next);
        const expected = getExpectedPlayback(next, now);
        await cacheCommandResult(userId, commandId, expected);

        return {
            playback: expected,
            deduplicated: false,
            becameLeader,
            devices: getDevices(userId)
        };
    });
}

export async function transferLeadership(userId, requestingDeviceId, targetDeviceId = null) {
    const uid = String(userId);
    const reqId = String(requestingDeviceId || '').trim();
    const newLeaderId = String(targetDeviceId || reqId).trim();
    if (!newLeaderId) throw new Error('Target deviceId is required');

    return withUserLock(uid, async () => {
        const account = getUser(uid);
        await hydrateAccountFromRedis(uid, account);

        const reqDevice = account.devices.get(reqId);
        if (!reqDevice || reqDevice.connectionStatus !== 'online') {
            throw new Error('Requesting device is offline or unregistered');
        }
        if (!reqDevice.syncEnabled) {
            throw new Error('Independent devices cannot transfer leadership');
        }

        const targetDevice = account.devices.get(newLeaderId);
        if (!targetDevice || targetDevice.connectionStatus !== 'online') {
            throw new Error('Target device is offline or unregistered');
        }
        if (!targetDevice.syncEnabled) {
            throw new Error('Independent devices cannot become leader');
        }

        const oldLeader = account.playback.leaderDeviceId;
        const now = Date.now();
        const next = getExpectedPlayback(account.playback, now);
        next.leaderDeviceId = newLeaderId;
        next.leaderEpoch = account.playback.leaderEpoch + 1;
        next.serverTimestamp = now;
        next.scheduledStartTime = null;
        next.version = account.playback.version + 1;

        const transferred = await deps.redisSync.transferLeader?.(uid, newLeaderId, next.leaderEpoch);
        if (transferred === false) {
            throw new Error('Concurrent leadership transfer rejected');
        }

        account.playback = next;
        await deps.redisSync.savePlayback?.(uid, next);
        refreshDeviceRoles(account);

        if (oldLeader) clearDisconnectTimerInternal(account, oldLeader);
        clearDisconnectTimerInternal(account, newLeaderId);

        return {
            oldLeader,
            leaderDeviceId: newLeaderId,
            playback: getExpectedPlayback(next, now),
            devices: getDevices(uid)
        };
    });
}

async function clearLeaderInternal(userId, account, expectedLeaderDeviceId, reason) {
    if (account.playback.leaderDeviceId !== expectedLeaderDeviceId) return null;

    const now = Date.now();
    const next = getExpectedPlayback(account.playback, now);
    const eligible = Array.from(account.devices.values()).find(
        (d) => d.deviceId !== expectedLeaderDeviceId && d.syncEnabled && d.connectionStatus === 'online'
    );

    next.leaderEpoch += 1;
    next.version += 1;
    next.serverTimestamp = now;
    next.scheduledStartTime = null;

    if (eligible) {
        next.leaderDeviceId = eligible.deviceId;
        await deps.redisSync.transferLeader?.(userId, eligible.deviceId, next.leaderEpoch);
    } else {
        next.leaderDeviceId = null;
        await deps.redisSync.releaseLeader?.(userId, expectedLeaderDeviceId, next.leaderEpoch);
    }

    account.playback = next;
    await deps.redisSync.savePlayback?.(userId, next);
    refreshDeviceRoles(account);

    return {
        oldLeaderDeviceId: expectedLeaderDeviceId,
        leaderDeviceId: next.leaderDeviceId,
        leaderEpoch: next.leaderEpoch,
        reason: eligible ? reason : 'NO_ELIGIBLE_FOLLOWER',
        playback: getExpectedPlayback(next, now),
        devices: getDevices(userId)
    };
}

export function scheduleLeaderCheck(io, userId, leaderDeviceId, graceMs = config.LEADER_GRACE_PERIOD_MS) {
    const uid = String(userId);
    const account = getUser(uid);
    clearDisconnectTimerInternal(account, leaderDeviceId);

    const timer = setTimeout(() => {
        withUserLock(uid, async () => {
            const accountNow = getUser(uid);
            accountNow.disconnectTimers.delete(leaderDeviceId);

            if (accountNow.playback.leaderDeviceId !== leaderDeviceId) return;
            const leader = accountNow.devices.get(leaderDeviceId);
            if (leader?.connectionStatus === 'online') return;

            const result = await clearLeaderInternal(uid, accountNow, leaderDeviceId, 'LEADER_DISCONNECTED');
            if (!result) return;

            io.to(getAccountRoom(uid)).emit('LEADER_CHANGED', {
                oldLeaderDeviceId: result.oldLeaderDeviceId,
                leaderDeviceId: result.leaderDeviceId,
                leaderEpoch: result.leaderEpoch,
                reason: result.reason
            });
            io.to(getAccountRoom(uid)).emit('DEVICE_STATUS', result.devices);
            io.to(getEnabledRoom(uid)).emit('SYNC_STATE', result.playback);
        }).catch((err) => {
            console.error('Leader recovery check failed:', err.message);
        });
    }, graceMs);

    timer.unref?.();
    account.disconnectTimers.set(leaderDeviceId, timer);
}

function clearDisconnectTimerInternal(account, deviceId) {
    const timer = account.disconnectTimers.get(deviceId);
    if (timer) {
        clearTimeout(timer);
        account.disconnectTimers.delete(deviceId);
    }
}

export function clearDisconnectTimer(userId, deviceId) {
    const account = getUser(userId);
    clearDisconnectTimerInternal(account, deviceId);
}

export async function heartbeatDevice(socket) {
    const userId = userIdFrom(socket);
    const deviceId = socket.data?.deviceId;
    if (!deviceId) return null;

    const now = new Date();
    const account = getUser(userId);
    const device = account.devices.get(deviceId);
    if (device) {
        device.lastSeen = now;
        device.connectionStatus = 'online';
        await deps.redisSync.setDevicePresence?.(userId, deviceId, serializeDevice(account, device));
    }

    await deps.UserDevice.findOneAndUpdate(
        { userId, deviceId },
        { connectionStatus: 'online', lastSeen: now }
    );

    if (account.playback.leaderDeviceId === deviceId) {
        await deps.redisSync.renewLeader?.(userId, deviceId, account.playback.leaderEpoch);
    }

    return { serverTimestamp: Date.now(), leaderEpoch: account.playback.leaderEpoch };
}

export function ackDevice(socket, status, driftMs = 0) {
    const deviceId = socket.data?.deviceId;
    if (!deviceId) return;
    const account = getUser(userIdFrom(socket));
    const device = account.devices.get(deviceId);
    if (device) {
        Object.assign(device, {
            playbackStatus: String(status || 'IDLE').slice(0, 40),
            driftMs: Number.isFinite(Number(driftMs)) ? Number(driftMs) : 0,
            lastSeen: new Date()
        });
    }
}

export function startHealthMonitor(io, intervalMs = 15000, timeoutMs = config.HEARTBEAT_TIMEOUT_MS) {
    stopHealthMonitor();
    healthTimer = setInterval(() => {
        const cutoff = Date.now() - timeoutMs;
        for (const [userId, account] of users.entries()) {
            for (const device of account.devices.values()) {
                if (device.connectionStatus === 'online' && device.lastSeen && device.lastSeen.getTime() < cutoff) {
                    withUserLock(userId, async () => {
                        if (device.connectionStatus !== 'online' || device.lastSeen.getTime() >= cutoff) return;
                        device.connectionStatus = 'offline';
                        device.sockets?.clear();
                        await deps.UserDevice.findOneAndUpdate(
                            { userId, deviceId: device.deviceId },
                            { connectionStatus: 'offline', lastSeen: device.lastSeen }
                        );
                        await deps.redisSync.removeDevicePresence?.(userId, device.deviceId);
                        refreshDeviceRoles(account);

                        const devices = getDevices(userId);
                        io.to(getAccountRoom(userId)).emit('DEVICE_STATUS', devices);

                        if (account.playback.leaderDeviceId === device.deviceId) {
                            io.to(getEnabledRoom(userId)).emit('LEADER_LOST', {
                                leaderDeviceId: device.deviceId,
                                leaderEpoch: account.playback.leaderEpoch,
                                gracePeriodMs: config.LEADER_GRACE_PERIOD_MS,
                                reason: 'HEARTBEAT_TIMEOUT'
                            });
                            scheduleLeaderCheck(io, userId, device.deviceId);
                        }
                    }).catch(() => {});
                }
            }
        }
    }, intervalMs);
    healthTimer.unref?.();
}

export function stopHealthMonitor() {
    if (healthTimer) {
        clearInterval(healthTimer);
        healthTimer = null;
    }
}
