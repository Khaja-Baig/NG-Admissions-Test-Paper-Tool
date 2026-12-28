// ============================================================================
// PRINTING (question papers and answer keys)
// ============================================================================
// Lays out A4 pages in a frame, shows them, and prints them with the browser,
// where "Save as PDF" is one of the printers. The browser draws the text, so ₹
// and Indian scripts come out right.
//
// One PDF is one set in one language, or the answer key of all sets.
// A sheet is a list of blocks (HTML strings). A block is never split over two
// pages. The blocks of one "section" (a concept with its explanation and questions) stay
// together on a page: a section that does not fit on the rest of a page starts a new one.

const PRINT_CSS = `
@page { size: A4; margin: 0; }
* { box-sizing: border-box; margin: 0; }
body {
    background: #d5d7dc; color: #000;
    font: 11.5pt/1.45 Arial, Helvetica, "Noto Sans", "Noto Sans Devanagari", "Nirmala UI", sans-serif;
}
.page {
    width: 210mm; height: 296.9mm; padding: 16mm 20mm 0; margin: 6mm auto;
    background: #fff; position: relative; overflow: hidden; break-after: page;
}
.page:last-child { break-after: auto; }
.body { height: 262mm; }
.foot {
    position: absolute; left: 20mm; right: 20mm; bottom: 8mm;
    display: flex; justify-content: space-between; font-size: 9pt; color: #333;
}
.block { padding-bottom: 5mm; }
.compact { font-size: 11pt; line-height: 1.36; }
.compact .page { padding-top: 13mm; }
.compact .body { height: 266mm; }
.compact .block { padding-bottom: 3.6mm; }
.compact .rule { padding-top: 3.6mm; }
.compact .options { margin-top: 1.8mm; }
.compact .section p { min-height: 1.5mm; }
.head { text-align: center; font-weight: bold; font-size: 14pt; }
.head p { margin-bottom: 2.5mm; }
.head .extra { font-size: 11.5pt; }
.head .student { display: flex; align-items: flex-end; gap: 3mm; margin-top: 6mm; font-size: 11.5pt; font-weight: normal; }
.student i { flex: 2; border-bottom: 0.3mm solid #000; }
.student i.short { flex: 1; }
.solution { margin: 1.5mm 0; color: #333; }
.instructions h2, .section h2 { font-size: 11.5pt; margin-bottom: 2.5mm; }
.instructions ul { padding-left: 8mm; }
.instructions li { margin-bottom: 1mm; }
.section { padding-bottom: 4mm; }
.rule { border-top: 0.4mm solid #000; padding-top: 5mm; }
.block:first-child.rule { border-top: 0; padding-top: 0; }
.section p { min-height: 2.5mm; white-space: pre-wrap; }
.in-sections .q { padding-bottom: calc(5mm + var(--room, 0mm)); }
.compact .in-sections .q { padding-bottom: calc(3.6mm + var(--room, 0mm)); }
.q { display: grid; grid-template-columns: 12mm minmax(0, 1fr); }
.q .text { white-space: pre-line; }
.options { grid-column: 2; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 1.5mm 4mm; margin-top: 2.5mm; }
.options.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.options.one { grid-template-columns: minmax(0, 1fr); }
.options.four span, .options.two span { white-space: nowrap; }
.key { border-collapse: collapse; margin: 0 auto; }
.key th, .key td { border: 0.25mm solid #000; padding: 0.6mm 2.5mm; text-align: center; min-width: 14mm; white-space: nowrap; }
.key th { background: #eee; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
@media screen { .page { box-shadow: 0 1mm 4mm rgba(0, 0, 0, .25); } }
@media print { body { background: none; } .page { margin: 0; } }
`;

// ---- What goes on the pages ----

const printable = text => escapeHtml(String(text).replace(/\bRs\.\s?(?=\d)/g, '₹'));

/** Lines broken in the middle of a sentence are joined; the page is wider than the screen. */
const flowing = text => text.replace(/([^.?!:)।])\n/g, '$1 ');

function headerBlock(lines, extra = '') {
    return { html: `<div class="head">${lines.filter(Boolean).map(l => `<p>${printable(l)}</p>`).join('')}${extra}</div>` };
}

/** The lines that a person can add under the heading of a paper. */
function extraHeading({ name, roll }) {
    const { extra, student } = getPdfSettings();
    return (extra ? `<p class="extra">${printable(extra)}</p>` : '')
        + (student ? `<p class="student"><span>${name}:</span><i></i><span>${roll}:</span><i class="short"></i></p>` : '');
}

