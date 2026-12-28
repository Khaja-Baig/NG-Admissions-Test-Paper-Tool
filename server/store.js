// Schools, their blueprints, the words of each concept, and question types that people added.
//
// They come from Firestore. Without a database, the files in data/ are used and nothing can
// be saved. Everything is kept in memory, so reading needs no waiting.
//
// In Firestore:
//   schools/<code>       { label, fullName, concepts: { <concept>: { slots } }, conceptOrder }
//   displayConfig/main   { conceptDisplayTitles, conceptExplanations }: changed English words
//   questionTypes/<id>   { json, concept, approvedBy, createdAt }

const { db } = require('./firebase');
const logger = require('./logger');
const registry = require('../engine/registry');
const { seriousProblems, withLevels } = require('../engine/author');
const startSchools = require('../data/schools.json');
const startConcepts = require('../data/concepts.json');
const paperWords = require('../data/paperWords.json');

let schools = {};        // { SOP: { label, fullName, blueprint: { concept: [{ ruleId?, difficulty, count? }] } } }
let words = { titles: {}, explanations: {} }; // changed in Setup, English
let source = 'none';     // 'firestore' or 'files'

// ---- Reading ----

// Firestore does not keep the order of a map's keys, but the order of concepts is the order
// of the paper. Schools saved before "conceptOrder" existed use the order of the file.
function blueprintOf({ concepts = {}, conceptOrder = Object.keys(startConcepts) }) {
    const rank = key => (conceptOrder.includes(key) ? conceptOrder.indexOf(key) : conceptOrder.length);
    return Object.fromEntries(Object.keys(concepts).sort((a, b) => rank(a) - rank(b)).map(key => [key, concepts[key].slots || []]));
}

// Kept as JSON text: Firestore has no lists inside lists and does not keep key order
function readType(id, { json }) {
    try {
        const type = JSON.parse(json);
        const [problem] = seriousProblems(type);
        if (problem) throw new Error(problem);
        return [withLevels(type)]; // older ones had only one level
    } catch (err) {
        logger.error('Question type %s is not usable: %s', id, err.message);
        return [];
    }
}

const schoolDoc = ({ label, fullName, blueprint }) => ({
    label, fullName, conceptOrder: Object.keys(blueprint),
    concepts: Object.fromEntries(Object.entries(blueprint).map(([key, slots]) => [key, { slots }]))
});

/** The first start with a new database: all the schools of data/ go in, or none. */
async function fillEmptyDatabase() {
    const batch = db.batch();
    for (const [id, school] of Object.entries(startSchools)) batch.set(db.collection('schools').doc(id), schoolDoc(school));
    await batch.commit();
    logger.info('The database was empty: %d schools from data/ are in it now', Object.keys(startSchools).length);
}

async function load() {
    if (db) {
        try {
            let schoolDocs = await db.collection('schools').get();
            if (schoolDocs.empty) {
                await fillEmptyDatabase();
                schoolDocs = await db.collection('schools').get();
            }
            const [typeDocs, main] = await Promise.all([
                db.collection('questionTypes').get(), db.collection('displayConfig').doc('main').get()
            ]);
            const found = {};
            schoolDocs.forEach(doc => {
                const data = doc.data();
                const label = data.label || doc.id;
                found[doc.id] = { label, fullName: data.fullName || label, blueprint: blueprintOf(data) };
            });
            const types = [];
            typeDocs.forEach(doc => types.push(...readType(doc.id, doc.data())));
            registry.setAdded(types);
            const saved = (main.exists && main.data()) || {};
            // Older versions kept the full names here
            for (const [id, name] of Object.entries(saved.schoolFullNames || {})) if (found[id]) found[id].fullName = name;
            schools = found;
            words = { titles: saved.conceptDisplayTitles || {}, explanations: saved.conceptExplanations || {} };
            source = 'firestore';
            logger.info('%d schools and %d added question types from Firestore', Object.keys(schools).length, types.length);
            return;
        } catch (err) {
            logger.error('Could not read Firestore, trying again in a minute: %s', err.message);
            setTimeout(load, 60 * 1000).unref();
        }
    }
    schools = structuredClone(startSchools);
    source = 'files';
    logger.info('Using the schools in data/. Changes cannot be saved.');
}

/** { percentages: { title: { en, hi, mr }, explanation: { en: [line], hi, mr } } } */
function concepts() {
    const all = structuredClone(startConcepts);
    for (const type of registry.listAdded()) if (type.conceptInfo && !all[type.concept]) all[type.concept] = structuredClone(type.conceptInfo);
    for (const { concept } of registry.listTypes()) all[concept] = all[concept] || { title: { en: concept }, explanation: { en: [] } };
    for (const [key, { title, explanation }] of Object.entries(all)) {
        if (words.titles[key]) title.en = words.titles[key];
        if (words.explanations[key]) explanation.en = words.explanations[key];
    }
    return all;
}

/** Everything the browser needs, also to go on without internet. */
const everything = () => ({
    schools,
    concepts: concepts(),
    paperWords,
    questionTypes: registry.listTypes().map(t => ({
        id: t.id, concept: t.concept, name: t.name, description: t.description, difficulties: Object.keys(t.difficulties),
        added: registry.isAdded(t.id), own: Boolean(t.logic)
    })),
    addedTypes: registry.listAdded()
});

// ---- Saving ----

function database() {
    // With the schools from the files, saving could overwrite newer ones in the database
    if (source !== 'firestore') throw new Error('the database cannot be reached');
    return db;
}

const saveMain = change => database().collection('displayConfig').doc('main').set(change, { merge: true });

async function saveSchool(id, { label, fullName, blueprint }) {
    const slots = list => list.map(({ ruleId, difficulty, count = 1 }) => ({ difficulty, count, ...(ruleId && { ruleId }) }));
    const clean = Object.fromEntries(Object.entries(blueprint).map(([key, list]) => [key, slots(list)]));
    await database().collection('schools').doc(id).set(schoolDoc({ label, fullName, blueprint: clean }));
    await saveMain({ schoolFullNames: { [id]: fullName } });
    schools[id] = { label, fullName, blueprint: clean };
    logger.info('School saved: %s', id);
}

async function deleteSchool(id) {
    await database().collection('schools').doc(id).delete();
    delete schools[id];
    logger.info('School deleted: %s', id);
}

/** @param {string[]} explanation  lines */
async function saveConceptWords(key, { title, explanation }) {
    await saveMain({ conceptDisplayTitles: { [key]: title }, conceptExplanations: { [key]: explanation } });
    words.titles[key] = title;
    words.explanations[key] = explanation;
    logger.info('Title and explanation saved: %s', key);
}

async function saveQuestionType(type, approvedBy) {
    await database().collection('questionTypes').doc(type.id).set({
        json: JSON.stringify(type), concept: type.concept, approvedBy: approvedBy || '', createdAt: new Date().toISOString()
    });
    registry.setAdded([...registry.listAdded(), type]);
    logger.info('Question type saved: %s', type.id);
}

async function deleteQuestionType(id) {
    await database().collection('questionTypes').doc(id).delete();
    registry.setAdded(registry.listAdded().filter(t => t.id !== id));
    logger.info('Question type deleted: %s', id);
}

module.exports = {
    load, everything,
    getSchools: () => schools,
    getSource: () => source,
    saveSchool, deleteSchool, saveConceptWords, saveQuestionType, deleteQuestionType
};
