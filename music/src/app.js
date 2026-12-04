import express from 'express';
import musicRoutes from "./routes/music.routes.js";
import cookieParser from 'cookie-parser';
import cors from 'cors';
import syncRoutes from './routes/sync.routes.js';
import config from './config/config.js';


const app = express();

app.use(cors({
    origin: config.FRONTEND_URL,
    credentials: true,
}));
app.use(express.json());
app.use(cookieParser());
app.use('/api/music/sync', syncRoutes);
app.use('/api/music', musicRoutes);

app.use((err, req, res, next) => {
    if (err?.message === 'Invalid file type' || err?.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ message: err.message });
    }
    return next(err);
});

export default app;