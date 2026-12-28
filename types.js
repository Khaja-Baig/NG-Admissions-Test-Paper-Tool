// ============================================================================
// QUESTION TYPES (Setup > Question types)
// ============================================================================
// Lists every question type, and has the dialog that makes new ones. That dialog opens
// from a blueprint: a new concept with its first question, or a new type in a concept.
// Numbers such as 2, 5, 11, 23 need no AI: the tool finds their logic. For the rest,
// Claude writes a draft and the server checks it. A person approves each one.

let aiReady = false;
let aiJob = null;        // id of the draft on screen
let aiView = null;       // what the server said about it
let aiLang = 'en';
let making = null;       // { concept, row, run }: concept is null for a new one
const AI_LANGUAGES = { en: 'English', hi: 'हिन्दी', mr: 'मराठी' };

// ---- The list ----

function renderTypes() {
    const concepts = [...new Set(questionTypes.map(r => r.concept))];
    const open = new Set([...document.querySelectorAll('#typeList details[open]')].map(d => d.dataset.concept));
    document.getElementById('typeList').innerHTML = concepts.map(concept => `
        <details data-concept="${escapeHtml(concept)}" ${open.has(concept) ? 'open' : ''}>
            <summary><b class="dot" style="${colourOf(concept)}">${escapeHtml(conceptTitle(concept))}</b> <span class="hint">${plural(typesOf(concept).length, 'type')}</span></summary>
            ${typesOf(concept).map(t => `
                <div class="type-row">
                    <div>${escapeHtml(shortName(t))} ${t.added ? `<span class="badge">${t.own ? 'Your logic' : 'Made with AI'}</span>` : ''}
                        <p class="hint">${escapeHtml(t.description || '')}</p></div>
                    <span class="hint">${t.difficulties.map(escapeHtml).join(', ')}</span>
                    <button class="small" onclick="stressType('${escapeHtml(t.id)}', this)">See and test</button>
                    ${t.added ? `<button class="small danger" onclick="deleteType('${escapeHtml(t.id)}')">Delete</button>` : ''}
                </div>`).join('')}
            <div class="concept-words">
                <label>Title on English papers
                    <input type="text" maxlength="100" value="${escapeHtml(conceptTitle(concept))}"></label>
                <label>Explanation before the questions, on English papers
                    <textarea rows="5">${escapeHtml(((displayConfig.conceptExplanations || {})[concept] || []).join('\n'))}</textarea></label>
                <p class="hint">Without an explanation, the title is not printed. Hindi and Marathi papers have their own text.</p>
                <button class="small" onclick="saveConceptWords(this)">Save title and explanation</button>
            </div>
        </details>`).join('');
}

async function saveConceptWords(button) {
    const box = button.closest('details');
    const { concept } = box.dataset;
    const title = box.querySelector('input').value.trim() || concept;
    const text = box.querySelector('textarea').value.trimEnd();
    try {
        await adminJson('/api/admin/display-config', {
            method: 'PUT',
            body: JSON.stringify({
                conceptDisplayTitles: { ...displayConfig.conceptDisplayTitles, [concept]: title },
                conceptExplanations: { ...displayConfig.conceptExplanations, [concept]: text ? text.split('\n') : [] }
            })
        });
        await loadServerData();
        renderTypes();
        toast('Saved');
    } catch (e) {
        toast(e.message, 'error');
    }
}

async function deleteType(id) {
    const type = questionTypes.find(t => t.id === id);
    if (!confirm(`Delete "${type.name}"? Papers that already use it can still be printed in English, but not changed or translated.`)) return;
    try {
        await adminJson(`/api/admin/question-types/${id}`, { method: 'DELETE' });
        toast('Question type deleted');
        await loadServerData();
        renderTypes();
    } catch (e) {
        toast(e.message, 'error');
    }
}

// ---- Making one ----

const field = id => document.getElementById(id);
const maker = { form: 'makerForm', progress: 'aiProgress', draft: 'aiDraft' };

/** Shows one part of the dialog. */
function showMaker(part) {
    for (const [name, id] of Object.entries(maker)) field(id).hidden = name !== part;
    field('makerDialog').scrollTop = 0;
}

/**
 * @param {string} [concept]  left out for a new concept
 * @param {string} [typed]    what the person wrote in the list: a name, or already the question
 * @param {number} [row]      the row of the blueprint that it is for
 */
