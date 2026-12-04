import amqp from 'amqplib';
import config from "../config/config.js";



let channel, connection;

export async function connect() {
    if (!config.RABBITMQ_URI) {
        console.warn("RABBITMQ_URI not configured; skipping RabbitMQ connection");
        return;
    }
    try {
        connection = await amqp.connect(config.RABBITMQ_URI);
        connection.on('error', (err) => {
            console.error("RabbitMQ connection error:", err.message);
            channel = null;
        });
        connection.on('close', () => {
            console.warn("RabbitMQ connection closed");
            channel = null;
        });
        channel = await connection.createChannel();
        console.log("Connected to RabbitMQ");
    } catch (err) {
        console.error("Failed to connect to RabbitMQ:", err.message);
        channel = null;
    }
}


export async function publishToQueue(queueName, data) {
    if (!channel) {
        console.warn(`RabbitMQ channel unavailable; skipping publish to ${queueName}`);
        return false;
    }
    await channel.assertQueue(queueName, { durable: true });
    channel.sendToQueue(queueName, Buffer.from(JSON.stringify(data)), { persistent: true });
    console.log("Message sent to queue", queueName);
    return true;
}