/** Everything on a paper besides its questions. What has no translation stays in English. */
function wordsFor(lang) {
    const { sheet, schools: names, examNames } = paperWords[lang];
    const { institution, examTitle } = getPdfSettings();
    const texts = key => concepts[key] || { title: { en: key }, explanation: { en: [] } };
    return {
        sheet,
        examName: [institution, examTitle].filter(Boolean).map(text => examNames[text] || text).join(' – '),
        school: id => names[id] || (schools[id] ? schools[id].fullName : id),
        title: key => texts(key).title[lang] || texts(key).title.en,
        explanation: key => texts(key).explanation[lang] || texts(key).explanation.en
    };
}

function questionBlock(q, number) {
    return {
        className: 'q',
        html: `<b>Q${number}</b><div class="text">${printable(flowing(q.question))}</div>
            <div class="options four">${q.displayOptions.map(o => `<span>${o.letter}) ${printable(o.text)}</span>`).join('')}</div>`
    };
}

/** @param {string[]} heading  lines at the top of the first page */
function paperSheet(heading, footer, questions, words) {
    const blocks = [
        headerBlock(heading, extraHeading(words.sheet)),
        {
            className: 'instructions',
            html: `<h2>${printable(words.sheet.instructions)}</h2><ul>${words.sheet.rules.map(r => `<li>${printable(r)}</li>`).join('')}</ul>`
        }
    ];
    let section = 0;
    questions.forEach((q, i) => {
        const block = questionBlock(q, i + 1);
        if (!i || questions[i - 1].concept !== q.concept) {
            section++;
            const explanation = words.explanation(q.concept);
            // As in the reference papers, a section with nothing to explain has no title
            if (explanation.length) {
                blocks.push({
                    className: 'section rule', section, keep: true,
                    html: `<h2>${printable(words.title(q.concept))}</h2>${explanation.map(p => `<p>${printable(p)}</p>`).join('')}`
                });
            } else {
                block.className += ' rule';
            }
        }
        blocks.push({ ...block, section });
    });
    return { blocks, footer, pageText: words.sheet.page };
}

/** The questions with the right answer and the steps to it. */
function solutionSheet(heading, footer, questions, checks, words) {
    return {
        blocks: [headerBlock(heading), ...questions.map((q, i) => {
            const right = q.displayOptions.find(o => o.letter === q.correctLetter);
            return {
                className: 'q',
                html: `<b>Q${i + 1}</b><div><div class="text">${printable(flowing(q.question))}</div>
                    <p class="solution">${checks[i].working.map(printable).join('<br>')}</p><p><b>✓ ${right.letter}) ${printable(right.text)}</b></p></div>`
            };
        })],
        footer, pageText: words.sheet.page
    };
}

/** One table with a column for each set. */
function answerKeySheet(heading, footer, sets) {
    const ROWS = 28; // what fits under the heading
    const COLUMNS = 9;
    const count = Math.max(...sets.map(s => s.questions.length));
    const blocks = [headerBlock(heading)];
    const parts = Array.from({ length: Math.ceil(sets.length / COLUMNS) }, (_, i) => sets.slice(i * COLUMNS, (i + 1) * COLUMNS));
    for (const part of parts) for (let from = 0; from < count; from += ROWS) {
        const rows = Array.from({ length: Math.min(ROWS, count - from) }, (_, i) => from + i);
        blocks.push({
            html: `<table class="key"><tr><th>Q</th>${part.map(s => `<th>Set ${escapeHtml(s.name)}</th>`).join('')}</tr>
                ${rows.map(i => `<tr><th>${i + 1}</th>${part.map(s => `<td>${s.questions[i] ? s.questions[i].correctLetter : ''}</td>`).join('')}</tr>`).join('')}</table>`
        });
    }
    return { blocks, footer, pageText: paperWords.en.sheet.page };
}

// ---- Laying out pages ----

function fitOptions(el) {
    const options = el.querySelector('.options');
    if (!options) return;
    for (const fit of ['four', 'two', 'one']) {
        options.className = `options ${fit}`;
        if ([...options.children].every(o => o.scrollWidth <= o.clientWidth)) return;
    }
}

/** Uses slightly tighter spacing when that keeps a section together or saves paper.
 * @returns {number} pages */
function layOut(doc, sheet) {
    const pagesWith = (compact, share) => {
        doc.body.className = compact ? 'compact' : '';
        return fillPages(doc, sheet, share);
    };
    const normal = pagesWith(false, 1);
    const tight = pagesWith(true, 1);
    const compact = tight.divided < normal.divided || (tight.divided === normal.divided && tight.pages < normal.pages);
    const best = compact ? tight : normal;
    // On as many pages, but not one page packed and the next one nearly empty
    [0.6, 0.7, 0.8, 0.9, 1].some(share => {
        const now = pagesWith(compact, share);
        return now.pages === best.pages && now.divided === best.divided;
    });
    giveRoom(doc);
    return best.pages;
}

