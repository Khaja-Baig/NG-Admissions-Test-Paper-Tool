// ============================================================================
// PRINTING (question papers and answer keys)
// ============================================================================
// Lays out A4 pages in a frame, shows them, and prints them with the browser,
// where "Save as PDF" is one of the printers. The browser draws the text, so ₹
// and Indian scripts come out right.
//
// A sheet is a list of blocks (HTML strings). A block is never split over two
// pages, and a block with "keep" stays on the same page as the next one.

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

const MORE_WORDS = {
    en: { solutions: 'Solutions', name: 'Name', roll: 'Roll number' },
    hi: { solutions: 'हल', name: 'नाम', roll: 'रोल नंबर' },
    mr: { solutions: 'उकल', name: 'नाव', roll: 'रोल नंबर' }
};

/** The lines that a person can add under the heading of a paper. */
function extraHeading(lang) {
    const { extra, student } = getPdfSettings();
    const { name, roll } = MORE_WORDS[lang];
    return (extra ? `<p class="extra">${printable(extra)}</p>` : '')
        + (student ? `<p class="student"><span>${name}:</span><i></i><span>${roll}:</span><i class="short"></i></p>` : '');
}

const ENGLISH_SHEET = {
    instructions: 'Instructions',
    rules: [
        'All questions are multiple-choice.',
        'Choose only one correct answer for each question.',
        'Mark the correct answer on the OMR sheet.'
    ],
    page: 'Page {page} of {pages}'
};

