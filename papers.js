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
        activePaperId = papers.length ? papers[0].id : null;
    } catch (e) {
        console.error('Could not read saved papers:', e);
        showPaperMessage('This browser is not letting the tool save papers. Print your papers before you close the page.');
    }
    renderPapers();
}

async function savePaper(paper) {
    try {
        await withPaperStore('readwrite', store => store.put(paper));
    } catch (e) {
        console.error('Could not save the paper:', e);
        showPaperMessage('This paper could not be saved in the browser. Print it before you close the page.');
    }
}

// ---- Helpers ----

const activePaper = () => papers.find(p => p.id === activePaperId) || null;
const setLetter = i => String.fromCharCode(65 + i);
const conceptTitle = key => conceptDisplayTitles[key] || key;
const forServer = q => ({ concept: q.concept, source: q.source });

function showPaperMessage(text) {
    const el = document.getElementById('paperMessage');
    el.textContent = text;
    el.hidden = !text;
}

/** Runs one server action at a time and shows what went wrong, if anything did. */
async function whileBusy(action) {
    if (papersBusy) return;
    papersBusy = true;
    showPaperMessage('');
    document.getElementById('tab-papers').classList.add('busy');
    try {
        await action();
    } catch (e) {
        showPaperMessage(e.message);
    } finally {
        papersBusy = false;
        document.getElementById('tab-papers').classList.remove('busy');
        renderPapers();
    }
}

