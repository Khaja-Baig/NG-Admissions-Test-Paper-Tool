const API = '';

// ============ FIREBASE CONFIG (Step 3) ============
// For Firebase JS SDK v7.20.0 and later, measurementId is optional
const firebaseConfig = {
  apiKey: "AIzaSyCD-4Isp0EANhyY0XiZLw7Rh-Zi7PypPX8",
  authDomain: "exam-paper-generator-44a6e.firebaseapp.com",
  projectId: "exam-paper-generator-44a6e",
  storageBucket: "exam-paper-generator-44a6e.firebasestorage.app",
  messagingSenderId: "750425688843",
  appId: "1:750425688843:web:041af84faca8234d2c700e",
  measurementId: "G-02NHCEMYY9"
};

// Initialize Firebase
if (typeof firebase !== 'undefined') {
    firebase.initializeApp(firebaseConfig);
}

let adminAuthToken = null;

/**
 * Handle Auth State changes
 */
if (typeof firebase !== 'undefined') {
    firebase.auth().onAuthStateChanged(async (user) => {
        const loginSection = document.getElementById('adminLoginSection');
        const dashboard = document.getElementById('adminDashboard');
        const userInfo = document.getElementById('adminUserInfo');

        if (user) {
            // User is signed in
            adminAuthToken = await user.getIdToken();
            loginSection.hidden = true;
            dashboard.hidden = false;
            userInfo.textContent = user.email;

            // If we are currently on the admin tab, refresh data
            if (document.getElementById('tab-admin').classList.contains('active')) {
                loadAdminData();
            }
        } else {
            // User is signed out
            adminAuthToken = null;
            loginSection.hidden = false;
            dashboard.hidden = true;
        }
    });
}

/**
 * Admin Login Helper
 */
async function adminLogin() {
    const email = document.getElementById('adminEmail').value;
    const password = document.getElementById('adminPassword').value;
    const errorEl = document.getElementById('loginError');
    const loginBtn = document.getElementById('loginBtn');

    if (!email || !password) {
        errorEl.textContent = 'Please enter both email and password.';
        errorEl.hidden = false;
        return;
    }

    try {
        errorEl.hidden = true;
        loginBtn.disabled = true;
        loginBtn.textContent = 'Logging in…';
        await firebase.auth().signInWithEmailAndPassword(email, password);
        // onAuthStateChanged will handle UI transition
    } catch (error) {
        console.error('Login failed:', error);
        errorEl.textContent = {
            'auth/network-request-failed': 'No connection to the login service. Check the internet and try again.',
            'auth/too-many-requests': 'Too many tries. Wait a few minutes and try again.'
        }[error.code] || 'The email or password is not right.';
        errorEl.hidden = false;
    } finally {
        loginBtn.disabled = false;
        loginBtn.textContent = 'Log in';
    }
}

/**
 * Admin Logout Helper
 */
async function adminLogout() {
    try {
        await firebase.auth().signOut();
    } catch (error) {
        console.error('Logout failed:', error);
    }
}

/**
 * Secure Fetch Helper for Admin actions
 */
async function adminFetch(url, options = {}) {
    if (!adminAuthToken) {
        throw new Error('Not authenticated');
    }

    const headers = {
        ...options.headers,
        'Authorization': `Bearer ${adminAuthToken}`,
        'Content-Type': 'application/json'
    };

    const res = await fetch(url, { ...options, headers });

    if (res.status === 401) {
        // Token might be expired, force logout or handle refresh
        adminLogout();
        throw new Error('Session expired. Please log in again.');
    }

    return res;
}

// ========================================
// CACHED SERVER DATA (populated on init)
// ========================================
let cachedSchools = [];   // [{ id, label }]
let cachedSchoolLabels = {};   // { SOP: 'School of Programming (SOP)', ... }
let cachedSchoolConfigs = {};   // { SOP: { concepts: { ... } }, ... }
let cachedRules = [];   // every question type, from /api/rules
let cachedDisplayConfig = {};   // { conceptExplanations, conceptDisplayTitles, schoolFullNames }

