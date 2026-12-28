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
            if (loginSection) loginSection.style.display = 'none';
            if (dashboard) dashboard.style.display = 'block';
            if (userInfo) userInfo.innerHTML = `Logged in as: <strong>${user.email}</strong>`;

            // If we are currently on the admin tab, refresh data
            const adminTab = document.querySelectorAll('.tab-btn')[2];
            if (adminTab && adminTab.classList.contains('active')) {
                loadAdminData();
            }
        } else {
            // User is signed out
            adminAuthToken = null;
            if (loginSection) loginSection.style.display = 'block';
            if (dashboard) dashboard.style.display = 'none';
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
        errorEl.style.display = 'block';
        return;
    }

    try {
        errorEl.style.display = 'none';
        loginBtn.disabled = true;
        loginBtn.textContent = 'Authenticating...';
        await firebase.auth().signInWithEmailAndPassword(email, password);
        // onAuthStateChanged will handle UI transition
    } catch (error) {
        console.error('Login failed:', error);
        errorEl.textContent = error.message;
        errorEl.style.display = 'block';
    } finally {
        loginBtn.disabled = false;
        loginBtn.textContent = 'Login to Dashboard';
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
// PDF SETTINGS (localStorage-backed)
// ========================================
function getPdfSettings() {
    try {
        const saved = JSON.parse(localStorage.getItem('pdfSettings') || '{}');
        return {
            institution: saved.institution || '',
            examTitle: saved.examTitle || ''
        };
    } catch (e) {
        return { institution: '', examTitle: '' };
    }
}

function savePdfSettings() {
    const institution = document.getElementById('pdfInstitution').value.trim();
    const examTitle = document.getElementById('pdfExamTitle').value.trim();
    localStorage.setItem('pdfSettings', JSON.stringify({ institution, examTitle }));
}

function loadPdfSettings() {
    const s = getPdfSettings();
    const instEl = document.getElementById('pdfInstitution');
    const examEl = document.getElementById('pdfExamTitle');
    if (instEl) instEl.value = s.institution;
    if (examEl) examEl.value = s.examTitle;
}

function togglePdfSettings() {
    const body = document.getElementById('pdfSettingsBody');
    const arrow = document.getElementById('pdfSettingsArrow');
    if (body.style.display === 'none') {
        body.style.display = 'block';
        arrow.textContent = '▾';
    } else {
        body.style.display = 'none';
        arrow.textContent = '▸';
    }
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
        alert('Please enter a valid number of questions (minimum 1)');
        return;
    }

    // Parse the ruleId and difficulty key from the dropdown value
    const [ruleId, difficultyKey] = difficultyValue.split('|');

    // Show loading state
    const output = document.getElementById('output');
    output.innerHTML = '<div class="placeholder"><p>Generating questions...</p></div>';

    try {
        const res = await fetch(`${API}/api/rules/${ruleId}/generate-batch`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ difficulty: difficultyKey, count })
        });

        if (!res.ok) {
            const err = await res.json();
            alert(`Error: ${err.error || 'Unknown error'}`);
            return;
        }

        const data = await res.json();
        const questions = data.questions;

        if (!questions || questions.length === 0) {
            alert('Unable to generate questions. Please try different parameters.');
            return;
        }

        // Attach concept/school/difficulty metadata to each question
        questions.forEach(q => {
            q.concept = concept;
            q.school = school;
            q.difficulty = difficultyKey;
        });

        const schoolLabel = cachedSchoolLabels[school] || school;
        displayQuestions(questions, concept, ruleId, difficultyKey, schoolLabel);
    } catch (e) {
        console.error('Generate failed:', e);
        alert('Failed to connect to server. Is the server running?');
    }
}

// ========================================
// DISPLAY FUNCTIONS
// ========================================

