// All tests.   Run: npm test
// They need no key and no database: the server runs with stand-ins for Firebase and the AI companies.

const { spawn } = require('child_process');
const path = require('path');

const start = (args, env = {}) => spawn(process.execPath, args, { cwd: path.join(__dirname, '..'), env: { ...process.env, ...env } });

/** Runs one file, and shows what it says when it is done. */
const test = (file, env) => new Promise(resolve => {
    const child = start([`tests/${file}`], env);
    let output = '';
    child.stdout.on('data', d => { output += d; });
    child.stderr.on('data', d => { output += d; });
    child.on('exit', code => {
        const lines = output.trim().split('\n').filter(l => code || !/✅|^\s*$/.test(l) || /passed/.test(l));
        console.log(code ? output : lines[lines.length - 1]);
        resolve(code);
    });
});

async function testServer(file, port) {
    const server = start(['-r', './tests/fakeFirebase.js', '-r', './tests/fakeAI.js', 'server/index.js'], { PORT: port, LOG_LEVEL: 'error' });
    server.stderr.on('data', d => process.stderr.write(d));
    const BASE = `http://localhost:${port}`;
    try {
        for (let tries = 0; tries < 50; tries++) {
            if (await fetch(`${BASE}/api/health`).then(r => r.ok, () => false)) break;
            await new Promise(done => setTimeout(done, 200));
        }
        return await test(file, { BASE });
    } finally {
        server.kill();
    }
}

Promise.all([test('testEngine.js'), test('testPapers.js'), test('testAuthor.js'), test('testAI.js'), test('testFirstStart.js'), test('testPeople.js'), testServer('testAPI.js', 3101), testServer('testAdmin.js', 3102)])
    .then(codes => {
        console.log(codes.some(Boolean) ? '\n❌ Something failed' : '\nAll tests passed');
        process.exit(codes.some(Boolean) ? 1 : 0);
    });
