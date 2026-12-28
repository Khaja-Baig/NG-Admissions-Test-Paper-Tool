// ============================================================================
// SHARED: server data, screens, login, messages
// ============================================================================

// The login for Setup. These values are not secret: they only name the project.
const firebaseConfig = {
  apiKey: "AIzaSyCD-4Isp0EANhyY0XiZLw7Rh-Zi7PypPX8",
  authDomain: "exam-paper-generator-44a6e.firebaseapp.com",
  projectId: "exam-paper-generator-44a6e",
  storageBucket: "exam-paper-generator-44a6e.firebasestorage.app",
  messagingSenderId: "750425688843",
  appId: "1:750425688843:web:041af84faca8234d2c700e"
};

if (typeof firebase !== 'undefined') {
    firebase.initializeApp(firebaseConfig);
}

let adminAuthToken = null;

// ---- What the server knows (loaded once, and again after a change in Setup) ----

let schools = {};           // { SOP: { label, fullName, blueprint: { concept: [{ ruleId, difficulty, count }] } } }
let questionTypes = [];     // [{ id, concept, name, description, difficulties, added, own }]
let concepts = {};          // { percentages: { title: { en, hi, mr }, explanation: { en: [line], hi, mr } } }
let paperWords = {};        // { en: { sheet, schools, examNames }, hi, mr }

const LANGUAGES = { en: 'English', hi: 'हिन्दी', mr: 'मराठी' };
const LEVELS = ['easy', 'medium', 'hard'];
const upperFirst = text => text[0].toUpperCase() + text.slice(1);

const conceptTitle = key => (concepts[key] ? concepts[key].title.en : key);
const schoolLabel = id => (schools[id] ? schools[id].label : id);

const NO_CONNECTION = 'Cannot reach the server. Check the internet and try again.';

async function askServer(path, options) {
    let res;
    try {
        res = await fetch(path, options);
    } catch {
        throw new Error(NO_CONNECTION);
    }
    const data = await res.json().catch(() => ({})); // a page of the host, while the server starts
    if (!res.ok) throw Object.assign(new Error(data.error || 'Something went wrong. Try again.'), { status: res.status, kind: data.kind });
    return data;
}

async function loadServerData() {
    ({ schools, questionTypes, concepts, paperWords } = await askServer('/api/data'));
}

// ---- Screens ----
// The address says what is on screen, so Back, refresh and bookmarks work:
//   #            home             #setup            schools
//   #paper/<id>  one paper        #setup/school/SOP, #setup/questions

let ready = false;
let shownHash = null;

function showScreen() {
    if (!ready || location.hash === shownHash) return;
    if (blueprintChanged && !confirm('Leave without saving the blueprint?')) {
        history.replaceState(null, '', shownHash);
        return;
    }
    blueprintChanged = false;
    shownHash = location.hash || '#';
    const [screen, part, id] = location.hash.slice(1).split('/').map(decodeURIComponent);

    let name = 'home';
    if (screen === 'setup') name = 'setup';
    if (screen === 'paper' && papers.some(p => p.id === part)) name = 'paper';
    document.querySelectorAll('.screen').forEach(el => { el.hidden = el.id !== `screen-${name}`; });
    document.querySelectorAll('[data-nav]').forEach(a => {
        a.classList.toggle('active', a.dataset.nav === (name === 'setup' ? 'setup' : 'home'));
    });
    scrollTo(0, 0);
    hideUndo();

    openPaper(name === 'paper' ? part : null);
    if (name === 'home') renderHome();
    if (name === 'setup') showSetup(part || 'schools', id);
}

function goTo(hash) {
    if (location.hash === hash) { shownHash = null; showScreen(); } else location.hash = hash;
}

window.addEventListener('hashchange', showScreen);
window.addEventListener('beforeunload', event => { if (blueprintChanged) event.preventDefault(); });

document.addEventListener('DOMContentLoaded', async () => {
    try {
        await Promise.all([loadServerData(), loadPapers()]);
    } catch (e) {
        console.error('Could not start:', e);
        document.getElementById('schoolCards').innerHTML = `<div class="empty">
            <h2>The tool could not start</h2><p>Check the internet connection, wait a moment and try again.</p>
            <button class="primary" onclick="location.reload()">Try again</button></div>`;
        return;
    }
    ready = true;
    showScreen();
});

// ---- Messages ----

/** A short message in the corner. With "undo", it has a button that takes the action back. */
function toast(message, type = 'success', undo = null) {
    const el = document.getElementById('toast');
    el.textContent = message;
    el.className = `toast ${type} show`;
    if (undo) {
        const button = document.createElement('button');
        button.textContent = 'Undo';
        button.onclick = () => { hideUndo(); undo(); };
        el.append(button);
    }
    clearTimeout(el.timer);
    el.timer = setTimeout(() => el.classList.remove('show'), undo || type === 'error' ? 8000 : 3500);
}

