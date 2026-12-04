import app from './src/app.js';
import connectDB from './src/db/db.js';
import { createServer } from 'node:http';
import initSocketServer from './src/sockets/socket.server.js';
import { initRedis } from './src/services/redis.service.js';
import config from './src/config/config.js';

connectDB();
initRedis();

const httpServer = createServer(app);
initSocketServer(httpServer, app);

httpServer.listen(config.PORT, () => {
    console.log(`Server is running on http://localhost:${config.PORT}`);
});
