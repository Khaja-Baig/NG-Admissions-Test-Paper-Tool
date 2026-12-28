// Setup: what needs a login. Needs a server with the stand-ins: see run.js

const { request, run } = require('./http');

const as = (method, path, body, token = 'test') => request(method, `/api/admin${path}`, body, { Authorization: token ? `Bearer ${token}` : '' });
const data = async () => (await request('GET', '/api/data')).body;
const generate = async (school, sets = 1) => (await request('POST', '/api/papers/generate', { school, sets })).body;

run('Setup', async t => {
    t('the database is there', (await request('GET', '/api/health')).body.database);

    // ---- Login ----
    for (const [method, path] of [['PUT', '/schools/SOP'], ['DELETE', '/schools/SOP'], ['PUT', '/concepts/percentages'], ['POST', '/patterns/find'], ['POST', '/patterns'],
        ['GET', '/ai'], ['POST', '/ai/check'], ['POST', '/question-types/drafts'], ['GET', '/question-types/drafts/x'], ['POST', '/question-types/drafts/x/approve'], ['DELETE', '/question-types/x'],
        ['GET', '/people'], ['POST', '/people'], ['PUT', '/people/teacher'], ['DELETE', '/people/teacher'], ['POST', '/people/teacher/link']]) {
        for (const token of ['bad', '']) t(`${method} ${path} needs a login`, (await as(method, path, method === 'GET' ? undefined : {}, token)).status === 401);
    }

    // ---- A user is not an admin ----
    const before = JSON.stringify((await data()).schools);
    for (const [method, path, body] of [['PUT', '/schools/SOP', { label: 'x', blueprint: {} }], ['DELETE', '/schools/SOP'], ['PUT', '/concepts/percentages', { title: 'x', explanation: [] }], ['DELETE', '/question-types/x'],
        ['GET', '/people'], ['POST', '/people', { email: 'friend@example.org', role: 'admin' }], ['PUT', '/people/teacher', { role: 'admin' }], ['DELETE', '/people/test'], ['POST', '/people/test/link', {}]]) {
        t(`${method} ${path} is only for admins`, (await as(method, path, body, 'teacher')).status === 403 && (await as(method, path, body, 'stranger')).status === 403);
    }
    t('and nothing changed', JSON.stringify((await data()).schools) === before && (await as('GET', '/people')).body.people.length === 2);
    t('a user can make papers', (await request('POST', '/api/papers/generate', { school: 'SOP' }, { Authorization: 'Bearer teacher' })).status === 200);

    // ---- People ----
    const people = async () => (await as('GET', '/people')).body.people;
    let p = await as('POST', '/people', { email: ' New.Person@Example.org ' });
    const newcomer = (await people()).find(x => x.email === 'new.person@example.org');
    t('a person is added as a user', p.status === 201 && p.body.email === 'new.person@example.org' && newcomer.role === 'user');
    const mine = async path => (await request('GET', path, undefined, { Authorization: `Bearer ${newcomer.uid}` }));
    t('and can log in', (await mine('/api/data')).body.me.role === 'user' && (await mine('/api/admin/people')).status === 403);
    t('nobody twice', (await as('POST', '/people', { email: 'new.person@example.org' })).status === 409);
    for (const body of [{}, { email: 'x' }, { email: 5 }, { email: 'a@b.org, c@d.org' }, { email: '<b>@example.org' }, { email: 'a@b.org', role: 'king' }, { email: 'a@b.org', role: null }]) {
        t(`adding ${JSON.stringify(body)} → 400`, (await as('POST', '/people', body)).status === 400);
    }
    t('a user becomes an admin', (await as('PUT', `/people/${newcomer.uid}`, { role: 'admin' })).status === 200 && (await mine('/api/admin/people')).status === 200);
    t('and a user again', (await as('PUT', `/people/${newcomer.uid}`, { role: 'user' })).status === 200 && (await mine('/api/admin/people')).status === 403);
    t('there is no other role', (await as('PUT', `/people/${newcomer.uid}`, { role: 'king' })).status === 400);
    t('a link to choose a password', (await as('POST', `/people/${newcomer.uid}/link`, {})).body.link.includes('new.person@example.org'));
    t('nobody changes themselves', (await as('PUT', '/people/test', { role: 'user' })).status === 409 && (await as('DELETE', '/people/test')).status === 409);
    for (const uid of ['nobody', '__proto__']) t(`${uid} → 404`, (await as('PUT', `/people/${uid}`, { role: 'user' })).status === 404 && (await as('DELETE', `/people/${uid}`)).status === 404 && (await as('POST', `/people/${uid}/link`, {})).status === 404);
    t('a removed person is out at once', (await as('DELETE', `/people/${newcomer.uid}`)).status === 200 && (await mine('/api/data')).status === 403);

    // ---- Schools ----
    const save = (blueprint, id = 'TEST') => as('PUT', `/schools/${id}`, { label: 'Test School', fullName: 'Test School of Testing', blueprint });
    let r = await save({
        'work and time': [{ difficulty: 'medium', count: 2 }],
        'number patterns': [{ difficulty: 'easy', count: 3 }, { ruleId: 'perfect_squares', difficulty: 'medium' }]
    });
    t('a school is saved', r.status === 200);
    let { schools } = await data();
    t('with its names', schools.TEST.label === 'Test School' && schools.TEST.fullName === 'Test School of Testing');
    t('and the order of its concepts', Object.keys(schools.TEST.blueprint).join() === 'work and time,number patterns');
    const paper = await generate('TEST', 2);
    t('the paper follows it', paper.sets[1].questions.map(q => q.concept[0]).join('') === 'wwnnnn');
    await save({ 'number patterns': [{ ruleId: 'constant_difference', difficulty: 'hard' }] });
    ({ schools } = await data());
    t('a removed concept stays removed', Object.keys(schools.TEST.blueprint).join() === 'number patterns');
    for (const slot of [{ difficulty: 'easy', count: 0 }, { difficulty: 'easy', count: 61 }, { difficulty: 'impossible' }, {}, null,
        { ruleId: 'nope', difficulty: 'easy' }, { ruleId: 'perfect_squares', difficulty: 'impossible' }]) {
        t(`${JSON.stringify(slot)} → 400`, (await save({ 'number patterns': [slot] })).status === 400);
    }
    for (const blueprint of [{ 'number patterns': [] }, { 'number patterns': 'x' }, []]) t(`${JSON.stringify(blueprint)} → 400`, (await save(blueprint)).status === 400);
    t('a bad code → 400', (await save({}, 'bad%20school!')).status === 400 && (await save({}, 'A'.repeat(21))).status === 400);
    t('no name → 400', (await as('PUT', '/schools/VALID', {})).status === 400);
    t('a school is deleted', (await as('DELETE', '/schools/test')).status === 200 && !(await data()).schools.TEST);
    t('and makes no papers any more', Boolean((await generate('TEST')).error));
    for (const id of ['NOPE', '__proto__']) t(`deleting ${id} → 404`, (await as('DELETE', `/schools/${id}`)).status === 404);

    // ---- The words of a concept ----
    r = await as('PUT', '/concepts/work%20and%20time', { title: ' Time  and work ', explanation: ['One', '', 'Two'] });
    let { concepts } = await data();
    t('title and explanation are saved', r.status === 200 && concepts['work and time'].title.en === 'Time and work' && concepts['work and time'].explanation.en.length === 3);
    t('the other languages and concepts stay', /[\u0900-\u097F]/.test(concepts['work and time'].title.hi) && concepts.percentages.explanation.en.length > 3);
    await as('PUT', '/concepts/work%20and%20time', { title: 'Work and Time', explanation: [] });
    ({ concepts } = await data());
    t('an explanation can be taken away', concepts['work and time'].explanation.en.length === 0);
    for (const body of [{}, { title: '', explanation: [] }, { title: 'x' }, { title: 'x', explanation: 'x' }, { title: 'x', explanation: [5] }]) {
        t(`words ${JSON.stringify(body)} → 400`, (await as('PUT', '/concepts/percentages', body)).status === 400);
    }
    t('an unknown concept → 404', (await as('PUT', '/concepts/history', { title: 'x', explanation: [] })).status === 404);

    // ---- Question types made with AI (tests/fakeAI.js) ----
    const DRAFTS = '/question-types/drafts';
    const finished = async job => {
        for (;;) {
            const view = (await as('GET', `${DRAFTS}/${job}`)).body;
            if (view.status !== 'working') return view;
            await new Promise(done => setTimeout(done, 100));
        }
    };
    const types = async () => (await data()).questionTypes;
    t('a type needs a description', (await as('POST', DRAFTS, { request: '', concept: 'Sharing' })).status === 400);
    t('a concept needs a plain name', (await as('POST', DRAFTS, { request: 'x', concept: '<b>' })).status === 400);
    t('an unknown draft cannot be changed', (await as('POST', DRAFTS, { request: 'x', from: 'nothing' })).status === 409);
    t('an unknown draft → 404', (await as('GET', `${DRAFTS}/nothing`)).status === 404 && (await as('POST', `${DRAFTS}/nothing/approve`)).status === 404);
    r = await as('POST', DRAFTS, { request: 'impossible', concept: 'Sharing' });
    let view = await finished(r.body.job);
    t('a failed job says why', view.status === 'failed' && view.error.includes('picture'));

    // The paid key on the server is only for its owner; the others bring their own
    t('the owner may use the paid key', (await as('GET', '/ai')).body.paid === true);
    t('another login may not', (await as('GET', '/ai', undefined, 'teacher')).body.paid === false);
    const sweets = { request: 'Share sweets', concept: 'Sharing' };
    r = await as('POST', DRAFTS, sweets, 'teacher');
    t('without a key, another login gets no questions', r.status === 422 && r.body.error === 'Add your AI key first.');
    r = await as('POST', '/ai/check', { key: 'AIza-free-key-of-a-teacher' }, 'teacher');
    t('a free key is recognised and tried', r.status === 200 && r.body.company === 'gemini' && r.body.model === 'gemini-flash-latest');
    t('and is not sent back', !JSON.stringify(r.body).includes('free-key'));
    r = await as('POST', DRAFTS, { ...sweets, ai: { key: 'AIza-free-key-of-a-teacher' } }, 'teacher');
    t('with it, questions are made', (await finished(r.body.job)).status === 'done');
    r = await as('POST', DRAFTS, { ...sweets, ai: { key: 'gsk_used-key-of-a-teacher' } }, 'teacher');
    view = await finished(r.body.job);
    t('a key that is used up says so', view.status === 'failed' && view.kind === 'used' && /exhausted.*Please change it/.test(view.error));
    for (const ai of [{ key: 'x' }, { key: 5 }, { key: 'has a space in it' }, { key: 'gsk_1234567890', company: '__proto__' }, { key: 'gsk_1234567890', model: '../x y' }, { key: 'zzz_1234567890' }]) {
        t(`a bad key ${JSON.stringify(ai)} → 422`, (await as('POST', '/ai/check', ai)).status === 422 && (await as('POST', DRAFTS, { ...sweets, ai })).status === 422);
    }
    t('an unknown key asks for the company', (await as('POST', '/ai/check', { key: 'zzz_1234567890' })).body.kind === 'company');

    const { job } = (await as('POST', DRAFTS, { request: 'Share sweets', concept: ' Sharing ' })).body;
    view = await finished(job);
    t('a draft has examples in three languages', view.status === 'done' && view.examples.length === 4 && view.examples.every(e => e.en && e.hi && e.mr));
    t('it is not used before approval', !(await types()).some(x => x.concept === 'sharing'));
    view = await finished((await as('POST', DRAFTS, { request: 'Use mangoes', from: job })).body.job);
    t('a draft can be changed', view.status === 'done' && view.type.concept === 'sharing');
    const both = await Promise.all([1, 2].map(() => as('POST', `${DRAFTS}/${job}/approve`)));
    t('approved once, also after a double click', both.filter(x => x.status === 200).length === 1);
    const typeId = both.find(x => x.status === 200).body.id;
    const after = await data();
    t('an approved type is listed', after.questionTypes.some(x => x.id === typeId && x.added) && after.addedTypes.some(x => x.id === typeId));
    t('with the words of its concept', after.concepts.sharing.title.hi === 'बाँटना' && after.concepts.sharing.explanation.en.length === 1);

    t('it can be used in a blueprint', (await save({ sharing: [{ difficulty: 'easy', count: 3 }] }, 'AITEST')).status === 200);
    const { sets } = await generate('AITEST', 2);
    t('it makes papers', sets[1].questions.length === 3);
    r = await request('POST', '/api/papers/translate', { lang: 'mr', questions: sets[1].questions.map(q => ({ concept: q.concept, source: q.source })) });
    t('and they can be translated', r.body.questions[0].question.includes('लाडू'));
    r = await as('DELETE', `/question-types/${typeId}`);
    t('a type that a blueprint needs cannot be deleted', r.status === 409 && r.body.error.includes('AITEST'));
    await as('DELETE', '/schools/AITEST');
    t('then it can', (await as('DELETE', `/question-types/${typeId}`)).status === 200);
    t('the ones that came with the tool cannot', (await as('DELETE', '/question-types/perfect_squares')).status === 404);

    // ---- A number pattern from a person's own logic ----
    r = await as('POST', '/patterns/find', { terms: [2, 5, 11, 23] });
    t('the logic of an example is found', r.body.found[0].next === 47 && r.body.logics.length > 10);
    const { logic, limits } = r.body.found[0];
    const pattern = { logic, limits, shown: 5, level: 'hard' };
    for (const terms of ['x', [1.5, 2], Array(13).fill(1)]) t('a bad example → 400', (await as('POST', '/patterns/find', { terms })).status === 400);
    for (const body of [undefined, {}, { logic, limits, shown: 5 }, { ...pattern, logic: { id: '__proto__' } }, { ...pattern, name: 5 },
        { ...pattern, concept: '<b>' }, { ...pattern, concept: '' }, { ...pattern, concept: 5 }]) {
        r = await as('POST', '/patterns', body);
        t('a bad logic → 400 with a reason', r.status === 400 && Boolean(r.body.error));
    }
    r = await as('POST', '/patterns', pattern);
    view = (await as('GET', `${DRAFTS}/${r.body.job}`)).body;
    t('own logic gives examples at once', view.own && view.examples.length === 4 && view.examples.every(e => e.working.length && e.mr));
    const own = (await as('POST', `${DRAFTS}/${r.body.job}/approve`)).body;
    t('it is listed as such, with every level and its own first', (await types()).some(x => x.id === own.id && x.own && x.concept === 'number patterns' && x.difficulties.join() === 'hard,easy,medium'));
    r = await request('POST', `/api/types/${own.id}/generate`, { difficulty: 'hard', count: 10 });
    t('and makes questions', r.body.questions.length === 10);
    t('and can be deleted', (await as('DELETE', `/question-types/${own.id}`)).status === 200);

    r = await as('POST', '/patterns', { ...pattern, concept: ' Logical  Reasoning ', name: 'Double and one' });
    const added = (await as('POST', `${DRAFTS}/${r.body.job}/approve`)).body;
    t('own logic can start a new concept, with its own name', added.concept === 'logical reasoning' && added.name === 'Double and one');
    t('with the title as written', (await data()).concepts['logical reasoning'].title.mr === 'Logical Reasoning');
    await as('DELETE', `/question-types/${added.id}`);

    t('everything is as it was', Object.keys((await data()).schools).length === 4 && (await types()).length === 28);
});
