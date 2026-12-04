import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { io as createClient } from '../../frontend/node_modules/socket.io-client/build/esm/index.js';
import config from '../src/config/config.js';
import app from '../src/app.js';
import initSocketServer from '../src/sockets/socket.server.js';
import {
    configureSyncDependencies,
    resetSyncStateForTests,
    stopHealthMonitor
} from '../src/services/sync.service.js';
import { setRedisClient, closeRedis } from '../src/services/redis.service.js';

function createMockUserDeviceModel() {
    const store = new Map();
    const keyOf = (q) => `${q.userId}:${q.deviceId}`;

    return {
        async findOne(query) {
            const doc = store.get(keyOf(query));
            if (!doc) return null;
            return {
                ...doc,
                async save() {
                    store.set(keyOf(this), { ...this });
                    return this;
                }
            };
        },
        async create(data) {
            const doc = { ...data, connectionStatus: data.connectionStatus || 'online', lastSeen: new Date() };
            store.set(keyOf(doc), doc);
            return {
                ...doc,
                async save() {
                    store.set(keyOf(this), { ...this });
                    return this;
                }
            };
        },
        async findOneAndUpdate(query, update) {
            const k = keyOf(query);
            const existing = store.get(k);
            if (!existing) return null;
            const updated = { ...existing, ...update };
            store.set(k, updated);
            return updated;
        },
        find(query) {
            const items = Array.from(store.values()).filter((d) => d.userId === query.userId);
            return {
                sort() { return this; },
                async lean() { return items; }
            };
        }
    };
}

function createFakeRedis() {
    const kv = new Map();
    const hashes = new Map();
    return {
        async get(key) {
            return kv.has(key) ? kv.get(key) : null;
        },
        async set(key, value) {
            kv.set(key, value);
            return 'OK';
        },
        async hset(key, field, value) {
            if (!hashes.has(key)) hashes.set(key, new Map());
            hashes.get(key).set(field, value);
            return 1;
        },
        async hdel(key, field) {
            return hashes.get(key)?.delete(field) ? 1 : 0;
        },
        async hgetall(key) {
            const m = hashes.get(key);
            return m ? Object.fromEntries(m.entries()) : {};
        },
        async expire() { return 1; },
        async eval(script, _numKeys, key, arg1, arg2, arg3) {
            if (script.includes('DEL')) {
                const raw = kv.get(key);
                if (!raw) return 1;
                const cur = JSON.parse(raw);
                if (cur.deviceId === arg1 && (!arg2 || Number(cur.epoch || 0) <= Number(arg2))) {
                    kv.delete(key);
                    return 1;
                }
                return 0;
            }
            if (script.includes("redis.call('EXPIRE'")) {
                const raw = kv.get(key);
                if (!raw) return 0;
                const cur = JSON.parse(raw);
                return cur.deviceId === arg1 && Number(cur.epoch || 0) === Number(arg2) ? 1 : 0;
            }
            if (script.includes('leaderEpoch')) {
                const curRaw = kv.get(key);
                if (curRaw) {
                    const cur = JSON.parse(curRaw);
                    if (Number(cur.leaderEpoch || 0) > Number(arg2)) return 0;
                    if (Number(cur.leaderEpoch || 0) === Number(arg2) && Number(cur.version || 0) > Number(arg3)) {
                        return 0;
                    }
                }
                kv.set(key, arg1);
                return 1;
            }
            if (script.includes('curEpoch')) {
                const raw = kv.get(key);
                if (raw) {
                    const cur = JSON.parse(raw);
                    if (Number(cur.epoch || 0) > Number(arg2)) return 0;
                    if (Number(cur.epoch || 0) === Number(arg2) && cur.deviceId !== arg1) return 0;
                }
                kv.set(key, JSON.stringify({ deviceId: arg1, epoch: Number(arg2) }));
                return 1;
            }
            // acquireLeader
            const raw = kv.get(key);
            if (!raw) {
                kv.set(key, JSON.stringify({ deviceId: arg1, epoch: Number(arg2) }));
                return 1;
            }
            const cur = JSON.parse(raw);
            if (cur.deviceId === arg1 && Number(cur.epoch || 0) <= Number(arg2)) {
                kv.set(key, JSON.stringify({ deviceId: arg1, epoch: Number(arg2) }));
                return 1;
            }
            return 0;
        },
        async quit() {},
        disconnect() {}
    };
}