function openMaker({ concept = null, typed = '', row = null }) {
    making = { concept, row, run: 0 };
    aiJob = aiView = null;
    const isQuestion = /[?？]|\d/.test(typed);
    field('makerTitle').textContent = concept ? `New question type in ${conceptTitle(concept)}` : 'New concept and its first question';
    field('makerConceptField').hidden = Boolean(concept);
    field('makerConcept').value = concept || isQuestion ? '' : typed;
    field('makerName').value = concept && !isQuestion ? typed : '';
    field('aiRequest').value = isQuestion ? typed : '';
    field('aiRequest').placeholder = concept === 'number patterns' ? 'e.g. 2, 5, 11, 23, 47'
        : 'e.g. A car travels 240 km in 4 hours. How far does it go in 7 hours at the same speed?';
    for (const id of ['aiLogic', 'aiAnswer']) field(id).value = '';
    makerError('');
    showMaker('form');
    resetPattern();
    if (isQuestion) exampleTyped();
    field('makerDialog').showModal();
    field(concept || field('makerConcept').value ? 'aiRequest' : 'makerConcept').focus();
}

function closeMaker() {
    const busy = making.run && !field('aiProgress').hidden;
    if ((busy || aiView) && !confirm('Close without adding this question type?')) return;
    making.run = 0;
    field('makerDialog').close();
}

function makerError(text) {
    field('makerError').textContent = text;
    field('makerError').hidden = !text;
}

/** Without a pattern logic on screen, the question goes to the AI. */
function showParts() {
    const pattern = !field('patternDetails').hidden;
    field('aiParts').hidden = pattern || !aiReady;
    field('aiMissing').hidden = pattern || aiReady;
    field('makerGo').disabled = !pattern && !aiReady;
    field('patternManual').hidden = pattern || making.concept !== 'number patterns';
}

async function makerGo() {
    makerError('');
    // Pressed right after typing: the logic is not on screen yet
    clearTimeout(exampleTyped.timer);
    if (patternTerms().join() !== foundFor) await findPattern();
    if (!making.concept && !field('makerConcept').value.trim()) return makerError('Give the new concept a name.');
    return field('patternDetails').hidden ? aiCreate() : makePattern();
}

// ---- A number pattern from the person's own logic, without AI ----

let logics = [];         // every logic: { id, label, ops, params, level, min, limits }
let foundLogic = [];     // the ones that fit the example
let foundFor = '';       // the example that was looked at last
let patternShown = 5;    // how many numbers the student sees

const OP_WORDS = { '+': 'Add', '-': 'Subtract', '*': 'Multiply by', '/': 'Divide by' };
/** The numbers of an example that is only numbers, such as "2, 5, 11, 23, __". */
const patternTerms = () => {
    const text = field('aiRequest').value;
    return /^(?:[\d\s,;_?…]|\.{2,})+$/.test(text) ? (text.match(/\d+/g) || []).map(Number) : [];
};

function resetPattern() {
    foundFor = '';
    foundLogic = [];
    document.getElementById('patternFound').innerHTML = '';
    document.getElementById('patternDetails').hidden = true;
    showParts();
}

const findLogics = async terms => {
    const data = await adminJson('/api/admin/patterns/find', { method: 'POST', body: JSON.stringify({ terms }) });
    logics = data.logics;
    return data.found;
};

function exampleTyped() {
    clearTimeout(exampleTyped.timer);
    exampleTyped.timer = setTimeout(findPattern, 350);
}

async function findPattern() {
    const terms = patternTerms();
    foundFor = terms.join();
    if (terms.length < 3) {
        // Words: leave a logic that was chosen by hand
        if (foundLogic.length || !field('aiRequest').value.trim()) resetPattern();
        return;
    }
    try {
        const found = await findLogics(terms);
        if (patternTerms().join() !== terms.join()) return; // typed more in the meantime
        foundLogic = found;
    } catch (e) {
        return toast(e.message, 'error');
    }
    patternShown = Math.min(9, terms.length);
    if (!foundLogic.length) {
        document.getElementById('patternDetails').hidden = true;
        showParts();
        document.getElementById('patternFound').innerHTML = `<p class="message">I could not find a logic in these numbers. ${terms.length < 6
            ? 'Add one or two more numbers' : 'Check the numbers'}${aiReady ? ', or write the logic in words below' : ''}.</p>`;
        return;
    }
    const clear = new Set(foundLogic.map(f => f.next)).size === 1;
    document.getElementById('patternFound').innerHTML = `
        <div class="found">${foundLogic.map((f, i) => `
            <label class="chip"><input type="radio" name="foundLogic" ${i ? '' : 'checked'} onchange="useFound(${i})">
                <span>${escapeHtml(f.words)} <b>→ ${f.next}</b></span></label>`).join('')}</div>
        ${clear ? '' : '<p class="message">More than one logic fits, so a student could be right with another answer. Write one more number, or choose the logic you mean. The tool will not offer the other answer as an option.</p>'}`;
    useFound(0);
}