function displayQuestions(questions, concept, ruleId, difficultyKey, schoolLabel) {
    const output = document.getElementById('output');
    const questionCount = document.getElementById('questionCount');

    questionCount.textContent = `${questions.length} Questions`;

    // Store the raw generated questions for later selection (options come from server)
    window.generatedQuestionsRaw = [];

    let html = '';
    const answerKey = [];

    questions.forEach((q, index) => {
        const qNum = index + 1;

        // displayOptions and correctLetter come from the server
        const displayOptions = q.displayOptions || [];
        const correctLetter = q.correctLetter || '';

        // Save for later use when adding to paper
        window.generatedQuestionsRaw.push({
            ...q,
            concept,
            ruleId: q.ruleId || ruleId,
            difficulty: difficultyKey,
            school: document.getElementById('school').value,
            displayOptions,
            correctLetter
        });

        html += `<div class="question-block" data-index="${index}">`;
        html += `<div class="question-select-row">`;
        html += `<input type="checkbox" class="question-checkbox" data-index="${index}" onchange="updateSelectedCount()">`;
        html += `<div class="question-number">Question ${qNum}.</div>`;
        html += `</div>`;
        html += `<p>${q.question.replace(/\n/g, '<br>')}</p><br>`;

        displayOptions.forEach(opt => {
            html += `<div class="option">${opt.letter}) ${opt.text}</div>`;
        });

        answerKey.push(`${qNum}. ${correctLetter}`);
        html += `</div>`;
    });

    // Add answer key
    html += `<div class="answer-key">`;
    html += `<div class="answer-key-title">Answer Key</div>`;
    answerKey.forEach(answer => {
        html += `<div>${answer}</div>`;
    });
    html += `</div>`;

    output.innerHTML = html;
    document.getElementById('downloadBtn').disabled = false;

    document.getElementById('selectAllCheckbox').checked = false;
    updateSelectedCount();
    updateActivePaperLabel();

    // Store for PDF generation (existing flow)
    // Include generatedQuestionsRaw reference so downloadPDF uses stored options
    window.currentQuestions = { questions: window.generatedQuestionsRaw, concept, ruleId, difficulty: difficultyKey, answerKey, schoolLabel };
}

// ========================================
// PDF DOWNLOAD
// ========================================

