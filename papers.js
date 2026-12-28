// ============================================================================
// QUESTION PAPERS
// ============================================================================
// A paper has one or more sets (A, B, C...). Set A comes from the school's
// blueprint, and every other set is a variation of it, question by question.
//
// Papers are kept in this browser (IndexedDB), not on the server: they hold
// answer keys, and the server has no login for the people who make papers.

const MAX_SETS = 10;
let papers = [];          // newest first
let activePaperId = null;
let activeSetIndex = 0;
let setsWanted = 4;
let papersBusy = false;
let paperLang = 'en';
const translated = new WeakMap(); // question -> { hi: { question, displayOptions } }

// ---- Saving in the browser ----

let paperDb = null; // opened once, so a save starts right away

function openPaperDb() {
    paperDb = paperDb || new Promise((resolve, reject) => {
        const req = indexedDB.open('question-papers', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('papers', { keyPath: 'id' });
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
    });
    return paperDb;
}

async function withPaperStore(mode, action) {
    const db = await openPaperDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction('papers', mode);
        const req = action(tx.objectStore('papers'));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = tx.onabort = () => reject(tx.error);
    });
}

async function loadPapers() {
    try {
        papers = await withPaperStore('readonly', store => store.getAll());
        papers.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch (e) {
        console.error('Could not read saved papers:', e);
        showPageMessage('This browser is not letting the tool save papers. Print your papers before you close the page.');
    }
}

async function savePaper(paper) {
    try {
        await withPaperStore('readwrite', store => store.put(paper));
    } catch (e) {
        console.error('Could not save the paper:', e);
        showPageMessage('This paper could not be saved in the browser. Print it before you close the page.');
    }
}

// ---- Helpers ----

const activePaper = () => papers.find(p => p.id === activePaperId) || null;
const setLetter = i => String.fromCharCode(65 + i);
const forServer = q => ({ concept: q.concept, source: q.source });

/** Runs one server action at a time and says what went wrong, if anything did. */
async function whileBusy(action) {
    if (papersBusy) return;
    papersBusy = true;
    hideUndo();
    document.body.classList.add('busy');
    try {
        await action();
    } catch (e) {
        toast(e.message, 'error');
    } finally {
        papersBusy = false;
        document.body.classList.remove('busy');
        renderPaper();
    }
}

const varyQuestions = async (questions, others) =>
    (await postJson('/api/papers/variation', { questions: questions.map(forServer), others: others.map(forServer) })).questions;

/** Fetches the text of these questions in the chosen language, if it is not here yet. */
async function translateQuestions(questions, lang) {
    if (lang === 'en') return;
    const missing = questions.filter(q => !(translated.get(q) || {})[lang]);
    if (!missing.length) return;
    const data = await postJson('/api/papers/translate', { questions: missing.map(forServer), lang });
    missing.forEach((q, i) => translated.set(q, { ...translated.get(q), [lang]: data.questions[i] }));
}

/** A question as it reads in this language. */
const inLanguage = (q, lang) => (lang === 'en' ? q : { ...q, ...translated.get(q)[lang] });

function changeLanguage(select) {
    whileBusy(async () => {
        try {
            await translateQuestions(activePaper().sets.flatMap(s => s.questions), select.value);
            paperLang = select.value;
        } finally {
            select.value = paperLang; // unchanged when the translation failed
        }
    });
}

/** How many questions the blueprint asks for in each concept, in paper order. */
function planFor(school) {
    return Object.entries(schoolConfigs[school] || {}).map(([concept, c]) => ({
        concept, count: c.slots.reduce((sum, s) => sum + (s.count || 1), 0)
    }));
}

// ---- Home ----

function renderHome() {
    document.getElementById('schoolCards').innerHTML = schools.map(({ id, label }) => {
        const plan = planFor(id);
        const total = plan.reduce((n, p) => n + p.count, 0);
        return `
            <section class="school-card">
                <h2>${escapeHtml(label)}</h2>
                <p class="hint">${plural(total, 'question')}</p>
                <ul>${plan.map(p => `<li><span>${escapeHtml(conceptTitle(p.concept))}</span> <b>${p.count}</b></li>`).join('')}</ul>
                <div class="actions">
                    ${total ? `<button class="primary" onclick="makePaper('${id}')" aria-label="Make a paper for ${escapeHtml(label)}">Make paper</button>` : ''}
                    <a href="#setup/school/${id}" aria-label="Edit the blueprint of ${escapeHtml(label)}">Edit blueprint</a>
                </div>
            </section>`;
    }).join('') || '<div class="empty"><h2>No schools yet</h2><p>Add a school and its blueprint in <a href="#setup">Setup</a>.</p></div>';

    document.getElementById('savedPapers').hidden = !papers.length;
    document.getElementById('paperList').innerHTML = papers.map(p => `
        <div class="paper-row">
            <a href="#paper/${p.id}">
                <b>${escapeHtml(p.name)}</b>
                <span class="hint">${p.school ? `${escapeHtml(p.school)} · ` : ''}${plural(p.sets.length, 'set')} · ${plural(p.sets[0].questions.length, 'question')} · ${niceDate(p.createdAt)}</span>
            </a>
            <button class="small" onclick="deletePaper('${p.id}')" aria-label="Delete ${escapeHtml(p.name)}">Delete</button>
        </div>`).join('');
}

const niceDate = date => new Date(date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

function changeSets(by) {
    setsWanted = Math.min(MAX_SETS, Math.max(1, setsWanted + by));
    document.getElementById('setCount').textContent = setsWanted;
}

// ---- Make, open, rename, delete ----

function makePaper(school) {
    whileBusy(async () => {
        const { sets } = await postJson('/api/papers/generate', { school, sets: setsWanted });
        await keepNewPaper(school, planFor(school), sets);
    });
}

const makeBlankPaper = () => whileBusy(() => keepNewPaper('', [], [{ name: 'A', questions: [] }]));

/** @param {object[]} plan  the blueprint as it is now, so later changes do not affect this paper */
async function keepNewPaper(school, plan, sets) {
    const createdAt = new Date().toISOString();
    const base = `${school || 'Paper'} ${niceDate(createdAt)}`;
    let name = base;
    for (let n = 2; papers.some(p => p.name === name); n++) name = `${base} (${n})`;
    const paper = { id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`, name, school, createdAt, plan, sets };
    papers.unshift(paper);
    await savePaper(paper);
    goTo(`#paper/${paper.id}`);
}

function openPaper(id) {
    activePaperId = id;
    activeSetIndex = 0;
    renderPaper();
}

function renamePaper(input) {
    const paper = activePaper();
    paper.name = input.value.trim() || paper.name;
    input.value = paper.name;
    savePaper(paper);
}

function deletePaper(id) {
    const paper = papers.find(p => p.id === id);
    papers = papers.filter(p => p.id !== id);
    renderHome();
    withPaperStore('readwrite', store => store.delete(id))
        .catch(() => toast('The paper could not be deleted from this browser.', 'error'));
    toast(`"${paper.name}" deleted`, 'success', async () => {
        papers.push(paper);
        papers.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
        await savePaper(paper);
        renderHome();
    });
}

// ---- Change a paper ----

function selectSet(index) {
    activeSetIndex = index;
    renderPaper();
}

function addSet() {
    const paper = activePaper();
    whileBusy(async () => {
        const [first, ...rest] = paper.sets;
        const questions = await varyQuestions(first.questions, rest.flatMap(s => s.questions));
        paper.sets.push({ name: setLetter(paper.sets.length), questions });
        activeSetIndex = paper.sets.length - 1;
        await savePaper(paper);
    });
}

/** New names and numbers for one question in the set on screen. */
function newNumbers(index) {
    const paper = activePaper();
    const set = paper.sets[activeSetIndex];
    whileBusy(async () => {
        const others = paper.sets.flatMap(s => s.questions);
        [set.questions[index]] = await varyQuestions([set.questions[index]], others);
        await savePaper(paper);
    });
}

/** Saves a change to the questions of every set, and offers to take it back. */
async function changeAllSets(message, change) {
    const paper = activePaper();
    const before = paper.sets.map(s => [...s.questions]);
    paper.sets.forEach(change);
    renderPaper();
    await savePaper(paper);
    toast(message, 'success', () => {
        paper.sets.forEach((s, i) => { s.questions = before[i]; });
        renderPaper();
        savePaper(paper);
    });
}

const everySet = () => (activePaper().sets.length > 1 ? ' in every set' : '');

/** Sets stay alike, so a question leaves all of them. */
const removeQuestion = index =>
    papersBusy || changeAllSets(`Q${index + 1} removed${everySet()}`, set => set.questions.splice(index, 1));

/**
 * Puts questions in the paper: as they are in Set A, as variations in the other sets.
 * @param {number|null} replace  the question to swap out, or null to add
 */
async function putInPaper(picked, replace) {
    const paper = activePaper();
    // Work out every set first, so a failure cannot leave the sets different
    const additions = [picked];
    for (const set of paper.sets.slice(1)) {
        additions.push(await varyQuestions(picked, [...set.questions, ...additions.flat()]));
    }
    const order = paper.plan.map(p => p.concept);
    const sameConcept = replace !== null && paper.sets[0].questions[replace].concept === picked[0].concept;
    await changeAllSets(
        replace === null ? `${plural(picked.length, 'question')} added${everySet()}` : `Q${replace + 1} swapped${everySet()}`,
        (set, i) => {
            if (sameConcept) return set.questions.splice(replace, 1, ...additions[i]);
            if (replace !== null) set.questions.splice(replace, 1);
            return additions[i].forEach(q => insertByConcept(set.questions, q, order));
        });
}

/** Keeps the questions of a concept together, in the order of the blueprint. */
function insertByConcept(questions, question, order) {
    const rank = c => (order.includes(c) ? order.indexOf(c) : order.length);
    let at = questions.length;
    while (at > 0 && questions[at - 1].concept !== question.concept
        && rank(questions[at - 1].concept) >= rank(question.concept)) at--;
    questions.splice(at, 0, question);
}

// ---- Show the paper ----

function renderPaper() {
    const paper = activePaper();
    if (!paper) return;
    const hasText = q => paperLang === 'en' || (translated.get(q) || {})[paperLang];
    if (!paper.sets.every(s => s.questions.every(hasText))) {
        // A new or changed question: get its text first, then show the paper
        if (!papersBusy) {
            whileBusy(async () => {
                try {
                    await translateQuestions(paper.sets.flatMap(s => s.questions), paperLang);
                } catch (e) {
                    paperLang = 'en';
                    throw e;
                }
            });
        }
        return;
    }

    const set = paper.sets[activeSetIndex];
    document.getElementById('paperLang').value = paperLang;
    document.getElementById('paperName').value = paper.name;
    document.getElementById('paperStats').textContent =
        `${paper.school ? `${schoolLabel(paper.school)} · ` : ''}${plural(set.questions.length, 'question')}`;
    document.getElementById('printBtn').disabled = !set.questions.length;

    document.getElementById('paperSets').innerHTML = paper.sets.map((s, i) =>
        `<button class="set-btn ${i === activeSetIndex ? 'active' : ''}" aria-pressed="${i === activeSetIndex}" onclick="selectSet(${i})">Set ${s.name}</button>`).join('')
        + (paper.sets.length < MAX_SETS && set.questions.length
            ? '<button class="set-btn add" onclick="addSet()">+ Set</button>' : '');

    // Only worth a line when the paper is not what the blueprint asks for
    const have = concept => set.questions.filter(q => q.concept === concept).length;
    const planned = paper.plan.map(p => p.concept);
    const extra = [...new Set(set.questions.map(q => q.concept))].filter(c => !planned.includes(c));
    const different = paper.plan.length ? [...paper.plan, ...extra.map(concept => ({ concept, count: 0 }))]
        .filter(({ concept, count }) => have(concept) !== count) : [];
    const note = document.getElementById('planNote');
    note.hidden = !different.length;
    note.textContent = `Different from the blueprint: ${different.map(({ concept, count }) =>
        `${conceptTitle(concept)} ${have(concept)} instead of ${count}`).join(', ')}.`;

    const showAnswer = document.getElementById('showAnswers').checked;
    let lastConcept = null;
    document.getElementById('paperQuestions').innerHTML = set.questions.map((original, i) => {
        const q = inLanguage(original, paperLang);
        const heading = q.concept === lastConcept ? '' : `<h3 class="concept-heading">${escapeHtml(conceptTitle(q.concept))}</h3>`;
        lastConcept = q.concept;
        return heading + questionHtml(q, i + 1, {
            showAnswer,
            after: `<div class="pq-actions">
                <span class="level">${escapeHtml(q.difficulty)}</span>
                <button class="quiet" onclick="newNumbers(${i})" title="New names and numbers, only in Set ${set.name}">New numbers</button>
                <button class="quiet" onclick="openPicker(${i})" title="Another question type, in every set">Swap</button>
                <button class="quiet" onclick="removeQuestion(${i})" title="Remove from every set">Remove</button>
            </div>`
        });
    }).join('') || '<div class="empty"><h2>This paper is empty</h2><p>Add questions, then press "+ Set" for variations.</p></div>';
}