// Display data aliases (filled after init)
let conceptExplanations = {};

// ========================================
// PRINT SETTINGS (localStorage-backed)
// ========================================
const DEFAULT_PDF_SETTINGS = { institution: 'NavGurukul', examTitle: 'Screening Test' };

function getPdfSettings() {
    try {
        const saved = JSON.parse(localStorage.getItem('pdfSettings') || '{}');
        return {
            institution: saved.institution ?? DEFAULT_PDF_SETTINGS.institution,
            examTitle: saved.examTitle ?? DEFAULT_PDF_SETTINGS.examTitle
        };
    } catch (e) {
        return { ...DEFAULT_PDF_SETTINGS };
    }
}

function savePdfSettings() {
    const institution = document.getElementById('pdfInstitution').value.trim();
    const examTitle = document.getElementById('pdfExamTitle').value.trim();
    localStorage.setItem('pdfSettings', JSON.stringify({ institution, examTitle }));
    refreshPrintView();
}

function loadPdfSettings() {
    const s = getPdfSettings();
    const instEl = document.getElementById('pdfInstitution');
    const examEl = document.getElementById('pdfExamTitle');
    if (instEl) instEl.value = s.institution;
    if (examEl) examEl.value = s.examTitle;
}

let conceptDisplayTitles = {};
let schoolFullNames = {};

// ========================================
// CASCADING DROPDOWN FUNCTIONS
// ========================================

// Update Concept dropdown based on selected School
async function updateConceptDropdown() {
    const schoolKey = document.getElementById('school').value;
    const conceptSelect = document.getElementById('concept');

    // Fetch and cache school config if not already cached
    if (!cachedSchoolConfigs[schoolKey]) {
        try {
            const res = await fetch(`${API}/api/schools/${schoolKey}/config`);
            const data = await res.json();
            cachedSchoolConfigs[schoolKey] = data.concepts || {};
        } catch (e) {
            console.error('Failed to fetch school config:', e);
            cachedSchoolConfigs[schoolKey] = {};
        }
    }

    const conceptConfig = cachedSchoolConfigs[schoolKey] || {};
    conceptSelect.innerHTML = '';

    Object.keys(conceptConfig).forEach(conceptKey => {
        const option = document.createElement('option');
        option.value = conceptKey;
        option.textContent = conceptConfig[conceptKey].label;
        conceptSelect.appendChild(option);
    });

    // Cascade: update difficulty for the first concept
    updateDifficultyDropdown();
}

// Lists the question types of the chosen concept, easiest first.
// The value is "ruleId|difficulty".
function updateDifficultyDropdown() {
    const schoolKey = document.getElementById('school').value;
    const conceptKey = document.getElementById('concept').value;
    const slots = cachedSchoolConfigs[schoolKey]?.[conceptKey]?.slots || [];
    const inBlueprint = slots.map(s => s.ruleId);

    document.getElementById('difficulty').innerHTML = ['easy', 'medium', 'hard'].flatMap(level =>
        cachedRules
            .filter(r => (r.concept === conceptKey || inBlueprint.includes(r.id)) && r.difficulties.includes(level))
            .map(r => `<option value="${r.id}|${level}">${level[0].toUpperCase() + level.slice(1)}: ${escapeHtml(r.name)}</option>`)
    ).join('');
}

// ========================================
// MAIN GENERATION FUNCTION
// ========================================

