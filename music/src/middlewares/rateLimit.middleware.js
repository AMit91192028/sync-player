/**
 * In-memory sliding-window rate limiter middleware for music & sync routes.
 * @param {{ windowMs?: number, max?: number, message?: string }} options
 */
export function createRateLimiter({
    windowMs = 60_000,
    max = 120,
    message = 'Too many requests, please try again later.'
} = {}) {
    const hits = new Map();

    const cleanupTimer = setInterval(() => {
        const now = Date.now();
        for (const [key, entry] of hits.entries()) {
            if (entry.resetAt <= now) {
                hits.delete(key);
            }
        }
    }, Math.max(windowMs, 30_000));
    cleanupTimer.unref?.();

    return function rateLimiter(req, res, next) {
        const actor = req.user?.id || req.ip || 'unknown';
        const key = `${actor}:${req.baseUrl}${req.path}`;
        const now = Date.now();
        let entry = hits.get(key);

        if (!entry || entry.resetAt <= now) {
            entry = { count: 0, resetAt: now + windowMs };
            hits.set(key, entry);
        }

        entry.count += 1;
        res.setHeader('X-RateLimit-Limit', String(max));
        res.setHeader('X-RateLimit-Remaining', String(Math.max(0, max - entry.count)));

        if (entry.count > max) {
            return res.status(429).json({ message });
        }

        next();
    };
}
