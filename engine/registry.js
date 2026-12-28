// Every question type: the ones in data/questionTypes/*.json, and the ones that
// people added in the Admin tab (kept in the database, see server/dataLoader.js).

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'data', 'questionTypes');
const builtIn = new Map();
let added = new Map();

for (const file of fs.readdirSync(DIR).filter(f => f.endsWith('.json')).sort()) {
    for (const type of JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8'))) {
        if (builtIn.has(type.id)) throw new Error(`Question type "${type.id}" is defined twice (${file})`);
        builtIn.set(type.id, type);
    }
}

module.exports = {
    getType: id => builtIn.get(id) || added.get(id) || null,
    listTypes: () => [...builtIn.values(), ...added.values()],
    listAdded: () => [...added.values()],
    isAdded: id => added.has(id),
    /** Replaces all added types. */
    setAdded(types) { added = new Map(types.filter(t => !builtIn.has(t.id)).map(t => [t.id, t])); }
};