async function generateQuestions() {
    const school = document.getElementById('school').value;
    const concept = document.getElementById('concept').value;
    const difficultyValue = document.getElementById('difficulty').value; // "ruleId|difficulty"
    const count = parseInt(document.getElementById('count').value);

    if (!count || count < 1) {
        adminToast('Enter how many questions you want.', 'error');
        return;
    }

    // Parse the ruleId and difficulty key from the dropdown value
    const [ruleId, difficultyKey] = difficultyValue.split('|');

    try {
        const res = await fetch(`${API}/api/rules/${ruleId}/generate-batch`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ difficulty: difficultyKey, count })
        });

        if (!res.ok) {
            const err = await res.json();
            adminToast(err.error || 'Something went wrong. Try again.', 'error');
            return;
        }

        const data = await res.json();
        const questions = data.questions;

        if (!questions || questions.length === 0) {
            adminToast('No questions could be made. Choose another question type.', 'error');
            return;
        }

        // Attach concept/school/difficulty metadata to each question
        questions.forEach(q => {
            q.concept = concept;
            q.school = school;
            q.difficulty = difficultyKey;
        });

        window.generatedQuestionsRaw = questions;
        document.getElementById('selectAllCheckbox').checked = false;
        document.getElementById('downloadBtn').disabled = false;
        renderQuestions();
        if (questions.length < count) adminToast(`Only ${questions.length} different questions of this type are possible.`);
    } catch (e) {
        console.error('Generate failed:', e);
        adminToast('Cannot reach the server. Check that it is running and try again.', 'error');
    }
}

// ========================================
// DISPLAY FUNCTIONS
// ========================================

/** One question, the same on every screen. "before" and "after" are extra HTML. */
function questionHtml(q, number, { showAnswer, before = '', after = '' }) {
    const long = q.displayOptions.some(o => o.text.length > 16);
    return `
        <div class="paper-question-item">
            ${before}
            <span class="pq-number">Q${number}</span>
            <div class="pq-content">
                <p>${escapeHtml(q.question)}</p>
                <div class="pq-options ${long ? 'long' : ''}">${q.displayOptions.map(o =>
                    `<span class="${showAnswer && o.letter === q.correctLetter ? 'correct' : ''}">${o.letter}) ${escapeHtml(o.text)}</span>`).join('')}</div>
            </div>
            ${after}
        </div>`;
}

function renderQuestions() {
    const questions = window.generatedQuestionsRaw || [];
    if (!questions.length) return;
    const picked = new Set([...document.querySelectorAll('#output .question-checkbox:checked')].map(cb => cb.dataset.index));
    const canAdd = Boolean(activePaper());
    const showAnswer = document.getElementById('showAnswers').checked;
    document.getElementById('questionCount').textContent = `${questions.length} ${questions.length === 1 ? 'question' : 'questions'}`;
    document.getElementById('output').innerHTML = questions.map((q, i) => questionHtml(q, i + 1, {
        showAnswer,
        before: canAdd ? `<input type="checkbox" class="question-checkbox" data-index="${i}" aria-label="Select question ${i + 1}"
            ${picked.has(String(i)) ? 'checked' : ''} onchange="updateSelectedCount()">` : ''
    })).join('');
    updateActivePaperLabel();
    updateSelectedCount();
}

// ========================================
// TAB SWITCHING
// ========================================

function switchTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tabName));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.toggle('active', c.id === `tab-${tabName}`));
    if (tabName === 'papers') renderPapers();
    if (tabName === 'generate') renderQuestions();
    if (tabName === 'admin') loadAdminData();
}

function showAdminSection(name) {
    document.querySelectorAll('.subtab').forEach(b => b.classList.toggle('active', b.dataset.section === name));
    document.querySelectorAll('.admin-part').forEach(p => { p.hidden = p.id !== `admin-${name}`; });
}

// ========================================
// CHECKBOX / SELECTION HELPERS
// ========================================

function updateSelectedCount() {
    const checked = document.querySelectorAll('#output .question-checkbox:checked');
    document.getElementById('selectedCount').textContent = checked.length;
    document.querySelector('.add-to-paper-btn').disabled = !checked.length;
}

function toggleSelectAll(masterCheckbox) {
    const checkboxes = document.querySelectorAll('#output .question-checkbox');
    checkboxes.forEach(cb => cb.checked = masterCheckbox.checked);
    updateSelectedCount();
}

// ========================================
// ADMIN PANEL
// ========================================

