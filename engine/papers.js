// Papers: blueprint -> sets of questions.
//
// A blueprint is { concept: { slots: [...] } } or { concept: [...] }, in paper order.
// A slot is { difficulty, count, ruleId }:
//   with ruleId     always that question type
//   without ruleId  any question type of that concept and difficulty
// count defaults to 1, so blueprints from before counts existed still work.

const { generate, vary, render, signatureOf, languagesOf } = require('./index');
const { getType, listTypes } = require('./registry');

const MAX_QUESTIONS = 60;
const MAX_SETS = 10;

const slotsIn = value => (Array.isArray(value) ? value : (value && value.slots) || []);
const countOf = slot => (slot.count === undefined ? 1 : slot.count);
const setName = i => String.fromCharCode(65 + i);

const poolFor = (concept, difficulty) =>
    listTypes().filter(t => t.concept === concept && Object.hasOwn(t.difficulties, difficulty));

/** One entry per question: { concept, difficulty, ruleId? }, in paper order. */
function planOf(blueprint) {
    return Object.entries(blueprint).flatMap(([concept, value]) =>
        slotsIn(value).flatMap(slot =>
            Array.from({ length: countOf(slot) }, () => ({ concept, difficulty: slot.difficulty, ruleId: slot.ruleId }))));
}

/** Problems in a blueprint, [] when every slot can be filled. */
function checkBlueprint(blueprint) {
    const problems = [];
    for (const [concept, value] of Object.entries(blueprint)) {
        const slots = slotsIn(value);
        if (!slots.length) problems.push(`"${concept}" has no questions: add a row or remove the concept`);
        for (const slot of slots) {
            const count = countOf(slot);
            if (!Number.isInteger(count) || count < 1 || count > MAX_QUESTIONS) {
                problems.push(`"${concept}": the number of questions must be from 1 to ${MAX_QUESTIONS}`);
            }
            if (!slot.difficulty) {
                problems.push(`"${concept}": every row needs a difficulty`);
            } else if (slot.ruleId) {
                const type = getType(slot.ruleId);
                if (!type) problems.push(`"${concept}": unknown question type "${slot.ruleId}"`);
                else if (!Object.hasOwn(type.difficulties, slot.difficulty)) {
                    problems.push(`"${concept}": "${type.name}" has no ${slot.difficulty} level`);
                }
            } else if (!poolFor(concept, slot.difficulty).length) {
                problems.push(`"${concept}": there is no ${slot.difficulty} question type yet`);
            }
        }
    }
    if (!problems.length) {
        const total = planOf(blueprint).length;
        if (total > MAX_QUESTIONS) problems.push(`A paper can have ${MAX_QUESTIONS} questions at most, this has ${total}`);
    }
    return problems;
}

/** A question as the app uses it. "source" is what the engine needs to vary it later. */
function present(type, question, concept = type.concept) {
    const { text, options, correctLetter } = render(type, question);
    const answer = question.options[question.correct];
    // Some answers are a combination, not one number
    const isMCQ = !('value' in answer);
    return {
        ruleId: type.id,
        concept,
        difficulty: question.difficulty,
        question: text,
        answer: isMCQ ? null : answer.value,
        isMCQ,
        correctAnswer: isMCQ ? options[question.correct].text : null,
        type: answer.kind || null,
        displayOptions: options,
        correctLetter,
        source: question
    };
}

function shuffled(list) {
    const out = [...list];
    for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
}

/**
 * Moves the right answers so that A, B, C and D come up about equally often, and
 * never three times in a row. By chance alone, a paper often has a run like A A A A.
 */
function spreadAnswers(questions) {
    const letters = questions.map((_, i) => i % 4);
    const hasRun = l => l.some((x, i) => i > 1 && x === l[i - 1] && x === l[i - 2]);
    let places = shuffled(letters);
    for (let tries = 0; tries < 200 && hasRun(places); tries++) places = shuffled(letters);
    return questions.map((q, i) => {
        const to = places[i];
        const options = [...q.options];
        [options[q.correct], options[to]] = [options[to], options[q.correct]];
        return { ...q, options, correct: to };
    });
}

/** Set A: one question for each place in the blueprint. */
function makeSet(blueprint) {
    const plan = planOf(blueprint);
    const timesUsed = new Map();
    const use = id => timesUsed.set(id, (timesUsed.get(id) || 0) + 1);
    plan.forEach(p => p.ruleId && use(p.ruleId));

    const avoid = new Set();
    const questions = plan.map(({ concept, difficulty, ruleId }) => {
        let type = getType(ruleId);
        if (!ruleId) {
            // Any type will do: take one this paper has used least
            const pool = poolFor(concept, difficulty);
            const least = Math.min(...pool.map(t => timesUsed.get(t.id) || 0));
            const choices = pool.filter(t => (timesUsed.get(t.id) || 0) === least);
            type = choices[Math.floor(Math.random() * choices.length)];
            use(type.id);
        }
        const question = generate(type, { difficulty, avoid });
        avoid.add(signatureOf(question));
        return question;
    });
    return spreadAnswers(questions).map((q, i) => present(getType(q.typeId), q, plan[i].concept));
}

/**
 * A variation: the same questions in the same order with new names and numbers.
 * @param {object[]} questions  the set to vary
 * @param {object[]} others     more questions that must not come back, if possible
 */
function varySet(questions, others = []) {
    const everywhere = new Set([...questions, ...others].map(q => signatureOf(q.source)));
    const inThisSet = new Set();
    const varied = questions.map(q => {
        const type = getType(q.source.typeId);
        let next;
        try {
            next = vary(type, q.source, { avoid: everywhere });
        } catch {
            // Every different question is used up in other sets: only avoid repeats in this one
            next = vary(type, q.source, { avoid: inThisSet });
        }
        everywhere.add(signatureOf(next));
        inThisSet.add(signatureOf(next));
        return next;
    });
    // A single question keeps its own random letter
    return (varied.length > 1 ? spreadAnswers(varied) : varied)
        .map((q, i) => present(getType(q.typeId), q, questions[i].concept));
}

/** The questions in another language: same numbers, same order of options. */
function translateSet(questions, lang) {
    const missing = [...new Set(questions.map(q => getType(q.source.typeId))
        .filter(type => !languagesOf(type).includes(lang)).map(type => type.name))];
    if (missing.length) throw new Error(`Not translated yet: ${missing.join(', ')}`);
    return questions.map(({ source }) => {
        const { text, options } = render(getType(source.typeId), source, lang);
        return { question: text, displayOptions: options };
    });
}

function makeSets(blueprint, count) {
    const sets = [{ name: setName(0), questions: makeSet(blueprint) }];
    while (sets.length < count) {
        sets.push({
            name: setName(sets.length),
            questions: varySet(sets[0].questions, sets.slice(1).flatMap(s => s.questions))
        });
    }
    return sets;
}

/** Whether a question sent back by the browser can be varied. */
function canVary(q) {
    const s = q && q.source;
    if (!s || typeof s !== 'object' || typeof s.typeId !== 'string') return false;
    const type = getType(s.typeId);
    return Boolean(type)
        && typeof q.concept === 'string'
        && Object.hasOwn(type.difficulties, s.difficulty)
        && Boolean(type.contexts[s.context])
        && s.values !== null && typeof s.values === 'object'
        && Array.isArray(s.options) && Boolean(s.options[s.correct]);
}

module.exports = { checkBlueprint, planOf, present, makeSets, varySet, translateSet, canVary, MAX_QUESTIONS, MAX_SETS };
