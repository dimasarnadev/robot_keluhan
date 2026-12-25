const { db } = require('../config/database');
const { parseSession } = require('../config/session');
const pollingKeluhan = require('./pollingKeluhan');
const pollingGangguan = require('./pollingGangguan');
const { startQueueSender, stopQueueSender } = require('./messageSender');

const INTERVAL_MAP = {
    fast: 1 * 60 * 1000, // 1 menit
    short: 5 * 60 * 1000, // 5 menit
    medium: 15 * 60 * 1000, // 15 menit
    long: 30 * 60 * 1000 // 30 menit
};

const getAllJobs = db.prepare(`
    SELECT s.session_id, s.user_id, s.auth_token, s.session_data,
           j.id, j.job_name, j.worker_name, j.worker_type, j.enabled
    FROM jobs_poller AS j
    INNER JOIN user_sessions AS s
      ON j.session_id = s.session_id
`);

const workers = {
    pollingKeluhan,
    pollingGangguan
};

const activeJobs = new Map();

function startJob(jobKey, job) {
    const {
        session_id,
        user_id,
        auth_token,
        session_data,
        job_name,
        worker_name,
        worker_type
    } = job;

    const token = auth_token;
    const session = parseSession(JSON.parse(session_data));
    const intervalMs = INTERVAL_MAP[worker_type];
    const workerFunction = workers[worker_name];

    if (!workerFunction) {
        console.error(`Worker ${worker_name} tidak ditemukan!`);
        return;
    }

    if (!intervalMs) {
        console.error(
            `Interval ${worker_type} tidak ditemukan untuk job ${jobKey}!`
        );
        return;
    }

    const intervalId = setInterval(async () => {
        try {
            await workerFunction(token, session, job_name, session_id, user_id);
        } catch (error) {
            console.error(`Error executing job ${jobKey}:`, error);
        }
    }, intervalMs);

    activeJobs.set(jobKey, intervalId);
    console.log(
        `Job STARTED: ${jobKey} [${worker_type}] session=${session_id}`
    );
}

function stopJob(jobKey) {
    if (activeJobs.has(jobKey)) {
        clearInterval(activeJobs.get(jobKey));
        activeJobs.delete(jobKey);
        console.log(`Job STOPPED: ${jobKey}`);
    }
}

async function syncJobsFromDB() {
    const allJobsInDb = getAllJobs.all();

    const currentDbJobKeys = new Set();

    allJobsInDb.forEach((job) => {
        const jobKey = `${job.id}_${job.job_name}`;
        currentDbJobKeys.add(jobKey);

        const isCurrentlyRunning = activeJobs.has(jobKey);

        if (job.enabled && !isCurrentlyRunning) {
            startJob(jobKey, job);
        } else if (!job.enabled && isCurrentlyRunning) {
            stopJob(jobKey);
        }
    });

    for (const [activeKey] of activeJobs.entries()) {
        if (!currentDbJobKeys.has(activeKey)) {
            stopJob(activeKey);
        }
    }
}

function startScheduler() {
    console.log('Scheduler started...');
    syncJobsFromDB();
    startQueueSender();
    setInterval(syncJobsFromDB, 60 * 1000);
}

function stopScheduler() {
    console.log('Stopping all jobs...');
    for (const [jobKey] of activeJobs.entries()) {
        stopJob(jobKey);
    }
    stopQueueSender();
    console.log('Scheduler stopped.');
}

module.exports = {
    startScheduler,
    stopScheduler
};
