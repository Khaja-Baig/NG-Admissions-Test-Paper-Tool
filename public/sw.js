// Keeps the tool working without internet.
//
// With internet, everything comes from the server and a copy is kept. Without it (or while
// the server is asleep), the copy is used, and papers are made here in the browser by the
// same question engine. Only Setup needs the server: it changes things for everyone.
// The page itself keeps the data of a person who is logged in, and drops it at the logout.

importScripts('/engine.js'); // engine.answer(), engine.setAdded()

const CACHE = 'tool';
const PAGE = '/app.html';
const DATA = '/api/data';

/** The page and every file it names. */
async function keepTool() {
    const cache = await caches.open(CACHE);
    const page = await fetch(PAGE);
    if (!page.ok) throw new Error('the page is not there');
    const files = [...(await page.clone().text()).matchAll(/<(?:script src|link rel="stylesheet" href)="([^"]+)"/g)].map(m => m[1].replaceAll('&amp;', '&'));
    await cache.put(PAGE, page);
    await Promise.all(files.map(async file => {
        const other = /^https?:/.test(file); // the font and the login come from Google
        const res = await fetch(file, other ? { mode: 'no-cors' } : {}).catch(err => { if (!other) throw err; });
        if (res) await cache.put(file, res);
    }));
}

self.addEventListener('install', event => event.waitUntil(keepTool().then(() => self.skipWaiting())));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

/** The host answers with these while the server starts, and 429 is the server's own limit. */
const isAway = res => [429, 502, 503, 504].includes(res.status);

async function fromServerOrCopy(request) {
    const { pathname } = new URL(request.url);
    const key = pathname === '/' || pathname === PAGE ? PAGE : request;
    try {
        const res = await fetch(request);
        if (!isAway(res)) {
            if (res.ok || res.type === 'opaque') {
                const copy = res.clone();
                caches.open(CACHE).then(cache => cache.put(key, copy)).catch(() => { /* no room */ });
            }
            return res;
        }
        return (await caches.match(key)) || res;
    } catch (err) {
        const copy = await caches.match(key);
        if (copy) return copy;
        throw err;
    }
}

async function makeHere(path, body) {
    const kept = await caches.match(DATA);
    if (!kept) return null;
    const { schools, addedTypes } = await kept.json();
    engine.setAdded(addedTypes);
    try {
        return Response.json(engine.answer(path, body, schools));
    } catch (err) {
        return Response.json({ error: err.message }, { status: err.status || 400 });
    }
}

async function fromServerOrHere(request) {
    const { pathname } = new URL(request.url);
    const again = request.clone();
    let res;
    let problem;
    try {
        res = await fetch(request);
        if (!isAway(res)) return res;
    } catch (err) {
        problem = err;
    }
    const made = await makeHere(pathname, await again.json());
    if (made || res) return made || res;
    throw problem;
}

self.addEventListener('fetch', event => {
    const { request } = event;
    const { origin, pathname } = new URL(request.url);
    const own = origin === self.location.origin;
    if (request.method === 'POST' && own && /^\/api\/(papers|types)\//.test(pathname)) event.respondWith(fromServerOrHere(request));
    if (request.method !== 'GET') return;
    const kept = own ? !pathname.startsWith('/api/') || pathname === DATA
        : ['fonts.googleapis.com', 'fonts.gstatic.com', 'www.gstatic.com'].includes(new URL(origin).hostname);
    if (kept) event.respondWith(fromServerOrCopy(request));
});
