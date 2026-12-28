// ============================================================================
// BLUEPRINT EDITOR (Setup > Schools and blueprints)
// ============================================================================
// Edits a copy in "blueprintDraft" and sends it to the server on save.

let blueprintChanged = false;
let editingSchool = null; // its code, or null for a new school
let blueprintDraft = [];  // [{ concept, slots: [{ ruleId, difficulty, count }] }]

const DIFFICULTIES = ['easy', 'medium', 'hard'];
/** "Percentage — Marks" is only "Marks" under the heading Percentages. */
const shortName = type => type.name.replace(/^.+? — /, '');
const typesOf = concept => questionTypes.filter(r => r.concept === concept);

function difficultiesOf(concept, ruleId) {
    const types = ruleId ? questionTypes.filter(r => r.id === ruleId) : typesOf(concept);
    const found = new Set(types.flatMap(t => t.difficulties));
    return [...DIFFICULTIES.filter(d => found.has(d)), ...[...found].filter(d => !DIFFICULTIES.includes(d))];
}

function loadBlueprint(concepts) {
    blueprintDraft = Object.entries(concepts || {}).map(([concept, c]) => ({
        concept,
        slots: (c.slots || []).map(s => ({ ruleId: s.ruleId || '', difficulty: s.difficulty, count: s.count || 1 }))
    }));
    renderBlueprint();
}

function renderBlueprint() {
    const option = (value, text, selected) =>
        `<option value="${escapeHtml(value)}" ${value === selected ? 'selected' : ''}>${escapeHtml(text)}</option>`;

    document.getElementById('blueprintConcepts').innerHTML = blueprintDraft.map((c, i) => {
        // Types fixed in older blueprints may belong to another concept
        const own = typesOf(c.concept);
        const rows = c.slots.map((s, j) => {
            const types = own.some(t => t.id === s.ruleId) ? own : [...own, ...questionTypes.filter(t => t.id === s.ruleId)];
            const levels = difficultiesOf(c.concept, s.ruleId);
            return `
            <div class="admin-slot-row">
                <select aria-label="Question type" data-create="createTypeHere" data-create-label="New question type" data-row="${i} ${j}" onchange="editSlot(${i}, ${j}, 'ruleId', this.value)">
                    ${option('', 'Any question type', s.ruleId)}${types.map(t => option(t.id, shortName(t), s.ruleId)).join('')}
                </select>
                ${levels.length === 1 ? `<span class="only"><span class="level ${escapeHtml(levels[0])}">${escapeHtml(levels[0])}</span></span>` : `
                <select aria-label="Difficulty" onchange="editSlot(${i}, ${j}, 'difficulty', this.value)">
                    ${levels.map(d => option(d, d, s.difficulty)).join('')}
                </select>`}
                <input type="number" min="1" max="60" value="${s.count}" aria-label="Number of questions"
                    onchange="editSlot(${i}, ${j}, 'count', parseInt(this.value, 10) || 1)">
                <button class="icon danger" aria-label="Remove row" onclick="removeSlot(${i}, ${j})">✕</button>
            </div>`;
        }).join('');
        return `
        <div class="admin-concept-block">
            <div class="admin-concept-block-header">
                <h4 class="dot" style="${colourOf(c.concept)}">${escapeHtml(conceptTitle(c.concept))}</h4>
                <span class="concept-total"></span>
                <button class="icon" aria-label="Move up" ${i ? '' : 'disabled'} onclick="moveConcept(${i}, -1)">↑</button>
                <button class="icon" aria-label="Move down" ${i < blueprintDraft.length - 1 ? '' : 'disabled'} onclick="moveConcept(${i}, 1)">↓</button>
                <button class="icon danger" aria-label="Remove concept" onclick="removeConcept(${i})">✕</button>
            </div>
            ${rows}
            <button class="small" onclick="addSlot(${i})">+ Add questions</button>
        </div>`;
    }).join('');

    showTotals();
}

function showTotals() {
    const count = c => c.slots.reduce((n, s) => n + s.count, 0);
    document.querySelectorAll('.concept-total').forEach((el, i) => { el.textContent = plural(count(blueprintDraft[i]), 'question'); });
    document.getElementById('blueprintTotal').textContent = plural(blueprintDraft.reduce((n, c) => n + count(c), 0), 'question');
}

/** Shows a change, and keeps the keyboard where it was. */
function blueprintEdited() {
    blueprintChanged = true;
    const fields = () => [...document.querySelectorAll('#blueprintConcepts :is(select, input, button)')];
    const at = fields().indexOf(document.activeElement);
    renderBlueprint();
    if (at >= 0 && fields()[at]) fields()[at].focus();
}

function editSlot(i, j, field, value) {
    const { concept, slots } = blueprintDraft[i];
    slots[j][field] = value;
    if (field === 'count') {
        // Drawing the rows again here would lose a click on a button
        blueprintChanged = true;
        showTotals();
        return;
    }
    const levels = difficultiesOf(concept, slots[j].ruleId);
    if (!levels.includes(slots[j].difficulty)) slots[j].difficulty = levels[0];
    blueprintEdited();
}

function addSlot(i) {
    const { concept, slots } = blueprintDraft[i];
    slots.push({ ruleId: '', difficulty: difficultiesOf(concept, '')[0], count: 1 });
    blueprintEdited();
}

function removeSlot(i, j) {
    blueprintDraft[i].slots.splice(j, 1);
    blueprintEdited();
}

