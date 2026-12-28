// ============================================================================
// TRUST: ways for a person to see for themselves that the questions are right
// ============================================================================
//   Test it yourself   solve random questions first, then see the tool's answer
//   Your own numbers   type numbers from a textbook and compare the answer
//   300 questions      try a question type hard, and look at its extremes

const closeDialog = id => document.getElementById(id).close();
const workingHtml = working => (working.length
    ? `<p class="working">${working.map(w => `<span>${escapeHtml(w)}</span>`).join(' ')}</p>` : '');

// ---- Test it yourself ----

const TEST_SIZE = 5;
let test = null; // { places: [{ set, index }], at, answer, proof, solved, wrong: [place], unclear: [place] }

function openTest() {
    startTest();
    document.getElementById('testDialog').showModal();
}

/** Random questions from different sets, one of each concept before a second of any. */
function startTest() {
    const paper = activePaper();
    const shuffle = list => list.map(x => [Math.random(), x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    const places = shuffle(paper.sets.flatMap((s, set) => (s.mix ? [] : s.questions.map((q, index) => ({ set, index, concept: q.concept })))));
    const picked = [];
    while (picked.length < TEST_SIZE && places.length) {
        const times = key => value => picked.filter(p => p[key] === value).length;
        const used = p => times('concept')(p.concept) * 10 + times('set')(p.set);
        const least = Math.min(...places.map(used));
        picked.push(...places.splice(places.findIndex(p => used(p) === least), 1));
    }
    test = { places: picked, at: 0, answer: null, proof: null, solved: 0, wrong: [], unclear: [] };
    renderTest();
}

function renderTest() {
    const paper = activePaper();
    const body = document.getElementById('testBody');
    if (test.at === test.places.length) {
        const total = test.places.length;
        const again = (title, list) => (list.length ? `<h3>${title}</h3><ul>${list.map(p =>
            `<li><button class="link" onclick="closeDialog('testDialog'); showQuestion(${p.set}, ${p.index})">Set ${paper.sets[p.set].name}, Q${p.index + 1}</button></li>`).join('')}</ul>` : '');
        body.innerHTML = `
            <div class="result"><b>You solved ${test.solved} of ${total}</b><p>${test.wrong.length
                ? `The tool was wrong in ${test.wrong.length} of ${total}.`
                : total ? `The tool was right in all ${total}.` : 'You skipped every question.'}</p></div>
            ${again('Wrong in the tool. Change or remove:', test.wrong)}
            ${again('Not clear to you. Read again, and swap if needed:', test.unclear)}
            <div class="actions end"><button onclick="startTest()">Test ${TEST_SIZE} more</button>
                <button class="primary" onclick="closeDialog('testDialog')">Done</button></div>`;
        return;
    }
    const { set, index } = test.places[test.at];
    const q = inLanguage(paper.sets[set].questions[index], paperLang);
    const done = test.answer !== null;
    const agree = test.answer === q.correctLetter;
    const checked = checkOf(set, index);
    body.innerHTML = `
        <div class="steps" aria-hidden="true">${test.places.map((_, i) => `<i class="${i < test.at || (done && i === test.at) ? 'on' : ''}"></i>`).join('')}</div>
        <p class="hint">Question ${test.at + 1} of ${test.places.length} · Set ${paper.sets[set].name}, Q${index + 1}</p>
        <p class="test-question">${escapeHtml(q.question)}</p>
        <div class="answers">${q.displayOptions.map(o => {
            const mark = !done ? '' : o.letter === q.correctLetter ? 'right' : o.letter === test.answer ? 'yours' : '';
            return `<button class="answer ${mark}" ${done ? 'disabled' : ''} onclick="answerTest('${o.letter}')"><b>${o.letter}</b> ${escapeHtml(o.text)}</button>`;
        }).join('')}</div>
        ${!done ? '<p class="hint">Solve it on paper first, then choose your answer.</p>' : `
            <p class="verdict ${agree ? 'good' : ''}">${agree ? '✓ You and the tool have the same answer.'
                : `You chose ${test.answer}. The tool's answer is ${q.correctLetter}.`} This is how it solves it:</p>
            ${checked ? workingHtml(checked.working) + reasonsHtml(checked.reasons) : ''}${agree ? '' : proofHtml()}`}
        <div class="actions end">${!done ? '<button onclick="nextTest()">Skip</button>'
            : `${agree || test.proof ? '' : '<button id="proveBtn" onclick="proveAnswer()">I think the tool is wrong</button>'}
                <button class="primary" onclick="nextTest()">Next</button>`}</div>`;
    const next = body.querySelector('.primary');
    if (next) next.focus();
}

function answerTest(letter) {
    const { set, index } = test.places[test.at];
    test.answer = letter;
    if (letter === activePaper().sets[set].questions[index].correctLetter) test.solved++;
    renderTest();
}

/**
 * The person says that the tool is wrong. Saying it changes nothing: the server solves the
 * question again from its numbers, and only a real difference counts against the tool.
 */
async function proveAnswer() {
    const place = test.places[test.at];
    const q = activePaper().sets[place.set].questions[place.index];
    const { typeId, difficulty, context, values } = q.source;
    const mine = test;
    document.getElementById('proveBtn').disabled = true;
    try {
        const [again, { sets: [[result]] }] = await Promise.all([
            postJson(`/api/types/${typeId}/try`, { difficulty, context, values }),
            postJson('/api/papers/check', { sets: [{ name: 'A', questions: [forServer(q)] }] })
        ]);
        if (mine !== test) return;
        const text = letter => q.displayOptions.find(o => o.letter === letter).text;
        const right = text(q.correctLetter);
        const same = again.answer === right && !result.problems.length;
        test.proof = { same, again: again.answer, right, yours: text(test.answer), working: result.working, problem: result.problems[0] };
        if (!same) test.wrong.push(place);
        renderTest();
    } catch (e) {
        toast(e.message, 'error');
        if (mine === test) renderTest();
    }
}

function proofHtml() {
    const { proof } = test;
    if (!proof) return '';
    if (!proof.same) {
        return `<div class="proof bad"><b>You are right to doubt it.</b> <p>${escapeHtml(proof.problem || `Solved again, the answer is ${proof.again}, not ${proof.right}.`)}
            This question is on the list at the end.</p></div>`;
    }
    const unclear = test.unclear.includes(test.places[test.at]);
    return `<div class="proof"><b>Checked again. The tool is right.</b>
        <ul><li class="yes">Solved again from the numbers: ${escapeHtml(proof.again)}</li>
        <li class="yes">Solved step by step: ${escapeHtml(proof.working.at(-1) || proof.right)}</li>
        <li class="no">Your answer, ${escapeHtml(proof.yours)}, does not come out in either way</li></ul>
        <p class="hint">Nothing in your paper changes. ${unclear ? 'Noted: you find it at the end.'
            : '<button class="link" onclick="markUnclear()">The wording is not clear to me</button>'}</p></div>`;
}

function markUnclear() {
    test.unclear.push(test.places[test.at]);
    renderTest();
}

function nextTest() {
    // A skipped question does not count
    if (test.answer === null) test.places.splice(test.at, 1); else test.at++;
    test.answer = test.proof = null;
    renderTest();
}

// ---- Your own numbers ----

let numbers = null; // { typeId, difficulty, context, values, index, question }

/** For a question in the paper. */
function editNumbers(index) {
    const { source, concept } = activePaper().sets[activeSetIndex].questions[index];
    openNumbers({ typeId: source.typeId, difficulty: source.difficulty, context: source.context, values: source.values, index, concept });
}

/** For a question type in Setup, to compare with a textbook. */
function tryNumbers(id) {
    const type = questionTypes.find(t => t.id === id);
    openNumbers({ typeId: id, difficulty: type.difficulties[0], index: null });
}

async function openNumbers(start) {
    numbers = { ...start, question: null, shown: [] };
    const inPaper = numbers.index !== null;
    document.getElementById('numbersTitle').textContent = inPaper
        ? `Change the numbers of Q${numbers.index + 1} in Set ${activePaper().sets[activeSetIndex].name}` : 'Try your own numbers';
    document.getElementById('numbersHint').textContent = inPaper
        ? 'Only this set changes. The tool works out the answer and new options.'
        : 'Put in numbers from a textbook, and see if the answer is the same.';
    document.getElementById('numbersUse').hidden = !inPaper;
    document.getElementById('numbersClose').textContent = inPaper ? 'Cancel' : 'Close';
    try {
        await showNumbers();
        document.getElementById('numbersDialog').showModal();
    } catch (e) {
        toast(e.message, 'error');
    }
}

/** New numbers from the tool: in a paper, ones that no set has. */
async function randomNumbers() {
    const button = document.getElementById('numbersRandom');
    button.disabled = true;
    try {
        if (numbers.index === null) {
            numbers.values = undefined;
        } else {
            const paper = activePaper();
            const [q] = await varyQuestions([paper.sets[activeSetIndex].questions[numbers.index]],
                [...paper.sets.flatMap(s => s.questions), ...numbers.shown]);
            numbers.shown.push(q);
            Object.assign(numbers, { values: q.source.values, context: q.source.context });
        }
        numbers.chosen = undefined;
        await showNumbers();
    } catch (e) {
        toast(e.message, 'error');
    } finally {
        button.disabled = false;
    }
}

/** The fields for the numbers, and the question with them. */
async function showNumbers() {
    const { fields } = await askNumbers();
    document.getElementById('numbersFields').innerHTML = fields.map(f => `
        <div><span>${escapeHtml(f.label)}</span>${f.choices
            ? `<select data-field="${escapeHtml(f.name)}" aria-label="${escapeHtml(f.label)}" onchange="numbersTyped()">${f.choices.map((c, i) =>
                `<option value="${i}" ${i === f.value ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}</select>`
            : `<input type="number" data-field="${escapeHtml(f.name)}" aria-label="${escapeHtml(f.label)}" value="${f.value}" oninput="numbersTyped()">`}</div>`).join('');
}

function numbersTyped() {
    numbers.question = null;
    document.getElementById('numbersUse').disabled = true;
    clearTimeout(numbersTyped.timer);
    numbersTyped.timer = setTimeout(() => {
        numbers.chosen = Object.fromEntries([...document.querySelectorAll('[data-field]')].map(el => [el.dataset.field, el.value === '' ? null : Number(el.value)]));
        askNumbers().catch(e => { document.getElementById('numbersPreview').innerHTML = `<p class="message">${escapeHtml(e.message)}</p>`; });
    }, 250);
}

/** Asks the server for the question with these numbers, and shows it. */
async function askNumbers() {
    const { typeId, difficulty, context, values, chosen } = numbers;
    const asked = numbers;
    const result = await postJson(`/api/types/${typeId}/try`, { difficulty, context, values, chosen });
    if (asked !== numbers || chosen !== numbers.chosen) return result; // typed more in the meantime
    if (!numbers.values) numbers.values = result.values;
    numbers.context = result.context;
    numbers.question = result.usable ? result.question : null;
    document.getElementById('numbersUse').disabled = !result.usable;
    document.getElementById('numbersPreview').innerHTML = `
        <p class="test-question">${escapeHtml(result.text)}</p>
        ${result.question ? optionsHtml(result.question, true) : `<p><b>Answer: ${escapeHtml(result.answer)}</b></p>`}
        ${workingHtml(result.working)}${reasonsHtml(result.reasons)}
        ${result.problems.map(p => `<p class="problem">${escapeHtml(p)}</p>`).join('')}
        ${result.notes.map(n => `<p class="hint">${escapeHtml(n)}</p>`).join('')}`;
    return result;
}

function useNumbers() {
    const { index, question, concept } = numbers;
    if (!question || papersBusy) return;
    const paper = activePaper();
    const set = paper.sets[activeSetIndex];
    const before = set.questions[index];
    closeDialog('numbersDialog');
    set.questions[index] = { ...question, concept };
    renderPaper();
    savePaper(paper);
    toast(`Q${index + 1} changed in Set ${set.name}`, 'success', () => {
        set.questions[index] = before;
        renderPaper();
        savePaper(paper);
    });
}

// ---- 300 questions of one type ----

async function stressType(id, button) {
    const type = questionTypes.find(t => t.id === id);
    button.disabled = true;
    try {
        const r = await postJson(`/api/types/${id}/stress`, {});
        document.getElementById('stressTitle').textContent = type.name;
        document.getElementById('stressBody').innerHTML = `
            <div class="check ${r.problems.length ? 'bad' : 'good'}">${r.problems.length
                ? `<b>${plural(r.problems.length, 'problem')} in ${r.made} questions:</b> ${escapeHtml(r.problems[0])}`
                : `<b>✓ ${r.made} questions made and checked, no problem found</b>`}</div>
            <p class="hint">${r.different} of them are different from each other. These are the most extreme ones. If their numbers suit your students, the ones in between do too.</p>
            ${r.extremes.map(x => `<h3>${escapeHtml(x.label)}</h3>${questionHtml(x.question, '', { showAnswer: true, under: workingHtml(x.working) + reasonsHtml(x.reasons) })}`).join('')}`;
        document.getElementById('stressTry').onclick = () => { closeDialog('stressDialog'); tryNumbers(id); };
        document.getElementById('stressDialog').showModal();
    } catch (e) {
        toast(e.message, 'error');
    } finally {
        button.disabled = false;
    }
}
