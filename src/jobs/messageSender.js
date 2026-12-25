const { db } = require('../config/database');
const { sendText } = require('../bot/whatsapp');

const claimNextQueueItem = db.prepare(`
    UPDATE message_queue
    SET status = 'processing', attempts = attempts + 1
    WHERE id = (
        SELECT id
        FROM message_queue
        WHERE status = 'pending'
        ORDER BY priority DESC, created_at ASC, id ASC
        LIMIT 1
    )
    RETURNING id, chat_id, text, label, attempts
`);

const markQueueSent = db.prepare(`
    UPDATE message_queue
    SET status = 'sent', processed_at = datetime('now'), error = NULL
    WHERE id = ?
`);

const markQueueFailed = db.prepare(`
    UPDATE message_queue
    SET status = CASE WHEN attempts >= 5 THEN 'failed' ELSE 'pending' END,
        processed_at = CASE WHEN attempts >= 5 THEN datetime('now') ELSE NULL END,
        error = ?
    WHERE id = ?
`);

const resetProcessingQueue = db.prepare(`
    UPDATE message_queue
    SET status = 'pending'
    WHERE status = 'processing'
`);

let senderInterval = null;
let senderRunning = false;

async function processNextQueueItem() {
    if (senderRunning) {
        return;
    }

    senderRunning = true;

    try {
        const item = claimNextQueueItem.get();

        if (!item) {
            return;
        }

        const sessionName = process.env.WAHA_SESSION;

        if (!sessionName) {
            throw new Error('WAHA_SESSION belum dikonfigurasi.');
        }

        try {
            await sendText(item.chat_id, item.text, sessionName);
            markQueueSent.run(item.id);
            console.log(`✅ Queue terkirim: #${item.id} ${item.label}`);
        } catch (error) {
            markQueueFailed.run(error.message, item.id);
            console.error(
                `❌ Queue gagal: #${item.id} ${item.label} (${error.message})`
            );
        }
    } catch (error) {
        console.error(`❌ Queue sender error: ${error.message}`);
    } finally {
        senderRunning = false;
    }
}

function startQueueSender() {
    resetProcessingQueue.run();

    if (senderInterval) {
        return;
    }

    const intervalMs = Number(process.env.QUEUE_SEND_INTERVAL_MS) || 1000;
    senderInterval = setInterval(processNextQueueItem, intervalMs);

    console.log(
        `Queue sender started (1 pesan per interval, ${intervalMs} ms)`
    );
}

function stopQueueSender() {
    if (!senderInterval) {
        return;
    }

    clearInterval(senderInterval);
    senderInterval = null;
    resetProcessingQueue.run();
    console.log('Queue sender stopped.');
}

module.exports = {
    startQueueSender,
    stopQueueSender,
    processNextQueueItem
};