let adminRulesCache = []; // cached from /api/rules
let adminSchoolsCache = {}; // { ID: { label, fullName, concepts } } from admin endpoint
let adminDisplayConfigCache = {}; // from /api/display-config
let adminConceptLabelsCache = {}; // from display config
let adminEditorMode = null; // 'add' | 'edit'
let adminEditingSchoolId = null;

// ---- Toast helper ----
function adminToast(message, type = 'success') {
    const el = document.getElementById('adminToast');
    el.textContent = message;
    el.className = 'admin-toast ' + type + ' show';
    clearTimeout(el._timer);
    el._timer = setTimeout(() => { el.classList.remove('show'); }, 3500);
}

// ---- Load all admin data ----
async function loadAdminData() {
    try {
        const [healthRes, schoolsRes, displayRes, rulesRes] = await Promise.all([
            fetch(`${API}/api/health`),
            fetch(`${API}/api/schools`),
            fetch(`${API}/api/display-config`),
            fetch(`${API}/api/rules`)
        ]);

        const health = await healthRes.json();
        const schools = await schoolsRes.json();
        const display = await displayRes.json();
        const rules = await rulesRes.json();

        // Data source
        const source = (health.dataSource && health.dataSource.source) || health.source || 'unknown';
        document.getElementById('adminSourceText').textContent = source === 'json'
            ? 'The database cannot be reached: changes cannot be saved.'
            : 'Changes are saved for everyone.';
        aiReady = Boolean(health.ai);

        // Cache
        adminRulesCache = rules.rules || [];
        adminDisplayConfigCache = display;
        adminConceptLabelsCache = display.conceptDisplayTitles || {};

        // Load all schools' full data for the editor
        const schoolList = schools.schools || [];
        adminSchoolsCache = {};
        const detailPromises = schoolList.map(s =>
            adminFetch(`${API}/api/admin/schools/${s.id}`).then(r => r.json())
        );
        const details = await Promise.all(detailPromises);
        details.forEach(d => { if (d.id) adminSchoolsCache[d.id] = d; });

        // Render all sections
        renderAdminSchools();
        renderTypes();
        renderAdminDisplayConfig();
        renderAdminConceptLabels();
    } catch (e) {
        console.error('Failed to load admin data:', e);
        // Don't toast if it's just an auth error, the onAuthStateChanged handles UI
        if (e.message !== 'Not authenticated') {
            adminToast('Failed to load admin data: ' + e.message, 'error');
        }
    }
}

// ---- Refresh Cache ----
async function adminRefreshCache() {
    try {
        const res = await adminFetch(`${API}/api/admin/refresh`, { method: 'POST' });
        adminToast('Reloaded');
        // Reload admin data + main caches
        await loadAdminData();
        await reloadMainCaches();
    } catch (e) {
        adminToast('Refresh failed: ' + e.message, 'error');
    }
}

// Reload the main app caches (so Generate/Papers tabs reflect changes)
async function reloadMainCaches() {
    try {
        const [schoolsRes, displayRes, rulesRes] = await Promise.all([
            fetch(`${API}/api/schools`),
            fetch(`${API}/api/display-config`),
            fetch(`${API}/api/rules`)
        ]);
        cachedRules = (await rulesRes.json()).rules || [];
        const schoolsData = await schoolsRes.json();
        const displayData = await displayRes.json();

        cachedSchools = schoolsData.schools || [];
        cachedSchoolLabels = {};
        cachedSchools.forEach(s => { cachedSchoolLabels[s.id] = s.label; });

        cachedDisplayConfig = displayData;
        conceptExplanations = displayData.conceptExplanations || {};
        conceptDisplayTitles = displayData.conceptDisplayTitles || {};
        schoolFullNames = displayData.schoolFullNames || {};

        // Re-fetch configs
        cachedSchoolConfigs = {};
        const configPromises = cachedSchools.map(s =>
            fetch(`${API}/api/schools/${s.id}/config`).then(r => r.json())
        );
        const configs = await Promise.all(configPromises);
        cachedSchools.forEach((s, i) => {
            cachedSchoolConfigs[s.id] = configs[i].concepts || {};
        });

        // Repopulate dropdowns
        const schoolSelect = document.getElementById('school');
        schoolSelect.innerHTML = '';
        cachedSchools.forEach(s => {
            const option = document.createElement('option');
            option.value = s.id;
            option.textContent = s.label;
            schoolSelect.appendChild(option);
        });

        const paperSchoolSelect = document.getElementById('paperSchool');
        if (paperSchoolSelect) {
            paperSchoolSelect.innerHTML = '';
            cachedSchools.forEach(s => {
                const option = document.createElement('option');
                option.value = s.id;
                option.textContent = s.label;
                paperSchoolSelect.appendChild(option);
            });
        }

        await updateConceptDropdown();
    } catch (e) {
        console.error('Failed to reload main caches:', e);
    }
}

