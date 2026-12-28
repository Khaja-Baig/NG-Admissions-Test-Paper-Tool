// ============================================================================
// ADMIN CRUD API TESTS
// ============================================================================
// Start the server with a stand-in for Firebase first:
//   npm run start:fake

const http = require('http');

function req(method, path, body, token = 'test') {
    return new Promise((resolve, reject) => {
        const data = body ? JSON.stringify(body) : null;
        const options = {
            hostname: 'localhost',
            port: 3000,
            path,
            method,
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
        };
        if (data) options.headers['Content-Length'] = Buffer.byteLength(data);

        const request = http.request(options, res => {
            let body = '';
            res.on('data', c => body += c);
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(body) }));
        });
        request.on('error', reject);
        if (data) request.write(data);
        request.end();
    });
}

let ok = 0, fail = 0;
function t(name, cond) {
    if (cond) { ok++; console.log('  ✅', name); }
    else { fail++; console.log('  ❌ FAIL:', name); }
}

async function run() {
    console.log('=== Admin CRUD Tests ===\n');

    // 1. Refresh cache
    let r = await req('POST', '/api/admin/refresh');
    t('refresh → 200', r.status === 200);
    t('source is firestore', r.body.source === 'firestore');

    // 2. Health shows dataSource
    r = await req('GET', '/api/health');
    t('health has dataSource', r.body.dataSource && r.body.dataSource.source === 'firestore');

    // 3. Get admin school info
    r = await req('GET', '/api/admin/schools/SOP');
    t('admin GET SOP → 200', r.status === 200);
    t('SOP has 4 concepts', Object.keys(r.body.concepts).length === 4);
    t('SOP has label', r.body.label === 'School of Programming (SOP)');

    // 4. Create new school TEST
    r = await req('PUT', '/api/admin/schools/TEST', {
        label: 'Test School',
        fullName: 'Test School of Testing',
        concepts: {
            'number patterns': {
                displayLabel: 'Number Patterns',
                slots: [
                    { ruleId: 'constant_difference', difficulty: 'easy', label: 'Easy' }
                ]
            }
        }
    });
    t('create TEST → 200', r.status === 200);

    // 5. Verify new school in list
    r = await req('GET', '/api/schools');
    t('schools now has 5', r.body.schools.length === 5);
    const testSchool = r.body.schools.find(s => s.id === 'TEST');
    t('TEST in list', !!testSchool);
    t('TEST label correct', testSchool && testSchool.label === 'Test School');

    // 6. Can validate TEST as a school now
    r = await req('GET', '/api/schools/TEST/config');
    t('TEST config → 200', r.status === 200);
    t('TEST has 1 concept', Object.keys(r.body.concepts).length === 1);

    // 7. TEST slots
    r = await req('GET', '/api/schools/TEST/slots');
    t('TEST slots → 200', r.status === 200);
    t('TEST has 1 slot', r.body.totalSlots === 1);

    // 8. Generate paper for new school
    r = await req('POST', '/api/papers/generate', { school: 'TEST' });
    t('TEST paper → 200', r.status === 200);
    t('TEST paper has 1 question', r.body.totalQuestions === 1);
    t('TEST question has displayOptions', r.body.sets[0].questions[0].displayOptions.length === 4);

    // 9. Update TEST — add more slots
    r = await req('PUT', '/api/admin/schools/TEST', {
        label: 'Test School v2',
        fullName: 'Test School Updated',
        concepts: {
            'number patterns': {
                displayLabel: 'Number Patterns',
                slots: [
                    { ruleId: 'constant_difference', difficulty: 'easy', label: 'Easy' },
                    { ruleId: 'perfect_squares', difficulty: 'medium', label: 'Medium' }
                ]
            }
        }
    });
    t('update TEST → 200', r.status === 200);

    // 10. Verify updated
    r = await req('GET', '/api/schools/TEST/slots');
    t('TEST now has 2 slots', r.body.totalSlots === 2);

    r = await req('GET', '/api/schools');
    const updated = r.body.schools.find(s => s.id === 'TEST');
    t('TEST label updated', updated && updated.label === 'Test School v2');

    // 10b. Counts, any question type, order
    const save = concepts => req('PUT', '/api/admin/schools/TEST', { label: 'Test', concepts });
    r = await save({
        'work and time': { displayLabel: 'Work', slots: [{ difficulty: 'medium', count: 2 }] },
        'number patterns': { displayLabel: 'Patterns', slots: [{ difficulty: 'easy', count: 3 }, { ruleId: 'perfect_squares', difficulty: 'medium' }] }
    });
    t('blueprint with counts → 200', r.status === 200);
    await req('POST', '/api/admin/refresh');
    r = await req('GET', '/api/admin/schools/TEST');
    t('concept order is kept', Object.keys(r.body.concepts).join() === 'work and time,number patterns');
    r = await req('POST', '/api/papers/generate', { school: 'TEST', sets: 2 });
    t('paper follows the counts', r.body.totalQuestions === 6);
    t('paper follows the order', r.body.conceptOrder[0] === 'work and time');
    r = await save({ 'number patterns': { slots: [{ difficulty: 'easy' }] } });
    await req('POST', '/api/admin/refresh');
    r = await req('GET', '/api/schools/TEST/config');
    t('a removed concept stays removed', Object.keys(r.body.concepts).join() === 'number patterns');
    for (const slot of [{ difficulty: 'easy', count: 0 }, { difficulty: 'easy', count: 61 }, { difficulty: 'impossible' }]) {
        t(`${JSON.stringify(slot)} → 400`, (await save({ 'number patterns': { slots: [slot] } })).status === 400);
    }
    t('concept without questions → 400', (await save({ 'number patterns': { slots: [] } })).status === 400);
    t('no login → 401', (await req('DELETE', '/api/admin/schools/TEST', null, 'bad')).status === 401);

    // 11. Delete TEST
    r = await req('DELETE', '/api/admin/schools/TEST');
    t('delete TEST → 200', r.status === 200);

    // 12. Verify deleted
    r = await req('GET', '/api/schools');
    t('schools back to 4', r.body.schools.length === 4);
    t('TEST gone', !r.body.schools.find(s => s.id === 'TEST'));

    // 13. Deleted school can't generate paper
    r = await req('POST', '/api/papers/generate', { school: 'TEST' });
    t('TEST paper → 400 after delete', r.status === 400);

    // 14. Admin GET deleted school → 404
    r = await req('GET', '/api/admin/schools/TEST');
    t('admin GET TEST → 404', r.status === 404);

    // === Validation tests ===

    console.log('\n=== Validation Tests ===\n');

    // 15. Bad school ID format
    r = await req('PUT', '/api/admin/schools/bad%20school!', { label: 'x' });
    t('bad ID → 400', r.status === 400);

    // 16. Missing label
    r = await req('PUT', '/api/admin/schools/VALID', {});
    t('missing label → 400', r.status === 400);

    // 17. Bad rule reference
    r = await req('PUT', '/api/admin/schools/VALID', {
        label: 'Valid',
        concepts: {
            'test': {
                displayLabel: 'Test',
                slots: [{ ruleId: 'nonexistent_rule_xyz', difficulty: 'easy' }]
            }
        }
    });
    t('unknown ruleId → 400', r.status === 400);

    // 18. Bad slot missing difficulty
    r = await req('PUT', '/api/admin/schools/VALID', {
        label: 'Valid',
        concepts: {
            'test': {
                displayLabel: 'Test',
                slots: [{ ruleId: 'constant_difference' }]
            }
        }
    });
    t('missing difficulty → 400', r.status === 400);

    // 19. Delete non-existent school
    r = await req('DELETE', '/api/admin/schools/NONEXISTENT');
    t('delete nonexistent → 404', r.status === 404);

    // 20. Display config update
    r = await req('PUT', '/api/admin/display-config', {
        schoolFullNames: { SOP: 'School Of Programming' }
    });
    t('display config update → 200', r.status === 200);

    // 21. Display config — no data
    r = await req('PUT', '/api/admin/display-config', {});
    t('empty display config → 400', r.status === 400);

    // 22. Concept labels update
    r = await req('PUT', '/api/admin/concept-labels', {
        labels: { 'number patterns': 'Number Patterns' }
    });
    t('concept labels → 200', r.status === 200);

    // 23. Concept labels — no data
    r = await req('PUT', '/api/admin/concept-labels', {});
    t('empty labels → 400', r.status === 400);

    // === Original 4 schools still work ===
    console.log('\n=== Regression — Original Schools ===\n');

    for (const school of ['SOP', 'SOB', 'SOF', 'BCA']) {
        r = await req('POST', '/api/papers/generate', { school });
        t(`${school} paper → 200 with 16 questions`, r.status === 200 && r.body.totalQuestions === 16);
    }

    // Summary
    console.log('\n' + '═'.repeat(45));
    // Question types made with Claude (needs tests/fakeClaude.js, see "npm run start:fake")
    const DRAFTS = '/api/admin/question-types/drafts';
    const finished = async job => {
        for (;;) {
            const view = (await req('GET', `${DRAFTS}/${job}`)).body;
            if (view.status !== 'working') return view;
            await new Promise(done => setTimeout(done, 100));
        }
    };
    r = await req('POST', DRAFTS, { request: 'Share sweets', concept: 'Sharing' }, 'bad');
    t('making a type needs a login', r.status === 401);
    r = await req('POST', DRAFTS, { request: '', concept: 'Sharing' });
    t('a type needs a description', r.status === 400);
    r = await req('POST', DRAFTS, { request: 'x', concept: '<b>' });
    t('a concept needs a plain name', r.status === 400);
    r = await req('POST', DRAFTS, { request: 'x', from: 'nothing' });
    t('an unknown draft cannot be changed', r.status === 409);
    r = await req('POST', DRAFTS, { request: 'impossible', concept: 'Sharing' });
    let view = await finished(r.body.job);
    t('a failed job says why', view.status === 'failed' && view.error.includes('picture'));

    r = await req('POST', DRAFTS, { request: 'Share sweets', concept: ' Sharing ' });
    t('a job starts', r.status === 202 && r.body.job);
    const { job } = r.body;
    view = await finished(job);
    t('a draft has examples in three languages', view.status === 'done' && view.examples.length === 4 && view.examples.every(e => e.en && e.hi && e.mr));
    r = await req('GET', '/api/rules');
    t('a draft is not used before approval', !r.body.rules.some(x => x.concept === 'sharing'));
    r = await req('POST', DRAFTS, { request: 'Use mangoes', from: job });
    view = await finished(r.body.job);
    t('a draft can be changed', view.status === 'done' && view.type.concept === 'sharing');
    const [first, second] = await Promise.all([1, 2].map(() => req('POST', `${DRAFTS}/${job}/approve`)));
    t('approved once, also after a double click', [first.status, second.status].filter(x => x === 200).length === 1);
    const typeId = (first.status === 200 ? first : second).body.id;
    r = await req('GET', '/api/rules');
    t('an approved type is listed', r.body.rules.some(x => x.id === typeId && x.added));
    await req('POST', '/api/admin/refresh');
    r = await req('GET', '/api/display-config');
    t('still there after a reload, with its titles', r.body.conceptDisplayTitles.sharing === 'Sharing'
        && r.body.translations.hi.concepts.sharing.title === 'बाँटना' && r.body.conceptExplanations.sharing.length === 1);

    r = await req('PUT', '/api/admin/schools/AITEST', { label: 'AI test', concepts: { sharing: { displayLabel: 'Sharing', slots: [{ difficulty: 'easy', count: 3 }] } } });
    t('it can be used in a blueprint', r.status === 200);
    r = await req('POST', '/api/papers/generate', { school: 'AITEST', sets: 2 });
    t('it makes papers', r.status === 200 && r.body.sets[1].questions.length === 3);
    r = await req('POST', '/api/papers/translate', { lang: 'mr', questions: r.body.sets[1].questions.map(q => ({ concept: q.concept, source: q.source })) });
    t('and they can be translated', r.status === 200 && r.body.questions[0].question.includes('लाडू'));
    r = await req('DELETE', `/api/admin/question-types/${typeId}`);
    t('a type that a blueprint needs cannot be deleted', r.status === 409 && r.body.error.includes('AITEST'));
    await req('DELETE', '/api/admin/schools/AITEST');
    r = await req('DELETE', `/api/admin/question-types/${typeId}`);
    t('then it can be deleted', r.status === 200);
    r = await req('DELETE', '/api/admin/question-types/linear_two_items');
    t('built-in types cannot be deleted', r.status === 404);

    // A number pattern from a person's own logic, without Claude
    const PATTERNS = '/api/admin/patterns';
    r = await req('POST', PATTERNS, {}, 'bad');
    t('own logic needs a login', r.status === 401);
    r = await req('POST', `${PATTERNS}/find`, { terms: [2, 5, 11, 23] });
    t('the logic of an example is found', r.status === 200 && r.body.found[0].next === 47 && r.body.logics.length > 10);
    const { logic, limits } = r.body.found[0];
    for (const terms of ['x', [1.5, 2], Array(13).fill(1)]) {
        r = await req('POST', `${PATTERNS}/find`, { terms });
        t('bad example → 400', r.status === 400);
    }
    for (const body of [undefined, {}, { logic, limits, shown: 5 }, { logic: { id: '__proto__' }, limits, shown: 5, level: 'easy' }, { logic, limits, shown: 5, level: 'hard', name: 5 }]) {
        r = await req('POST', PATTERNS, body);
        t('bad logic → 400 with a reason', r.status === 400 && Boolean(r.body.error));
    }
    r = await req('POST', PATTERNS, { logic, limits, shown: 5, level: 'hard' });
    view = (await req('GET', `${DRAFTS}/${r.body.job}`)).body;
    t('own logic gives examples at once', view.own && view.examples.length === 4 && view.examples.every(e => e.working.length && e.mr));
    r = await req('POST', `${DRAFTS}/${r.body.job}/approve`);
    const ownId = r.body.id;
    r = await req('GET', '/api/rules');
    t('own logic is listed as such', r.body.rules.some(x => x.id === ownId && x.own && x.concept === 'number patterns'));
    r = await req('POST', `/api/rules/${ownId}/generate-batch`, { difficulty: 'hard', count: 10 });
    t('and makes questions', r.body.questions.length === 10);
    r = await req('DELETE', `/api/admin/question-types/${ownId}`);
    for (const extra of [{ concept: '<b>' }, { concept: '' }, { concept: 5 }]) {
        t('a bad concept name → 400', (await req('POST', PATTERNS, { logic, limits, shown: 5, level: 'hard', ...extra })).status === 400);
    }
    const mine = await req('POST', PATTERNS, { logic, limits, shown: 5, level: 'hard', concept: ' Logical  Reasoning ', name: 'Double and one' });
    const added = (await req('POST', `${DRAFTS}/${mine.body.job}/approve`)).body;
    t('own logic can start a new concept, with its own name', added.concept === 'logical reasoning' && added.name === 'Double and one');
    t('with the title as written', (await req('GET', '/api/display-config')).body.conceptDisplayTitles['logical reasoning'] === 'Logical Reasoning');
    t('in every language', (await req('GET', '/api/display-config')).body.translations.hi.concepts['logical reasoning'].title === 'Logical Reasoning');
    await req('DELETE', `/api/admin/question-types/${added.id}`);
    t('and can be deleted', r.status === 200);

    console.log(`Admin CRUD: ${ok}/${ok + fail} passed`);
    if (fail > 0) {
        console.log('❌ Some tests failed!');
        process.exit(1);
    } else {
        console.log('🎉 All admin tests passed!');
    }
}

run().catch(e => { console.error(e); process.exit(1); });