function makeToken(userId, role = 'user') {
    return jwt.sign({ id: userId, role, fullname: { firstName: 'Test', lastName: 'User' } }, config.JWT_SECRET || 'test-secret', {
        expiresIn: '1h',
        algorithm: 'HS256'
    });
}

function connectSocket(baseUrl, token) {
    return new Promise((resolve, reject) => {
        const socket = createClient(baseUrl, {
            transports: ['websocket'],
            extraHeaders: token ? { cookie: `token=${token}` } : {},
            reconnection: false
        });
        socket.once('connect', () => resolve(socket));
        socket.once('connect_error', (err) => {
            socket.close();
            reject(err);
        });
    });
}

function emitWithAck(socket, event, payload = {}) {
    return new Promise((resolve) => {
        socket.emit(event, payload, (res) => resolve(res));
    });
}

function waitForEvent(socket, event, timeoutMs = 2000) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), timeoutMs);
        socket.once(event, (data) => {
            clearTimeout(timer);
            resolve(data);
        });
    });
}

test('End-to-end multi-device sync integration covers registration, playback, smart isolation, transfer, recovery & security', async (t) => {
    if (!config.JWT_SECRET) {
        t.skip('JWT_SECRET not configured');
        return;
    }

    resetSyncStateForTests();
    const fakeRedis = createFakeRedis();
    setRedisClient(fakeRedis);
    configureSyncDependencies({
        UserDevice: createMockUserDeviceModel(),
        songValidator: async (id) => ['song-a', 'song-b', 'song-c'].includes(id)
    });

    const httpServer = http.createServer(app);
    const io = initSocketServer(httpServer, app);
    await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const { port } = httpServer.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    t.after(async () => {
        stopHealthMonitor();
        resetSyncStateForTests();
        io.close();
        await new Promise((resolve) => httpServer.close(resolve));
        await closeRedis();
    });

    const tokenUser1 = makeToken('user-100');
    const tokenUser2 = makeToken('user-200');

    // Security: unauthenticated WebSocket rejected
    await assert.rejects(() => connectSocket(baseUrl, null), /Authentication error/);

    // TEST 1: User 1 logs into 3 devices (Mobile, Laptop, Tablet) + User 2 on separate account
    const mobile = await connectSocket(baseUrl, tokenUser1);
    const laptop = await connectSocket(baseUrl, tokenUser1);
    const tablet = await connectSocket(baseUrl, tokenUser1);
    const otherUser = await connectSocket(baseUrl, tokenUser2);
    t.after(() => {
        mobile.close();
        laptop.close();
        tablet.close();
        otherUser.close();
    });

    const regM = await emitWithAck(mobile, 'DEVICE_REGISTERED', { deviceId: 'mobile001', deviceName: 'Mobile' });
    const regL = await emitWithAck(laptop, 'DEVICE_REGISTERED', { deviceId: 'laptop001', deviceName: 'Laptop' });
    const regT = await emitWithAck(tablet, 'DEVICE_REGISTERED', { deviceId: 'tablet001', deviceName: 'Tablet' });
    const regOther = await emitWithAck(otherUser, 'DEVICE_REGISTERED', { deviceId: 'other001', deviceName: 'Other' });

    assert.equal(regM.ok, true);
    assert.equal(regL.ok, true);
    assert.equal(regT.ok, true);
    assert.equal(regT.devices.length, 3);
    assert.equal(regOther.devices.length, 1);

    // TEST 2, 3, 4 & 14: Mobile starts Song A -> Laptop & Tablet follow, Other account isolated
    let otherReceivedUpdate = false;
    otherUser.on('PLAYBACK_UPDATE', () => { otherReceivedUpdate = true; });

    const laptopPlayEvt = waitForEvent(laptop, 'PLAYBACK_UPDATE');
    const tabletPlayEvt = waitForEvent(tablet, 'PLAYBACK_UPDATE');
    const leaderEvt = waitForEvent(laptop, 'LEADER_CHANGED');

    const playAck = await emitWithAck(mobile, 'PLAY', { commandId: 'c1', songId: 'song-a', positionMs: 0 });
    assert.equal(playAck.ok, true);
    assert.equal(playAck.playback.leaderDeviceId, 'mobile001');
    assert.equal(playAck.playback.songId, 'song-a');
    assert.equal(playAck.playback.status, 'PLAYING');

    const [lp, tp, lc] = await Promise.all([laptopPlayEvt, tabletPlayEvt, leaderEvt]);
    assert.equal(lp.songId, 'song-a');
    assert.equal(tp.songId, 'song-a');
    assert.equal(lc.leaderDeviceId, 'mobile001');
    assert.equal(otherReceivedUpdate, false);

    // Follower cannot issue PLAY
    const followerReject = await emitWithAck(laptop, 'PLAY', { commandId: 'c-forbid', songId: 'song-b' });
    assert.equal(followerReject.ok, false);
    assert.match(followerReject.message, /Only the current leader/);

    // Pause & Seek
    const pauseWait = waitForEvent(laptop, 'PLAYBACK_UPDATE');
    const pauseAck = await emitWithAck(mobile, 'PAUSE', {
        commandId: 'c2',
        positionMs: 12000,
        leaderEpoch: playAck.playback.leaderEpoch
    });
    assert.equal(pauseAck.ok, true);
    assert.equal((await pauseWait).status, 'PAUSED');

    const seekWait = waitForEvent(laptop, 'PLAYBACK_UPDATE');
    const seekAck = await emitWithAck(mobile, 'SEEK', {
        commandId: 'c3',
        positionMs: 90000,
        leaderEpoch: playAck.playback.leaderEpoch
    });
    assert.equal(seekAck.ok, true);
    assert.equal((await seekWait).positionMs, 90000);

    // TEST 5 & 6: Tablet disables sync via REST -> receives NO playback updates; re-enables -> receives SYNC_STATE
    const prefOffRes = await fetch(`${baseUrl}/api/music/sync/devices/tablet001/preference`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: `token=${tokenUser1}` },
        body: JSON.stringify({ syncEnabled: false })
    });
    assert.equal(prefOffRes.status, 200);

    let tabletGotSongB = false;
    const onTabletUpdate = (state) => {
        if (state.songId === 'song-b') tabletGotSongB = true;
    };
    tablet.on('PLAYBACK_UPDATE', onTabletUpdate);

    const laptopSongB = waitForEvent(laptop, 'PLAYBACK_UPDATE');
    const playBAck = await emitWithAck(mobile, 'PLAY', {
        commandId: 'c4',
        songId: 'song-b',
        leaderEpoch: playAck.playback.leaderEpoch
    });
    assert.equal(playBAck.ok, true);
    assert.equal((await laptopSongB).songId, 'song-b');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(tabletGotSongB, false);
    tablet.off('PLAYBACK_UPDATE', onTabletUpdate);

    const tabletCatchup = waitForEvent(tablet, 'SYNC_STATE');
    const prefOnRes = await fetch(`${baseUrl}/api/music/sync/devices/tablet001/preference`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie: `token=${tokenUser1}` },
        body: JSON.stringify({ syncEnabled: true })
    });
    assert.equal(prefOnRes.status, 200);
    const catchupState = await tabletCatchup;
    assert.equal(catchupState.songId, 'song-b');

    // TEST 10: Simultaneous leadership transfer requests produce single leader & monotonic epoch
    const [txLaptop, txTablet] = await Promise.all([
        emitWithAck(laptop, 'LEADER_TRANSFER_REQUEST', {}),
        emitWithAck(tablet, 'LEADER_TRANSFER_REQUEST', {})
    ]);
    assert.equal(txLaptop.ok, true);
    assert.equal(txTablet.ok, true);
    const finalEpoch = Math.max(txLaptop.playback.leaderEpoch, txTablet.playback.leaderEpoch);
    const stateCheckRes = await fetch(`${baseUrl}/api/music/sync/state`, {
        headers: { cookie: `token=${tokenUser1}` }
    });
    const stateData = await stateCheckRes.json();
    assert.equal(stateData.playback.leaderEpoch, finalEpoch);
    const leaders = stateData.devices.filter((d) => d.role === 'LEADER');
    assert.equal(leaders.length, 1);

    // TEST 11: Stale epoch command from old leader rejected
    const staleAck = await emitWithAck(mobile, 'PLAY', {
        commandId: 'c-stale',
        songId: 'song-c',
        leaderEpoch: 1
    });
    assert.equal(staleAck.ok, false);

    // HEARTBEAT_ACK returns serverTimestamp + clientSendTime
    const hbWait = waitForEvent(tablet, 'HEARTBEAT_ACK');
    tablet.emit('HEARTBEAT', { clientSendTime: 123456 });
    const hbAck = await hbWait;
    assert.equal(hbAck.clientSendTime, 123456);
    assert.equal(typeof hbAck.serverTimestamp, 'number');

    // TEST 8 & 9: Current leader disconnects -> LEADER_LOST emitted, then reconnects -> LEADER_RESTORED
    const currentLeaderId = stateData.playback.leaderDeviceId;
    const leaderSocket = currentLeaderId === 'tablet001' ? tablet : laptop;
    const watcherSocket = currentLeaderId === 'tablet001' ? laptop : tablet;

    const lostWait = waitForEvent(watcherSocket, 'LEADER_LOST');
    leaderSocket.close();
    const lostEvt = await lostWait;
    assert.equal(lostEvt.leaderDeviceId, currentLeaderId);

    const restoredWait = waitForEvent(watcherSocket, 'LEADER_RESTORED');
    const reconnectedLeader = await connectSocket(baseUrl, tokenUser1);
    t.after(() => reconnectedLeader.close());
    const reReg = await emitWithAck(reconnectedLeader, 'DEVICE_REGISTERED', {
        deviceId: currentLeaderId,
        deviceName: 'Recovered Device'
    });
    assert.equal(reReg.ok, true);
    assert.equal(reReg.role, 'LEADER');
    const restoredEvt = await restoredWait;
    assert.equal(restoredEvt.leaderDeviceId, currentLeaderId);

    // QUEUE_UPDATE + NEXT + PREVIOUS
    const qAck = await emitWithAck(reconnectedLeader, 'QUEUE_UPDATE', {
        commandId: 'c-q',
        queue: ['song-a', 'song-b', 'song-c'],
        leaderEpoch: reReg.playback.leaderEpoch
    });
    assert.equal(qAck.ok, true);
    assert.deepEqual(qAck.playback.queue, ['song-a', 'song-b', 'song-c']);

    const nextWait = waitForEvent(watcherSocket, 'PLAYBACK_UPDATE');
    const nextAck = await emitWithAck(reconnectedLeader, 'NEXT', {
        commandId: 'c-next',
        leaderEpoch: reReg.playback.leaderEpoch
    });
    assert.equal(nextAck.ok, true);
    assert.equal(nextAck.playback.songId, 'song-c');
    assert.equal((await nextWait).songId, 'song-c');

    const prevAck = await emitWithAck(reconnectedLeader, 'PREVIOUS', {
        commandId: 'c-prev',
        leaderEpoch: reReg.playback.leaderEpoch
    });
    assert.equal(prevAck.ok, true);
    assert.equal(prevAck.playback.songId, 'song-b');
});

