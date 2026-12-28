// ============================================================================
// SETS: making a new one, and checking them all
// ============================================================================
// Two ways to a new set:
//   new   the same question types as Set A, with names and numbers no set has yet
//   mix   no new questions: Q1 from one set, Q2 from another...

let setKind = 'new';
let setsToAdd = 1;

const regularSets = paper => paper.sets.filter(s => !s.mix);
const freeLetters = paper => Array.from({ length: MAX_SETS }, (_, i) => setLetter(i)).filter(l => !paper.sets.some(s => s.name === l));
const inWords = list => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list.join(''));

// ---- The dialog ----

function openSetDialog() {
    const regular = regularSets(activePaper());
    setKind = 'new';
    setsToAdd = 1;
    document.getElementById('mixChoice').disabled = regular.length < 2;
    document.getElementById('mixHint').textContent = regular.length < 2
        ? 'You need at least two sets first.'
        : 'No new questions. Each one is picked from the sets you have, evenly.';
    document.getElementById('mixFrom').innerHTML = regular.map(s =>
        `<label class="chip"><input type="checkbox" name="mixSet" value="${s.name}" checked onchange="renderSetDialog()"><span>${s.name}</span></label>`).join('');
    renderSetDialog();
    document.getElementById('setDialog').showModal();
}

function chooseKind(kind) {
    setKind = kind;
    renderSetDialog();
}

function changeSetsToAdd(by) {
    setsToAdd = Math.min(freeLetters(activePaper()).length, Math.max(1, setsToAdd + by));
    renderSetDialog();
}

const mixSources = () => [...document.querySelectorAll('[name=mixSet]:checked')].map(el => el.value);

function renderSetDialog() {
    document.querySelectorAll('#setDialog .choice').forEach(el => el.setAttribute('aria-pressed', el.dataset.kind === setKind));
    document.getElementById('mixFromField').hidden = setKind !== 'mix';
    document.getElementById('setsToAdd').textContent = setsToAdd;
    const letters = freeLetters(activePaper()).slice(0, setsToAdd);
    const button = document.getElementById('makeSetBtn');
    button.textContent = `Make Set ${letters.length > 3 ? `${letters[0]} to ${letters[letters.length - 1]}` : inWords(letters)}`;
    button.disabled = setKind === 'mix' && mixSources().length < 2;
}

function makeNewSets() {
    const paper = activePaper();
    const names = freeLetters(paper).slice(0, setsToAdd);
    const sources = mixSources();
    document.getElementById('setDialog').close();
    whileBusy(async () => {
        const before = [...paper.sets];
        const added = [];
        for (const name of names) {
            added.push(setKind === 'mix'
                ? await makeMix(paper, sources, added, name)
                : { name, questions: await varyQuestions(paper.sets[0].questions, [...paper.sets.slice(1), ...added].flatMap(s => s.questions)) });
        }
        paper.sets = [...paper.sets, ...added].sort((a, b) => a.name.localeCompare(b.name));
        activeSetIndex = paper.sets.indexOf(added[0]);
        await savePaper(paper);
        dealSets = names;
        comparing = false;
        toast(setKind === 'mix' ? `Set ${inWords(names)} mixed from Sets ${inWords(sources)}` : `Set ${inWords(names)} ready, with all new questions`, 'success',
            () => putSetsBack(paper, before));
    });
}

async function makeMix(paper, sources, added, name) {
    const sets = paper.sets.filter(s => sources.includes(s.name));
    const mixes = [...paper.sets, ...added].filter(s => s.mix);
    const { questions, from } = await postJson('/api/papers/mix', {
        sets: sets.map(s => s.questions.map(forServer)), mixes: mixes.map(s => s.questions.map(forServer))
    });
    return { name, mix: true, questions: questions.map((q, i) => ({ ...q, from: sets[from[i]].name })) };
}

function putSetsBack(paper, sets) {
    paper.sets = sets;
    activeSetIndex = Math.min(activeSetIndex, sets.length - 1);
    savePaper(paper);
    renderPaper();
}

function removeSet() {
    if (papersBusy) return;
    const paper = activePaper();
    const before = [...paper.sets];
    const [set] = paper.sets.splice(activeSetIndex, 1);
    activeSetIndex = Math.max(0, activeSetIndex - 1);
    renderPaper();
    savePaper(paper);
    toast(`Set ${set.name} removed`, 'success', () => putSetsBack(paper, before));
}