// ---- Render Schools Grid ----
function renderAdminSchools() {
    const grid = document.getElementById('adminSchoolsGrid');
    const ids = Object.keys(adminSchoolsCache);

    if (ids.length === 0) {
        grid.innerHTML = '<p class="hint">No schools yet.</p>';
        return;
    }

    let html = '';
    ids.forEach(id => {
        const s = adminSchoolsCache[id];
        const conceptCount = s.concepts ? Object.keys(s.concepts).length : 0;
        const slotCount = s.concepts
            ? Object.values(s.concepts).reduce((sum, c) => sum + (c.slots || []).reduce((n, slot) => n + (slot.count || 1), 0), 0)
            : 0;

        html += `
            <div class="admin-school-card">
                <h3>${escapeHtml(s.label || id)}</h3>
                <p class="hint">${conceptCount} concepts · ${slotCount} questions</p>
                <div class="actions">
                    <button class="small" onclick="adminEditSchool('${id}')">Edit</button>
                    <button class="small danger" onclick="adminDeleteSchool('${id}')">Delete</button>
                </div>
            </div>`;
    });
    grid.innerHTML = html;
}

// ---- Show Add School ----
function adminShowAddSchool() {
    adminEditorMode = 'add';
    adminEditingSchoolId = null;

    document.getElementById('adminEditorTitle').textContent = 'Add school';
    document.getElementById('adminSchoolId').value = '';
    document.getElementById('adminSchoolId').disabled = false;
    document.getElementById('adminSchoolLabel').value = '';
    document.getElementById('adminSchoolFullName').value = '';
    loadBlueprint({});

    showSchoolEditor(true);
}

// ---- Edit School ----
function adminEditSchool(schoolId) {
    const school = adminSchoolsCache[schoolId];
    if (!school) return;

    adminEditorMode = 'edit';
    adminEditingSchoolId = schoolId;

    document.getElementById('adminEditorTitle').textContent = `Edit ${school.label || schoolId}`;
    document.getElementById('adminSchoolId').value = schoolId;
    document.getElementById('adminSchoolId').disabled = true;
    document.getElementById('adminSchoolLabel').value = school.label || '';
    document.getElementById('adminSchoolFullName').value = school.fullName || '';

    loadBlueprint(school.concepts);

    showSchoolEditor(true);
}

// ---- Close Editor ----
function showSchoolEditor(open) {
    document.getElementById('adminSchoolEditor').hidden = !open;
    document.getElementById('adminSchoolList').hidden = open;
    scrollTo(0, 0);
}

function adminCloseEditor() {
    showSchoolEditor(false);
    adminEditorMode = null;
    adminEditingSchoolId = null;
}

// ---- Delete School ----
async function adminDeleteSchool(schoolId) {
    if (!confirm(`Delete school "${schoolId}"? This cannot be undone.`)) return;

    try {
        const res = await adminFetch(`${API}/api/admin/schools/${schoolId}`, { method: 'DELETE' });
        const data = await res.json();
        if (!res.ok) {
            adminToast(data.error || 'Failed to delete', 'error');
            return;
        }

        adminToast(`School "${schoolId}" deleted`);
        if (adminEditingSchoolId === schoolId) adminCloseEditor();
        await loadAdminData();
        await reloadMainCaches();
    } catch (e) {
        adminToast('Delete failed: ' + e.message, 'error');
    }
}