test('Grace-period failover elects online follower atomically with single epoch increment', async (t) => {
    if (!config.JWT_SECRET) {
        t.skip('JWT_SECRET not configured');
        return;
    }

    const { scheduleLeaderCheck } = await import('../src/services/sync.service.js');
    resetSyncStateForTests();
    setRedisClient(createFakeRedis());
    configureSyncDependencies({
        UserDevice: createMockUserDeviceModel(),
        songValidator: async () => true
    });

    const httpServer = http.createServer(app);
    const io = initSocketServer(httpServer, app);
    await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
    const { port } = httpServer.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    t.after(async () => {
        stopHealthMonitor();
        resetSyncStateForTests();
        io.close();
        await new Promise((resolve) => httpServer.close(resolve));
        await closeRedis();
    });

    const token = makeToken('user-failover');
    const leader = await connectSocket(baseUrl, token);
    const follower = await connectSocket(baseUrl, token);
    t.after(() => {
        leader.close();
        follower.close();
    });

    await emitWithAck(leader, 'DEVICE_REGISTERED', { deviceId: 'd-leader', deviceName: 'Mobile' });
    await emitWithAck(follower, 'DEVICE_REGISTERED', { deviceId: 'd-follower', deviceName: 'Laptop' });

    const playRes = await emitWithAck(leader, 'PLAY', { commandId: 'f1', songId: 'song-a' });
    assert.equal(playRes.playback.leaderEpoch, 1);

    leader.close();
    await new Promise((r) => setTimeout(r, 40));

    const leaderChangedWait = waitForEvent(follower, 'LEADER_CHANGED');
    const syncStateWait = waitForEvent(follower, 'SYNC_STATE');
    scheduleLeaderCheck(io, 'user-failover', 'd-leader', 50);

    const [lc, ss] = await Promise.all([leaderChangedWait, syncStateWait]);
    assert.equal(lc.oldLeaderDeviceId, 'd-leader');
    assert.equal(lc.leaderDeviceId, 'd-follower');
    assert.equal(lc.leaderEpoch, 2);
    assert.equal(ss.leaderDeviceId, 'd-follower');
    assert.equal(ss.leaderEpoch, 2);
});
