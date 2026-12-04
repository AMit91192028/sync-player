import Redis from 'ioredis';
import config from '../config/config.js';

let redis = null;
let redisReady = false;
let initPromise = null;

function isUsable() {
    return Boolean(redis && redisReady);
}

/**
 * Initialize Redis connection if REDIS_URI is configured.
 * Not invoked automatically at module load so unit tests never hang on open sockets.
 */
export async function initRedis() {
    if (redis) return redisReady;
    if (!config.REDIS_URI) return false;
    if (initPromise) return initPromise;

    initPromise = (async () => {
        try {
            const client = new Redis(config.REDIS_URI, {
                lazyConnect: true,
                maxRetriesPerRequest: 1,
                enableOfflineQueue: false,
                retryStrategy(times) {
                    if (times > 3) return null;
                    return Math.min(times * 500, 2000);
                }
            });

            client.on('ready', () => {
                redisReady = true;
            });
            client.on('end', () => {
                redisReady = false;
            });
            client.on('error', (error) => {
                redisReady = false;
                if (config.NODE_ENV !== 'test') {
                    console.error('Redis error; using in-memory synchronization fallback:', error.message);
                }
            });

            redis = client;
            await client.connect();
            redisReady = true;
            return true;
        } catch (error) {
            redisReady = false;
            console.error('Redis unavailable; using in-memory synchronization fallback:', error.message);
            return false;
        } finally {
            initPromise = null;
        }
    })();

    return initPromise;
}

/**
 * Inject a custom/mock Redis client (primarily for automated tests).
 */
export function setRedisClient(client) {
    redis = client;
    redisReady = Boolean(client);
}

/**
 * Cleanly close the Redis connection if open.
 */
export async function closeRedis() {
    const client = redis;
    redis = null;
    redisReady = false;
    initPromise = null;
    if (client) {
        try {
            if (typeof client.quit === 'function') {
                await client.quit();
            } else if (typeof client.disconnect === 'function') {
                client.disconnect();
            }
        } catch {
            client.disconnect?.();
        }
    }
}

export function isRedisAvailable() {
    return isUsable();
}

/**
 * Atomically acquire leader lease if vacant or already owned by deviceId with <= epoch.
 * Returns null if Redis is unavailable (caller uses in-memory fallback),
 * or boolean indicating whether the lease was acquired.
 */
export async function acquireLeader(userId, deviceId, epoch, ttlSec = config.LEADER_LEASE_TTL_SEC) {
    if (!isUsable()) return null;
    const script = `
        local key = KEYS[1]
        local raw = redis.call('GET', key)
        local candidateDevice = ARGV[1]
        local candidateEpoch = tonumber(ARGV[2])
        local ttl = tonumber(ARGV[3])
        if not raw then
            redis.call('SET', key, cjson.encode({ deviceId = candidateDevice, epoch = candidateEpoch }), 'EX', ttl)
            return 1
        end
        local ok, current = pcall(cjson.decode, raw)
        if not ok or type(current) ~= 'table' then
            redis.call('SET', key, cjson.encode({ deviceId = candidateDevice, epoch = candidateEpoch }), 'EX', ttl)
            return 1
        end
        if current.deviceId == candidateDevice and tonumber(current.epoch or 0) <= candidateEpoch then
            redis.call('SET', key, cjson.encode({ deviceId = candidateDevice, epoch = candidateEpoch }), 'EX', ttl)
            return 1
        end
        return 0
    `;
    try {
        const res = await redis.eval(script, 1, `sync:${userId}:leader`, deviceId, String(epoch), String(ttlSec));
        return Number(res) === 1;
    } catch {
        return null;
    }
}

/**
 * Renew leader lease TTL only if held by matching deviceId and epoch.
 */
export async function renewLeader(userId, deviceId, epoch, ttlSec = config.LEADER_LEASE_TTL_SEC) {
    if (!isUsable()) return null;
    const script = `
        local key = KEYS[1]
        local raw = redis.call('GET', key)
        if not raw then return 0 end
        local ok, current = pcall(cjson.decode, raw)
        if not ok or type(current) ~= 'table' then return 0 end
        if current.deviceId == ARGV[1] and tonumber(current.epoch or 0) == tonumber(ARGV[2]) then
            redis.call('EXPIRE', key, tonumber(ARGV[3]))
            return 1
        end
        return 0
    `;
    try {
        const res = await redis.eval(script, 1, `sync:${userId}:leader`, deviceId, String(epoch), String(ttlSec));
        return Number(res) === 1;
    } catch {
        return null;
    }
}

/**
 * Atomically transfer leader lease if incoming epoch is strictly newer (or same device & >= epoch).
 */