// ---- Titles and explanations ----
function renderAdminDisplayConfig() {
    const dc = adminDisplayConfigCache;

    // Concept Display Titles
    const titlesContainer = document.getElementById('adminConceptTitles');
    let titlesHtml = '';
    const concepts = [...new Set([...Object.keys(dc.conceptDisplayTitles || {}), ...adminRulesCache.map(r => r.concept)])];
    const forEveryConcept = (saved, missing) => Object.fromEntries(concepts.map(k => [k, saved?.[k] ?? missing(k)]));
    const titles = forEveryConcept(dc.conceptDisplayTitles, k => k);
    Object.entries(titles).forEach(([key, val]) => {
        titlesHtml += `<div class="admin-display-row">`;
        titlesHtml += `<label>${escapeHtml(key)}</label>`;
        titlesHtml += `<input aria-label="Title of ${escapeHtml(key)}" type="text" data-config="title" data-key="${escapeHtml(key)}" value="${escapeHtml(val)}">`;
        titlesHtml += `</div>`;
    });
    titlesContainer.innerHTML = titlesHtml;

    // School Full Names
    const namesContainer = document.getElementById('adminSchoolFullNames');
    let namesHtml = '';
    const names = dc.schoolFullNames || {};
    Object.entries(names).forEach(([key, val]) => {
        namesHtml += `<div class="admin-display-row">`;
        namesHtml += `<label>${escapeHtml(key)}</label>`;
        namesHtml += `<input aria-label="Name of ${escapeHtml(key)}" type="text" data-config="fullName" data-key="${escapeHtml(key)}" value="${escapeHtml(val)}">`;
        namesHtml += `</div>`;
    });
    namesContainer.innerHTML = namesHtml;

    // Concept Explanations (each is an array of paragraphs — show as textarea)
    const explContainer = document.getElementById('adminConceptExplanations');
    let explHtml = '';
    const explanations = forEveryConcept(dc.conceptExplanations, () => []);
    Object.entries(explanations).forEach(([key, paragraphs]) => {
        const text = Array.isArray(paragraphs) ? paragraphs.join('\n') : String(paragraphs);
        explHtml += `<div class="admin-display-row">`;
        explHtml += `<label>${escapeHtml(key)}</label>`;
        explHtml += `<textarea aria-label="Explanation of ${escapeHtml(key)}" rows="4" data-config="explanation" data-key="${escapeHtml(key)}">${escapeHtml(text)}</textarea>`;
        explHtml += `</div>`;
    });
    explContainer.innerHTML = explHtml;
}

async function adminSaveDisplayConfig() {
    const conceptDisplayTitles = {};
    document.querySelectorAll('[data-config="title"]').forEach(el => {
        conceptDisplayTitles[el.dataset.key] = el.value.trim();
    });

    const schoolFullNames = {};
    document.querySelectorAll('[data-config="fullName"]').forEach(el => {
        schoolFullNames[el.dataset.key] = el.value.trim();
    });

    const conceptExplanations = {};
    document.querySelectorAll('[data-config="explanation"]').forEach(el => {
        conceptExplanations[el.dataset.key] = el.value.trim() ? el.value.split('\n') : [];
    });

    try {
        const res = await adminFetch(`${API}/api/admin/display-config`, {
            method: 'PUT',
            body: JSON.stringify({ conceptDisplayTitles, schoolFullNames, conceptExplanations })
        });
        const data = await res.json();
        if (!res.ok) {
            adminToast(data.error || 'Failed to save', 'error');
            return;
        }

        adminToast('Saved');
        await loadAdminData();
        await reloadMainCaches();
    } catch (e) {
        adminToast('Save failed: ' + e.message, 'error');
    }
}