function downloadPDF() {
    if (!window.currentQuestions) {
        alert('Please generate questions first');
        return;
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();

    const { questions, concept, difficulty, answerKey, schoolLabel } = window.currentQuestions;

    let y = 20;
    const lineHeight = 7;
    const pageHeight = 280;

    // Helper: replace ₹ with Rs. for PDF (Helvetica doesn't support U+20B9)
    function pdfSafe(text) {
        if (text === null || text === undefined) return '';
        return String(text).replace(/\u20B9/g, 'Rs.');
    }

    // Title
    const pdfS = getPdfSettings();
    doc.setFontSize(18);
    doc.setFont(undefined, 'bold');
    doc.text(pdfS.institution || 'Question Paper', 105, y, { align: 'center' });
    y += 8;
    if (pdfS.examTitle) {
        doc.setFontSize(13);
        doc.setFont(undefined, 'normal');
        doc.text(pdfS.examTitle, 105, y, { align: 'center' });
        y += 8;
    }
    y += 2;

    doc.setFontSize(12);
    doc.setFont(undefined, 'normal');
    doc.text(`School: ${schoolLabel}`, 20, y);
    y += 7;
    doc.text(`Concept: ${concept}`, 20, y);
    y += 7;
    doc.text(`Difficulty: ${difficulty}`, 20, y);
    y += 15;

    // Questions — use stored displayOptions so PDF matches screen
    questions.forEach((q, index) => {
        if (y > pageHeight) {
            doc.addPage();
            y = 20;
        }

        doc.setFont(undefined, 'bold');
        doc.text(`Question ${index + 1}.`, 20, y);
        y += lineHeight;

        doc.setFont(undefined, 'normal');
        const questionLines = doc.splitTextToSize(pdfSafe(q.question), 170);
        questionLines.forEach(line => {
            if (y > pageHeight) {
                doc.addPage();
                y = 20;
            }
            doc.text(line, 20, y);
            y += lineHeight;
        });

        y += 3;

        // Use pre-computed displayOptions (same as shown on screen)
        if (q.displayOptions && q.displayOptions.length > 0) {
            q.displayOptions.forEach(opt => {
                if (y > pageHeight) {
                    doc.addPage();
                    y = 20;
                }
                doc.text(`${opt.letter}) ${pdfSafe(opt.text)}`, 25, y);
                y += lineHeight;
            });
        }

        y += 10;
    });

    // Answer Key
    if (y > pageHeight - 50) {
        doc.addPage();
        y = 20;
    }

    y += 10;
    doc.setFont(undefined, 'bold');
    doc.setFontSize(14);
    doc.text('Answer Key', 20, y);
    y += 10;

    doc.setFontSize(12);
    doc.setFont(undefined, 'normal');
    answerKey.forEach(answer => {
        if (y > pageHeight) {
            doc.addPage();
            y = 20;
        }
        doc.text(answer, 20, y);
        y += lineHeight;
    });

    doc.save('questions.pdf');
}

// ========================================
// TAB SWITCHING
// ========================================

function switchTab(tabName) {
    // Update tab buttons
    document.querySelectorAll('.tab-btn').forEach(btn => btn.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(tc => tc.classList.remove('active'));

    if (tabName === 'generate') {
        document.querySelectorAll('.tab-btn')[0].classList.add('active');
        document.getElementById('tab-generate').classList.add('active');
    } else if (tabName === 'papers') {
        document.querySelectorAll('.tab-btn')[1].classList.add('active');
        document.getElementById('tab-papers').classList.add('active');
        renderPapers();
    } else if (tabName === 'admin') {
        document.querySelectorAll('.tab-btn')[2].classList.add('active');
        document.getElementById('tab-admin').classList.add('active');
        loadAdminData();
    }
}

// ========================================
// CHECKBOX / SELECTION HELPERS
// ========================================

function updateSelectedCount() {
    const checkboxes = document.querySelectorAll('#output .question-checkbox');
    const checked = document.querySelectorAll('#output .question-checkbox:checked');
    document.getElementById('selectedCount').textContent = checked.length;
}

function toggleSelectAll(masterCheckbox) {
    const checkboxes = document.querySelectorAll('#output .question-checkbox');
    checkboxes.forEach(cb => cb.checked = masterCheckbox.checked);
    updateSelectedCount();
}

// ========================================
// QUESTION PAPER PDF GENERATOR
// ========================================

function downloadQuestionPaperPDF() {
    const paper = activeSheet();
    if (!paper || paper.questions.length === 0) {
        alert('Select a paper with questions first.');
        return;
    }

    // Helper: replace ₹ with Rs. for PDF (Helvetica doesn't support U+20B9)
    function pdfSafe(text) {
        if (text === null || text === undefined) return '';
        return String(text).replace(/\u20B9/g, 'Rs.');
    }

    const { jsPDF } = window.jspdf;
    // Letter size (612 x 792 pt ≈ 215.9 x 279.4 mm) to match reference PDFs
    const doc = new jsPDF({ format: 'letter' });
    const pageWidth = doc.internal.pageSize.getWidth();   // ~215.9
    const pageHeight = doc.internal.pageSize.getHeight();  // ~279.4
    const marginLeft = 25;
    const marginRight = 25;
    const marginBottom = 20;
    const contentWidth = pageWidth - marginLeft - marginRight;
    const lineHeight = 5.5;
    let y = 22;

    // ---- Pagination helper ----
    function checkPage(needed) {
        if (y + needed > pageHeight - marginBottom) {
            doc.addPage();
            y = 22;
        }
    }

    // ---- Separator line ----
    function drawSeparator() {
        doc.setDrawColor(100, 100, 100);
        doc.setLineWidth(0.4);
        doc.line(marginLeft, y, pageWidth - marginRight, y);
        y += 5;
    }

    // ---- HEADER ----
    const pdfS = getPdfSettings();
    doc.setFontSize(16);
    doc.setFont(undefined, 'bold');
    doc.text(pdfS.institution || 'Question Paper', pageWidth / 2, y, { align: 'center' });
    y += 8;
    if (pdfS.examTitle) {
        doc.setFontSize(12);
        doc.setFont(undefined, 'normal');
        doc.text(pdfS.examTitle, pageWidth / 2, y, { align: 'center' });
        y += 8;
    }
    y += 2;

    doc.setFontSize(13);
    doc.setFont(undefined, 'bold');
    const schoolName = schoolFullNames[paper.school] || paper.school;
    doc.text(schoolName, pageWidth / 2, y, { align: 'center' });
    y += 9;

    doc.setFontSize(12);
    doc.setFont(undefined, 'normal');
    doc.text(`${paper.school} - ${paper.setName}`, pageWidth / 2, y, { align: 'center' });
    y += 12;

    // ---- INSTRUCTIONS ----
    doc.setFontSize(11);
    doc.setFont(undefined, 'bold');
    doc.text('Instructions', marginLeft, y);
    y += 7;

    doc.setFont(undefined, 'normal');
    doc.setFontSize(10);
    const instructions = [
        '\u2022  All questions are multiple-choice.',
        '\u2022  Choose only one correct answer for each question.',
        '\u2022  Mark the correct answer on the OMR sheet.'
    ];
    instructions.forEach(line => {
        doc.text(line, marginLeft, y);
        y += lineHeight + 0.5;
    });
    y += 4;

    // ---- QUESTIONS BY CONCEPT SECTION ----
    const grouped = {};
    paper.questions.forEach(q => {
        if (!grouped[q.concept]) grouped[q.concept] = [];
        grouped[q.concept].push(q);
    });

    let globalQNum = 1;

    const allConcepts = Object.keys(grouped); // questions are already in paper order

    allConcepts.forEach(conceptKey => {
        const qs = grouped[conceptKey];
        if (!qs || qs.length === 0) return;

        // Separator before every concept section
        checkPage(20);
        drawSeparator();

        // Number patterns: NO concept title, NO explanation — questions start right away
        const isNumberPatterns = (conceptKey === 'number patterns');

        if (!isNumberPatterns) {
            // Concept title
            doc.setFontSize(12);
            doc.setFont(undefined, 'bold');
            const conceptTitle = conceptDisplayTitles[conceptKey] || conceptKey;
            doc.text(conceptTitle, marginLeft, y);
            y += 7;

            // Concept explanation (array of paragraphs)
            const paragraphs = conceptExplanations[conceptKey] || [];
            if (paragraphs.length > 0) {
                doc.setFontSize(9.5);
                doc.setFont(undefined, 'normal');
                paragraphs.forEach(para => {
                    if (para === '') {
                        // Blank line
                        y += lineHeight * 0.6;
                    } else {
                        const wrapped = doc.splitTextToSize(pdfSafe(para), contentWidth);
                        wrapped.forEach(line => {
                            checkPage(lineHeight);
                            doc.text(line, marginLeft, y);
                            y += lineHeight;
                        });
                    }
                });
                y += 3;
            }
        }

        // Questions
        qs.forEach(q => {
            // Estimate space: question + options ≈ 25
            checkPage(25);

            // Q number + question text on SAME line
            // "Q1    question text here..."
            doc.setFontSize(10.5);
            doc.setFont(undefined, 'bold');
            const qLabel = `Q${globalQNum}   `;
            const qLabelWidth = doc.getTextWidth(qLabel);

            doc.text(qLabel, marginLeft, y);

            doc.setFont(undefined, 'normal');
            const questionText = pdfSafe(q.question);
            const availWidth = contentWidth - qLabelWidth;
            const qLines = doc.splitTextToSize(questionText, availWidth);
            // First line on same row as Q label
            if (qLines.length > 0) {
                doc.text(qLines[0], marginLeft + qLabelWidth, y);
                y += lineHeight;
            }
            // Remaining lines indented to align with first line of text
            for (let i = 1; i < qLines.length; i++) {
                checkPage(lineHeight);
                doc.text(qLines[i], marginLeft + qLabelWidth, y);
                y += lineHeight;
            }
            y += 1.5;

            // Options — try all 4 on ONE line; fall back to 2-per-row if too wide
            if (q.displayOptions && q.displayOptions.length > 0) {
                const opts = q.displayOptions;
                doc.setFontSize(10);
                doc.setFont(undefined, 'normal');

                // Build option strings
                const optStrings = opts.map(o => `${o.letter}) ${pdfSafe(o.text)}`);

                // Measure total width if all on one line (with spacing between)
                const optGap = 8; // mm gap between options
                let totalWidth = 0;
                optStrings.forEach((s, i) => {
                    totalWidth += doc.getTextWidth(s);
                    if (i < optStrings.length - 1) totalWidth += optGap;
                });

                if (totalWidth <= contentWidth) {
                    // All 4 options on ONE line
                    checkPage(lineHeight);
                    let xPos = marginLeft;
                    const colWidth = contentWidth / opts.length;
                    optStrings.forEach((s, i) => {
                        doc.text(s, marginLeft + i * colWidth, y);
                    });
                    y += lineHeight;
                } else {
                    // Fall back to 2 per row
                    const halfWidth = contentWidth / 2;
                    for (let i = 0; i < opts.length; i += 2) {
                        checkPage(lineHeight);
                        doc.text(optStrings[i], marginLeft, y);
                        if (i + 1 < opts.length) {
                            doc.text(optStrings[i + 1], marginLeft + halfWidth, y);
                        }
                        y += lineHeight;
                    }
                }
            }

            y += 3;
            globalQNum++;
        });
    });

    // Final separator
    checkPage(10);
    drawSeparator();

    doc.save(`${paper.fileName}.pdf`);
}

// ========================================
// ANSWER KEY PDF GENERATOR
// ========================================

function downloadAnswerKeyPDF() {
    const paper = activeSheet();
    if (!paper || paper.questions.length === 0) {
        alert('Select a paper with questions first.');
        return;
    }

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.getWidth();
    const lineHeight = 7;
    let y = 20;

    const pdfS = getPdfSettings();
    doc.setFontSize(16);
    doc.setFont(undefined, 'bold');
    const answerKeyTitle = pdfS.institution
        ? `${pdfS.institution} \u2013 Answer Key \u2013 ${paper.school} - ${paper.setName}`
        : `Answer Key \u2013 ${paper.school} - ${paper.setName}`;
    doc.text(answerKeyTitle, pageWidth / 2, y, { align: 'center' });
    y += 8;
    if (pdfS.examTitle) {
        doc.setFontSize(11);
        doc.setFont(undefined, 'normal');
        doc.text(pdfS.examTitle, pageWidth / 2, y, { align: 'center' });
        y += 8;
    }
    y += 4;

    const grouped = {};
    paper.questions.forEach(q => {
        if (!grouped[q.concept]) grouped[q.concept] = [];
        grouped[q.concept].push(q);
    });

    let globalQNum = 1;
    const allConcepts = Object.keys(grouped); // questions are already in paper order

    allConcepts.forEach(conceptKey => {
        const qs = grouped[conceptKey];
        if (!qs || qs.length === 0) return;

        doc.setFontSize(11);
        doc.setFont(undefined, 'bold');
        doc.text(conceptDisplayTitles[conceptKey] || conceptKey, 20, y);
        y += 8;

        doc.setFontSize(10);
        doc.setFont(undefined, 'normal');
        qs.forEach(q => {
            if (y > 270) { doc.addPage(); y = 20; }
            doc.text(`Q${globalQNum}. ${q.correctLetter}`, 25, y);
            y += lineHeight;
            globalQNum++;
        });
        y += 4;
    });

    doc.save(`${paper.fileName} - Answer Key.pdf`);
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
        const badge = document.getElementById('adminSourceBadge');
        const text = document.getElementById('adminSourceText');
        if (badge) {
            badge.textContent = source;
            badge.className = 'admin-status-badge ' + (source === 'firestore' ? 'firestore' : 'json');
        }
        if (text) {
            text.textContent = source === 'firestore'
                ? 'Connected to Firestore — data is live'
                : 'Using local JSON files — Firestore unavailable';
        }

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
        renderAdminRulesTable();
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
        const data = await res.json();
        const sourceName = data.source?.source || data.data?.source || 'ok';
        adminToast(`Cache refreshed — source: ${sourceName}`);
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
        const [schoolsRes, displayRes] = await Promise.all([
            fetch(`${API}/api/schools`),
            fetch(`${API}/api/display-config`)
        ]);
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
        );        const configs = await Promise.all(configPromises);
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
        grid.innerHTML = '<p style="color:var(--text-secondary); font-style:italic;">No schools configured.</p>';
        return;
    }

    let html = '';
    ids.forEach(id => {
        const s = adminSchoolsCache[id];
        const conceptCount = s.concepts ? Object.keys(s.concepts).length : 0;
        const slotCount = s.concepts
            ? Object.values(s.concepts).reduce((sum, c) => sum + (c.slots || []).reduce((n, slot) => n + (slot.count || 1), 0), 0)
            : 0;

        html += `<div class="admin-school-card">`;
        html += `<div class="admin-school-card-id">${id}</div>`;
        html += `<div class="admin-school-card-label">${s.label || id}</div>`;
        html += `<div class="admin-school-card-meta">${conceptCount} concepts · ${slotCount} questions</div>`;
        html += `<div class="admin-school-card-actions">`;
        html += `<button class="admin-btn-sm" onclick="adminEditSchool('${id}')">Edit</button>`;
        html += `<button class="admin-btn-sm danger" onclick="adminDeleteSchool('${id}')">Delete</button>`;
        html += `</div>`;
        html += `</div>`;
    });
    grid.innerHTML = html;
}

