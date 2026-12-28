// ============================================================================
// QUESTION TYPES (Setup > Question types)
// ============================================================================
// Lists every question type, to see and test. Admins make new ones from a blueprint,
// the others from here (maker.js).

function renderTypes() {
    const keys = [...new Set(questionTypes.map(t => t.concept))];
    const open = new Set([...document.querySelectorAll('#typeList details[open]')].map(d => d.dataset.concept));
    document.getElementById('typeList').innerHTML = keys.map(concept => `
        <details data-concept="${escapeHtml(concept)}" ${open.has(concept) ? 'open' : ''}>
            <summary><b class="dot" style="${colourOf(concept)}">${escapeHtml(conceptTitle(concept))}</b> <span class="hint">${plural(typesOf(concept).length, 'type')}</span></summary>
            ${typesOf(concept).map(t => `
                <div class="type-row">
                    <div>${escapeHtml(shortName(t))} ${t.added ? `<span class="badge">${t.own ? 'Your logic' : 'Made with AI'}</span>` : ''}
                        <p class="hint">${escapeHtml(t.description || '')}</p></div>
                    <span class="hint">${t.difficulties.map(escapeHtml).join(', ')}</span>
                    <button class="small" onclick="stressType('${escapeHtml(t.id)}', this)">See and test</button>
                    ${t.added && isAdmin() ? `<button class="small danger" onclick="deleteType('${escapeHtml(t.id)}')">Delete</button>` : ''}
                </div>`).join('')}
            ${isAdmin() ? `<div class="concept-words">
                <label>Title on English papers
                    <input type="text" maxlength="100" value="${escapeHtml(conceptTitle(concept))}"></label>
                <label>Explanation before the questions, on English papers
                    <textarea rows="5">${escapeHtml(concepts[concept].explanation.en.join('\n'))}</textarea></label>
                <p class="hint">Without an explanation, the title is not printed. Hindi and Marathi papers have their own text.</p>
                <button class="small" onclick="saveConceptWords(this)">Save title and explanation</button>
            </div>` : `<button class="small" data-concept="${escapeHtml(concept)}" onclick="openMaker({ concept: this.dataset.concept })">+ New question type</button>`}
        </details>`).join('');
}

async function saveConceptWords(button) {
    const box = button.closest('details');
    const { concept } = box.dataset;
    const title = box.querySelector('input').value.trim() || concept;
    const text = box.querySelector('textarea').value.trimEnd();
    try {
        await adminJson(`/api/admin/concepts/${encodeURIComponent(concept)}`, {
            method: 'PUT', body: JSON.stringify({ title, explanation: text ? text.split('\n') : [] })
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
