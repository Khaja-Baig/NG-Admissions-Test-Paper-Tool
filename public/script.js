// ============================================================================
// SHARED: server data, screens, login, messages
// ============================================================================

// The login. These values are not secret: they only name the project.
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

// ---- What the server knows (loaded once, and again after a change in Setup) ----

let schools = {};           // { SOP: { label, fullName, blueprint: { concept: [{ ruleId, difficulty, count }] } } }
let questionTypes = [];     // [{ id, concept, name, description, difficulties, added, own }]
let concepts = {};          // { percentages: { title: { en, hi, mr }, explanation: { en: [line], hi, mr } } }
let me = { email: '', role: 'user' }; // who is logged in
let paperWords = {};        // { en: { sheet, schools, examNames }, hi, mr }

const LANGUAGES = { en: 'English', hi: 'हिन्दी', mr: 'मराठी' };
const LEVELS = ['easy', 'medium', 'hard'];
const upperFirst = text => text[0].toUpperCase() + text.slice(1);

const conceptTitle = key => (concepts[key] ? concepts[key].title.en : key);
const schoolLabel = id => (schools[id] ? schools[id].label : id);

const NO_CONNECTION = 'Cannot reach the server. Check the internet and try again.';

const isAdmin = () => me.role === 'admin';
const loggedIn = () => typeof firebase !== 'undefined' && firebase.auth().currentUser;

/** Every request carries the login. It lasts an hour, and Firebase renews it when needed. */
async function askServer(path, options = {}) {
    const user = loggedIn();
    // Without internet it cannot be renewed; sw.js then answers without it
    const token = user ? await user.getIdToken().catch(() => null) : null;
    let res;
    try {
        res = await fetch(path, { ...options, headers: { ...options.headers, ...(token && { Authorization: `Bearer ${token}` }) } });
    } catch {
        throw new Error(NO_CONNECTION);
    }
    if (res.status === 401 && user && !token) throw new Error(NO_CONNECTION);
    const data = await res.json().catch(() => ({})); // a page of the host, while the server starts
    if (res.ok) return data;
    const message = data.error || 'Something went wrong. Try again.';
    if (res.status === 401 || data.kind === 'stranger') {
        showLogin(user ? message : '');
        if (user) logOut();
    }
    throw Object.assign(new Error(message), { status: res.status, kind: data.kind });
}

async function loadServerData() {
    const data = await askServer('/api/data');
    ({ schools, questionTypes, concepts, paperWords, me = me } = data);
    // The copy for use without internet, see sw.js
    if ('caches' in window) caches.open('tool').then(cache => cache.put('/api/data', Response.json(data))).catch(() => { /* no room */ });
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
    openScreen(name);
    document.querySelectorAll('[data-nav]').forEach(a => {
        a.classList.toggle('active', a.dataset.nav === (name === 'setup' ? 'setup' : 'home'));
    });
    scrollTo(0, 0);
    hideUndo();

    openPaper(name === 'paper' ? part : null);
    if (name === 'home') renderHome();
    if (name === 'setup') showSetup(part, id);
}

function goTo(hash) {
    if (location.hash === hash) { shownHash = null; showScreen(); } else location.hash = hash;
}

window.addEventListener('hashchange', showScreen);
window.addEventListener('beforeunload', event => { if (blueprintChanged) event.preventDefault(); });

/** Shows only this screen. */
function openScreen(name) {
    document.querySelectorAll('.screen').forEach(el => { el.hidden = el.id !== `screen-${name}`; });
    document.getElementById('mainNav').hidden = name === 'login';
}

let starts = 0;

/** Gets everything and opens the tool: at the start, and after a login. */
async function start() {
    const run = ++starts;
    try {
        await Promise.all([loadServerData(), loadPapers()]);
    } catch (e) {
        if (run !== starts || ready || e.status === 401 || e.kind === 'stranger') return; // showLogin() has said it
        if (!document.getElementById('screen-login').hidden) return loginMessage(e.message);
        console.error('Could not start:', e);
        document.getElementById('schoolCards').innerHTML = `<div class="empty">
            <h2>The tool could not start</h2><p>Check the internet connection, wait a moment and try again.</p>
            <button class="primary" onclick="location.reload()">Try again</button></div>`;
        return undefined;
    }
    if (run !== starts) return undefined;
    ready = true;
    shownHash = null;
    showScreen();
    return loadAiKey();
}

