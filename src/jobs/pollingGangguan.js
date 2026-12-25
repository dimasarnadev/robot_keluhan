const { db } = require('../config/database');
const { postGangguan } = require('../services/gangguan');
const {
    notifyGangguanBaru,
    notifyGangguanStatusBerubah
} = require('../bot/notifier');
const { formatDateOnly } = require('../utils/format');

const getGangguanByNoLaporan = db.prepare(`
    SELECT * FROM gangguan
    WHERE no_laporan = ?
    LIMIT 1
`);

const addGangguan = db.prepare(`
    INSERT INTO gangguan (no_laporan, status_akhir, created_at, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
`);

const updateGangguanStatus = db.prepare(`
    UPDATE gangguan
    SET status_akhir = ?, updated_at = CURRENT_TIMESTAMP
    WHERE no_laporan = ?
`);

async function pollingGangguan(token, session, jobName, sessionId, userId) {
    console.log(`[${session.username}] Running pollingGangguan for ${jobName}`);

    const dateNow = new Date();
    const tanggalMulai = formatDateOnly(
        new Date(dateNow.getTime() - 24 * 60 * 60 * 1000)
    );
    const tanggalSelesai = formatDateOnly(dateNow);

    const result = await postGangguan({
        token,
        idUid: session.idUid,
        userId: session.userId,
        idPosko: session.idPosko,
        tanggalMulai,
        tanggalSelesai
    });

    if (!result.status) {
        return;
    }

    const gangguanBaru = [];
    const gangguanStatusBerubah = [];

    const syncGangguan = db.transaction((gangguans) => {
        for (const gangguan of gangguans) {
            const existing = getGangguanByNoLaporan.get(gangguan.no_laporan);

            if (existing) {
                if (existing.status_akhir !== gangguan.status_akhir) {
                    updateGangguanStatus.run(
                        gangguan.status_akhir,
                        gangguan.no_laporan
                    );
                    gangguanStatusBerubah.push(gangguan);
                }
            } else {
                addGangguan.run(gangguan.no_laporan, gangguan.status_akhir);
                gangguanBaru.push(gangguan);
            }
        }
    });

    syncGangguan(result.data);

    const targetUserId = userId;

    for (const gangguan of gangguanBaru) {
        notifyGangguanBaru(targetUserId, gangguan);
    }

    for (const gangguan of gangguanStatusBerubah) {
        notifyGangguanStatusBerubah(targetUserId, gangguan);
    }

    console.log(
        `[${session.username}] pollingGangguan completed. Baru: ${gangguanBaru.length}, Status berubah: ${gangguanStatusBerubah.length}`
    );
}

module.exports = pollingGangguan;
