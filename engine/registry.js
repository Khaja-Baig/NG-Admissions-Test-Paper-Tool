// Every question type: the ones in data/questionTypes, and the ones that people made
// with the tool (kept in the database, see server/store.js).

const builtIn = new Map();
let added = new Map();

for (const type of require('../data/questionTypes')) {
    if (builtIn.has(type.id)) throw new Error(`Question type "${type.id}" is defined twice`);
    builtIn.set(type.id, type);
}

module.exports = {
    getType: id => builtIn.get(id) || added.get(id) || null,
    listTypes: () => [...builtIn.values(), ...added.values()],
    listAdded: () => [...added.values()],
    isAdded: id => added.has(id),
    /** Replaces all added types. */
    setAdded(types) { added = new Map(types.filter(t => !builtIn.has(t.id)).map(t => [t.id, t])); }
};
