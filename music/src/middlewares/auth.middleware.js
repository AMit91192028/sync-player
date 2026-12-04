import jwt from 'jsonwebtoken';
import config from '../config/config.js';


function verifyRequestToken(req) {
    const token = req.cookies?.token;
    if (!token || !config.JWT_SECRET) {
        return null;
    }
    return jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] });
}

export async function authArtistMiddleware(req, res, next) {
    try {
        const decoded = verifyRequestToken(req);
        if (!decoded) {
            return res.status(401).json({ message: 'Unauthorized' });
        }
        if (decoded.role !== 'artist') {
            return res.status(403).json({ message: 'Forbidden' });
        }
        req.user = decoded;
        next();
    } catch {
        return res.status(401).json({ message: 'Unauthorized' });
    }
}

export async function authUserMiddleware(req, res, next) {
    try {
        const decoded = verifyRequestToken(req);
        if (!decoded) {
            return res.status(401).json({ message: 'Unauthorized' });
        }
        req.user = decoded;
        next();
    } catch {
        return res.status(401).json({ message: 'Unauthorized' });
    }
}
