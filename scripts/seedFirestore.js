// Puts the schools of data/schools.json in an empty database.   Run: npm run seed
// A school that is there already is left alone, so nobody's changes are lost.

require('dotenv').config();

const { db } = require('../server/firebase');
const schools = require('../data/schools.json');

async function seed() {
    if (!db) throw new Error('No database. Check the Firebase lines in .env');
    for (const [id, { label, fullName, blueprint }] of Object.entries(schools)) {
        const doc = db.collection('schools').doc(id);
        if ((await doc.get()).exists) {
            console.log(`${id}: already there, not changed`);
            continue;
        }
        await doc.set({
            label, fullName, conceptOrder: Object.keys(blueprint),
            concepts: Object.fromEntries(Object.entries(blueprint).map(([key, slots]) => [key, { slots }]))
        });
        console.log(`${id}: added`);
    }
}

seed().then(() => process.exit(0), err => { console.error(err.message); process.exit(1); });
