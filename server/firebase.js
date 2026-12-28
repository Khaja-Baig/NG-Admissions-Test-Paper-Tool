// Connects to Firebase: the database, and the logins for Setup. The key comes from
//   FIREBASE_SERVICE_ACCOUNT_JSON   the whole JSON text (Render), or
//   FIREBASE_SERVICE_ACCOUNT_PATH   the path of the JSON file (your own computer)

const path = require('path');
const admin = require('firebase-admin');
const logger = require('./logger');

function connect() {
    const { FIREBASE_PROJECT_ID, FIREBASE_SERVICE_ACCOUNT_JSON, FIREBASE_SERVICE_ACCOUNT_PATH } = process.env;
    if (!FIREBASE_PROJECT_ID || !(FIREBASE_SERVICE_ACCOUNT_JSON || FIREBASE_SERVICE_ACCOUNT_PATH)) {
        logger.warn('No database: FIREBASE_PROJECT_ID or the service account is not set');
        return null;
    }
    try {
        const account = FIREBASE_SERVICE_ACCOUNT_JSON
            ? JSON.parse(FIREBASE_SERVICE_ACCOUNT_JSON) : require(path.resolve(FIREBASE_SERVICE_ACCOUNT_PATH));
        admin.initializeApp({ credential: admin.credential.cert(account), projectId: FIREBASE_PROJECT_ID });
        return admin.firestore();
    } catch (err) {
        logger.error('Could not connect to Firebase: %s', err.message);
        return null;
    }
}

// "open": no Firebase was asked for, so nobody has to log in. With a mistake in the key, the tool stays closed.
module.exports = { db: connect(), admin, open: !process.env.FIREBASE_PROJECT_ID };
