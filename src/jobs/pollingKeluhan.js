const { db } = require('../config/database');
const { postKeluhan, CLOSE_STATUS_KELUHAN } = require('../services/keluhan');
const {
    notifyKeluhanBaru,
    reminderKeluhan,
    notifyKeluhanStatusBerubah
} = require('../bot/notifier');
const { formatDateOnly } = require('../utils/format');

const getKeluhanByNoLaporan = db.prepare(`
    SELECT * FROM keluhan
    WHERE no_laporan = ?
    LIMIT 1
`);

const addKeluhan = db.prepare(`
    INSERT INTO keluhan (no_laporan, status_akhir, created_at, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
`);

const updateKeluhanStatus = db.prepare(`
    UPDATE keluhan
    SET status_akhir = ?, updated_at = CURRENT_TIMESTAMP
    WHERE no_laporan = ?
`);

const keluhanPerluReminder = db.prepare(`
    SELECT *,
      ((CAST(strftime('%s', 'now') AS INTEGER) - CAST(strftime('%s', updated_at) AS INTEGER)) / 60) AS elapsed_minutes
    FROM keluhan
    WHERE status_akhir NOT IN (${CLOSE_STATUS_KELUHAN.map((s) => `'${s}'`).join(', ')})
      AND updated_at <= datetime('now', '-20 minutes')
      AND ((CAST(strftime('%s', 'now') AS INTEGER) - CAST(strftime('%s', updated_at) AS INTEGER)) / 60) >= 20
      AND (((CAST(strftime('%s', 'now') AS INTEGER) - CAST(strftime('%s', updated_at) AS INTEGER)) / 60) - 20) % 10 = 0
`);

async function pollingKeluhan(token, session, jobName, sessionId, userId) {
    console.log(`[${session.username}] Running pollingKeluhan for ${jobName}`);

    const dateNow = new Date();
    const tanggalMulai = formatDateOnly(
        new Date(dateNow.getTime() - 24 * 60 * 60 * 1000)
    );
    const tanggalSelesai = formatDateOnly(dateNow);

    const result = await postKeluhan({
        token,
        idUid: session.idUid,
        userId: session.userId,
        idUlp: session.idUlp,
        tanggalMulai,
        tanggalSelesai
    });

    if (!result.status) {
        return;
    }

    const keluhanBaru = [];
    const keluhanStatusBerubah = [];

    const syncKeluhan = db.transaction((keluhans) => {
        for (const keluhan of keluhans) {
            const existing = getKeluhanByNoLaporan.get(keluhan.no_laporan);

            if (existing) {
                if (existing.status_akhir !== keluhan.status_akhir) {
                    updateKeluhanStatus.run(
                        keluhan.status_akhir,
                        keluhan.no_laporan
                    );
                    keluhanStatusBerubah.push(keluhan);
                }
            } else {
                addKeluhan.run(keluhan.no_laporan, keluhan.status_akhir);
                keluhanBaru.push(keluhan);
            }
        }
    });

    syncKeluhan(result.data);

    const targetUserId = userId;

    for (const keluhan of keluhanBaru) {
        notifyKeluhanBaru(targetUserId, keluhan);
    }

    for (const keluhan of keluhanStatusBerubah) {
        notifyKeluhanStatusBerubah(targetUserId, keluhan);
    }

    const keluhanBelumProses = keluhanPerluReminder.all();

    for (const keluhan of keluhanBelumProses) {
        const data = result.data.find(
            (item) => item.no_laporan === keluhan.no_laporan
        );

        if (data) {
            reminderKeluhan(
                targetUserId,
                data,
                `keluhan-reminder:${sessionId}:${keluhan.no_laporan}:${keluhan.updated_at}:${keluhan.elapsed_minutes}`
            );
        }
    }

    console.log(
        `[${session.username}] pollingKeluhan completed. Baru: ${keluhanBaru.length}, Status berubah: ${keluhanStatusBerubah.length}, Belum proses lebih lanjut: ${keluhanBelumProses.length}`
    );
}

module.exports = pollingKeluhan;
