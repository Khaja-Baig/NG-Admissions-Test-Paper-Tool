// Loads every question type in data/questionTypes/*.json.

const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'data', 'questionTypes');
const types = new Map();

for (const file of fs.readdirSync(DIR).filter(f => f.endsWith('.json')).sort()) {
    for (const type of JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8'))) {
        if (types.has(type.id)) throw new Error(`Question type "${type.id}" is defined twice (${file})`);
        types.set(type.id, type);
    }
}

module.exports = {
    getType: id => types.get(id) || null,
    listTypes: () => [...types.values()]
};
