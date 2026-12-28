// Stands in for Firebase so the admin tests run without a real project:
//   node -r ./tests/fakeFirebase.js server/index.js
// Data lives in memory. The token of a login is its id: "test" is an admin and the owner of the
// paid AI key (fakeAI.js), "teacher" is a user, any other is a stranger, and "bad" is refused.

const path = require('path');
const schools = require('../data/schools.json');

const copy = v => JSON.parse(JSON.stringify(v));
const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const mergeMaps = (old, change) => Object.entries(change).reduce((all, [k, v]) => ({ ...all, [k]: isMap(v) && isMap(all[k]) ? mergeMaps(all[k], v) : v }), old || {});
const data = {
    // As the first version of the tool saved it
    displayConfig: new Map([['main', { conceptDisplayTitles: { percentages: 'Percentages' }, schoolFullNames: { SOP: 'School Of Programming' } }]]),
    schools: new Map(), questionTypes: new Map(),
    people: new Map(process.env.EMPTY_DATABASE ? [] : [['test', { email: 'owner@example.org', role: 'admin', since: 0 }], ['teacher', { email: 'teacher@example.org', role: 'user', since: 0 }]])
};
for (const [id, { label, blueprint }] of Object.entries(process.env.EMPTY_DATABASE ? {} : schools)) {
    // Keys in alphabetical order, as Firestore returns them
    const concepts = Object.fromEntries(Object.keys(blueprint).sort().map(k => [k, { displayLabel: k, slots: blueprint[k] }]));
    data.schools.set(id, { label, concepts });
}

const db = {
    batch: () => {
        const writes = [];
        return { set: (doc, value) => { writes.push([doc, value]); }, commit: async () => { for (const [doc, value] of writes) await doc.set(value); } };
    },
    collection: name => ({
        get: async () => ({
            empty: data[name].size === 0,
            forEach: fn => data[name].forEach((d, id) => fn({ id, data: () => copy(d) }))
        }),
        doc: id => ({
            get: async () => ({ exists: data[name].has(id), data: () => copy(data[name].get(id)) }),
            set: async (doc, { merge } = {}) => {
                if (JSON.stringify(doc, (k, v) => (v === undefined ? '__undefined__' : v)).includes('__undefined__')) {
                    throw new Error('Firestore does not accept undefined');
                }
                data[name].set(id, copy(merge ? mergeMaps(data[name].get(id), doc) : doc));
            },
            delete: async () => { data[name].delete(id); }
        })
    })
};

// The logins of the project: uid → { email, password, emailVerified, loggedInAt }
const logins = new Map([['test', { email: 'owner@example.org' }], ['teacher', { email: 'teacher@example.org' }]]);
const admin = {
    logins,
    auth: () => ({
        verifyIdToken: async token => {
            if (token === 'bad') throw new Error('bad token');
            const { email = `${token}@example.org`, loggedInAt = 1 } = logins.get(token) || {};
            return { uid: token, email, auth_time: loggedInAt };
        },
        getUserByEmail: async email => {
            const found = [...logins].find(([, l]) => l.email === email);
            if (!found) throw Object.assign(new Error('no such user'), { code: 'auth/user-not-found' });
            return { uid: found[0], emailVerified: false, ...found[1] };
        },
        createUser: async ({ email, password }) => {
            const uid = `uid-${logins.size}`;
            logins.set(uid, { email, password });
            return { uid };
        },
        updateUser: async (uid, change) => { Object.assign(logins.get(uid), change); },
        generatePasswordResetLink: async email => `https://example.org/choose?for=${email}`
    })
};

const file = path.join(__dirname, '..', 'server', 'firebase.js');
require.cache[file] = { id: file, filename: file, loaded: true, exports: { db, admin, open: false } };