/** Spreads what is left on the pages between the questions, the same everywhere. */
function giveRoom(doc) {
    const MOST = 9; // mm after each question
    const rooms = [...doc.querySelectorAll('.page.in-sections')].filter(page => page.querySelector('.q')).map(page => {
        const body = page.firstChild;
        const left = body.getBoundingClientRect().bottom - body.lastElementChild.lastElementChild.getBoundingClientRect().bottom;
        const mm = page.getBoundingClientRect().width / 210;
        return (left / mm - 1) / page.querySelectorAll('.q').length;
    });
    doc.body.style.setProperty('--room', `${Math.max(0, Math.min(MOST, ...rooms)).toFixed(2)}mm`);
}

/**
 * @param {number} share  a section may join another one on a page up to this part of the page
 * @returns {{ pages: number, divided: number }} divided: sections longer than a page
 */
function fillPages(doc, { blocks, footer, pageText }, share) {
    doc.body.innerHTML = '';
    doc.body.style.removeProperty('--room');
    const inSections = blocks.some(b => b.section);
    const pages = [];
    const addPage = () => {
        const page = doc.createElement('div');
        page.className = inSections ? 'page in-sections' : 'page';
        page.innerHTML = '<div class="body"></div>';
        doc.body.append(page);
        pages.push(page);
        return page.firstChild;
    };
    let body = addPage();
    let divided = 0;
    const isFull = (part = 1) => {
        const { top, height } = body.getBoundingClientRect();
        return body.lastElementChild.lastElementChild.getBoundingClientRect().bottom > top + height * part;
    };

    /** Block after block, for what may be divided. */
    const flow = part => {
        let kept = []; // blocks at the end of the page that must stay with the next one
        for (const { el, keep } of part) {
            body.append(el);
            if (isFull() && body.children.length > kept.length + 1) {
                body = addPage();
                body.append(...kept, el);
            }
            kept = keep ? [...kept, el] : [];
        }
    };

    for (let i = 0; i < blocks.length;) {
        const { section } = blocks[i];
        const part = [];
        for (; i < blocks.length && blocks[i].section === section; i++) {
            const el = doc.createElement('div');
            el.className = `block ${blocks[i].className || ''}`;
            el.innerHTML = blocks[i].html;
            body.append(el);
            fitOptions(el);
            part.push({ el, keep: blocks[i].keep });
        }
        if (!isFull(section > 1 && part.length < body.children.length ? share : 1)) continue;
        const start = body;
        part.forEach(({ el }) => el.remove());
        if (section === undefined) { flow(part); continue; }

        if (body.children.length) body = addPage();
        body.append(...part.map(p => p.el));
        if (!isFull()) continue;
        // Longer than a page: it has to be divided, between two questions
        divided++;
        part.forEach(({ el }) => el.remove());
        if (section === 1 && start !== body) { // under the heading of the paper
            pages.pop().remove();
            body = start;
        }
        flow(part);
    }
    pages.forEach((page, i) => {
        const foot = doc.createElement('div');
        foot.className = 'foot';
        foot.innerHTML = `<span>${printable(footer)}</span><span>${pageText.replace('{page}', i + 1).replace('{pages}', pages.length)}</span>`;
        page.append(foot);
    });
    return { pages: pages.length, divided };
}

// ---- The heading, kept in this browser ----

const DEFAULT_PDF_SETTINGS = { institution: 'NavGurukul', examTitle: 'Screening Test', extra: '', student: false };

function getPdfSettings() {
    try {
        return { ...DEFAULT_PDF_SETTINGS, ...JSON.parse(localStorage.getItem('pdfSettings') || '{}') };
    } catch {
        return { ...DEFAULT_PDF_SETTINGS };
    }
}

function savePdfSettings() {
    const value = id => document.getElementById(id).value.trim();
    localStorage.setItem('pdfSettings', JSON.stringify({ institution: value('pdfInstitution'), examTitle: value('pdfExamTitle'), extra: value('pdfExtra'), student: document.getElementById('pdfStudent').checked }));
    refreshPrintView();
}

// ---- The print view ----

const LANGUAGE_FILE_NAMES = { en: 'English', hi: 'Hindi', mr: 'Marathi' };

let printView = null; // { title }, the name of the PDF

