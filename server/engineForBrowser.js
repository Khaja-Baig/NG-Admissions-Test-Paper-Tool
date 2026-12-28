// The question engine as one script for the browser, so that papers can be made without
// internet (see public/sw.js). It is put together from the same files the server uses.

const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');

function build() {
    const parts = new Map(); // file -> code
    const add = file => {
        if (parts.has(file)) return;
        parts.set(file, '');
        if (file.startsWith(path.join(ROOT, 'data'))) {
            parts.set(file, `module.exports = ${JSON.stringify(require(file))};`);
            return;
        }
        parts.set(file, fs.readFileSync(file, 'utf8').replace(/require\('(\.[^']+)'\)/g, (_, name) => {
            const target = require.resolve(path.resolve(path.dirname(file), name));
            add(target);
            return `load(${JSON.stringify(path.relative(ROOT, target))})`;
        }));
    };
    add(path.join(ROOT, 'engine', 'api.js'));
    add(path.join(ROOT, 'engine', 'registry.js'));

    const files = [...parts].map(([file, code]) => `${JSON.stringify(path.relative(ROOT, file))}(module, load) {\n${code}\n}`);
    return `// Made by server/engineForBrowser.js
const engine = (() => {
const files = {
${files.join(',\n')}
};
const loaded = {};
const load = name => {
    if (!loaded[name]) { loaded[name] = { exports: {} }; files[name](loaded[name], load); }
    return loaded[name].exports;
};
return { answer: load('engine/api.js').answer, setAdded: load('engine/registry.js').setAdded };
})();
`;
}

module.exports = { build };