/** After another change or on another screen, taking the last action back would surprise. */
function hideUndo() {
    const el = document.getElementById('toast');
    if (el.querySelector('button')) el.classList.remove('show');
}

/** A message that stays, for something the person has to act on. */
function showPageMessage(text) {
    const el = document.getElementById('pageMessage');
    el.textContent = text;
    el.hidden = !text;
}

function escapeHtml(text) {
    return String(text ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Each concept has its own soft colour, the same everywhere in the tool
const CONCEPT_COLOURS = ['#dba45c', '#7ba7c4', '#94b58a', '#b795bd', '#d6917f', '#74b3a5', '#9d9ccf', '#c4a383'];
const colourOf = concept => {
    const at = [...new Set(questionTypes.map(t => t.concept))].indexOf(concept);
    return `--c: ${CONCEPT_COLOURS[Math.max(0, at) % CONCEPT_COLOURS.length]}`;
};

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// ---- A question, wherever it is shown ----

function optionsHtml(q, showAnswer) {
    const long = q.displayOptions.some(o => o.text.length > 16);
    return `<div class="pq-options ${long ? 'long' : ''}">${q.displayOptions.map(o =>
        `<span class="${showAnswer && o.letter === q.correctLetter ? 'correct' : ''}">${o.letter}) ${escapeHtml(o.text)}</span>`).join('')}</div>`;
}

/** "under" and "after" are extra HTML. */
function questionHtml(q, number, { showAnswer, under = '', after = '' }) {
    return `
        <div class="pq">
            <span class="pq-number">Q${number}</span>
            <div class="pq-content">
                <p>${escapeHtml(q.question)}</p>
                ${optionsHtml(q, showAnswer)}
                ${under}
            </div>
            ${after}
        </div>`;
}

// ---- Requests ----

const postJson = (path, body) => askServer(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
});

/** A request that needs a login. */
async function adminJson(path, options = {}) {
    if (!adminAuthToken) throw new Error('Log in first.');
    try {
        // A login lasts an hour; this gives a new token when the old one has run out
        const user = typeof firebase !== 'undefined' && firebase.auth().currentUser;
        if (user) adminAuthToken = await user.getIdToken();
    } catch {
        throw new Error(NO_CONNECTION);
    }
    try {
        return await askServer(path, { ...options, headers: { Authorization: `Bearer ${adminAuthToken}`, 'Content-Type': 'application/json' } });
    } catch (e) {
        if (e.status === 401) adminLogout();
        throw e;
    }
}

// ---- Login ----

if (typeof firebase !== 'undefined') {
    firebase.auth().onAuthStateChanged(async user => {
        adminAuthToken = user ? await user.getIdToken() : null;
        document.getElementById('loginForm').hidden = Boolean(user);
        document.getElementById('adminDashboard').hidden = !user;
        document.getElementById('adminUserInfo').textContent = user ? user.email : '';
        // The login can be known before the last script of the page is there
        if (document.readyState === 'loading') await new Promise(done => addEventListener('DOMContentLoaded', done, { once: true }));
        if (user) loadAiKey(); else aiKey = null;
    });
}

function loginMessage(text) {
    const el = document.getElementById('loginError');
    el.textContent = text;
    el.hidden = !text;
}

async function adminLogin() {
    const email = document.getElementById('adminEmail').value.trim();
    const password = document.getElementById('adminPassword').value;
    const button = document.getElementById('loginBtn');
    if (!email || !password) return loginMessage('Enter your email and password.');

    loginMessage('');
    button.disabled = true;
    button.textContent = 'Logging in…';
    try {
        await firebase.auth().signInWithEmailAndPassword(email, password);
        document.getElementById('adminPassword').value = '';
    } catch (error) {
        console.error('Login failed:', error);
        loginMessage({
            'auth/network-request-failed': 'No connection to the login service. Check the internet and try again.',
            'auth/too-many-requests': 'Too many tries. Wait a few minutes and try again.'
        }[error.code] || 'The email or password is not right.');
    } finally {
        button.disabled = false;
        button.textContent = 'Log in';
    }
}

async function resetPassword() {
    const email = document.getElementById('adminEmail').value.trim();
    if (!email) return loginMessage('Enter your email first, then press "Forgot the password?" again.');
    try {
        await firebase.auth().sendPasswordResetEmail(email);
    } catch (error) {
        console.error('Password reset failed:', error);
        if (error.code !== 'auth/user-not-found') return loginMessage('The email could not be sent. Check the address and try again.');
    }
    loginMessage('If this email has a login, a link to set a new password is on its way.');
}

function adminLogout() {
    return firebase.auth().signOut().catch(error => console.error('Logout failed:', error));
}

// ---- Without internet ----
// After the first visit, sw.js keeps the tool in this browser

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { /* works online as before */ });

const showConnection = () => { document.getElementById('offlineNote').hidden = navigator.onLine; };
addEventListener('online', showConnection);
addEventListener('offline', showConnection);
showConnection();
