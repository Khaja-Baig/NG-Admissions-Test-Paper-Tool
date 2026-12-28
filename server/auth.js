// Lets only people with a login change things. The browser sends the login as
//   Authorization: Bearer <token>

const { admin } = require('./firebase');
const logger = require('./logger');

// Optional: only these people. Without it, every login of the Firebase project may.
const ADMIN_EMAILS = (process.env.ADMIN_EMAILS || '').toLowerCase().split(',').map(e => e.trim()).filter(Boolean);

async function needsLogin(req, res, next) {
    const [kind, token] = (req.headers.authorization || '').split(' ');
    if (kind !== 'Bearer' || !token) return res.status(401).json({ error: 'Log in first' });
    try {
        req.user = await admin.auth().verifyIdToken(token);
    } catch (err) {
        logger.warn('A login was refused: %s', err.message);
        return res.status(401).json({ error: 'Your login has ended. Log in again.' });
    }
    if (ADMIN_EMAILS.length && !ADMIN_EMAILS.includes((req.user.email || '').toLowerCase())) {
        return res.status(403).json({ error: 'This login is not an admin of this tool' });
    }
    return next();
}

module.exports = { needsLogin };