/** The concepts that are not in the blueprint yet, or a new one. */
function addConcept(button) {
    const used = blueprintDraft.map(c => c.concept);
    const left = [...new Set(questionTypes.map(r => r.concept))].filter(k => !used.includes(k));
    openMenu(button, left.map(k => ({ value: k, text: conceptTitle(k) })), {
        onPick: concept => {
            blueprintDraft.push({ concept, slots: [] });
            addSlot(blueprintDraft.length - 1);
        },
        create: { label: 'New concept', run: typed => openMaker({ typed }) }
    });
}

/** From the list of question types in a row: a new type in the same concept. */
function createTypeHere(typed, select) {
    const [i, j] = select.dataset.row.split(' ').map(Number);
    openMaker({ concept: blueprintDraft[i].concept, typed, row: j });
}

/** Puts a type that was just made in the blueprint on screen. */
function useNewType({ id, concept }, row) {
    const [difficulty] = difficultiesOf(concept, id);
    let block = blueprintDraft.find(c => c.concept === concept);
    if (!block) blueprintDraft.push(block = { concept, slots: [] });
    // In the row it was made from, when that one was still open
    if (block.slots[row] && !block.slots[row].ruleId) block.slots[row] = { ...block.slots[row], ruleId: id, difficulty };
    else block.slots.push({ ruleId: id, difficulty, count: 1 });
    blueprintEdited();
}

function removeConcept(i) {
    blueprintDraft.splice(i, 1);
    blueprintEdited();
}

function moveConcept(i, by) {
    const [moved] = blueprintDraft.splice(i, 1);
    blueprintDraft.splice(i + by, 0, moved);
    blueprintEdited();
}

/** A new school often has nearly the same blueprint as another one. */
function copyBlueprint(school) {
    loadBlueprint(school ? schoolConfigs[school] : {});
    blueprintChanged = true;
}

// ---- Schools ----

function renderSchools() {
    document.getElementById('schoolList').innerHTML = schools.map(({ id, label }) => {
        const plan = planFor(id);
        return `
            <div class="type-row">
                <div><b>${escapeHtml(label)}</b>
                    <p class="hint">${plural(plan.reduce((n, p) => n + p.count, 0), 'question')}: ${plan.map(p => escapeHtml(conceptTitle(p.concept))).join(', ')}</p></div>
                <a class="button small" href="#setup/school/${id}" aria-label="Edit ${escapeHtml(label)}">Edit</a>
                <button class="small danger" onclick="deleteSchool('${id}')" aria-label="Delete ${escapeHtml(label)}">Delete</button>
            </div>`;
    }).join('') || '<p class="hint">No schools yet.</p>';
}

function openSchool(id) {
    editingSchool = schoolConfigs[id] ? id : null;
    document.getElementById('editorTitle').textContent = editingSchool ? schoolLabel(id) : 'Add school';
    document.getElementById('schoolCode').value = editingSchool || '';
    document.getElementById('schoolCode').disabled = Boolean(editingSchool);
    document.getElementById('schoolName').value = editingSchool ? schoolFullName(id) : '';
    document.getElementById('copyFromField').hidden = Boolean(editingSchool);
    document.getElementById('copyFrom').innerHTML = '<option value="">Nothing, start empty</option>'
        + schools.map(s => `<option value="${s.id}">${escapeHtml(s.label)}</option>`).join('');
    loadBlueprint(editingSchool ? schoolConfigs[id] : {});
}

async function saveSchool() {
    const code = document.getElementById('schoolCode').value.trim().toUpperCase();
    const fullName = document.getElementById('schoolName').value.trim();
    if (!fullName) return toast('Give the school a name.', 'error');
    if (!/^[A-Z0-9_]+$/.test(code)) return toast('Give the school a short code of letters and numbers, such as SOE.', 'error');
    if (!editingSchool && schoolConfigs[code]) return toast(`There is already a school with the code ${code}.`, 'error');

    const concepts = Object.fromEntries(blueprintDraft.map(c => [c.concept, {
        displayLabel: conceptTitle(c.concept),
        slots: c.slots.map(({ ruleId, difficulty, count }) => ({ difficulty, count, ...(ruleId && { ruleId }) }))
    }]));
    // The name in lists follows from the other two
    const label = fullName.toUpperCase() === code ? fullName : `${fullName} (${code})`;
    try {
        await adminJson(`/api/admin/schools/${code}`, { method: 'PUT', body: JSON.stringify({ label, fullName, concepts }) });
        await loadServerData();
        blueprintChanged = false;
        goTo('#setup');
        toast(`${label} saved`);
    } catch (e) {
        toast(e.message, 'error');
    }
}

async function deleteSchool(id) {
    if (!confirm(`Delete ${schoolLabel(id)} and its blueprint for everyone? This cannot be undone.`)) return;
    try {
        await adminJson(`/api/admin/schools/${id}`, { method: 'DELETE' });
        await loadServerData();
        renderSchools();
        toast('School deleted');
    } catch (e) {
        toast(e.message, 'error');
    }
}

// ---- The Setup screen ----

async function showSetup(section, id) {
    document.querySelectorAll('.subtab').forEach(b =>
        b.classList.toggle('active', b.dataset.section === (section === 'questions' ? 'questions' : 'schools')));
    document.querySelectorAll('.admin-part').forEach(p => { p.hidden = p.id !== `setup-${section}`; });
    if (section === 'schools') renderSchools();
    if (section === 'school') openSchool(id);
    if (section === 'questions') renderTypes();
    try {
        const health = await getJson('/api/health');
        showPageMessage(health.dataSource && health.dataSource.source === 'json'
            ? 'The database cannot be reached, so changes in Setup cannot be saved now.' : '');
        if (aiReady !== Boolean(health.ai)) {
            aiReady = Boolean(health.ai);
            if (section === 'questions') renderTypes();
        }
    } catch (e) {
        toast(e.message, 'error');
    }
}
