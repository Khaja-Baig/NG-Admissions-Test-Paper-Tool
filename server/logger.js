// Log lines with the time and level. The host (Render) keeps what is written to the console.
//   logger.info('School saved: %s', id)

const LEVELS = ['error', 'warn', 'info'];
const shown = Math.max(0, LEVELS.indexOf(process.env.LOG_LEVEL || 'info'));

module.exports = Object.fromEntries(LEVELS.map((level, i) => [level, (message, ...values) => {
    if (i <= shown) console[level](`${new Date().toISOString()} ${level}: ${message}`, ...values);
}]));
