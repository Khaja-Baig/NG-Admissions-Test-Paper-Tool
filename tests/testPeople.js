// The list of people from the first start, and strangers who try to get on it.

process.env.EMPTY_DATABASE = 'yes';
process.env.LOG_LEVEL = 'silent';
process.env.ADMIN_EMAILS = ' First@example.org , old@example.org';
require('./fakeFirebase');
const { db, admin } = require('../server/firebase');
const people = require('../server/people');
const { run } = require('./http');

const { logins } = admin;
const login = (uid, loggedInAt) => people.personOf({ uid, auth_time: loggedInAt });
const uidOf = email => [...logins].find(([, l]) => l.email === email)[0];
const now = () => Math.floor(Date.now() / 1000);

run('People', async t => {
    t('closed before the list is read', !people.isLoaded());

    // Somebody made a login with the address of an admin before the first start
    logins.set('squatter', { email: 'old@example.org', password: 'known' });
    await people.load();
    t('ADMIN_EMAILS are admins', people.list().map(p => `${p.email} ${p.role} ${p.fixed}`).join() === 'first@example.org admin true,old@example.org admin true');
    t('with a login', login(uidOf('first@example.org'), now()).role === 'admin');
    t('an earlier login with that address does not count', login('squatter', now() - 60) === null);
    t('and its password is not known any more', logins.get('squatter').password.length > 30);
    t('a new login, with the password from the email, does', login('squatter', now() + 1).role === 'admin');

    const passwords = JSON.stringify([...logins]);
    await people.load();
    t('the next start changes nothing', people.list().length === 2 && JSON.stringify([...logins]) === passwords);

    logins.set('teacher', { email: 'known@example.org', password: 'mine', emailVerified: true });
    await people.invite({ email: 'known@example.org' });
    t('a confirmed address keeps its password', logins.get('teacher').password === 'mine' && login('teacher', 1).role === 'user');

    const by = { uid: 'teacher' };
    const refused = async action => action().then(() => false, err => err.status === 409);
    t('an admin of ADMIN_EMAILS stays', await refused(() => people.remove('squatter', by)) && await refused(() => people.setRole('squatter', 'user', by)));

    db.collection('people').doc('squatter').set({ email: 'old@example.org', role: 'user', since: 0 });
    await people.load();
    t('and is an admin again after a change in the database', login('squatter', 1).role === 'admin');

    // The database cannot be read at the start
    db.collection = () => { throw new Error('away'); };
    await people.load();
    t('a list that was read stays when the database is away', people.isLoaded() && people.list().length === 3);
});
