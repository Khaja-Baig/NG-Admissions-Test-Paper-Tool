// ============================================================================
// QUESTION TYPES (Setup > Question types)
// ============================================================================
// Lists every question type, and makes new ones with Claude: the server writes and
// checks a draft, and a person looks at examples in each language and approves it.

let aiReady = false;
let aiJob = null;        // id of the draft on screen
let aiView = null;       // what the server said about it
let aiLang = 'en';
const NEW_CONCEPT = '__new__';
const AI_LANGUAGES = { en: 'English', hi: 'हिन्दी', mr: 'मराठी' };

// ---- The list ----

function renderTypes() {
    const concepts = [...new Set(questionTypes.map(r => r.concept))];
    const open = new Set([...document.querySelectorAll('#typeList details[open]')].map(d => d.dataset.concept));
    document.getElementById('typeList').innerHTML = concepts.map(concept => `
        <details data-concept="${escapeHtml(concept)}" ${open.has(concept) ? 'open' : ''}>
            <summary><b>${escapeHtml(conceptTitle(concept))}</b> <span class="hint">${plural(typesOf(concept).length, 'type')}</span></summary>
            ${typesOf(concept).map(t => `
                <div class="type-row">
                    <div>${escapeHtml(t.name)} ${t.added ? '<span class="badge">Made with AI</span>' : ''}
                        <p class="hint">${escapeHtml(t.description || '')}</p></div>
                    <span class="hint">${t.difficulties.map(escapeHtml).join(', ')}</span>
                    <button class="small" onclick="showTypeExample('${escapeHtml(t.id)}', this)">Example</button>
                    ${t.added ? `<button class="small danger" onclick="deleteType('${escapeHtml(t.id)}')">Delete</button>` : ''}
                </div>`).join('')}
            <div class="concept-words">
                <label>Title on English papers
                    <input type="text" maxlength="100" value="${escapeHtml(conceptTitle(concept))}"></label>
                <label>Explanation before the questions, on English papers
                    <textarea rows="5">${escapeHtml(((displayConfig.conceptExplanations || {})[concept] || []).join('\n'))}</textarea></label>
                <p class="hint">Without an explanation, the title is not printed. Hindi and Marathi papers have their own text.</p>
                <button class="small" onclick="saveConceptWords(this)">Save title and explanation</button>
            </div>
        </details>`).join('');

    document.getElementById('aiMissing').hidden = aiReady;
    document.getElementById('aiForm').hidden = !aiReady;
    const select = document.getElementById('aiConcept');
    const chosen = select.value;
    select.innerHTML = concepts.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(conceptTitle(c))}</option>`).join('')
        + `<option value="${NEW_CONCEPT}">New concept…</option>`;
    if ([...select.options].some(o => o.value === chosen)) select.value = chosen;
    aiConceptChanged();
}

async function saveConceptWords(button) {
    const box = button.closest('details');
    const { concept } = box.dataset;
    const title = box.querySelector('input').value.trim() || concept;
    const text = box.querySelector('textarea').value.trimEnd();
    try {
        await adminJson('/api/admin/display-config', {
            method: 'PUT',
            body: JSON.stringify({
                conceptDisplayTitles: { ...displayConfig.conceptDisplayTitles, [concept]: title },
                conceptExplanations: { ...displayConfig.conceptExplanations, [concept]: text ? text.split('\n') : [] }
            })
        });
        await loadServerData();
        renderTypes();
        toast('Saved');
    } catch (e) {
        toast(e.message, 'error');
    }
}

async function showTypeExample(id, button) {
    try {
        const { question } = await postJson(`/api/rules/${id}/generate`, {});
        const row = button.closest('.type-row');
        const old = row.querySelector('.type-example');
        if (old) old.remove();
        row.insertAdjacentHTML('beforeend', `
            <div class="type-example"><p>${escapeHtml(question.question)}</p>
            ${optionsHtml(question, true)}</div>`);
        button.textContent = 'Another';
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

// ---- Making one with Claude ----

function aiConceptChanged() {
    document.getElementById('aiNewConceptField').hidden = document.getElementById('aiConcept').value !== NEW_CONCEPT;
}

function aiCreate() {
    const chosen = document.getElementById('aiConcept').value;
    const concept = chosen === NEW_CONCEPT ? document.getElementById('aiNewConcept').value.trim() : chosen;
    const request = document.getElementById('aiRequest').value.trim();
    if (!concept) return toast('Give the new concept a name.', 'error');
    if (!request) return toast('Describe the question, or paste a sample.', 'error');
    return aiRun({ concept, request });
}

function aiChange() {
    const request = document.getElementById('aiChangeText').value.trim();
    if (!request) return toast('Write what should change.', 'error');
    return aiRun({ from: aiJob, request });
}

/** Starts a job and shows how it is going until it is done. */
async function aiRun(body) {
    const progress = document.getElementById('aiProgress');
    const start = document.getElementById('aiStart');
    const say = text => { progress.textContent = `${text}. This can take a few minutes.`; };
    document.getElementById('aiDraft').hidden = true;
    progress.hidden = false;
    start.disabled = true;
    say('Starting');
    try {
        const { job } = await adminJson('/api/admin/question-types/drafts', { method: 'POST', body: JSON.stringify(body) });
        let view;
        let misses = 0;
        do {
            await new Promise(r => setTimeout(r, 1500));
            try {
                view = await adminJson(`/api/admin/question-types/drafts/${job}`);
                misses = 0;
            } catch (e) {
                if (++misses >= 4) throw e; // a short break in the connection is no problem
            }
            if (view) say(view.step || 'Working');
        } while (!view || view.status === 'working');
        if (view.status === 'failed') throw new Error(view.error);
        aiJob = job;
        aiView = view;
    } catch (e) {
        document.getElementById('aiDraft').innerHTML = `<p class="message" role="alert">${escapeHtml(e.message)}</p>`
            + (aiView ? '<button onclick="renderDraft()">Back to the last draft</button>' : '');
        document.getElementById('aiDraft').hidden = false;
        return;
    } finally {
        progress.hidden = true;
        start.disabled = false;
    }
    renderDraft();
}

function renderDraft() {
    const { type, examples, notes, solved } = aiView;
    const info = type.conceptInfo;
    const el = document.getElementById('aiDraft');
    el.innerHTML = `
        <div class="paper-head">
            <div><h2>${escapeHtml(type.name)}</h2>
                <p class="hint">${escapeHtml(type.description)} Levels: ${type.difficulties.map(escapeHtml).join(', ')}.</p></div>
            <div class="subtabs">${Object.entries(AI_LANGUAGES).map(([lang, name]) =>
                `<button class="subtab ${lang === aiLang ? 'active' : ''}" onclick="aiLang = '${lang}'; renderDraft()">${name}</button>`).join('')}</div>
        </div>
        <ul class="hint">
            <li>The answers are calculated by the tool, not by the AI.</li>
            <li>A second AI solved ${solved} questions from the wording alone and got the same answers.</li>
            ${notes.map(n => `<li><strong>Look at this:</strong> ${escapeHtml(n)}</li>`).join('')}
        </ul>
        ${info ? `<h3>${escapeHtml(info.title[aiLang])}</h3>${info.explanation[aiLang].map(p => `<p>${escapeHtml(p)}</p>`).join('')}` : ''}
        ${examples.map((e, i) => questionHtml(e[aiLang], i + 1, {
            showAnswer: true, after: `<div class="pq-actions"><span class="level">${escapeHtml(e.difficulty)}</span></div>`
        })).join('')}
        <button class="small" onclick="aiMoreExamples()">Show other examples</button>
        <div class="field">
            <label for="aiChangeText">Something to change?</label>
            <textarea id="aiChangeText" rows="2" maxlength="4000" placeholder="e.g. Use smaller numbers in the easy level. The Marathi sentence should say …"></textarea>
        </div>
        <p class="hint">Read the examples in every language before you approve. Someone who reads Hindi and Marathi well should check those two.</p>
        <div class="actions end">
            <button onclick="aiDiscard()">Discard</button>
            <button onclick="aiChange()">Change it</button>
            <button class="primary" id="aiApproveBtn" onclick="aiApprove()">Approve and use in papers</button>
        </div>`;
    el.hidden = false;
}

async function aiMoreExamples() {
    try {
        const typed = document.getElementById('aiChangeText').value;
        aiView = await adminJson(`/api/admin/question-types/drafts/${aiJob}`);
        renderDraft();
        document.getElementById('aiChangeText').value = typed;
    } catch (e) {
        toast(e.message, 'error');
    }
}

function aiDiscard() {
    aiJob = aiView = null;
    document.getElementById('aiDraft').hidden = true;
}

async function aiApprove() {
    document.getElementById('aiApproveBtn').disabled = true;
    try {
        const saved = await adminJson(`/api/admin/question-types/drafts/${aiJob}/approve`, { method: 'POST' });
        aiDiscard();
        document.getElementById('aiRequest').value = '';
        await loadServerData();
        renderTypes();
        toast(`"${saved.name}" is ready. Add it to a school's blueprint to use it.`);
    } catch (e) {
        document.getElementById('aiApproveBtn').disabled = false;
        toast(e.message, 'error');
    }
}
