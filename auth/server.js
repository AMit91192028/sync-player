import app from './src/app.js';
import connectDB from './src/db/db.js';
import { connect } from "./src/broker/rabbit.js";
import config from './src/config/config.js';


connectDB();
connect();


app.listen(config.PORT, () => {
    console.log(`Auth server is running on port ${config.PORT}`);
})


