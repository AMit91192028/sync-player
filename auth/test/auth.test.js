import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { registerUserValidationRules, loginUserValidationRules } from '../src/middlewares/validation.middleware.js';
import { createRateLimiter } from '../src/middlewares/rateLimit.middleware.js';
import { logout } from '../src/controllers/auth.controller.js';
import config from '../src/config/config.js';

async function runExpressMiddlewares(middlewares, req) {
    const res = {
        statusCode: 200,
        body: null,
        headers: {},
        cookiesCleared: [],
        setHeader(k, v) { this.headers[k] = v; },
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
        clearCookie(name, opts) { this.cookiesCleared.push({ name, opts }); return this; }
    };
    let nextCalled = false;
    for (const mw of middlewares) {
        nextCalled = false;
        await mw(req, res, () => { nextCalled = true; });
        if (!nextCalled) break;
    }
    return { res, nextCalled };
}

test('registration validation rejects invalid role and accepts artist/user', async () => {
    const badReq = {
        body: {
            email: 'bad@example.com',
            password: 'password123',
            fullname: { firstName: 'Jane', lastName: 'Doe' },
            role: 'admin'
        }
    };
    const badResult = await runExpressMiddlewares(registerUserValidationRules, badReq);
    assert.equal(badResult.nextCalled, false);
    assert.equal(badResult.res.statusCode, 400);

    const goodReq = {
        body: {
            email: 'good@example.com',
            password: 'password123',
            fullname: { firstName: 'Jane', lastName: 'Doe' },
            role: 'artist'
        }
    };
    const goodResult = await runExpressMiddlewares(registerUserValidationRules, goodReq);
    assert.equal(goodResult.nextCalled, true);
});

test('login validation rejects missing password', async () => {
    const req = { body: { email: 'test@example.com', password: '' } };
    const result = await runExpressMiddlewares(loginUserValidationRules, req);
    assert.equal(result.nextCalled, false);
    assert.equal(result.res.statusCode, 400);
});

test('rate limiter enforces max requests per window', async () => {
    const limiter = createRateLimiter({ windowMs: 10_000, max: 2 });
    const req = { ip: '127.0.0.1', path: '/login' };

    const r1 = await runExpressMiddlewares([limiter], req);
    const r2 = await runExpressMiddlewares([limiter], req);
    const r3 = await runExpressMiddlewares([limiter], req);

    assert.equal(r1.nextCalled, true);
    assert.equal(r2.nextCalled, true);
    assert.equal(r3.nextCalled, false);
    assert.equal(r3.res.statusCode, 429);
});

test('logout clears token cookie with httpOnly flag', async () => {
    const result = await runExpressMiddlewares([logout], {});
    assert.equal(result.res.statusCode, 200);
    assert.equal(result.res.cookiesCleared[0].name, 'token');
    assert.equal(result.res.cookiesCleared[0].opts.httpOnly, true);
});

test('JWT_SECRET signs and verifies HS256 token cleanly', () => {
    const secret = config.JWT_SECRET || 'unit-test-secret';
    const token = jwt.sign({ id: 'u1', role: 'user' }, secret, { expiresIn: '2d', algorithm: 'HS256' });
    const decoded = jwt.verify(token, secret, { algorithms: ['HS256'] });
    assert.equal(decoded.id, 'u1');
    assert.equal(decoded.role, 'user');
});
