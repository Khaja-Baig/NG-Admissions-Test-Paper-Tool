// ============================================================================
// PEOPLE (Setup > People, only for admins)
// ============================================================================
// Who may use the tool, and as what. The person chooses a password with a link that
// goes to the email address.

let people = [];   // [{ uid, email, role, fixed }], fixed: set on the server

async function openPeople() {
    peopleNote('');
    document.getElementById('peopleList').innerHTML = '<p class="progress" role="status">Getting the list…</p>';
    try {
        ({ people } = await adminJson('/api/admin/people'));
        renderPeople();
    } catch (e) {
        document.getElementById('peopleList').innerHTML = `<p class="message">${escapeHtml(e.message)}</p>`;
    }
}

function renderPeople() {
    document.getElementById('peopleList').innerHTML = people.map(({ uid, email, role, fixed }) => {
        const you = email === me.email;
        const who = escapeHtml(email);
        return `
            <div class="type-row person" data-uid="${escapeHtml(uid)}">
                <div><b>${who}</b> ${you ? '<span class="badge">You</span>' : ''}</div>
                ${you || fixed ? `<span class="hint">${upperFirst(role)}</span>` : `
                    <select aria-label="Role of ${who}" onchange="changeRole(this)">
                        ${['user', 'admin'].map(r => `<option value="${r}" ${r === role ? 'selected' : ''}>${upperFirst(r)}</option>`).join('')}
                    </select>
                    <button class="small" onclick="copyLoginLink(this)" aria-label="Copy a login link for ${who}">Copy login link</button>
                    <button class="small danger" onclick="removePerson(this)" aria-label="Remove ${who}">Remove</button>`}
            </div>`;
    }).join('');
}

function peopleNote(text) {
    const el = document.getElementById('peopleNote');
    el.textContent = text;
    el.hidden = !text;
}

const personOf = el => people.find(p => p.uid === el.closest('.person').dataset.uid);

async function addPerson() {
    const input = document.getElementById('personEmail');
    const button = document.getElementById('addPersonBtn');
    if (!input.value.trim()) return peopleNote('Write the email address first.');
    peopleNote('');
    button.disabled = true;
    try {
        const role = document.getElementById('personRole').value;
        const added = await adminJson('/api/admin/people', { method: 'POST', body: JSON.stringify({ email: input.value, role }) });
        ({ people } = added);
        input.value = '';
        document.getElementById('personRole').value = 'user';
        renderPeople();
        try {
            await firebase.auth().sendPasswordResetEmail(added.email);
            peopleNote(`${added.email} is added. They open the tool and press "Sign in with Google", or choose a password with the link in the email they get now. No email, even in spam? Press "Copy login link" and send it yourself.`);
        } catch (e) {
            console.error('Email not sent:', e);
            peopleNote(`${added.email} is added, but the email could not be sent. Press "Copy login link" and send them the link yourself.`);
        }
    } catch (e) {
        peopleNote(e.message);
    } finally {
        button.disabled = false;
    }
}

async function changeRole(select) {
    const person = personOf(select);
    try {
        ({ people } = await adminJson(`/api/admin/people/${encodeURIComponent(person.uid)}`, { method: 'PUT', body: JSON.stringify({ role: select.value }) }));
        toast(`${person.email} is now ${select.value === 'admin' ? 'an admin' : 'a user'}`);
    } catch (e) {
        toast(e.message, 'error');
    }
    renderPeople(); // also puts the old role back when it failed
}

async function removePerson(button) {
    const person = personOf(button);
    if (!confirm(`Remove ${person.email}? They cannot use the tool any more.`)) return;
    try {
        ({ people } = await adminJson(`/api/admin/people/${encodeURIComponent(person.uid)}`, { method: 'DELETE' }));
        renderPeople();
        toast(`${person.email} is removed`);
    } catch (e) {
        toast(e.message, 'error');
    }
}

/** Whoever has the link can choose the password, so it is for that person only. */
async function copyLoginLink(button) {
    const person = personOf(button);
    button.disabled = true;
    try {
        const { link } = await adminJson(`/api/admin/people/${encodeURIComponent(person.uid)}/link`, { method: 'POST' });
        try {
            await navigator.clipboard.writeText(link);
            peopleNote(`The link is copied. Send it only to ${person.email}: with it, they choose their password.`);
        } catch {
            peopleNote(`Copy this link and send it only to ${person.email}: ${link}`);
        }
    } catch (e) {
        toast(e.message, 'error');
    } finally {
        button.disabled = false;
    }
}
