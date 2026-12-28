// ============================================================================
// BLUEPRINT EDITOR (Setup > Schools and blueprints)
// ============================================================================
// Edits a copy in "blueprintDraft" and sends it to the server on save.

let blueprintChanged = false;
let editingSchool = null; // its code, or null for a new school
let blueprintDraft = [];  // [{ concept, slots: [{ ruleId, difficulty, count }] }], ruleId '' for any type

/** "Percentage — Marks" is only "Marks" under the heading Percentages. */
const shortName = type => type.name.replace(/^.+? — /, '');
const typesOf = concept => questionTypes.filter(r => r.concept === concept);

const levelsIn = types => LEVELS.filter(level => types.some(t => t.difficulties.includes(level)));

/** The levels a row can have: of its question type, or of any type in the concept. */
const levelsFor = (concept, ruleId) => levelsIn(ruleId ? questionTypes.filter(t => t.id === ruleId) : typesOf(concept));

function loadBlueprint(blueprint = {}) {
    blueprintDraft = Object.entries(blueprint).map(([concept, slots]) => ({
        concept,
        slots: slots.map(({ ruleId = '', difficulty, count = 1 }) => ({ ruleId, difficulty, count }))
    }));
    renderBlueprint();
}

function renderBlueprint() {
    document.getElementById('blueprintConcepts').innerHTML = blueprintDraft.map((c, i) => {
        const rows = c.slots.map((s, j) => {
            const types = typesOf(c.concept).map(t => [t.id, shortName(t)]);
            if (s.ruleId && !types.some(([id]) => id === s.ruleId)) {
                // Types fixed in older blueprints may belong to another concept
                const other = questionTypes.find(t => t.id === s.ruleId);
                types.push([s.ruleId, other ? shortName(other) : 'Not here any more, choose another']);
            }
            const levels = levelsFor(c.concept, s.ruleId);
            if (!levels.includes(s.difficulty)) levels.push(s.difficulty);
            return `
            <div class="admin-slot-row">
                <select aria-label="Question type" data-create="createTypeHere" data-create-label="New question type" data-row="${i} ${j}" onchange="chooseType(${i}, ${j}, this.value)">
                    ${[['', 'Any question type'], ...types].map(([id, name]) => `<option value="${escapeHtml(id)}" ${id === s.ruleId ? 'selected' : ''}>${escapeHtml(name)}</option>`).join('')}
                </select>
                <select class="level ${escapeHtml(s.difficulty)}" aria-label="Difficulty level" onchange="chooseLevel(${i}, ${j}, this.value)">
                    ${levels.map(l => `<option value="${escapeHtml(l)}" ${l === s.difficulty ? 'selected' : ''}>${upperFirst(escapeHtml(l))}</option>`).join('')}
                </select>
                <input type="number" min="1" max="60" value="${s.count}" aria-label="Number of questions"
                    onchange="changeCount(${i}, ${j}, this)">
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

/** Keeps the level of the row, when the type has it. */
function chooseType(i, j, ruleId) {
    const { concept, slots } = blueprintDraft[i];
    const levels = levelsFor(concept, ruleId);
    slots[j].ruleId = ruleId;
    if (!levels.includes(slots[j].difficulty)) [slots[j].difficulty] = levels;
    blueprintEdited();
}

function chooseLevel(i, j, level) {
    blueprintDraft[i].slots[j].difficulty = level;
    blueprintEdited();
}

/** Drawing the rows again here would lose a click on a button. */
function changeCount(i, j, input) {
    input.value = blueprintDraft[i].slots[j].count = Math.min(60, Math.max(1, Math.round(input.value) || 1));
    blueprintChanged = true;
    showTotals();
}

function addSlot(i) {
    const { concept, slots } = blueprintDraft[i];
    slots.push({ ruleId: '', difficulty: levelsFor(concept)[0], count: 1 });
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
    const { difficulties: [difficulty] } = questionTypes.find(t => t.id === id); // its usual level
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
    loadBlueprint(school ? schools[school].blueprint : {});
    blueprintChanged = true;
}

// ---- Schools ----

function renderSchools() {
    document.getElementById('schoolList').innerHTML = Object.entries(schools).map(([id, { label }]) => {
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
    editingSchool = schools[id] ? id : null;
    const { fullName = '', blueprint } = schools[id] || {};
    document.getElementById('editorTitle').textContent = editingSchool ? schoolLabel(id) : 'Add school';
    document.getElementById('schoolCode').value = editingSchool || '';
    document.getElementById('schoolCode').disabled = Boolean(editingSchool);
    document.getElementById('schoolName').value = fullName;
    document.getElementById('copyFromField').hidden = Boolean(editingSchool);
    document.getElementById('copyFrom').innerHTML = '<option value="">Nothing, start empty</option>'
        + Object.entries(schools).map(([code, s]) => `<option value="${code}">${escapeHtml(s.label)}</option>`).join('');
    loadBlueprint(blueprint);
}

async function saveSchool() {
    const code = document.getElementById('schoolCode').value.trim().toUpperCase();
    const fullName = document.getElementById('schoolName').value.trim();
    if (!fullName) return toast('Give the school a name.', 'error');
    if (!/^[A-Z0-9_]+$/.test(code)) return toast('Give the school a short code of letters and numbers, such as SOE.', 'error');
    if (!editingSchool && schools[code]) return toast(`There is already a school with the code ${code}.`, 'error');

    const blueprint = Object.fromEntries(blueprintDraft.map(c => [c.concept,
        c.slots.map(({ ruleId, difficulty, count }) => ({ difficulty, count, ...(ruleId && { ruleId }) }))]));
    // The name in lists follows from the other two
    const label = fullName.toUpperCase() === code ? fullName : `${fullName} (${code})`;
    try {
        await adminJson(`/api/admin/schools/${code}`, { method: 'PUT', body: JSON.stringify({ label, fullName, blueprint }) });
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

async function showSetup(section = isAdmin() ? 'schools' : 'questions', id) {
    if (!isAdmin()) section = 'questions';
    document.querySelectorAll('[data-admin]').forEach(el => { el.hidden = !isAdmin(); });
    document.querySelectorAll('[data-user]').forEach(el => { el.hidden = isAdmin(); });
    document.getElementById('adminUserInfo').textContent = me.email;
    document.getElementById('logoutBtn').hidden = !me.email;
    document.querySelectorAll('.subtab').forEach(b =>
        b.classList.toggle('active', b.dataset.section === (section === 'school' ? 'schools' : section)));
    document.querySelectorAll('.admin-part').forEach(p => { p.hidden = p.id !== `setup-${section}`; });
    if (section === 'schools') renderSchools();
    if (section === 'school') openSchool(id);
    if (section === 'questions') renderTypes();
    if (section === 'people') openPeople();
    try {
        const { database } = await askServer('/api/health');
        showPageMessage(database ? '' : 'The database cannot be reached, so changes in Setup cannot be saved now.');
    } catch {
        showPageMessage(navigator.onLine ? 'The server cannot be reached, so changes in Setup cannot be saved now.' : '');
    }
}