function renderAdminConceptLabels() {
    // Concept labels come from the concept config across all schools
    // Collect all unique concept keys from all schools
    const allConcepts = new Set();
    Object.values(adminSchoolsCache).forEach(s => {
        if (s.concepts) Object.keys(s.concepts).forEach(k => allConcepts.add(k));
    });

    const container = document.getElementById('adminConceptLabelsFields');
    let html = '';

    allConcepts.forEach(key => {
        // Try to find existing display label
        const existing = Object.values(adminSchoolsCache).reduce((found, s) => {
            if (found) return found;
            return s.concepts?.[key]?.displayLabel || null;
        }, null);

        html += `<div class="admin-display-row">`;
        html += `<label>${escapeHtml(key)}</label>`;
        html += `<input aria-label="Name of ${escapeHtml(key)}" type="text" data-concept-label="${escapeHtml(key)}" value="${escapeHtml(existing || key)}">`;
        html += `</div>`;
    });

    container.innerHTML = html;
}

async function adminSaveConceptLabels() {
    const labels = {};
    document.querySelectorAll('[data-concept-label]').forEach(el => {
        labels[el.dataset.conceptLabel] = el.value.trim();
    });

    try {
        const res = await adminFetch(`${API}/api/admin/concept-labels`, {
            method: 'PUT',
            body: JSON.stringify({ labels })
        });
        const data = await res.json();
        if (!res.ok) {
            adminToast(data.error || 'Failed to save', 'error');
            return;
        }

        adminToast('Saved');
        await loadAdminData();
        await reloadMainCaches();
    } catch (e) {
        adminToast('Save failed: ' + e.message, 'error');
    }
}

// ---- HTML escape helper ----
function escapeHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// Initialize
document.addEventListener('DOMContentLoaded', async function () {
    try {
        // Fetch schools and display config in parallel
        const [schoolsRes, displayRes, rulesRes] = await Promise.all([
            fetch(`${API}/api/schools`),
            fetch(`${API}/api/display-config`),
            fetch(`${API}/api/rules`)
        ]);

        const schoolsData = await schoolsRes.json();
        const displayData = await displayRes.json();
        cachedRules = (await rulesRes.json()).rules || [];

        // Cache schools
        cachedSchools = schoolsData.schools || [];
        cachedSchools.forEach(s => { cachedSchoolLabels[s.id] = s.label; });

        // Cache display config
        cachedDisplayConfig = displayData;
        conceptExplanations = displayData.conceptExplanations || {};
        conceptDisplayTitles = displayData.conceptDisplayTitles || {};
        schoolFullNames = displayData.schoolFullNames || {};

        // Pre-fetch all school configs in parallel
        const configPromises = cachedSchools.map(s =>
            fetch(`${API}/api/schools/${s.id}/config`).then(r => r.json())
        );
        const configs = await Promise.all(configPromises);

        cachedSchools.forEach((s, i) => {
            cachedSchoolConfigs[s.id] = configs[i].concepts || {};
        });

        // Populate School dropdown
        const schoolSelect = document.getElementById('school');
        cachedSchools.forEach(s => {
            const option = document.createElement('option');
            option.value = s.id;
            option.textContent = s.label;
            schoolSelect.appendChild(option);
        });

        // Populate Papers-tab School dropdown
        const paperSchoolSelect = document.getElementById('paperSchool');
        if (paperSchoolSelect) {
            cachedSchools.forEach(s => {
                const option = document.createElement('option');
                option.value = s.id;
                option.textContent = s.label;
                paperSchoolSelect.appendChild(option);
            });
        }

        // Cascade: school → concept → difficulty
        await updateConceptDropdown();

        // Load saved PDF settings into the form
        loadPdfSettings();

        await loadPapers();

    } catch (e) {
        console.error('Failed to initialize:', e);
        showPaperMessage('Cannot reach the server. Check that it is running, then reload this page.');
    }
});
