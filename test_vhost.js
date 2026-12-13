const amqp = require('amqplib');

// Jangan hardcode kredensial. Isi via environment, mis.:
//   RABBITMQ_HOST=... RABBITMQ_USERNAME=... RABBITMQ_PASSWORD=... node test_vhost.js
const HOST = process.env.AMQP_HOST || process.env.RABBITMQ_HOST || '127.0.0.1';
const PORT = parseInt(process.env.AMQP_PORT || process.env.RABBITMQ_PORT || '5672', 10);
const USERNAME = process.env.AMQP_USERNAME || process.env.RABBITMQ_USERNAME;
const PASSWORD = process.env.AMQP_PASSWORD || process.env.RABBITMQ_PASSWORD;

if (!USERNAME || !PASSWORD) {
    console.error('Set RABBITMQ_USERNAME dan RABBITMQ_PASSWORD (atau AMQP_USERNAME/AMQP_PASSWORD) terlebih dahulu.');
    process.exit(1);
}

async function testVhost(vhostVal) {
    const opts = {
        protocol: 'amqp',
        hostname: HOST,
        port: PORT,
        username: USERNAME,
        password: PASSWORD
    };
    if (vhostVal !== undefined) {
        opts.vhost = vhostVal;
    }

    console.log(`Testing with vhost: ${vhostVal === undefined ? 'OMITTED' : "'" + vhostVal + "'"}`);
    try {
        const conn = await amqp.connect(opts);
        console.log(`✅ SUCCESS with vhost: ${vhostVal}`);
        await conn.close();
        return true;
    } catch (e) {
        console.log(`❌ FAILED with vhost: ${vhostVal} - ${e.message}`);
        return false;
    }
}

async function run() {
    await testVhost('/');
    await testVhost('');
    await testVhost('default');
    await testVhost(undefined);

    // Test connection string
    try {
        const connStr = `amqp://${encodeURIComponent(USERNAME)}:${encodeURIComponent(PASSWORD)}@${HOST}:${PORT}`;
        const conn = await amqp.connect(connStr);
        console.log(`✅ SUCCESS with connection string (no vhost)`);
        await conn.close();
    } catch (e) {
        console.log(`❌ FAILED with connection string - ${e.message}`);
    }
}

run();