function useFound(i) {
    const { logic, limits, level } = foundLogic[i];
    showLogic(logic, limits, level);
}

async function chooseLogicByHand() {
    try {
        if (!logics.length) await findLogics([]);
    } catch (e) {
        return toast(e.message, 'error');
    }
    document.getElementById('patternFound').innerHTML = '';
    logicChanged(logics[0].id);
}

function logicChanged(id, ops) {
    const def = logics.find(l => l.id === id);
    const limits = { ...def.limits };
    // Room to go down
    if (ops && ops.some(o => o === '-' || o === '/')) limits.start = [20, 200];
    patternShown = Math.max(patternShown, def.min);
    showLogic({ id, ops: ops || def.ops }, limits, def.level);
}

/** The logic with its limits, ready to change. */
function showLogic(logic, limits, level) {
    const def = logics.find(l => l.id === logic.id);
    const option = (value, text, selected) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${escapeHtml(text)}</option>`;
    const opSelect = i => `<select data-op aria-label="${i ? 'Second' : 'First'} step" onchange="opsChanged()">${
        Object.entries(OP_WORDS).map(([op, text]) => option(op, text, logic.ops[i])).join('')}</select>`;
    const el = document.getElementById('patternDetails');
    el.dataset.logic = logic.id;
    el.hidden = false;
    showParts();
    el.innerHTML = `
        <div class="row">
            <div class="field grow"><label for="logicId">Logic</label>
                <select id="logicId" onchange="logicChanged(this.value)">${logics.map(l => option(l.id, l.label, logic.id)).join('')}</select></div>
            ${logic.ops ? `<div class="field grow"><label>First, then second</label><div class="row">${opSelect(0)}${opSelect(1)}</div></div>` : ''}
        </div>
        <div class="limits">
            ${Object.entries(def.params).map(([key, label]) => `
                <div data-limit="${key}" data-label="${escapeHtml(label)}"><span>${escapeHtml(label)}</span>
                    <input type="number" min="1" max="9999" value="${limits[key][0]}" aria-label="${escapeHtml(label)}, from"> to
                    <input type="number" min="1" max="9999" value="${limits[key][1]}" aria-label="${escapeHtml(label)}, to"></div>`).join('')}
            <div><span>Numbers the student sees</span>
                <input type="number" id="patternCount" min="${def.min}" max="9" value="${Math.max(def.min, patternShown)}" aria-label="Numbers the student sees"></div>
            <div><span>Level</span>
                <select id="patternLevel" aria-label="Level">${['easy', 'medium', 'hard'].map(l => option(l, l, level)).join('')}</select></div>
        </div>`;
}

const chosenOps = () => {
    const ops = [...document.querySelectorAll('[data-op]')].map(s => s.value);
    return ops.length ? ops : null;
};
const opsChanged = () => logicChanged(document.getElementById('logicId').value, chosenOps());

async function makePattern() {
    const button = field('makerGo');
    button.disabled = true;
    try {
        const limits = Object.fromEntries([...document.querySelectorAll('[data-limit]')].map(row =>
            [row.dataset.limit, [...row.querySelectorAll('input')].map(i => Number(i.value))]));
        patternShown = Number(document.getElementById('patternCount').value);
        const { job } = await adminJson('/api/admin/patterns', {
            method: 'POST',
            body: JSON.stringify({
                logic: { id: document.getElementById('patternDetails').dataset.logic, ops: chosenOps() },
                limits, shown: patternShown, level: document.getElementById('patternLevel').value,
                concept: making.concept || field('makerConcept').value.trim(), name: field('makerName').value.trim()
            })
        });
        aiView = await adminJson(`/api/admin/question-types/drafts/${job}`);
        aiJob = job;
        renderDraft();
    } catch (e) {
        makerError(e.message);
    } finally {
        button.disabled = false;
    }
}

// ---- Making one with Claude ----

function aiCreate() {
    const value = id => field(id).value.trim();
    if (!value('aiRequest')) return makerError('Write an example question, or describe it.');
    return aiRun({
        concept: making.concept || value('makerConcept'), name: value('makerName'),
        request: value('aiRequest'), logic: value('aiLogic'), rightAnswer: value('aiAnswer')
    });
}

function aiChange() {
    const request = field('aiChangeText').value.trim();
    if (!request) return toast('Write what should change.', 'error');
    return aiRun({ from: aiJob, request });
}

/** Starts a job and shows how it is going until it is done. */
async function aiRun(body) {
    const mine = making;
    const run = ++mine.run;
    const stopped = () => mine !== making || mine.run !== run;
    const say = text => { field('aiProgress').textContent = `${text}. This can take a few minutes.`; };
    say('Starting');
    showMaker('progress');
    try {
        const { job } = await adminJson('/api/admin/question-types/drafts', { method: 'POST', body: JSON.stringify(body) });
        let view;
        let misses = 0;
        do {
            await new Promise(r => setTimeout(r, 1500));
            if (stopped()) return;
            try {
                view = await adminJson(`/api/admin/question-types/drafts/${job}`);
                misses = 0;
            } catch (e) {
                if (++misses >= 4) throw e; // a short break in the connection is no problem
            }
            if (stopped()) return;
            if (view) say(view.step || 'Working');
        } while (!view || view.status === 'working');
        if (view.status === 'failed') throw new Error(view.error);
        aiJob = job;
        aiView = view;
    } catch (e) {
        if (stopped()) return;
        // Back to where the person was, with everything they wrote
        makerError(e.message);
        if (aiView) {
            renderDraft();
            field('aiChangeText').value = body.request;
        } else {
            showMaker('form');
        }
        return;
    }
    makerError('');
    renderDraft();
}

function renderDraft() {
    const { type, examples, notes, solved, own } = aiView;
    const info = type.conceptInfo;
    const el = document.getElementById('aiDraft');
    el.innerHTML = `
        <div class="paper-head">
            <div><h3>${escapeHtml(type.name)}</h3>
                <p class="hint">${escapeHtml(type.description)} Levels: ${type.difficulties.map(escapeHtml).join(', ')}.</p></div>
            <div class="subtabs">${Object.entries(AI_LANGUAGES).map(([lang, name]) =>
                `<button class="subtab ${lang === aiLang ? 'active' : ''}" onclick="aiLang = '${lang}'; renderDraft()">${name}</button>`).join('')}</div>
        </div>
        <ul class="hint">
            ${own ? '<li>Every example follows your logic. Check that the numbers suit your students.</li>'
                : `<li>The answers are calculated by the tool, not by the AI.</li>
            <li>A second AI solved ${solved} questions from the wording alone and got the same answers.</li>`}
            ${notes.map(n => `<li><strong>Look at this:</strong> ${escapeHtml(n)}</li>`).join('')}
        </ul>
        ${info && info.explanation[aiLang].length ? `<h3>${escapeHtml(info.title[aiLang])}</h3>${info.explanation[aiLang].map(p => `<p>${escapeHtml(p)}</p>`).join('')}` : ''}
        ${examples.map((e, i) => questionHtml(e[aiLang], i + 1, {
            showAnswer: true,
            under: `<p class="working">${e.working.map(w => `<span>${escapeHtml(w)}</span>`).join(' ')}</p>`,
            after: `<div class="pq-actions"><span class="level ${escapeHtml(e.difficulty)}">${escapeHtml(e.difficulty)}</span></div>`
        })).join('')}
        <button class="small" onclick="aiMoreExamples()">Show other examples</button>
        <div class="field" ${own ? 'hidden' : ''}>
            <label for="aiChangeText">Something to change?</label>
            <textarea id="aiChangeText" rows="2" maxlength="4000" placeholder="e.g. Use smaller numbers in the easy level. The Marathi sentence should say …"></textarea>
        </div>
        <p class="hint" ${own ? 'hidden' : ''}>Read the examples in every language before you approve. Someone who reads Hindi and Marathi well should check those two.</p>
        <div class="actions end">
            <button onclick="aiDiscard()">Back</button>
            ${own ? '' : '<button onclick="aiChange()">Change it</button>'}
            <button class="primary" id="aiApproveBtn" onclick="aiApprove()">Approve and add to blueprint</button>
        </div>`;
    showMaker('draft');
}

async function aiMoreExamples() {
    try {
        const typed = document.getElementById('aiChangeText').value;
        aiView = await adminJson(`/api/admin/question-types/drafts/${aiJob}`);
        renderDraft();
        document.getElementById('aiChangeText').value = typed;
    } catch (e) {
        toast(e.message, 'error');
    }
}

/** Back to the form, to change what was written there. */
function aiDiscard() {
    aiJob = aiView = null;
    makerError('');
    showMaker('form');
}

async function aiApprove() {
    document.getElementById('aiApproveBtn').disabled = true;
    try {
        const saved = await adminJson(`/api/admin/question-types/drafts/${aiJob}/approve`, { method: 'POST' });
        aiView = null;
        closeMaker();
        await loadServerData();
        useNewType(saved, making.row);
        toast(`"${saved.name}" is in the blueprint. Press Save to keep the blueprint.`);
    } catch (e) {
        document.getElementById('aiApproveBtn').disabled = false;
        makerError(e.message);
    }
}

field('makerDialog').addEventListener('cancel', e => { e.preventDefault(); closeMaker(); });
