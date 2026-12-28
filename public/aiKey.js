// ============================================================================
// THE AI KEY (Setup, and when making a question type)
// ============================================================================
// Each person pastes a key of their own, from any company. It stays in this browser, for
// this login, and goes to the server only with a request that needs AI. The owner of the
// tool has a paid key on the server, which works for nobody else.

let paidAi = false;      // may this login use the paid key
let paidTrouble = '';    // what is wrong with the paid key
let aiKey = null;        // { key, company, name, model, models, trouble? }

const keyPlace = () => {
    const user = typeof firebase !== 'undefined' && firebase.auth().currentUser;
    return `aiKey:${user ? user.uid : 'here'}`;
};

function keepAiKey(value) {
    aiKey = value;
    try {
        if (value) localStorage.setItem(keyPlace(), JSON.stringify(value)); else localStorage.removeItem(keyPlace());
    } catch { /* it works until the page is closed */ }
    showAiKey();
}

/** Once for each login. */
async function loadAiKey() {
    try {
        aiKey = JSON.parse(localStorage.getItem(keyPlace()));
    } catch {
        aiKey = null;
    }
    paidAi = false;
    paidTrouble = '';
    showAiKey();
    try {
        ({ paid: paidAi } = await adminJson('/api/admin/ai'));
        showAiKey();
    } catch { /* without the paid key; Setup already says that the server is away */ }
}

const aiReady = () => Boolean(aiKey || paidAi);
const aiTrouble = () => (aiKey ? aiKey.trouble : paidTrouble) || '';

/** What a request that needs AI carries. Nothing for the paid key: the server has it. */
const aiForRequest = () => (aiKey ? { key: aiKey.key, company: aiKey.company, model: aiKey.model } : undefined);

/** @param {{ kind?: string, message: string }} [problem]  left out when the key worked */
function noteAiResult(problem) {
    // "used" and "invalid": the key has to be changed
    const trouble = problem && ['used', 'invalid'].includes(problem.kind) ? problem.message : '';
    if (problem && !trouble) return;
    if (!aiKey) paidTrouble = trouble;
    if (aiKey && (aiKey.trouble || '') !== trouble) keepAiKey({ ...aiKey, trouble });
    showAiKey();
}

const endOfKey = key => `…${key.slice(-4)}`;

/** Everywhere the state of the key is on screen. */
function showAiKey() {
    const trouble = aiTrouble();
    const button = document.getElementById('aiKeyButton');
    button.classList.toggle('trouble', Boolean(trouble));
    button.textContent = trouble ? 'AI key: please change it' : aiReady() ? `AI key: ${aiKey ? aiKey.name : 'your paid Claude'}` : 'Add AI key';
    if (document.getElementById('makerDialog').open) showParts();
    if (document.getElementById('keyDialog').open) showKeyDialog();
}

/** The red (or, without a key, plain) message while making a question type. */
function aiNote(needed) {
    const el = document.getElementById('aiNote');
    const trouble = aiTrouble();
    el.hidden = !needed || (aiReady() && !trouble);
    if (el.hidden) return;
    el.className = `message with-button ${trouble ? 'trouble' : ''}`;
    el.innerHTML = `<span>${trouble ? `<strong>${escapeHtml(trouble)}</strong>`
        : 'Questions with words need AI. Add an AI key; a free one is enough. Number patterns, such as 2, 5, 11, 23, work without it.'}</span>
        <button class="primary" onclick="openKeyDialog()">${trouble ? 'Change the key' : 'Add AI key'}</button>`;
}

// ---- The dialog ----

function openKeyDialog() {
    document.getElementById('keyInput').value = '';
    document.getElementById('keyCompanyField').hidden = true;
    keyError('');
    document.getElementById('keyDialog').showModal();
    showKeyDialog();
    document.getElementById('keyInput').focus();
}

function keyError(text) {
    const el = document.getElementById('keyError');
    el.textContent = text;
    el.hidden = !text;
}

function showKeyDialog() {
    const trouble = aiTrouble();
    const el = document.getElementById('keyNow');
    el.className = `key-now ${trouble ? 'trouble' : aiReady() ? 'good' : ''}`;
    el.innerHTML = trouble ? `<strong>${escapeHtml(trouble)}</strong>${aiKey ? ` <span class="hint">Key ${escapeHtml(endOfKey(aiKey.key))}</span>` : ''}`
        : aiKey ? `<strong>${escapeHtml(aiKey.name)} is connected.</strong> <span class="hint">Key ${escapeHtml(endOfKey(aiKey.key))}</span>`
            : paidAi ? '<strong>Your paid Claude key is used.</strong> It works only for your login. Another key here is used in its place.'
                : 'No key yet.';
    document.getElementById('keyLabel').textContent = aiKey ? 'Paste a new key' : 'Paste your key';
    document.getElementById('keyRemove').hidden = !aiKey;
    const models = (aiKey && aiKey.models) || [];
    document.getElementById('keyModelField').hidden = models.length < 2;
    document.getElementById('keyModel').innerHTML = models.map(m => `<option ${m === aiKey.model ? 'selected' : ''}>${escapeHtml(m)}</option>`).join('');
}

/** Only the key, also from a line such as GEMINI_API_KEY="AIza…". */
const tidyKey = text => text.trim().replace(/^[A-Za-z_]+\s*[=:]\s*/, '').replace(/^["'`]|["'`;,]+$/g, '').trim();

async function saveKey() {
    const key = tidyKey(document.getElementById('keyInput').value);
    if (!key) return keyError('Paste a key first.');
    const picked = document.getElementById('keyCompanyField').hidden ? undefined : document.getElementById('keyCompany').value || undefined;
    return tryKey({ key, company: picked }, 'keySave');
}

const chooseModel = model => tryKey({ key: aiKey.key, company: aiKey.company, model }, 'keyModel');

/** Tries it with one very small question, and keeps it when it works. */
async function tryKey(given, control) {
    const el = document.getElementById(control);
    const save = document.getElementById('keySave');
    keyError('');
    el.disabled = save.disabled = true;
    save.textContent = 'Checking the key…';
    try {
        const { note, ...found } = await adminJson('/api/admin/ai/check', { method: 'POST', body: JSON.stringify(given) });
        keepAiKey({ key: given.key, ...found });
        document.getElementById('keyInput').value = '';
        document.getElementById('keyCompanyField').hidden = true;
        toast(note || `${found.name} is connected.`);
    } catch (e) {
        keyError(e.message);
        // Not recognised, or refused: it may be from another company
        document.getElementById('keyCompanyField').hidden = !['company', 'invalid'].includes(e.kind) || Boolean(given.model);
        showKeyDialog();
    } finally {
        el.disabled = save.disabled = false;
        save.textContent = 'Check and save';
    }
}

function removeKey() {
    keepAiKey(null);
    toast('The key is removed from this browser.');
}
