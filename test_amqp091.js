const amqp = require('amqplib/callback_api'); // use callback api to get full error

// Jangan hardcode kredensial. Contoh pakai:
//   AMQP_URL='amqp://user:pass@host:5672/vhost' node test_amqp091.js
const url = process.env.AMQP_URL || process.env.RABBITMQ_URL;

if (!url) {
    console.error('Set AMQP_URL terlebih dahulu (mis. amqp://user:pass@host:5672/vhost).');
    process.exit(1);
}

console.log('Testing AMQP 0-9-1 connection...');
amqp.connect(url, (err, conn) => {
    if (err) {
        console.error('Connection failed:', err.message);
    } else {
        console.log('SUCCESS! AMQP 0-9-1 connected!');
        conn.close();
    }
});
