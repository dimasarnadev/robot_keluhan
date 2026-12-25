const { db } = require('../config/database');

const MAX_QUEUE_SIZE = 1000;

const getPendingCount = db.prepare(`
    SELECT COUNT(*) AS count
    FROM message_queue
    WHERE status IN ('pending', 'processing')
`);

const insertQueueItem = db.prepare(`
    INSERT OR IGNORE INTO message_queue
        (user_id, chat_id, text, label, unique_key, status, priority)
    VALUES
        (?, ?, ?, ?, ?, 'pending', ?)
`);

const getGroupsByUserId = db.prepare(`
    SELECT chat_id
    FROM whatsapp_groups
    WHERE enabled = 1
      AND user_id = ?
      AND notification_type IN ('all', ?)
    ORDER BY id
`);

const getTargetByChatId = db.prepare(`
    SELECT user_id
    FROM whatsapp_groups
    WHERE enabled = 1
      AND chat_id = ?
    LIMIT 1
`);

function enqueueMessage(
    userId,
    text,
    label,
    uniqueKey,
    notificationType = 'all',
    priority = 0,
    chatId = null
) {
    if (!text) {
        return 0;
    }

    let targetUserId = userId;
    let groups;

    if (chatId) {
        const target = getTargetByChatId.get(chatId);

        if (!target) {
            return 0;
        }

        targetUserId = target.user_id;
        groups = [{ chat_id: chatId }];
    } else {
        if (!targetUserId) {
            return 0;
        }

        groups = getGroupsByUserId.all(targetUserId, notificationType);
    }

    let queued = 0;

    const transaction = db.transaction(() => {
        for (const group of groups) {
            const pendingCount = getPendingCount.get().count;

            if (pendingCount >= MAX_QUEUE_SIZE) {
                break;
            }

            const result = insertQueueItem.run(
                targetUserId,
                group.chat_id,
                text,
                label,
                uniqueKey ? `${uniqueKey}:${group.chat_id}` : null,
                priority
            );

            if (result.changes) {
                queued += 1;
            }
        }
    });

    transaction();

    if (queued > 0) {
        console.log(`📥 ${queued} pesan ${label} masuk queue`);
    }

    return queued;
}

module.exports = {
    MAX_QUEUE_SIZE,
    enqueueMessage
};