// ---- Show Add School ----
function adminShowAddSchool() {
    adminEditorMode = 'add';
    adminEditingSchoolId = null;

    document.getElementById('adminEditorTitle').textContent = 'Add School';
    document.getElementById('adminSchoolId').value = '';
    document.getElementById('adminSchoolId').disabled = false;
    document.getElementById('adminSchoolLabel').value = '';
    document.getElementById('adminSchoolFullName').value = '';
    loadBlueprint({});

    document.getElementById('adminSchoolEditor').style.display = '';
    document.getElementById('adminSchoolEditor').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---- Edit School ----
function adminEditSchool(schoolId) {
    const school = adminSchoolsCache[schoolId];
    if (!school) return;

    adminEditorMode = 'edit';
    adminEditingSchoolId = schoolId;

    document.getElementById('adminEditorTitle').textContent = `Edit School — ${schoolId}`;
    document.getElementById('adminSchoolId').value = schoolId;
    document.getElementById('adminSchoolId').disabled = true;
    document.getElementById('adminSchoolLabel').value = school.label || '';
    document.getElementById('adminSchoolFullName').value = school.fullName || '';

    loadBlueprint(school.concepts);

    document.getElementById('adminSchoolEditor').style.display = '';
    document.getElementById('adminSchoolEditor').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// ---- Close Editor ----
function adminCloseEditor() {
    document.getElementById('adminSchoolEditor').style.display = 'none';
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

// ---- Render Rules Table ----
function renderAdminRulesTable() {
    const tbody = document.querySelector('#adminRulesTable tbody');
    if (!tbody) return;

    let html = '';
    adminRulesCache.forEach(r => {
        html += `<tr>`;
        html += `<td>${r.id}</td>`;
        html += `<td>${r.name || '—'}</td>`;
        html += `<td>${r.concept || '—'}</td>`;
        html += `<td>${(r.difficulties || []).join(', ')}</td>`;
        html += `</tr>`;
    });
    tbody.innerHTML = html;
}

function adminToggleRules() {
    const el = document.getElementById('adminRulesRef');
    el.style.display = el.style.display === 'none' ? '' : 'none';
}

// ---- Display Config Editor ----
function adminToggleDisplayConfig() {
    const el = document.getElementById('adminDisplayConfigEditor');
    if (el.style.display === 'none') {
        el.style.display = '';
        renderAdminDisplayConfig();
    } else {
        el.style.display = 'none';
    }
}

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
        titlesHtml += `<input type="text" data-config="title" data-key="${escapeHtml(key)}" value="${escapeHtml(val)}">`;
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
        namesHtml += `<input type="text" data-config="fullName" data-key="${escapeHtml(key)}" value="${escapeHtml(val)}">`;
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
        explHtml += `<textarea rows="4" data-config="explanation" data-key="${escapeHtml(key)}">${escapeHtml(text)}</textarea>`;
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
        conceptExplanations[el.dataset.key] = el.value.split('\n');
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

        adminToast('Display config saved');
        await loadAdminData();
        await reloadMainCaches();
    } catch (e) {
        adminToast('Save failed: ' + e.message, 'error');
    }
}

// ---- Concept Labels Editor ----
function adminToggleConceptLabels() {
    const el = document.getElementById('adminConceptLabelsEditor');
    if (el.style.display === 'none') {
        el.style.display = '';
        renderAdminConceptLabels();
    } else {
        el.style.display = 'none';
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
        html += `<input type="text" data-concept-label="${escapeHtml(key)}" value="${escapeHtml(existing || key)}">`;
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

        adminToast('Concept labels saved');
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

        console.log('Question Generator Ready — powered by API');
    } catch (e) {
        console.error('Failed to initialize:', e);
        document.getElementById('output').innerHTML =
            '<div class="placeholder"><p style="color:red;">Failed to connect to server. Make sure the server is running (npm start).</p></div>';
    }
});
