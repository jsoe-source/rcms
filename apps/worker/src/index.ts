import { APP_TIME_ZONE } from '@rcms/core';

// Placeholder process. Reminder, escalation and AI jobs (pg-boss) arrive in S0.2 and S3.
console.log(`[worker] started (deadline time zone: ${APP_TIME_ZONE}); no jobs registered yet`);

const keepAlive = setInterval(() => {}, 60_000);

function shutdown(signal: string) {
  console.log(`[worker] ${signal} received, shutting down`);
  clearInterval(keepAlive);
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
