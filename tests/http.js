// What the tests of the server share: requests, and counting what passed.

const BASE = process.env.BASE || 'http://localhost:3000';

/** As the admin of fakeFirebase.js, unless the headers say otherwise. */
async function request(method, path, body, headers = {}) {
    const res = await fetch(BASE + path, {
        method, redirect: 'manual', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test', ...headers }, body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* a page or a script */ }
    return { status: res.status, body: data, headers: res.headers };
}

/** Runs a file of tests: fn(t), with t(name, condition). */
async function run(title, fn) {
    let passed = 0;
    let failed = 0;
    const t = (name, condition) => {
        if (condition) { passed++; return; }
        failed++;
        console.log(`  ❌ ${name}`);
    };
    try { await fn(t); } catch (err) { t(err.stack, false); }
    console.log(`${title}: ${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
}

module.exports = { BASE, request, run };
