// Lets only people on the list in (people.js). The browser sends the login as
//   Authorization: Bearer <token>

const { admin, open } = require('./firebase');
const people = require('./people');
const logger = require('./logger');
const { refuse } = require('../engine/api');

async function needsLogin(req, res, next) {
    // On a computer without Firebase there are no logins: papers work, and nothing can be saved
    if (open) { req.user = { uid: '', email: '', role: 'user' }; return next(); }
    if (!people.isLoaded()) refuse('The tool is starting. Try again in a minute.', 503);

    const [kind, token] = (req.headers.authorization || '').split(' ');
    if (kind !== 'Bearer' || !token) refuse('Log in first.', 401);
    let login;
    try {
        login = await admin.auth().verifyIdToken(token);
    } catch (err) {
        logger.warn('A login was refused: %s', err.message);
        refuse('Your login has ended. Log in again.', 401);
    }
    req.user = people.personOf(login) || refuse('This email is not on the list of this tool. Ask your admin to add you.', 403, 'stranger');
    return next();
}

function needsAdmin(req, res, next) {
    if (req.user.role !== 'admin') refuse('Only an admin can do this.', 403);
    next();
}

module.exports = { needsLogin, needsAdmin };