async function postJson(path, body) {
    let res;
    try {
        res = await fetch(`${API}${path}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
    } catch {
        throw new Error('Cannot reach the server. Check that it is running and try again.');
    }
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
    return data;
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
            const paper = activePaper();
            if (paper) await translateQuestions(paper.sets.flatMap(s => s.questions), select.value);
            paperLang = select.value;
        } finally {
            select.value = paperLang; // unchanged when the translation failed
        }
    });
}

/** How many questions the blueprint asks for in each concept, in paper order. */
function planFor(school) {
    return Object.entries(cachedSchoolConfigs[school] || {}).map(([concept, c]) => ({
        concept, count: c.slots.reduce((sum, s) => sum + (s.count || 1), 0)
    }));
}

// ---- Create, delete, select ----

function createPaper(empty) {
    const school = document.getElementById('paperSchool').value;
    const nameInput = document.getElementById('paperName');
    const setCount = parseInt(document.getElementById('paperSets').value, 10);

    whileBusy(async () => {
        if (!empty && !(setCount >= 1 && setCount <= MAX_SETS)) {
            throw new Error(`Choose from 1 to ${MAX_SETS} sets.`);
        }
        const made = empty
            ? [{ name: 'A', questions: [] }]
            : (await postJson('/api/papers/generate', { school, sets: setCount })).sets;

        let number = papers.filter(p => p.school === school).length + 1;
        while (papers.some(p => p.name === `${school} paper ${number}`)) number++;
        const paper = {
            id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
            name: nameInput.value.trim() || `${school} paper ${number}`,
            school,
            createdAt: new Date().toISOString(),
            plan: planFor(school),  // the blueprint as it was, so later changes do not affect this paper
            sets: made
        };
        papers.unshift(paper);
        nameInput.value = '';
        selectPaper(paper.id);
        await savePaper(paper);
    });
}

function deletePaper(id) {
    const paper = papers.find(p => p.id === id);
    if (!paper || !confirm(`Delete "${paper.name}" and all its sets? This cannot be undone.`)) return;
    papers = papers.filter(p => p.id !== id);
    if (activePaperId === id) selectPaper(papers.length ? papers[0].id : null);
    renderPapers();
    withPaperStore('readwrite', store => store.delete(id))
        .catch(() => showPaperMessage('The paper could not be deleted from this browser.'));
}

function selectPaper(id) {
    activePaperId = id;
    activeSetIndex = 0;
    renderPapers();
}

function selectSet(index) {
    activeSetIndex = index;
    renderPapers();
}

// ---- Change a paper ----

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
function changeQuestion(index) {
    const paper = activePaper();
    const set = paper.sets[activeSetIndex];
    whileBusy(async () => {
        const others = paper.sets.flatMap(s => s.questions);
        [set.questions[index]] = await varyQuestions([set.questions[index]], others);
        await savePaper(paper);
    });
}

/** Removes a question from every set, so the sets stay alike. */
function removeQuestion(index) {
    const paper = activePaper();
    if (papersBusy) return;
    if (paper.sets.length > 1 && !confirm(`Remove Q${index + 1} from all ${paper.sets.length} sets?`)) return;
    paper.sets.forEach(s => s.questions.splice(index, 1));
    renderPapers();
    savePaper(paper);
}

/** Adds hand-picked questions: as they are to Set A, as variations to the other sets. */
function addSelectedToPaper() {
    const paper = activePaper();
    const picked = [...document.querySelectorAll('#output .question-checkbox:checked')]
        .map(cb => window.generatedQuestionsRaw[parseInt(cb.dataset.index, 10)]);
    if (!paper || !picked.length) {
        alert(paper ? 'Select at least one question.' : 'Create or select a paper first.');
        return;
    }
    const school = document.getElementById('school').value;
    if (school !== paper.school) {
        alert(`These are ${school} questions, but "${paper.name}" is a ${paper.school} paper.`);
        return;
    }

    whileBusy(async () => {
        // Work out every set first, so a failure cannot leave the sets different
        const additions = [picked];
        for (const set of paper.sets.slice(1)) {
            additions.push(await varyQuestions(picked, [...set.questions, ...additions.flat()]));
        }
        const order = paper.plan.map(p => p.concept);
        paper.sets.forEach((set, i) => additions[i].forEach(q => insertByConcept(set.questions, q, order)));
        document.querySelectorAll('#output .question-checkbox, #selectAllCheckbox').forEach(cb => { cb.checked = false; });
        updateSelectedCount();
        await savePaper(paper);
    }).then(() => {
        const problem = document.getElementById('paperMessage');
        alert(problem.hidden ? `${picked.length} added to "${paper.name}".` : problem.textContent);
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

// ---- Show ----

function renderPapers() {
    const paper = activePaper();
    const untranslated = paper && paperLang !== 'en'
        && paper.sets.some(s => s.questions.some(q => !(translated.get(q) || {})[paperLang]));
    if (untranslated && !papersBusy) {
        // A new or changed question: get its text first, then show the paper
        whileBusy(async () => {
            try {
                await translateQuestions(paper.sets.flatMap(s => s.questions), paperLang);
            } catch (e) {
                paperLang = 'en';
                throw e;
            }
        });
        return;
    }
    renderPaperList();
    if (!untranslated) renderActivePaper();
    updateActivePaperLabel();
}

function renderPaperList() {
    document.getElementById('paperList').innerHTML = papers.map(p => `
        <div class="paper-chip ${p.id === activePaperId ? 'active' : ''}">
            <button class="paper-open" onclick="selectPaper('${p.id}')">
                ${escapeHtml(p.name)}
                <small>${new Date(p.createdAt).toLocaleDateString()} · ${p.sets.length} ${p.sets.length === 1 ? 'set' : 'sets'}</small>
            </button>
            <button class="delete-paper" aria-label="Delete ${escapeHtml(p.name)}" onclick="deletePaper('${p.id}')">×</button>
        </div>`).join('') || '<span class="paper-hint">No papers yet.</span>';
}

function renderActivePaper() {
    const paper = activePaper();
    document.getElementById('noPaperPlaceholder').style.display = paper ? 'none' : '';
    document.getElementById('activePaperContents').style.display = paper ? '' : 'none';
    if (!paper) return;

    const set = paper.sets[activeSetIndex];
    document.getElementById('paperLang').value = paperLang;
    document.getElementById('activePaperTitleDisplay').textContent = paper.name;
    document.getElementById('activePaperStats').textContent =
        `${cachedSchoolLabels[paper.school] || paper.school} · ${set.questions.length} questions in each set`;

    // Sets
    document.getElementById('paperSetTabs').innerHTML = paper.sets.map((s, i) =>
        `<button class="set-btn ${i === activeSetIndex ? 'active' : ''}" onclick="selectSet(${i})">Set ${s.name}</button>`).join('')
        + (paper.sets.length < MAX_SETS && set.questions.length
            ? '<button class="set-btn add" onclick="addSet()">+ Add a set</button>' : '');

    // Compared with the blueprint
    const have = concept => set.questions.filter(q => q.concept === concept).length;
    const planned = paper.plan.map(p => p.concept);
    const extra = [...new Set(set.questions.map(q => q.concept))].filter(c => !planned.includes(c));
    document.getElementById('paperProgressGrid').innerHTML =
        [...paper.plan, ...extra.map(concept => ({ concept, count: 0 }))].map(({ concept, count }) => `
            <span class="plan-chip ${have(concept) === count ? 'ok' : 'off'}">${escapeHtml(conceptTitle(concept))}
                ${have(concept) === count ? count : `${have(concept)} of ${count}`}</span>`).join('');

    // Questions
    const showAnswers = document.getElementById('paperShowAnswers').checked;
    let lastConcept = null;
    document.getElementById('paperQuestionsContainer').innerHTML = set.questions.map((original, i) => {
        const q = inLanguage(original, paperLang);
        const heading = q.concept === lastConcept ? '' : `<div class="paper-concept-title">${escapeHtml(conceptTitle(q.concept))}</div>`;
        lastConcept = q.concept;
        return `${heading}
            <div class="paper-question-item">
                <div class="pq-content">
                    <strong>Q${i + 1}.</strong> ${escapeHtml(q.question).replace(/\n/g, '<br>')}
                    <div class="pq-options">${q.displayOptions.map(o =>
                        `<span class="${showAnswers && o.letter === q.correctLetter ? 'correct' : ''}">${o.letter}) ${escapeHtml(o.text)}</span>`).join('')}</div>
                    <div class="pq-meta">${escapeHtml(q.difficulty)}</div>
                </div>
                <div class="pq-actions">
                    <button onclick="changeQuestion(${i})" title="New names and numbers, only in this set">Change</button>
                    <button class="danger" onclick="removeQuestion(${i})" title="Remove from every set">Remove</button>
                </div>
            </div>`;
    }).join('') || `<div class="no-paper-placeholder"><p>This paper is empty. In "Generate Questions", select the questions you want and press "Add to Paper".</p></div>`;

    document.getElementById('paperDownloadBar').style.display = set.questions.length ? '' : 'none';
    document.getElementById('printSetBtn').textContent = `Print Set ${set.name}`;
    document.getElementById('printAllBtn').hidden = paper.sets.length < 2;
}

/** The "Add to Paper" bar in the Generate tab. */
function updateActivePaperLabel() {
    const paper = activePaper();
    document.getElementById('activePaperLabel').textContent = paper ? paper.name : 'None';
    const canAdd = Boolean(paper && window.generatedQuestionsRaw && window.generatedQuestionsRaw.length);
    document.getElementById('addToPaperBar').classList.toggle('visible', canAdd);
    document.getElementById('selectAllRow').classList.toggle('visible', canAdd);
    document.getElementById('output').classList.toggle('can-select', canAdd);
}
