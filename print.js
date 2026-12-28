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
.key th, .key td { border: 0.25mm solid #000; padding: 0.6mm 4mm; text-align: center; min-width: 15mm; }
.key th { background: #eee; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
@media screen { .page { box-shadow: 0 1mm 4mm rgba(0, 0, 0, .25); } }
@media print { body { background: none; } .page { margin: 0; } }
`;

// ---- What goes on the pages ----

const printable = text => escapeHtml(String(text).replace(/\bRs\.\s?(?=\d)/g, '₹'));

/** Lines broken in the middle of a sentence are joined; the page is wider than the screen. */
const flowing = text => text.replace(/([^.?!:)।])\n/g, '$1 ');

function headerBlock(lines) {
    return { html: `<div class="head">${lines.filter(Boolean).map(l => `<p>${printable(l)}</p>`).join('')}</div>` };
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
    const t = (cachedDisplayConfig.translations || {})[lang] || {};
    const { institution, examTitle } = getPdfSettings();
    const exam = text => (t.examNames || {})[text] || text;
    return {
        lang,
        sheet: t.sheet || ENGLISH_SHEET,
        examName: [institution, examTitle].filter(Boolean).map(exam).join(' – '),
        school: id => (t.schools || {})[id] || schoolFullNames[id] || id,
        concept: key => (t.concepts || {})[key] || {
            title: conceptDisplayTitles[key] || key,
            explanation: conceptExplanations[key] || []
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
function paperSheet(heading, footer, questions, words = wordsFor('en')) {
    const blocks = [
        headerBlock(heading),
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

/** One table with a column for each set. */
function answerKeySheet(heading, footer, sets) {
    const ROWS = 28; // what fits under the heading
    const count = Math.max(...sets.map(s => s.questions.length));
    const blocks = [headerBlock(heading)];
    for (let from = 0; from < count; from += ROWS) {
        const rows = Array.from({ length: Math.min(ROWS, count - from) }, (_, i) => from + i);
        blocks.push({
            html: `<table class="key"><tr><th>Q</th>${sets.map(s => `<th>${s.name ? `Set ${escapeHtml(s.name)}` : 'Answer'}</th>`).join('')}</tr>
                ${rows.map(i => `<tr><th>${i + 1}</th>${sets.map(s => `<td>${s.questions[i] ? s.questions[i].correctLetter : ''}</td>`).join('')}</tr>`).join('')}</table>`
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

/** Uses slightly tighter spacing for every sheet when that saves paper. */
function layOut(doc, sheets, twoSided) {
    const pagesWith = compact => {
        doc.body.className = compact ? 'compact' : '';
        return fillPages(doc, sheets, twoSided);
    };
    const normal = pagesWith(false);
    if (pagesWith(true) >= normal) pagesWith(false);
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

// ---- The print view ----

let printView = null; // { title, build }

/** @param {Function} build  makes the sheets, again when the heading changes */
function showPrintView(title, build) {
    printView = { title, build };
    document.getElementById('twoSidedField').hidden = build().length < 2;
    document.getElementById('printTitle').textContent = title;
    document.getElementById('printView').showModal();
    const frame = document.getElementById('printFrame');
    const doc = frame.contentDocument;
    doc.open();
    doc.write(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${PRINT_CSS}</style></head><body></body></html>`);
    doc.close();
    refreshPrintView();
}

function refreshPrintView() {
    if (!printView) return;
    const doc = document.getElementById('printFrame').contentDocument;
    layOut(doc, printView.build(), document.getElementById('printTwoSided').checked);
    // Fit the page to a narrow screen; printing is not affected
    const width = doc.querySelector('.page').offsetWidth + 24;
    doc.documentElement.style.zoom = '';
    const zoom = Math.min(1, doc.documentElement.clientWidth / width);
    let style = doc.getElementById('fit');
    if (!style) {
        style = doc.createElement('style');
        style.id = 'fit';
        doc.head.append(style);
    }
    style.textContent = `@media screen { body { zoom: ${zoom}; } }`;
}

function printPages() {
    // Browsers suggest the page title as the name of the PDF
    const { title } = document;
    document.title = printView.title;
    document.getElementById('printFrame').contentWindow.print();
    setTimeout(() => { document.title = title; }, 1000);
}

// ---- Buttons ----

const fileTitle = text => text.replace(/[\\/:*?"<>|]/g, '-');

const LANGUAGE_NAMES = { hi: ' (Hindi)', mr: ' (Marathi)' };

function printPaper(allSets) {
    const paper = activePaper();
    const sets = allSets ? paper.sets : [paper.sets[activeSetIndex]];
    showPrintView(
        fileTitle(`${paper.name} - ${allSets ? 'All sets' : `Set ${sets[0].name}`}${LANGUAGE_NAMES[paperLang] || ''}`),
        () => {
            const words = wordsFor(paperLang);
            return sets.map(s => paperSheet(
                [words.examName, words.school(paper.school), `${paper.school} - ${s.name}`],
                `${paper.school} - ${s.name}`,
                s.questions.map(q => inLanguage(q, paperLang)),
                words
            ));
        }
    );
}

/** The same key fits every language: the numbers and the order of options do not change. */
function printAnswerKey() {
    const paper = activePaper();
    showPrintView(fileTitle(`${paper.name} - Answer key`), () => {
        const { examName, school } = wordsFor('en');
        return [answerKeySheet([examName, school(paper.school), 'Answer Key', paper.name], `${paper.name} - Answer key`, paper.sets)];
    });
}

/** Questions from the Generate tab, with their answers on a last page of their own. */
function printGenerated() {
    const questions = window.generatedQuestionsRaw || [];
    if (!questions.length) return;
    const { concept, school } = questions[0];
    const title = conceptDisplayTitles[concept] || concept;
    showPrintView(fileTitle(`${title} - ${questions.length} questions`), () => {
        const words = wordsFor('en');
        const heading = [words.examName, words.school(school)];
        return [
            paperSheet([...heading, title], title, questions, words),
            answerKeySheet([...heading, `${title}: Answer Key`], `${title} - Answer key`, [{ questions }])
        ];
    });
}
