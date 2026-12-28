// ============================================================================
// DROPDOWNS
// ============================================================================
// Every <select> in the tool opens this list instead of the browser's own. The
// <select> stays the control: it keeps the value and sends its "change" event.
//
//   <select data-create="functionName" data-create-label="New concept">
//
// adds a last line for something that is not in the list. What the person typed goes
// to that function. A long list, or one like this, can be searched by typing.

let menu = null; // { el, anchor, search, items, rows, at, onPick, create }

/**
 * @param {HTMLElement} anchor  the control it belongs to
 * @param {{value: string, text: string, level?: string}[]} items
 * @param {{ value?: string, onPick: Function, create?: { label: string, run: Function } }} options
 */
function openMenu(anchor, items, { value, onPick, create }) {
    if (menu && menu.anchor === anchor) return closeMenu();
    closeMenu();
    const el = document.createElement('div');
    el.className = 'menu';
    el.popover = 'manual';
    const canSearch = Boolean(create) || items.length > 8;
    el.innerHTML = `${canSearch ? `<input type="text" role="combobox" aria-expanded="true" aria-controls="menuList" autocomplete="off" maxlength="60"
        placeholder="${create ? 'Search, or write your own' : 'Search'}" aria-label="${create ? 'Search, or write your own' : 'Search'}">` : ''}
        <div id="menuList" role="listbox" tabindex="-1" aria-label="${escapeHtml(anchor.getAttribute('aria-label') || '')}"></div>`;
    // Outside an open dialog nothing can be clicked
    (anchor.closest('dialog') || document.body).append(el);
    menu = { el, anchor, search: el.querySelector('input'), items, value, onPick, create, at: 0, rows: [] };
    if (menu.search) menu.search.addEventListener('input', () => fillMenu());
    el.addEventListener('keydown', menuKey);
    el.addEventListener('click', e => {
        const row = e.target.closest('[role=option]');
        if (row) chooseRow(Number(row.dataset.at));
    });
    fillMenu(true);
    el.showPopover();
    placeMenu();
    (menu.search || el.lastElementChild).focus({ preventScroll: true });
    showRow();
}

function closeMenu(giveFocus = false) {
    if (!menu) return;
    const { el, anchor } = menu;
    menu = null;
    el.remove();
    if (giveFocus && anchor.isConnected) anchor.focus({ preventScroll: true });
}

function fillMenu(first = false) {
    const typed = menu.search ? menu.search.value.trim() : '';
    const words = typed.toLowerCase().split(/\s+/);
    const fits = menu.items.filter(i => words.every(w => `${i.text} ${i.level || ''}`.toLowerCase().includes(w)));
    menu.rows = [...fits, ...(menu.create ? [{ create: true, text: `+ ${menu.create.label}${typed ? `: “${typed}”` : ''}` }] : [])];
    menu.at = Math.max(0, first ? menu.rows.findIndex(r => !r.create && r.value === menu.value) : 0);
    document.getElementById('menuList').innerHTML = menu.rows.map((r, i) =>
        `<div role="option" id="menuRow${i}" data-at="${i}" class="${r.create ? 'create' : ''}" aria-selected="${!r.create && r.value === menu.value}">${escapeHtml(r.text)}${r.level ? ` <span class="level ${escapeHtml(r.level)}">${escapeHtml(r.level)}</span>` : ''}</div>`).join('')
        || '<p class="hint">Nothing found</p>';
    showRow();
}

function showRow() {
    const list = document.getElementById('menuList');
    list.querySelectorAll('.at').forEach(r => r.classList.remove('at'));
    const row = document.getElementById(`menuRow${menu.at}`);
    if (!row) return;
    row.classList.add('at');
    row.scrollIntoView({ block: 'nearest' });
    (menu.search || list).setAttribute('aria-activedescendant', row.id);
}

/** Under the control, or above it when there is more room. */
function placeMenu() {
    const box = menu.anchor.getBoundingClientRect();
    const { el } = menu;
    const below = innerHeight - box.bottom - 12;
    const above = box.top - 12;
    const up = below < Math.min(el.scrollHeight, 260) && above > below;
    el.style.minWidth = `${Math.min(box.width, innerWidth - 16)}px`;
    el.style.maxHeight = `${Math.min(380, Math.max(140, up ? above : below))}px`;
    const least = Math.min(200, innerHeight - 16);
    if (Math.max(above, below) < least) { // a very low screen: over the control
        Object.assign(el.style, { maxHeight: `${innerHeight - 16}px`, top: '8px', bottom: 'auto' });
        el.style.left = `${Math.max(8, Math.min(box.left, innerWidth - el.offsetWidth - 8))}px`;
        return;
    }
    el.style.left = `${Math.max(8, Math.min(box.left, innerWidth - el.offsetWidth - 8))}px`;
    el.style.top = up ? 'auto' : `${box.bottom + 5}px`;
    el.style.bottom = up ? `${innerHeight - box.top + 5}px` : 'auto';
}

function chooseRow(at) {
    const row = menu.rows[at];
    if (!row) return;
    const { onPick, create, search } = menu;
    const typed = search ? search.value.trim() : '';
    closeMenu(true);
    if (row.create) create.run(typed);
    else onPick(row.value);
}

function menuKey(e) {
    const last = menu.rows.length - 1;
    const to = { ArrowDown: Math.min(last, menu.at + 1), ArrowUp: Math.max(0, menu.at - 1), PageDown: last, PageUp: 0 }[e.key];
    if (to !== undefined) { menu.at = to; showRow(); }
    else if (e.key === 'Enter' || (e.key === ' ' && !menu.search)) chooseRow(menu.at);
    else if (e.key === 'Escape') closeMenu(true);
    else if (e.key === 'Tab') return closeMenu(true);
    else return;
    e.preventDefault();
    e.stopPropagation();
}

// ---- Every <select> ----

function openSelect(select) {
    const { create, createLabel } = select.dataset;
    openMenu(select, [...select.options].map(o => ({ value: o.value, text: o.text, level: o.dataset.level })), {
        value: select.value,
        onPick: value => {
            if (value === select.value) return;
            select.value = value;
            select.dispatchEvent(new Event('change', { bubbles: true }));
        },
        create: create && { label: createLabel, run: typed => window[create](typed, select) }
    });
}

document.addEventListener('mousedown', e => {
    const select = e.target.closest('select');
    if (menu && !menu.el.contains(e.target) && !menu.anchor.contains(e.target)) closeMenu();
    if (!select || select.disabled || e.button) return;
    e.preventDefault();
    select.focus({ preventScroll: true });
    openSelect(select);
});
document.addEventListener('keydown', e => {
    if (e.target.tagName !== 'SELECT' || ![' ', 'Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    e.preventDefault();
    openSelect(e.target);
});
// On a phone the browser opens its own list when the finger goes up
let touchAt = null;
document.addEventListener('touchstart', e => { touchAt = e.touches[0].clientY; }, { passive: true });
document.addEventListener('touchend', e => {
    const select = e.target.closest('select');
    if (!select || select.disabled || Math.abs(e.changedTouches[0].clientY - touchAt) > 8) return;
    e.preventDefault();
    openSelect(select);
}, { passive: false });
// The list stays with its control while the page moves
document.addEventListener('scroll', e => {
    if (!menu || menu.el.contains(e.target)) return;
    const { top, bottom } = menu.anchor.getBoundingClientRect();
    if (bottom < 0 || top > innerHeight) closeMenu();
    else placeMenu();
}, true);
addEventListener('resize', () => { if (menu && !(menu.search && document.activeElement === menu.search)) closeMenu(); });
