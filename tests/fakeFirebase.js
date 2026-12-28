// Stands in for Firebase so the admin tests run without a real project:
//   node -r ./tests/fakeFirebase.js server/index.js
// Data lives in memory, and any login token except "bad" is accepted.
// The login "test" is the owner of the paid AI key; see fakeAI.js.

const path = require('path');
const schools = require('../data/schools.json');

const copy = v => JSON.parse(JSON.stringify(v));
const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const mergeMaps = (old, change) => Object.entries(change).reduce((all, [k, v]) => ({ ...all, [k]: isMap(v) && isMap(all[k]) ? mergeMaps(all[k], v) : v }), old || {});
const data = {
    // As the first version of the tool saved it
    displayConfig: new Map([['main', { conceptDisplayTitles: { percentages: 'Percentages' }, schoolFullNames: { SOP: 'School Of Programming' } }]]),
    schools: new Map(), questionTypes: new Map()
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
const admin = {
    auth: () => ({
        verifyIdToken: async token => {
            if (token === 'bad') throw new Error('bad token');
            return { uid: token, email: token === 'test' ? 'owner@example.org' : `${token}@example.org` };
        }
    })
};

const file = path.join(__dirname, '..', 'server', 'firebase.js');
require.cache[file] = { id: file, filename: file, loaded: true, exports: { db, admin } };
