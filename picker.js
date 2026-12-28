// ============================================================================
// ADD OR SWAP A QUESTION (a dialog in the paper)
// ============================================================================
// Shows a real question of the chosen type; that one goes into Set A as it is.

let pickReplace = null;   // the question to swap, or null to add
let pickPool = [];        // ready questions of the chosen type; the first is on screen

const LEVELS = ['easy', 'medium', 'hard'];

function openPicker(replace = null) {
    pickReplace = replace;
    const current = replace === null ? null : activePaper().sets[0].questions[replace];
    document.getElementById('pickerTitle').textContent = current ? `Swap Q${replace + 1}` : 'Add questions';
    document.getElementById('pickBtn').textContent = `${current ? 'Swap' : 'Add'}${everySet()}`;
    document.getElementById('pickCountField').hidden = Boolean(current);
    document.getElementById('pickCount').value = 1;

    const concepts = [...new Set(questionTypes.map(t => t.concept))];
    const select = document.getElementById('pickConcept');
    select.innerHTML = concepts.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(conceptTitle(c))}</option>`).join('');
    if (current && concepts.includes(current.concept)) select.value = current.concept;
    pickConceptChanged(current);
    document.getElementById('picker').showModal();
}

function pickConceptChanged(current = null) {
    const concept = document.getElementById('pickConcept').value;
    const choices = LEVELS.flatMap(level => questionTypes
        .filter(t => t.concept === concept && t.difficulties.includes(level)).map(t => ({ level, id: t.id, name: shortName(t) })));
    const select = document.getElementById('pickType');
    select.innerHTML = choices.map(c =>
        `<option value="${c.id}|${c.level}">${c.level[0].toUpperCase() + c.level.slice(1)}: ${escapeHtml(c.name)}</option>`).join('');
    if (current) {
        // Start with a type that is not in the paper, of the same level where possible
        const inPaper = activePaper().sets[0].questions.map(q => q.ruleId);
        const isNew = c => !inPaper.includes(c.id);
        const sameLevel = c => c.level === current.difficulty;
        const other = choices.find(c => isNew(c) && sameLevel(c)) || choices.find(isNew)
            || choices.find(c => c.id !== current.ruleId && sameLevel(c));
        if (other) select.value = `${other.id}|${other.level}`;
    }
    return loadExample();
}

function pickError(text) {
    const el = document.getElementById('pickError');
    el.textContent = text;
    el.hidden = !text;
    document.getElementById('pickBtn').disabled = Boolean(text);
}

async function loadExample() {
    const chosen = document.getElementById('pickType').value;
    const [id, difficulty] = chosen.split('|');
    pickPool = [];
    document.getElementById('pickBtn').disabled = true;
    try {
        const { questions } = await postJson(`/api/rules/${id}/generate-batch`, { difficulty, count: 40 });
        if (chosen !== document.getElementById('pickType').value) return; // changed in the meantime
        const { concept } = questionTypes.find(t => t.id === id);
        // The same numbers with other names would be the same question again
        const numbers = q => (q.question.match(/\d+/g) || [q.question]).join();
        const inPaper = new Set(activePaper().sets.flatMap(s => s.questions.filter(q => q.ruleId === id).map(numbers)));
        pickPool = questions.filter(q => !inPaper.has(numbers(q))).map(q => ({ ...q, concept, difficulty }));
        pickError(pickPool.length ? '' : 'Every question of this type is in the paper already.');
        showExample();
    } catch (e) {
        pickError(e.message);
    }
}

function showExample() {
    const [q] = pickPool;
    document.getElementById('pickExample').innerHTML = q ? `<p>${escapeHtml(q.question)}</p>${optionsHtml(q, true)}` : '';
}

function nextExample() {
    if (pickPool.length < 2) { loadExample(); return; }
    pickPool.push(pickPool.shift());
    showExample();
}

function usePicked() {
    const count = pickReplace === null ? parseInt(document.getElementById('pickCount').value, 10) : 1;
    const total = activePaper().sets[0].questions.length;
    if (!(count >= 1)) return pickError('Enter how many questions you want.');
    if (pickReplace === null && total + count > 60) return toast(`A paper can have 60 questions at most, this has ${total}.`, 'error');
    const picked = pickPool.slice(0, count);
    if (picked.length < count) toast(`Only ${picked.length} more questions of this type are possible.`, 'error');
    document.getElementById('picker').close();
    return whileBusy(() => putInPaper(picked, pickReplace));
}
