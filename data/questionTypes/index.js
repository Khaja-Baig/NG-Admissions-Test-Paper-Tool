// Every question type in the files of this folder.

const fs = require('fs');

module.exports = fs.readdirSync(__dirname).filter(f => f.endsWith('.json')).sort()
    .flatMap(file => require(`./${file}`));