/** Everything on a paper besides its questions. What has no translation stays in English. */
function wordsFor(lang) {
    const t = (displayConfig.translations || {})[lang] || {};
    const { institution, examTitle } = getPdfSettings();
    const exam = text => (t.examNames || {})[text] || text;
    return {
        lang,
        sheet: t.sheet || ENGLISH_SHEET,
        examName: [institution, examTitle].filter(Boolean).map(exam).join(' – '),
        school: id => (t.schools || {})[id] || schoolFullName(id),
        concept: key => (t.concepts || {})[key] || {
            title: conceptTitle(key),
            explanation: (displayConfig.conceptExplanations || {})[key] || []
        }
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
        headerBlock(heading, extraHeading(words.lang)),
        {
            className: 'instructions',
            html: `<h2>${printable(words.sheet.instructions)}</h2><ul>${words.sheet.rules.map(r => `<li>${printable(r)}</li>`).join('')}</ul>`
        }
    ];
    questions.forEach((q, i) => {
        const block = questionBlock(q, i + 1);
        if (!i || questions[i - 1].concept !== q.concept) {
            const { title, explanation } = words.concept(q.concept);
            // As in the reference papers, a section with nothing to explain has no title
            if (explanation.length) {
                blocks.push({
                    className: 'section rule', keep: true,
                    html: `<h2>${printable(title)}</h2>${explanation.map(p => `<p>${printable(p)}</p>`).join('')}`
                });
            } else {
                block.className += ' rule';
            }
        }
        blocks.push(block);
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
    return { blocks, footer, pageText: ENGLISH_SHEET.page };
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

/** Uses slightly tighter spacing for every sheet when that saves paper.
 * @returns {number} pages with something on them */
function layOut(doc, sheets, twoSided) {
    const pagesWith = compact => {
        doc.body.className = compact ? 'compact' : '';
        return fillPages(doc, sheets, twoSided);
    };
    const normal = pagesWith(false);
    const tight = pagesWith(true);
    return tight < normal ? tight : pagesWith(false);
}

/** @returns {number} pages with something on them */
function fillPages(doc, sheets, twoSided) {
    let total = 0;
    doc.body.innerHTML = '';
    sheets.forEach(({ blocks, footer, pageText }, sheetIndex) => {
        const pages = [];
        const addPage = () => {
            const page = doc.createElement('div');
            page.className = 'page';
            page.innerHTML = '<div class="body"></div>';
            doc.body.append(page);
            pages.push(page);
            return page.firstChild;
        };
        let body = addPage();
        let kept = []; // blocks at the end of the page that must stay with the next one
        for (const { html, className = '', keep } of blocks) {
            const el = doc.createElement('div');
            el.className = `block ${className}`;
            el.innerHTML = html;
            body.append(el);
            fitOptions(el);
            const bottom = el.lastElementChild.getBoundingClientRect().bottom;
            if (bottom > body.getBoundingClientRect().bottom && body.children.length > kept.length + 1) {
                body = addPage();
                body.append(...kept, el);
            }
            kept = keep ? [...kept, el] : [];
        }
        pages.forEach((page, i) => {
            const foot = doc.createElement('div');
            foot.className = 'foot';
            foot.innerHTML = `<span>${printable(footer)}</span><span>${pageText.replace('{page}', i + 1).replace('{pages}', pages.length)}</span>`;
            page.append(foot);
        });
        // So that the next set does not start on the back of this one
        total += pages.length;
        if (twoSided && pages.length % 2 && sheetIndex < sheets.length - 1) addPage();
    });
    return total;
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

const LANGUAGES = { en: 'English', hi: 'हिन्दी', mr: 'मराठी' };
const LANGUAGE_FILE_NAMES = { en: 'English', hi: 'Hindi', mr: 'Marathi' };

let printView = null; // { title }, the name of the PDF

function openPrint() {
    const paper = activePaper();
    const tick = (name, value, text, on) =>
        `<label class="inline"><input type="checkbox" name="${name}" value="${value}" ${on ? 'checked' : ''} onchange="refreshPrintView()"> ${text}</label>`;
    document.getElementById('printSets').innerHTML = paper.sets.map((s, i) => tick('printSet', i, s.name, true)).join('');
    document.getElementById('printLangs').innerHTML =
        Object.entries(LANGUAGES).map(([lang, name]) => tick('printLang', lang, name, lang === paperLang)).join('');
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

const ticked = name => [...document.querySelectorAll(`[name=${name}]:checked`)].map(el => el.value);

async function refreshPrintView() {
    const paper = activePaper();
    const what = ticked('printWhat')[0];
    const key = what === 'key';
    const solutions = what === 'solutions';
    const sets = ticked('printSet').map(i => paper.sets[i]);
    const langs = key ? ['en'] : ticked('printLang');
    document.getElementById('printLangField').hidden = key;
    document.getElementById('twoSidedField').hidden = key || sets.length * langs.length < 2;

    try {
        for (const lang of langs) await translateQuestions(sets.flatMap(s => s.questions), lang);
    } catch (e) {
        // Not possible in this language: take the tick away again
        document.querySelectorAll('[name=printLang]').forEach(el => { if (el.value !== 'en') el.checked = false; });
        toast(e.message, 'error');
        return refreshPrintView();
    }

    if (solutions) {
        await checkPaper(paper);
        if (!sets.every(s => s.questions.every((_, i) => checkOf(paper.sets.indexOf(s), i)))) {
            toast('The solutions are not ready yet. Try again in a moment.', 'error');
            document.querySelector('[name=printWhat][value=papers]').checked = true;
            return refreshPrintView();
        }
    }
    const sheets = key ? answerKey(paper, sets) : langs.flatMap(lang => sets.map(s => setSheet(paper, s, lang, solutions)));
    const setNames = sets.length === paper.sets.length ? (sets.length > 1 ? 'All sets' : `Set ${sets[0].name}`) : `Set ${sets.map(s => s.name).join(', ')}`;
    const langNames = langs.join() === 'en' ? '' : ` (${langs.map(l => LANGUAGE_FILE_NAMES[l]).join(', ')})`;
    printView = { title: `${paper.name} - ${key ? 'Answer key' : (solutions ? 'Solutions ' : '') + setNames + langNames}`.replace(/[\\/:*?"<>|]/g, '-') };

    const doc = document.getElementById('printFrame').contentDocument;
    const pages = sheets.length ? layOut(doc, sheets, document.getElementById('printTwoSided').checked) : 0;
    if (!pages) doc.body.innerHTML = '';
    document.getElementById('printNow').disabled = !pages;
    document.getElementById('printTitle').textContent = pages
        ? (key ? `Answer key: ${plural(pages, 'page')}` : `${solutions ? 'Solutions' : plural(sheets.length, 'paper')}, ${plural(pages, 'page')}`)
        : 'Choose at least one set and one language';
    fitToScreen(doc);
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
        return solutionSheet(
            [words.examName, paper.school && words.school(paper.school), `${name}: ${MORE_WORDS[lang].solutions}`],
            `${name}: ${MORE_WORDS[lang].solutions}`, set.questions.map(q => inLanguage(q, lang)), set.questions.map((_, i) => checkOf(at, i)), words);
    }
    return paperSheet(
        [words.examName, paper.school && words.school(paper.school), name],
        name, set.questions.map(q => inLanguage(q, lang)), words);
}

/** The same key fits every language: the numbers and the order of options do not change. */
function answerKey(paper, sets) {
    if (!sets.length) return [];
    const { examName, school } = wordsFor('en');
    return [answerKeySheet([examName, paper.school && school(paper.school), 'Answer Key', paper.name], `${paper.name} - Answer key`, sets)];
}