// ---- The check ----
// The server checks every question again from its numbers, after each change.

const questionIds = new WeakMap();
let nextQuestionId = 1;
let check = { key: '', sets: null, failed: false };

function checkKey(paper) {
    const idOf = q => {
        if (!questionIds.has(q)) questionIds.set(q, nextQuestionId++);
        return questionIds.get(q);
    };
    return paper.sets.map(s => `${s.name}${s.mix ? '*' : ''}:${s.questions.map(idOf)}`).join('|');
}

/** What the check says about a question on screen, or null while it is running. */
const checkOf = (setIndex, index) => (check.sets && check.sets[setIndex] ? check.sets[setIndex][index] : null) || null;

/** Checks the paper if it changed, and then shows it again. */
async function checkPaper(paper) {
    const key = checkKey(paper);
    if (check.key === key || !paper.sets[0].questions.length) return;
    check = { key, sets: null, failed: false };
    try {
        const { sets } = await postJson('/api/papers/check', {
            sets: paper.sets.map(s => ({ name: s.name, mix: Boolean(s.mix), questions: s.questions.map(forServer) }))
        });
        if (check.key === key) check.sets = sets;
    } catch (e) {
        if (check.key === key) check.failed = true;
    }
    if (check.key === key && activePaper() === paper) renderPaper();
}

const problemsIn = paper => paper.sets.flatMap((s, i) => s.questions.map((q, j) => ({ set: i, index: j, result: checkOf(i, j) })))
    .filter(p => p.result && p.result.problems.length);

function renderCheck(paper) {
    const el = document.getElementById('checkNote');
    el.hidden = !paper.sets[0].questions.length;
    const problems = problemsIn(paper);
    el.className = `check ${check.sets ? (problems.length ? 'bad' : 'good') : ''}`;
    if (check.failed) {
        el.innerHTML = 'This paper could not be checked. <button class="link" onclick="check.key = \'\'; renderPaper()">Try again</button>';
    } else if (!check.sets) {
        el.textContent = 'Checking every question…';
    } else if (problems.length) {
        el.innerHTML = `<p><b>${plural(problems.length, 'question')} to look at</b></p>
            <ul>${problems.slice(0, 6).map(p => `<li><button class="link" onclick="showQuestion(${p.set}, ${p.index})">Set ${paper.sets[p.set].name}, Q${p.index + 1}</button> ${escapeHtml(p.result.problems[0])}</li>`).join('')}
            ${problems.length > 6 ? `<li>and ${problems.length - 6} more</li>` : ''}</ul>
            <button class="small" onclick="fixProblems()">Give ${problems.length === 1 ? 'it' : 'them'} new numbers</button>`;
    } else {
        const total = regularSets(paper).reduce((n, s) => n + s.questions.length, 0);
        el.innerHTML = `<details><summary>${paper.sets.length > 1 ? `All ${paper.sets.length} sets` : 'This set is'} checked</summary>
            <ul><li>${plural(total, 'question')}, none repeated${paper.sets.some(s => s.mix) ? ' (mixed sets reuse them on purpose)' : ''}</li>
            <li>Every answer worked out in two ways, with the same result</li>
            <li>Whole numbers only: no fraction or decimal, also while solving</li>
            <li>Four different options each, and only one of them is right</li></ul></details>
            <button class="small" id="testBtn" onclick="openTest()">Test it yourself</button>`;
    }
}

function showQuestion(set, index) {
    selectSet(set);
    document.querySelectorAll('#paperQuestions .pq')[index].scrollIntoView({ block: 'center' });
}

function fixProblems() {
    const paper = activePaper();
    const problems = problemsIn(paper);
    whileBusy(async () => {
        for (const { set, index } of problems) {
            const { questions } = paper.sets[set];
            [questions[index]] = await varyQuestions([questions[index]], paper.sets.flatMap(s => s.questions));
        }
        await savePaper(paper);
        await checkPaper(paper);
        const left = problemsIn(paper).length;
        if (left) toast('There are no more different questions of this type. Remove a set, or swap the question.', 'error');
        else toast('Done. The whole paper is checked again.');
    });
}
