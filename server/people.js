// Who may use the tool. Only people on this list, each with a role:
//   user   makes papers and new question types
//   admin  also changes schools and blueprints, deletes question types, and adds people
//
// Anyone can make a login in a Firebase project, with any email address. So the list goes by
// the id of the login, not by the address, and an old login with an address that nobody has
// confirmed gets a new, unknown password when it is put on the list. The person then chooses
// a password with a link that goes to that address.
//
// In Firestore:   people/<uid>   { email, role, since }
// ADMIN_EMAILS are admins from the first start, and cannot be removed in the tool.

const { randomUUID } = require('crypto');
const { db, admin, open } = require('./firebase');
const logger = require('./logger');
const { refuse } = require('../engine/api');

const ROLES = ['user', 'admin'];
const FIRST_ADMINS = (process.env.ADMIN_EMAILS || '').toLowerCase().split(',').map(e => e.trim()).filter(Boolean);

let people = null; // Map: uid → { email, role, since }. null while the list cannot be read

const docOf = uid => db.collection('people').doc(uid);
const findEmail = email => [...people].find(([, p]) => p.email === email);

async function put(uid, person) {
    await docOf(uid).set(person);
    people.set(uid, person);
}

/** The login of this address. "since": logins from before that second do not count. */
async function loginOf(email) {
    const password = randomUUID();
    let user;
    try {
        user = await admin.auth().getUserByEmail(email);
    } catch (err) {
        if (err.code !== 'auth/user-not-found') throw err;
        return { uid: (await admin.auth().createUser({ email, password })).uid, since: 0 };
    }
    if (user.emailVerified) return { uid: user.uid, since: 0 };
    await admin.auth().updateUser(user.uid, { password });
    return { uid: user.uid, since: Math.floor(Date.now() / 1000) };
}

async function load() {
    if (open) { people = new Map(); return; }
    try {
        const found = new Map();
        (await db.collection('people').get()).forEach(doc => found.set(doc.id, doc.data()));
        people = found;
        for (const email of FIRST_ADMINS) {
            const known = findEmail(email);
            if (known && known[1].role === 'admin') continue;
            if (known) await put(known[0], { ...known[1], role: 'admin' }); else await add(email, 'admin');
        }
        logger.info('%d people may use the tool', people.size);
        if (![...people.values()].some(p => p.role === 'admin')) logger.warn('There is no admin yet: set ADMIN_EMAILS');
    } catch (err) {
        logger.error('Could not read the list of people, trying again in a minute: %s', err.message);
        setTimeout(load, 60 * 1000).unref();
    }
}

async function add(email, role) {
    const { uid, since } = await loginOf(email);
    await put(uid, { email, role, since });
    logger.info('Added a person as %s', role);
    return uid;
}

/** The person of a checked login, or null. */
function personOf({ uid, auth_time: loggedInAt }) {
    const person = people.get(uid);
    return person && loggedInAt >= person.since ? { uid, email: person.email, role: person.role } : null;
}

// ---- For the screen of an admin ----

const list = () => [...people].map(([uid, { email, role }]) => ({ uid, email, role, fixed: FIRST_ADMINS.includes(email) }))
    .sort((a, b) => a.role.localeCompare(b.role) || a.email.localeCompare(b.email));

const checkRole = role => { if (!ROLES.includes(role)) refuse('Choose User or Admin.'); };

async function invite({ email, role = 'user' }) {
    const address = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (address.length > 200 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>".]+$/.test(address)) refuse('Write one email address, such as name@example.org.');
    checkRole(role);
    if (findEmail(address)) refuse(`${address} is on the list already.`, 409);
    await add(address, role);
    return address;
}

/** Nobody changes themselves, so there is always an admin left. */
function toChange(uid, by) {
    const person = people.get(uid) || refuse('This person is not on the list any more.', 404);
    if (uid === by.uid) refuse('You cannot change your own role or remove yourself. Ask another admin.', 409);
    if (FIRST_ADMINS.includes(person.email)) refuse('This admin is set on the server and cannot be changed here.', 409);
    return person;
}

async function setRole(uid, role, by) {
    checkRole(role);
    await put(uid, { ...toChange(uid, by), role });
}

async function remove(uid, by) {
    toChange(uid, by);
    await docOf(uid).delete();
    people.delete(uid);
}

/** A link to choose a password, for a person who does not get the email. */
function passwordLink(uid) {
    const { email } = people.get(uid) || refuse('This person is not on the list any more.', 404);
    return admin.auth().generatePasswordResetLink(email);
}

module.exports = { load, isLoaded: () => people !== null, personOf, list, invite, setRole, remove, passwordLink };
