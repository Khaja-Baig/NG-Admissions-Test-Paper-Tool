// Question types being made with AI. It takes a minute or more, so the browser
// starts a job and asks how it is going. A draft stays here, on the server, until a
// person approves it: the browser never sends a question type to save.

const { randomUUID } = require('crypto');
const logger = require('./logger');
const { createType, createPattern, examplesOf } = require('../engine/author');

const KEEP_MS = 3 * 60 * 60 * 1000;
const MAX_RUNNING = 3;
const jobs = new Map();

function clearOld() {
    for (const [id, job] of jobs) if (Date.now() - job.startedAt > KEEP_MS) jobs.delete(id);
}

/**
 * @param {string} [from]  id of the job whose draft should change
 * @param {Function} ask   from ai.js, with the key to use
 */
function start({ request, concept, isNewConcept, from, name, logic, rightAnswer }, ask) {
    clearOld();
    if ([...jobs.values()].filter(j => j.status === 'working').length >= MAX_RUNNING) {
        throw new Error('Other question types are being made right now. Try again in a minute.');
    }
    const earlier = from && jobs.get(from);
    if (from && !(earlier && earlier.draft)) throw new Error('This draft is no longer on the server. Start again.');

    const id = randomUUID();
    const input = earlier
        ? { ...earlier.input, rightAnswer: '', request, messages: earlier.draft.messages }
        : { request, concept, isNewConcept, name, logic, rightAnswer };
    const job = { input, status: 'working', step: 'Starting', startedAt: Date.now() };
    jobs.set(id, job);

    createType(input, ask, step => { job.step = step; })
        .then(draft => {
            if (input.name) draft.type.name = input.name;
            Object.assign(job, { status: 'done', draft });
        })
        .catch(err => {
            logger.warn('Question type not made: %s', err.message);
            Object.assign(job, { status: 'failed', error: err.message, kind: err.kind });
        });
    return id;
}

/** A number pattern from a person's own logic: no AI, so the draft is ready at once. */
function startOwn(input) {
    clearOld();
    const draft = { ...createPattern(input), own: true };
    const id = randomUUID();
    jobs.set(id, { status: 'done', draft, startedAt: Date.now() });
    return id;
}

/** What the browser may see of a job. */
function view(id) {
    const job = jobs.get(id);
    if (!job) return null;
    const { status, step, error, kind, draft } = job;
    if (!draft) return { status, step, error, kind };
    const { type, notes, solved, drafts, own } = draft;
    return {
        status, notes, solved, drafts, own,
        type: { name: type.name, description: type.description, concept: type.concept, difficulties: Object.keys(type.difficulties), conceptInfo: type.conceptInfo },
        examples: examplesOf(type)
    };
}

const draftOf = id => (jobs.get(id) && jobs.get(id).draft) || null;
const forget = id => jobs.delete(id);

module.exports = { start, startOwn, view, draftOf, forget };