function openPrint() {
    const paper = activePaper();
    const choice = (name, value, text, on) =>
        `<label class="chip"><input type="radio" name="${name}" value="${value}" ${on ? 'checked' : ''} onchange="refreshPrintView()"><span>${text}</span></label>`;
    // One PDF is one set in one language; it starts with what was on screen
    document.getElementById('printSets').innerHTML = paper.sets.map((s, i) => choice('printSet', i, s.name, i === activeSetIndex)).join('');
    document.getElementById('printLangs').innerHTML =
        Object.entries(LANGUAGES).map(([lang, name]) => choice('printLang', lang, name, lang === paperLang)).join('');
    document.querySelector('[name=printWhat][value=papers]').checked = true;
    const { institution, examTitle, extra, student } = getPdfSettings();
    document.getElementById('pdfExtra').value = extra;
    document.getElementById('pdfStudent').checked = student;
    document.getElementById('pdfInstitution').value = institution;
    document.getElementById('pdfExamTitle').value = examTitle;
    document.getElementById('printOptions').open = innerWidth > 800;

    document.getElementById('printView').showModal();
    const doc = document.getElementById('printFrame').contentDocument;
    doc.open();
    doc.write(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Pages</title><style>${PRINT_CSS}</style><style id="fit"></style></head><body></body></html>`);
    doc.close();
    return refreshPrintView();
}

const chosen = name => document.querySelector(`[name=${name}]:checked`).value;

async function refreshPrintView() {
    const paper = activePaper();
    const what = chosen('printWhat');
    const key = what === 'key';
    const set = paper.sets[chosen('printSet')];
    const lang = chosen('printLang');
    document.getElementById('printSetField').hidden = key;
    document.getElementById('printLangField').hidden = key;
    // Until the new pages are there, the old ones must not be printed under the new name
    document.getElementById('printNow').disabled = true;
    const isOld = () => [what, set, lang].some((v, i) => v !== [chosen('printWhat'), paper.sets[chosen('printSet')], chosen('printLang')][i]);

    if (!key) {
        try {
            await translateQuestions(set.questions, lang);
        } catch (e) {
            if (isOld()) return undefined;
            toast(e.message, 'error');
            document.querySelector('[name=printLang][value=en]').checked = true;
            return lang === 'en' ? undefined : refreshPrintView();
        }
    }
    const at = paper.sets.indexOf(set);
    if (what === 'solutions') {
        await checkPaper(paper);
        if (!isOld() && !set.questions.every((_, i) => checkOf(at, i))) {
            toast('The solutions are not ready yet. Try again in a moment.', 'error');
            document.querySelector('[name=printWhat][value=papers]').checked = true;
            return refreshPrintView();
        }
    }
    if (isOld()) return undefined; // something else was chosen in the meantime

    const kind = what === 'solutions' ? 'Solutions ' : '';
    printView = { title: `${paper.name} - ${key ? 'Answer key' : `${kind}Set ${set.name} (${LANGUAGE_FILE_NAMES[lang]})`}`.replace(/[\\/:*?"<>|]/g, '-') };
    const doc = document.getElementById('printFrame').contentDocument;
    const pages = layOut(doc, key ? answerKey(paper) : setSheet(paper, set, lang, what === 'solutions'));
    document.getElementById('printTitle').textContent =
        `${key ? 'Answer key of all sets' : `${kind}Set ${set.name} in ${LANGUAGE_FILE_NAMES[lang]}`}: ${plural(pages, 'page')}`;
    document.getElementById('printNow').disabled = false;
    return fitToScreen(doc);
}

/** Fits the page to a narrow screen; printing is not affected. */
function fitToScreen(doc) {
    const page = doc.querySelector('.page');
    if (!page) return;
    const style = doc.getElementById('fit');
    style.textContent = '';
    const zoom = Math.min(1, doc.documentElement.clientWidth / (page.offsetWidth + 24));
    style.textContent = `@media screen { body { zoom: ${zoom}; } }`;
}

window.addEventListener('resize', () => {
    if (document.getElementById('printView').open) fitToScreen(document.getElementById('printFrame').contentDocument);
});

function printPages() {
    // Browsers suggest the page title as the name of the PDF
    const { title } = document;
    document.title = printView.title;
    document.getElementById('printFrame').contentWindow.print();
    setTimeout(() => { document.title = title; }, 1000);
}

// ---- Sheets of a paper ----

function setSheet(paper, set, lang, solutions = false) {
    const words = wordsFor(lang);
    // An empty paper that someone filled has no school
    const name = `${paper.school || paper.name} - ${set.name}`;
    if (solutions) {
        const at = paper.sets.indexOf(set);
        const title = `${name}: ${words.sheet.solutions}`;
        return solutionSheet(
            [words.examName, paper.school && words.school(paper.school), title],
            title, set.questions.map(q => inLanguage(q, lang)), set.questions.map((_, i) => checkOf(at, i)), words);
    }
    return paperSheet(
        [words.examName, paper.school && words.school(paper.school), name],
        name, set.questions.map(q => inLanguage(q, lang)), words);
}

/** The same key fits every language: the numbers and the order of options do not change. */
function answerKey(paper) {
    const { examName, school } = wordsFor('en');
    return answerKeySheet([examName, paper.school && school(paper.school), 'Answer Key', paper.name], `${paper.name} - Answer key`, paper.sets);
}
