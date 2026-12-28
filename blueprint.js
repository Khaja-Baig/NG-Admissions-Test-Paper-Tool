// ============================================================================
// BLUEPRINT EDITOR (in the Admin tab)
// ============================================================================
// Edits a copy in "blueprintDraft" and sends it to the server on save.

let blueprintDraft = [];  // [{ concept, label, slots: [{ ruleId, difficulty, count }] }]

const DIFFICULTIES = ['easy', 'medium', 'hard'];
const typesOf = concept => adminRulesCache.filter(r => r.concept === concept);
const allConcepts = () => [...new Set([...adminRulesCache.map(r => r.concept), ...blueprintDraft.map(c => c.concept)])];

function difficultiesOf(concept, ruleId) {
    const types = ruleId ? adminRulesCache.filter(r => r.id === ruleId) : typesOf(concept);
    const found = new Set(types.flatMap(t => t.difficulties));
    return [...DIFFICULTIES.filter(d => found.has(d)), ...[...found].filter(d => !DIFFICULTIES.includes(d))];
}

function loadBlueprint(concepts) {
    blueprintDraft = Object.entries(concepts || {}).map(([concept, c]) => ({
        concept,
        label: c.displayLabel || conceptTitle(concept),
        slots: (c.slots || []).map(s => ({ ruleId: s.ruleId || '', difficulty: s.difficulty, count: s.count || 1 }))
    }));
    renderBlueprint();
}

function renderBlueprint() {
    const option = (value, text, selected) =>
        `<option value="${escapeHtml(value)}" ${value === selected ? 'selected' : ''}>${escapeHtml(text)}</option>`;
    const used = blueprintDraft.map(c => c.concept);

    document.getElementById('adminConceptsList').innerHTML = blueprintDraft.map((c, i) => {
        // Types fixed in older blueprints may belong to another concept
        const own = typesOf(c.concept);
        const rows = c.slots.map((s, j) => {
            const types = own.some(t => t.id === s.ruleId) ? own : [...own, ...adminRulesCache.filter(t => t.id === s.ruleId)];
            return `
            <div class="admin-slot-row">
                <select aria-label="Question type" onchange="editSlot(${i}, ${j}, 'ruleId', this.value)">
                    ${option('', 'Any question type', s.ruleId)}${types.map(t => option(t.id, t.name, s.ruleId)).join('')}
                </select>
                <select aria-label="Difficulty" onchange="editSlot(${i}, ${j}, 'difficulty', this.value)">
                    ${difficultiesOf(c.concept, s.ruleId).map(d => option(d, d, s.difficulty)).join('')}
                </select>
                <input type="number" min="1" max="60" value="${s.count}" aria-label="Number of questions"
                    onchange="editSlot(${i}, ${j}, 'count', parseInt(this.value, 10) || 1)">
                <button class="admin-slot-remove" aria-label="Remove row" onclick="removeSlot(${i}, ${j})">✕</button>
            </div>`;
        }).join('');
        const total = c.slots.reduce((n, s) => n + s.count, 0);
        return `
        <div class="admin-concept-block">
            <div class="admin-concept-block-header">
                <select aria-label="Concept" onchange="changeConcept(${i}, this.value)">
                    ${allConcepts().filter(k => k === c.concept || !used.includes(k)).map(k => option(k, conceptTitle(k), c.concept)).join('')}
                </select>
                <input type="text" aria-label="Name on screen" value="${escapeHtml(c.label)}" onchange="blueprintDraft[${i}].label = this.value.trim()">
                <span class="concept-total">${total} ${total === 1 ? 'question' : 'questions'}</span>
                <button class="admin-btn-sm" aria-label="Move up" ${i ? '' : 'disabled'} onclick="moveConcept(${i}, -1)">↑</button>
                <button class="admin-btn-sm" aria-label="Move down" ${i < blueprintDraft.length - 1 ? '' : 'disabled'} onclick="moveConcept(${i}, 1)">↓</button>
                <button class="admin-btn-sm danger" aria-label="Remove concept" onclick="removeConcept(${i})">✕</button>
            </div>
            ${rows}
            <button class="admin-btn-sm" onclick="addSlot(${i})">+ Add questions</button>
        </div>`;
    }).join('');

    const total = blueprintDraft.reduce((n, c) => n + c.slots.reduce((m, s) => m + s.count, 0), 0);
    document.getElementById('blueprintTotal').textContent = `${total} questions in the paper`;
    document.getElementById('addConceptBtn').disabled = allConcepts().every(k => used.includes(k));
}

function editSlot(i, j, field, value) {
    const { concept, slots } = blueprintDraft[i];
    slots[j][field] = value;
    const levels = difficultiesOf(concept, slots[j].ruleId);
    if (!levels.includes(slots[j].difficulty)) slots[j].difficulty = levels[0];
    renderBlueprint();
}

function addSlot(i) {
    const { concept, slots } = blueprintDraft[i];
    slots.push({ ruleId: '', difficulty: difficultiesOf(concept, '')[0], count: 1 });
    renderBlueprint();
}

function removeSlot(i, j) {
    blueprintDraft[i].slots.splice(j, 1);
    renderBlueprint();
}

function adminAddConcept() {
    const used = blueprintDraft.map(c => c.concept);
    const concept = allConcepts().find(k => !used.includes(k));
    blueprintDraft.push({ concept, label: conceptTitle(concept), slots: [] });
    addSlot(blueprintDraft.length - 1);
}

function changeConcept(i, concept) {
    blueprintDraft[i] = { concept, label: conceptTitle(concept), slots: [] };
    addSlot(i);
}

function removeConcept(i) {
    blueprintDraft.splice(i, 1);
    renderBlueprint();
}

function moveConcept(i, by) {
    const [moved] = blueprintDraft.splice(i, 1);
    blueprintDraft.splice(i + by, 0, moved);
    renderBlueprint();
}

async function adminSaveSchool() {
    const schoolId = document.getElementById('adminSchoolId').value.trim().toUpperCase();
    const label = document.getElementById('adminSchoolLabel').value.trim();
    const fullName = document.getElementById('adminSchoolFullName').value.trim();
    if (!schoolId) { adminToast('School ID is required', 'error'); return; }
    if (!label) { adminToast('Label is required', 'error'); return; }

    const concepts = Object.fromEntries(blueprintDraft.map(c => [c.concept, {
        displayLabel: c.label || conceptTitle(c.concept),
        slots: c.slots.map(({ ruleId, difficulty, count }) => ({ difficulty, count, ...(ruleId && { ruleId }) }))
    }]));

    try {
        const res = await adminFetch(`${API}/api/admin/schools/${schoolId}`, {
            method: 'PUT',
            body: JSON.stringify({ label, fullName: fullName || label, concepts })
        });
        const data = await res.json();
        if (!res.ok) {
            adminToast(data.error || 'Failed to save', 'error');
            return;
        }
        adminToast(`School "${schoolId}" saved`);
        adminCloseEditor();
        await loadAdminData();
        await reloadMainCaches();
    } catch (e) {
        adminToast('Save failed: ' + e.message, 'error');
    }
}
