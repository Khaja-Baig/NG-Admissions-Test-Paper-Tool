// The server as everyone on the list can use it. Needs a running server: see run.js

const vm = require('vm');
const { request, run } = require('./http');

const get = path => request('GET', path);
const post = (path, body) => request('POST', path, body);
const small = q => ({ concept: q.concept, source: q.source });

run('Server', async t => {
    const health = await get('/api/health');
    t('health', health.status === 200 && health.body.status === 'ok' && typeof health.body.database === 'boolean');
    t('safety headers', health.headers.get('x-content-type-options') === 'nosniff' && health.headers.get('ratelimit-remaining') !== null);
    t('no other website can use it', health.headers.get('access-control-allow-origin') === null);

    // ---- The page ----
    const page = await get('/app.html');
    const files = [...page.body.matchAll(/<(?:script src|link rel="stylesheet" href)="([^":]+)"/g)].map(m => m[1]);
    t('the page and all its files are there', files.length > 9 && files.includes('styles.css') && (await Promise.all(files.map(f => get(`/${f}`)))).every(r => r.status === 200));
    t('/ goes to the tool', (await get('/')).status === 302);
    for (const file of ['server/index.js', 'package.json', 'data/schools.json', '.env', '.git/config', '../package.json', 'engine/index.js']) {
        t(`/${file} is not public`, (await get(`/${file}`)).status === 404);
    }
    t('an unknown address', (await get('/api/nothing')).status === 404 && Boolean((await get('/api/nothing')).body.error));

    // ---- Login ----
    for (const [method, path] of [['GET', '/api/data'], ['POST', '/api/papers/generate'], ['POST', '/api/types/si_find_amount/generate'], ['GET', '/api/nothing']]) {
        const as = token => request(method, path, method === 'GET' ? undefined : { school: 'SOP' }, { Authorization: token });
        t(`${path} needs a login`, (await as('')).status === 401 && (await as('Bearer bad')).status === 401 && (await as('Basic test')).status === 401);
        const stranger = await as('Bearer stranger');
        t(`${path} is closed for a login that nobody added`, stranger.status === 403 && stranger.body.kind === 'stranger' && !stranger.body.schools);
    }
    t('the login window of Google can answer', page.headers.get('cross-origin-opener-policy') === 'same-origin-allow-popups');

    // ---- Data ----
    const { body: data } = await get('/api/data');
    t('says who is logged in', data.me.email === 'owner@example.org' && data.me.role === 'admin');
    t('4 schools, 28 types, 6 concepts', Object.keys(data.schools).length === 4 && data.questionTypes.length === 28 && Object.keys(data.concepts).length === 6);
    t('concepts in the order of the paper', Object.keys(data.schools.SOP.blueprint)[0] === 'number patterns');
    t('names of schools', data.schools.SOP.label === 'School of Programming (SOP)' && data.schools.SOP.fullName === 'School Of Programming');
    t('every concept has its words in three languages', Object.values(data.concepts).every(c => ['en', 'hi', 'mr'].every(l => c.title[l] && Array.isArray(c.explanation[l]))));
    t('the words of a paper too', ['en', 'hi', 'mr'].every(l => data.paperWords[l].sheet.rules.length === 3));

    // ---- Papers ----
    for (const school of Object.keys(data.schools)) {
        const { status, body } = await post('/api/papers/generate', { school });
        t(`${school}: Set A with 16 questions`, status === 200 && body.sets.length === 1 && body.sets[0].questions.length === 16
            && body.sets[0].questions.every(q => q.question && q.displayOptions.length === 4 && 'ABCD'.includes(q.correctLetter)));
    }
    const { sets } = (await post('/api/papers/generate', { school: 'sop', sets: 3 })).body;
    t('sets A, B and C', sets.map(s => s.name).join('') === 'ABC');
    for (const body of [undefined, {}, { school: 'NOPE' }, { school: '__proto__' }, { school: 5 }, ...[0, 27, 1.5, 'two'].map(n => ({ school: 'SOP', sets: n }))]) {
        const r = await post('/api/papers/generate', body);
        t(`generate ${JSON.stringify(body)} → 400`, r.status === 400 && Boolean(r.body.error));
    }

    const first = sets[0].questions.map(small);
    const all = sets.flatMap(s => s.questions).map(small);
    const more = await post('/api/papers/variation', { questions: first, others: all });
    t('a variation keeps the question types', more.body.questions.length === 16 && more.body.questions.every((q, i) => q.ruleId === sets[0].questions[i].ruleId));
    for (const questions of [undefined, [], [{}], [null], [{ concept: 'x', source: { typeId: '__proto__' } }], [{ concept: 'x', source: { ...first[0].source, difficulty: 'constructor' } }]]) {
        t('a bad variation → 400', (await post('/api/papers/variation', { questions })).status === 400);
    }
    t('bad others → 400', (await post('/api/papers/variation', { questions: first, others: [{}] })).status === 400);

    const hindi = await post('/api/papers/translate', { lang: 'hi', questions: all });
    t('48 questions in Hindi', hindi.body.questions.length === 48 && hindi.body.questions.every(q => /[\u0900-\u097F]/.test(q.question) && q.displayOptions.length === 4));
    for (const lang of ['xx', undefined, '__proto__']) t(`translate to ${lang} → 400`, (await post('/api/papers/translate', { lang, questions: first })).status === 400);

    const forCheck = list => list.map(s => ({ ...s, questions: s.questions.map(small) }));
    const checked = (await post('/api/papers/check', { sets: forCheck(sets) })).body.sets.flat();
    t('a new paper has no problems, and every question its working', checked.length === 48 && checked.every(q => !q.problems.length && q.working.length));
    const twice = await post('/api/papers/check', { sets: forCheck([sets[0], { ...sets[0], name: 'D' }]) });
    t('the check finds repeats, and names the set', /in Set A/.test(twice.body.sets[1][0].problems[0]));
    for (const bad of [undefined, [], [null], [{ questions: [] }], [{ questions: [{}] }]]) t('a bad check → 400', (await post('/api/papers/check', { sets: bad })).status === 400);

    const mixed = (await post('/api/papers/mix', { sets: sets.map(s => s.questions.map(small)) })).body;
    t('a mix takes every question from the set it names', mixed.questions.length === 16 && mixed.questions.every((q, i) => q.question === sets[mixed.from[i]].questions[i].question));
    for (const body of [{}, { sets: [first] }, { sets: [first, first.slice(1)] }, { sets: [first, [{}]] }, { sets: Array(27).fill(first) }, { sets: [first, first], mixes: 'x' }]) {
        t('a bad mix → 400', (await post('/api/papers/mix', body)).status === 400);
    }
    const big = (await post('/api/papers/generate', { school: 'SOB', sets: 26 })).body;
    const bigCheck = await post('/api/papers/check', { sets: forCheck(big.sets) });
    t('26 sets, made and checked', big.sets[25].name === 'Z' && bigCheck.body.sets.flat().every(q => !q.problems.length));

    // ---- One question type ----
    const TYPE = '/api/types/si_find_amount';
    const [difficulty] = data.questionTypes.find(x => x.id === 'si_find_amount').difficulties;
    const made = (await post(`${TYPE}/generate`, { difficulty, count: 40 })).body.questions;
    t('40 different questions', made.length === 40 && new Set(made.map(q => q.question.match(/\d+/g).join())).size === 40);
    for (const body of [{}, { difficulty: 'impossible' }, { difficulty: 'constructor' }, ...[-5, 101, '3', null].map(count => ({ difficulty, count }))]) {
        t(`generate ${JSON.stringify(body)} → 400`, (await post(`${TYPE}/generate`, body)).status === 400);
    }
    const tried = (await post(`${TYPE}/try`, { difficulty, chosen: { principal: 5000, rate: 10, time: 2 } })).body;
    t('own numbers give the right answer', tried.usable && tried.answer.includes('6000') && tried.question.displayOptions.length === 4);
    for (const extra of [{ difficulty: undefined }, { values: [] }, { values: {}, context: 99 }, { chosen: [1] }, { chosen: { principal: 'x' } }, { values: {}, context: 0 }]) {
        t('bad own numbers → 400', (await post(`${TYPE}/try`, { difficulty, ...extra })).status === 400);
    }
    const stress = (await post(`${TYPE}/stress`, {})).body;
    t('300 questions without a problem, with extremes', stress.made === 300 && !stress.problems.length && stress.extremes[0].question.displayOptions.length === 4);
    for (const path of ['/api/types/nope/try', '/api/types/__proto__/stress', `${TYPE}/constructor`, '/api/papers/toString', '/api/papers/generate/x']) {
        t(`${path} → 404`, (await post(path, {})).status === 404);
    }

    // ---- The same engine, for the browser ----
    const script = await get('/engine.js');
    const engine = vm.runInNewContext(`${script.body}\nengine`, { structuredClone });
    const here = engine.answer('/api/papers/generate', { school: 'SOP', sets: 4 }, data.schools).sets;
    t('it makes a paper without the server', here.length === 4 && here[3].questions.length === 16);
    const there = await post('/api/papers/check', { sets: forCheck(here) });
    t('and the server finds nothing wrong in it', there.body.sets.flat().length === 64 && there.body.sets.flat().every(q => !q.problems.length));
    t('no secrets in it', !/process\.env|require\(/.test(script.body));
});
