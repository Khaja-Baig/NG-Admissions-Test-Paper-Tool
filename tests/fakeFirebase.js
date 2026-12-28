// Stands in for Firebase so the admin tests run without a real project:
//   node -r ./tests/fakeFirebase.js server/index.js
// Data lives in memory, and any login token except "bad" is accepted.

const path = require('path');
const { schoolRuleMap, schoolLabels } = require('../data/schoolConfigs.json');
const display = require('../data/displayConfig.json');

const copy = v => JSON.parse(JSON.stringify(v));
const data = { schools: new Map(), displayConfig: new Map([['main', copy(display)]]), questionTypes: new Map() };
for (const [id, concepts] of Object.entries(schoolRuleMap)) {
    // Keys in alphabetical order, as Firestore returns them
    const sorted = Object.fromEntries(Object.keys(concepts).sort().map(k => [k, { displayLabel: k, slots: concepts[k] }]));
    data.schools.set(id, { label: schoolLabels[id], concepts: sorted });
}

const db = {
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
                data[name].set(id, copy(merge ? { ...data[name].get(id), ...doc } : doc));
            },
            delete: async () => { data[name].delete(id); }
        })
    })
};
const admin = {
    auth: () => ({
        verifyIdToken: async token => {
            if (token === 'bad') throw new Error('bad token');
            return { uid: 'test' };
        }
    })
};

const file = path.join(__dirname, '..', 'server', 'firebase.js');
require.cache[file] = { id: file, filename: file, loaded: true, exports: { db, admin } };