export async function transferLeader(userId, deviceId, epoch = 1, ttlSec = config.LEADER_LEASE_TTL_SEC) {
    if (!isUsable()) return null;
    const script = `
        local key = KEYS[1]
        local raw = redis.call('GET', key)
        local candidateDevice = ARGV[1]
        local candidateEpoch = tonumber(ARGV[2])
        local ttl = tonumber(ARGV[3])
        if raw then
            local ok, current = pcall(cjson.decode, raw)
            if ok and type(current) == 'table' then
                local curEpoch = tonumber(current.epoch or 0)
                if curEpoch > candidateEpoch then
                    return 0
                end
                if curEpoch == candidateEpoch and current.deviceId ~= candidateDevice then
                    return 0
                end
            end
        end
        redis.call('SET', key, cjson.encode({ deviceId = candidateDevice, epoch = candidateEpoch }), 'EX', ttl)
        return 1
    `;
    try {
        const res = await redis.eval(script, 1, `sync:${userId}:leader`, deviceId, String(epoch), String(ttlSec));
        return Number(res) === 1;
    } catch {
        return null;
    }
}

/**
 * Release leader lease only if currently held by deviceId (and <= epoch).
 */
export async function releaseLeader(userId, deviceId, epoch = null) {
    if (!isUsable()) return null;
    const script = `
        local key = KEYS[1]
        local raw = redis.call('GET', key)
        if not raw then return 1 end
        local ok, current = pcall(cjson.decode, raw)
        if not ok or type(current) ~= 'table' then
            redis.call('DEL', key)
            return 1
        end
        if current.deviceId == ARGV[1] then
            if ARGV[2] == '' or tonumber(current.epoch or 0) <= tonumber(ARGV[2]) then
                redis.call('DEL', key)
                return 1
            end
        end
        return 0
    `;
    try {
        const res = await redis.eval(
            script,
            1,
            `sync:${userId}:leader`,
            deviceId,
            epoch === null ? '' : String(epoch)
        );
        return Number(res) === 1;
    } catch {
        return null;
    }
}

export async function getLeader(userId) {
    if (!isUsable()) return null;
    try {
        const raw = await redis.get(`sync:${userId}:leader`);
        if (!raw) return null;
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

/**
 * Save playback state atomically only if newer (higher epoch or same epoch & >= version).
 */
export async function savePlayback(userId, state) {
    if (!isUsable()) return null;
    const script = `
        local key = KEYS[1]
        local nextRaw = ARGV[1]
        local nextEpoch = tonumber(ARGV[2])
        local nextVersion = tonumber(ARGV[3])
        local ttl = tonumber(ARGV[4])
        local curRaw = redis.call('GET', key)
        if curRaw then
            local ok, cur = pcall(cjson.decode, curRaw)
            if ok and type(cur) == 'table' then
                local curEpoch = tonumber(cur.leaderEpoch or 0)
                local curVersion = tonumber(cur.version or 0)
                if curEpoch > nextEpoch then
                    return 0
                end
                if curEpoch == nextEpoch and curVersion > nextVersion then
                    return 0
                end
            end
        end
        redis.call('SET', key, nextRaw, 'EX', ttl)
        return 1
    `;
    try {
        const res = await redis.eval(
            script,
            1,
            `sync:${userId}:playback`,
            JSON.stringify(state),
            String(state.leaderEpoch || 0),
            String(state.version || 0),
            '86400'
        );
        return Number(res) === 1;
    } catch {
        return null;
    }
}

export async function getPlayback(userId) {
    if (!isUsable()) return null;
    try {
        const raw = await redis.get(`sync:${userId}:playback`);
        if (!raw) return null;
        return JSON.parse(raw);
    } catch {
        return null;
    }
}

export async function saveCommandResult(userId, commandId, result, ttlSec = 300) {
    if (!isUsable()) return null;
    try {
        await redis.set(`sync:${userId}:cmd:${commandId}`, JSON.stringify(result), 'EX', ttlSec);
        return true;
    } catch {
        return null;
    }
}

export async function getCommandResult(userId, commandId) {
    if (!isUsable()) return null;
    try {
        const raw = await redis.get(`sync:${userId}:cmd:${commandId}`);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

export async function setDevicePresence(userId, deviceId, data, ttlSec = 90) {
    if (!isUsable()) return null;
    try {
        const key = `sync:${userId}:devices`;
        await redis.hset(key, deviceId, JSON.stringify(data));
        await redis.expire(key, ttlSec);
        return true;
    } catch {
        return null;
    }
}

export async function removeDevicePresence(userId, deviceId) {
    if (!isUsable()) return null;
    try {
        await redis.hdel(`sync:${userId}:devices`, deviceId);
        return true;
    } catch {
        return null;
    }
}

export async function getDevicesPresence(userId) {
    if (!isUsable()) return null;
    try {
        const map = await redis.hgetall(`sync:${userId}:devices`);
        const list = [];
        for (const raw of Object.values(map || {})) {
            try {
                list.push(JSON.parse(raw));
            } catch {
                // ignore malformed entry
            }
        }
        return list;
    } catch {
        return null;
    }
}