const pageLoaded = new Promise(done => addEventListener('DOMContentLoaded', done, { once: true }));
if (typeof firebase === 'undefined') pageLoaded.then(start); // the tool may work without a login, or offline
else {
    // Comes once at the start, and after every login and logout
    firebase.auth().onAuthStateChanged(() => pageLoaded.then(start));
    pageLoaded.then(() => setTimeout(() => { if (!starts) start(); }, 8000)); // the login service is slow
}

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

/** The mistake behind each wrong option, for the person who checks the paper. */
const reasonsHtml = (reasons = []) => (reasons.some(Boolean)
    ? `<details class="reasons"><summary>Why these wrong options?</summary><ul>${reasons.map((r, i) =>
        (r ? `<li><b>${'ABCD'[i]}</b> ${escapeHtml(r)}</li>` : '')).join('')}</ul></details>` : '');

// ---- Requests ----

const postJson = (path, body) => askServer(path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
});

const adminJson = (path, options = {}) => askServer(path, { ...options, headers: { 'Content-Type': 'application/json' } });

// ---- Login ----

/** @param {string} [message]  why the login is asked for, when there is something to say */
function showLogin(message) {
    ready = false;
    blueprintChanged = false;
    aiKey = null;
    document.querySelectorAll('dialog[open]').forEach(d => d.close());
    if ('caches' in window) caches.open('tool').then(cache => cache.delete('/api/data')).catch(() => { /* nothing kept */ });
    if (message) loginMessage(message);
    if (typeof firebase === 'undefined') loginMessage('The login could not be loaded. Check the internet and open this page again.');
    openScreen('login');
}

function loginMessage(text) {
    const el = document.getElementById('loginError');
    el.textContent = text;
    el.hidden = !text;
}

async function logIn() {
    const email = document.getElementById('adminEmail').value.trim();
    const password = document.getElementById('adminPassword').value;
    const button = document.getElementById('loginBtn');
    if (!email || !password) return loginMessage('Enter your email and password.');

    loginMessage('');
    button.disabled = true;
    button.textContent = 'Logging in…';
    try {
        await firebase.auth().signInWithEmailAndPassword(email, password); // start() goes on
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

/** For people on the list whose email is a Google account: no password of the tool needed. */
async function logInWithGoogle() {
    const provider = new firebase.auth.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    loginMessage('');
    try {
        await firebase.auth().signInWithPopup(provider); // start() goes on
    } catch (error) {
        if (['auth/popup-closed-by-user', 'auth/cancelled-popup-request'].includes(error.code)) return;
        console.error('Google login failed:', error);
        loginMessage({
            'auth/popup-blocked': 'The browser blocked the Google window. Allow pop-ups for this page and try again.',
            'auth/network-request-failed': 'No connection to the login service. Check the internet and try again.',
            'auth/operation-not-allowed': 'Login with Google is not switched on yet. The admin does that in Firebase.',
            'auth/unauthorized-domain': 'Login with Google is not allowed for this address yet. The admin adds it in Firebase.'
        }[error.code] || 'The login with Google did not work. Try again, or use email and password.');
    }
}

async function resetPassword() {
    const email = document.getElementById('adminEmail').value.trim();
    if (!email) return loginMessage('Write your email above first, then press this again.');
    try {
        await firebase.auth().sendPasswordResetEmail(email);
    } catch (error) {
        console.error('Password reset failed:', error);
        if (error.code !== 'auth/user-not-found') return loginMessage('The email could not be sent. Check the address and try again.');
    }
    loginMessage('If this email is on the list, a link to choose a password is on its way. Look in the spam folder too.');
}

function logOut() {
    if (blueprintChanged && !confirm('Leave without saving the blueprint?')) return undefined;
    blueprintChanged = false;
    return firebase.auth().signOut().catch(error => console.error('Logout failed:', error));
}

// ---- Without internet ----
// After the first visit, sw.js keeps the tool in this browser

if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { /* works online as before */ });

const showConnection = () => { document.getElementById('offlineNote').hidden = navigator.onLine; };
addEventListener('online', showConnection);
addEventListener('offline', showConnection);
showConnection();
