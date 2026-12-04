import { config as dotenvConfig } from 'dotenv';

dotenvConfig();


const _config = {
    MONGO_URI: process.env.MONGO_URI || 'mongodb://localhost:27017/music',
    JWT_SECRET: process.env.JWT_SECRET,
    AWS_REGION: process.env.AWS_REGION,
    AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY,
    S3_BUCKET: process.env.S3_BUCKET || 'spotify-piper-bucker1',
    REDIS_URI: process.env.REDIS_URI,
    FRONTEND_URL: process.env.FRONTEND_URL || (
        process.env.NODE_ENV === 'production'
            ? 'https://sync-player-khaki.vercel.app'
            : 'http://localhost:5173'
    ),
    PORT: Number(process.env.PORT) || 3002,
    LEADER_LEASE_TTL_SEC: Number(process.env.LEADER_LEASE_TTL_SEC) || 20,
    LEADER_GRACE_PERIOD_MS: Number(process.env.LEADER_GRACE_PERIOD_MS) || 10000,
    HEARTBEAT_TIMEOUT_MS: Number(process.env.HEARTBEAT_TIMEOUT_MS) || 45000,
}

export default Object.freeze(_config);