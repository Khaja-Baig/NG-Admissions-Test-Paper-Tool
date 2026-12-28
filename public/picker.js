// ============================================================================
// ADD OR SWAP A QUESTION (a dialog in the paper)
// ============================================================================
// Shows a real question of the chosen type; that one goes into Set A as it is.

let pickReplace = null;   // the question to swap, or null to add
let pickPool = [];        // ready questions of the chosen type; the first is on screen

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
    const types = typesOf(document.getElementById('pickConcept').value);
    const select = document.getElementById('pickType');
    select.innerHTML = types.map(t => `<option value="${escapeHtml(t.id)}">${escapeHtml(shortName(t))}</option>`).join('');
    if (current) {
        // Start with a type that is not in the paper, one made for the same level where possible
        const inPaper = activePaper().sets[0].questions.map(q => q.ruleId);
        const isNew = t => !inPaper.includes(t.id);
        const sameLevel = t => t.difficulties[0] === current.difficulty;
        const other = types.find(t => isNew(t) && sameLevel(t)) || types.find(isNew) || types.find(t => t.id !== current.ruleId && sameLevel(t));
        if (other) select.value = other.id;
    }
    return pickTypeChanged(current && current.difficulty);
}

/** @param {string} level  to start with; otherwise the usual one of the type */
function pickTypeChanged(level) {
    const { difficulties } = questionTypes.find(t => t.id === document.getElementById('pickType').value);
    const select = document.getElementById('pickLevel');
    select.innerHTML = LEVELS.filter(l => difficulties.includes(l)).map(l => `<option value="${l}">${upperFirst(l)}</option>`).join('');
    select.value = difficulties.includes(level) ? level : difficulties[0];
    return loadExample();
}

function pickError(text) {
    const el = document.getElementById('pickError');
    el.textContent = text;
    el.hidden = !text;
    document.getElementById('pickBtn').disabled = Boolean(text);
}

async function loadExample() {
    const chosen = () => ['pickType', 'pickLevel'].map(field => document.getElementById(field).value);
    const [id, difficulty] = chosen();
    pickPool = [];
    document.getElementById('pickBtn').disabled = true;
    try {
        const { questions } = await postJson(`/api/types/${id}/generate`, { difficulty, count: 40 });
        if (chosen().join() !== [id, difficulty].join()) return; // changed in the meantime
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
