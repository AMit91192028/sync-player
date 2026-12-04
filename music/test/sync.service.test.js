import test from 'node:test';
import assert from 'node:assert/strict';
import {
    getExpectedPlayback,
    configureSyncDependencies,
    resetSyncStateForTests,
    registerDevice,
    acceptCommand,
    transferLeadership,
    disconnectSocket
} from '../src/services/sync.service.js';

function createInMemoryUserDeviceModel() {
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
        }
    };
}

function createFakeSocket(id, userId) {
    const rooms = new Set();
    return {
        id,
        user: { id: userId },
        data: {},
        rooms,
        join(room) { rooms.add(room); },
        leave(room) { rooms.delete(room); },
        emit() {}
    };
}

test('playing state advances by elapsed server time', () => {
    const state = {
        songId: 'song-1',
        status: 'PLAYING',
        positionMs: 1000,
        serverTimestamp: Date.now() - 500
    };
    const result = getExpectedPlayback(state);
    assert.ok(result.positionMs >= 1500);
});

test('paused state keeps a fixed position', () => {
    const state = {
        songId: 'song-1',
        status: 'PAUSED',
        positionMs: 42000,
        serverTimestamp: Date.now() - 5000
    };
    assert.equal(getExpectedPlayback(state).positionMs, 42000);
});

test('scheduledStartTime holds elapsed at zero before start anchor', () => {
    const now = Date.now();
    const state = {
        songId: 'song-1',
        status: 'PLAYING',
        positionMs: 5000,
        serverTimestamp: now,
        scheduledStartTime: now + 200
    };
    const result = getExpectedPlayback(state, now + 50);
    assert.equal(result.positionMs, 5000);
    assert.equal(result.scheduledStartTime, now + 200);
});

test('multi-tab sockets share one deviceId without premature offline transition', async () => {
    resetSyncStateForTests();
    configureSyncDependencies({
        UserDevice: createInMemoryUserDeviceModel(),
        songValidator: async () => true
    });

    const tab1 = createFakeSocket('sock-1', 'user-1');
    const tab2 = createFakeSocket('sock-2', 'user-1');

    const r1 = await registerDevice(tab1, { deviceId: 'laptop-1', deviceName: 'Laptop' });
    const r2 = await registerDevice(tab2, { deviceId: 'laptop-1', deviceName: 'Laptop' });
    assert.equal(r1.devices.length, 1);
    assert.equal(r2.devices.length, 1);
    assert.equal(r2.devices[0].tabCount, 2);

    const disc1 = await disconnectSocket(tab1);
    assert.equal(disc1.wentOffline, false);
    assert.equal(disc1.devices[0].connectionStatus, 'online');

    const disc2 = await disconnectSocket(tab2);
    assert.equal(disc2.wentOffline, true);
    assert.equal(disc2.devices[0].connectionStatus, 'offline');
});

test('fencing rejects stale leader epoch, stale version, invalid songs, and deduplicates commandId', async () => {
    resetSyncStateForTests();
    configureSyncDependencies({
        UserDevice: createInMemoryUserDeviceModel(),
        songValidator: async (id) => id === 'song-a' || id === 'song-b'
    });

    const mobile = createFakeSocket('sock-m', 'user-2');
    const laptop = createFakeSocket('sock-l', 'user-2');
    await registerDevice(mobile, { deviceId: 'mobile-1', deviceName: 'Mobile' });
    await registerDevice(laptop, { deviceId: 'laptop-1', deviceName: 'Laptop' });

    await assert.rejects(
        () => acceptCommand(mobile, { type: 'PLAY', songId: 'non-existent', commandId: 'cmd-bad' }),
        /Invalid or unavailable songId/
    );

    const playRes = await acceptCommand(mobile, { type: 'PLAY', songId: 'song-a', commandId: 'cmd-1' });
    assert.equal(playRes.becameLeader, true);
    assert.equal(playRes.playback.leaderEpoch, 1);
    assert.equal(playRes.playback.version, 1);

    // Duplicate commandId returns cached result without incrementing version
    const dupRes = await acceptCommand(mobile, { type: 'PLAY', songId: 'song-a', commandId: 'cmd-1' });
    assert.equal(dupRes.deduplicated, true);
    assert.equal(dupRes.playback.version, 1);

    // Stale expectedVersion rejected
    await assert.rejects(
        () => acceptCommand(mobile, { type: 'SEEK', positionMs: 1000, commandId: 'cmd-stale-v', expectedVersion: 0, leaderEpoch: 1 }),
        /Stale playback version/
    );

    // Transfer leadership to laptop -> mobile fenced out
    const transfer = await transferLeadership('user-2', 'laptop-1');
    assert.equal(transfer.leaderDeviceId, 'laptop-1');
    assert.equal(transfer.playback.leaderEpoch, 2);

    await assert.rejects(
        () => acceptCommand(mobile, { type: 'PAUSE', commandId: 'cmd-old-leader', leaderEpoch: 1 }),
        /Stale leader epoch|Only the current leader/
    );
});
