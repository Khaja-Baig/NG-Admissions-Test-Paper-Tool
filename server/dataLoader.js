// ============================================================================
// DATA LOADER — Firestore-first with JSON fallback
// ============================================================================
//
// This module loads school configs and display config from Firestore.
// If Firestore is unavailable, it falls back to the local JSON files.
//
// Data is cached in memory for fast access. Call refreshCache() to reload.
//
// Usage:
//   const dataLoader = require('./dataLoader');
//   await dataLoader.init();                    // call once at startup
//   const schools = dataLoader.listSchools();   // sync, from cache
//   await dataLoader.refreshCache();            // force reload from Firestore
//
// ============================================================================

const { db } = require('./firebase');
const logger = require('./logger');
const registry = require('../engine/registry');
const { checkDraft } = require('../engine/author');

// JSON fallback files
const schoolConfigsJSON = require('../data/schoolConfigs.json');
const displayConfigJSON = require('../data/displayConfig.json');
const translationsJSON = require('../data/translations.json');

// ── In-memory cache ─────────────────────────────────────────────────────────

let cache = {
    // School data
    schoolRuleMap: {},         // { SOP: { 'number patterns': [...], ... }, ... }
    schoolLabels: {},          // { SOP: 'School of Programming (SOP)', ... }
    schoolFullNames: {},       // { SOP: 'School Of Programming', ... }
    conceptDisplayLabels: {},  // { 'number patterns': 'Number Patterns', ... }

    // Display config
    conceptExplanations: {},   // { 'percentages': [...], ... }
    conceptDisplayTitles: {},  // { 'number patterns': 'Number Patterns', ... }

    // Meta
    source: 'none',            // 'firestore' or 'json'
    lastRefresh: null
};

// Firestore does not keep the order of a map's keys, but the order of concepts is
// the order of the paper. Schools saved before "conceptOrder" existed use the
// order of the JSON file.
function conceptOrderOf(data) {
    const known = data.conceptOrder || Object.keys(schoolConfigsJSON.conceptDisplayLabels);
    const rank = key => (known.includes(key) ? known.indexOf(key) : known.length);
    return Object.keys(data.concepts).sort((a, b) => rank(a) - rank(b));
}

// ── Question types added in the Admin tab ───────────────────────────────────

// Kept as JSON text: Firestore has no lists inside lists and does not keep key order
async function loadAddedTypes() {
    const types = [];
    (await db.collection('questionTypes').get()).forEach(doc => {
        try {
            const type = JSON.parse(doc.data().json);
            const problems = checkDraft(type);
            if (problems.length) throw new Error(problems[0]);
            types.push(type);
        } catch (err) {
            logger.error('Question type %s is not usable: %s', doc.id, err.message);
        }
    });
    registry.setAdded(types);
}

async function saveQuestionType(type, approvedBy) {
    if (!db) throw new Error('Firestore not available');
    await db.collection('questionTypes').doc(type.id).set({
        json: JSON.stringify(type), concept: type.concept, approvedBy: approvedBy || '', createdAt: new Date().toISOString()
    });
    registry.setAdded([...registry.listAdded(), type]);
    logger.info('Question type saved: %s', type.id);
}

async function deleteQuestionType(id) {
    if (!db) throw new Error('Firestore not available');
    await db.collection('questionTypes').doc(id).delete();
    registry.setAdded(registry.listAdded().filter(t => t.id !== id));
    logger.info('Question type deleted: %s', id);
}

/** { concept: value } from the concepts that came with an added type. */
const fromAdded = read => Object.fromEntries(
    registry.listAdded().filter(t => t.conceptInfo).map(t => [t.concept, read(t.conceptInfo)]));

// ── Load from Firestore ──────────────────────────────────────────────────────

async function loadFromFirestore() {
    if (!db) return false;

    try {
        // Load all school documents
        const schoolsSnapshot = await db.collection('schools').get();

        if (schoolsSnapshot.empty) {
            logger.warn('Firestore: schools collection is empty');
            return false;
        }

        const schoolRuleMap = {};
        const schoolLabels = {};
        const schoolFullNames = {};
        const conceptDisplayLabels = {};

        schoolsSnapshot.forEach(doc => {
            const schoolId = doc.id;
            const data = doc.data();

            schoolLabels[schoolId] = data.label || schoolId;
            schoolFullNames[schoolId] = data.fullName || data.label || schoolId;

            // Rebuild schoolRuleMap from concepts
            schoolRuleMap[schoolId] = {};
            if (data.concepts) {
                for (const conceptKey of conceptOrderOf(data)) {
                    const conceptData = data.concepts[conceptKey];
                    schoolRuleMap[schoolId][conceptKey] = conceptData.slots || [];

                    // Collect concept display labels
                    if (conceptData.displayLabel) {
                        conceptDisplayLabels[conceptKey] = conceptData.displayLabel;
                    }
                }
            }
        });

        await loadAddedTypes();

        // Load display config
        const displayDoc = await db.collection('displayConfig').doc('main').get();
        let conceptExplanations = {};
        let conceptDisplayTitles = {};

        if (displayDoc.exists) {
            const displayData = displayDoc.data();
            conceptExplanations = displayData.conceptExplanations || {};
            conceptDisplayTitles = displayData.conceptDisplayTitles || {};

            // schoolFullNames from display config (may override school doc values)
            if (displayData.schoolFullNames) {
                Object.assign(schoolFullNames, displayData.schoolFullNames);
            }
        }

        // Load concept labels doc (fallback for any missing labels)
        const labelsDoc = await db.collection('displayConfig').doc('conceptLabels').get();
        if (labelsDoc.exists) {
            const labelsData = labelsDoc.data();
            if (labelsData.labels) {
                // Don't override already-loaded labels
                for (const [key, val] of Object.entries(labelsData.labels)) {
                    if (!conceptDisplayLabels[key]) {
                        conceptDisplayLabels[key] = val;
                    }
                }
            }
        }

        // Update cache
        cache = {
            schoolRuleMap,
            schoolLabels,
            schoolFullNames,
            conceptDisplayLabels,
            conceptExplanations,
            conceptDisplayTitles,
            source: 'firestore',
            lastRefresh: new Date().toISOString()
        };

        logger.info('Data loaded from Firestore — %d schools, %d concepts',
            Object.keys(schoolRuleMap).length,
            Object.keys(conceptDisplayLabels).length
        );

        return true;
    } catch (err) {
        logger.error('Failed to load from Firestore: %s', err.message);
        return false;
    }
}

// ── Load from JSON (fallback) ───────────────────────────────────────────────

function loadFromJSON() {
    cache = {
        schoolRuleMap: schoolConfigsJSON.schoolRuleMap,
        schoolLabels: schoolConfigsJSON.schoolLabels,
        schoolFullNames: displayConfigJSON.schoolFullNames || {},
        conceptDisplayLabels: schoolConfigsJSON.conceptDisplayLabels,
        conceptExplanations: displayConfigJSON.conceptExplanations || {},
        conceptDisplayTitles: displayConfigJSON.conceptDisplayTitles || {},
        source: 'json',
        lastRefresh: new Date().toISOString()
    };

    logger.info('Data loaded from JSON fallback — %d schools',
        Object.keys(cache.schoolRuleMap).length
    );
}

// ── Public API ──────────────────────────────────────────────────────────────

/**
 * Initialize the data layer. Call once at server startup.
 * Tries Firestore first, falls back to JSON.
 */
async function init() {
    const ok = await loadFromFirestore();
    if (!ok) {
        loadFromJSON();
    }
}

/**
 * Force reload from Firestore (or JSON if Firestore unavailable).
 */
async function refreshCache() {
    const ok = await loadFromFirestore();
    if (!ok) {
        loadFromJSON();
    }
    return cache.source;
}

// ── Accessors (sync, read from cache) ───────────────────────────────────────

function getSchoolRuleMap() { return cache.schoolRuleMap; }
function getSchoolLabels() { return cache.schoolLabels; }
function getSchoolFullNames() { return cache.schoolFullNames; }
function getConceptDisplayLabels() { return cache.conceptDisplayLabels; }
function getConceptExplanations() { return { ...fromAdded(i => i.explanation.en), ...cache.conceptExplanations }; }
// A concept without a title of its own shows its label
function getConceptDisplayTitles() { return { ...fromAdded(i => i.title.en), ...cache.conceptDisplayLabels, ...cache.conceptDisplayTitles }; }

/** Hindi and Marathi for everything on a paper besides its questions. */
function getTranslations() {
    return Object.fromEntries(Object.entries(translationsJSON).map(([lang, t]) => [lang, {
        ...t, concepts: { ...fromAdded(i => ({ title: i.title[lang], explanation: i.explanation[lang] })), ...t.concepts }
    }]));
}

function listSchools() {
    return Object.keys(cache.schoolRuleMap);
}

function getSlots(school) {
    const s = school.trim().toUpperCase();
    const concepts = cache.schoolRuleMap[s];
    if (!concepts) return null;

    const slots = [];
    Object.keys(concepts).forEach(conceptKey => {
        concepts[conceptKey].forEach(slot => {
            slots.push({
                concept: conceptKey,
                ruleId: slot.ruleId,
                difficulty: slot.difficulty,
                count: slot.count || 1,
                label: slot.label
            });
        });
    });
    return slots;
}

function getConceptConfig(school) {
    const s = school.trim().toUpperCase();
    const concepts = cache.schoolRuleMap[s];
    if (!concepts) return null;

    const config = {};
    Object.keys(concepts).forEach(conceptKey => {
        config[conceptKey] = {
            label: cache.conceptDisplayLabels[conceptKey] || conceptKey,
            slots: concepts[conceptKey]
        };
    });
    return config;
}

function getDataSource() {
    return {
        source: cache.source,
        lastRefresh: cache.lastRefresh,
        schools: Object.keys(cache.schoolRuleMap).length,
        concepts: Object.keys(cache.conceptDisplayLabels).length
    };
}

// ── Firestore write helpers (for CRUD endpoints) ────────────────────────────

/**
 * Save a school document to Firestore + update cache.
 */
async function saveSchool(schoolId, data) {
    if (!db) throw new Error('Firestore not available');

    const doc = {
        label: data.label || schoolId,
        fullName: data.fullName || data.label || schoolId,
        concepts: {},
        conceptOrder: Object.keys(data.concepts || {})
    };
    for (const [conceptKey, conceptData] of Object.entries(data.concepts || {})) {
        doc.concepts[conceptKey] = {
            displayLabel: conceptData.displayLabel || conceptKey,
            slots: conceptData.slots.map(({ ruleId, difficulty, count = 1, label }) => ({
                difficulty, count, ...(ruleId && { ruleId }), ...(label && { label })
            }))
        };
    }

    await db.collection('schools').doc(schoolId).set(doc);

    // Update cache
    cache.schoolLabels[schoolId] = doc.label;
    cache.schoolFullNames[schoolId] = doc.fullName;
    cache.schoolRuleMap[schoolId] = {};

    for (const [conceptKey, conceptData] of Object.entries(doc.concepts)) {
        cache.schoolRuleMap[schoolId][conceptKey] = conceptData.slots || [];
        if (conceptData.displayLabel) {
            cache.conceptDisplayLabels[conceptKey] = conceptData.displayLabel;
        }
    }

    // Also update schoolFullNames in displayConfig
    await db.collection('displayConfig').doc('main').set(
        { schoolFullNames: cache.schoolFullNames },
        { merge: true }
    );

    logger.info('School saved: %s', schoolId);
    return doc;
}

/**
 * Delete a school from Firestore + update cache.
 */
async function deleteSchool(schoolId) {
    if (!db) throw new Error('Firestore not available');

    await db.collection('schools').doc(schoolId).delete();

    delete cache.schoolRuleMap[schoolId];
    delete cache.schoolLabels[schoolId];
    delete cache.schoolFullNames[schoolId];

    // Also update schoolFullNames in displayConfig
    await db.collection('displayConfig').doc('main').set(
        { schoolFullNames: cache.schoolFullNames },
        { merge: true }
    );

    logger.info('School deleted: %s', schoolId);
}

/**
 * Save display config to Firestore + update cache.
 */
async function saveDisplayConfig(data) {
    if (!db) throw new Error('Firestore not available');

    const doc = {
        conceptExplanations: data.conceptExplanations || cache.conceptExplanations,
        conceptDisplayTitles: data.conceptDisplayTitles || cache.conceptDisplayTitles,
        schoolFullNames: data.schoolFullNames || cache.schoolFullNames
    };

    await db.collection('displayConfig').doc('main').set(doc);

    cache.conceptExplanations = doc.conceptExplanations;
    cache.conceptDisplayTitles = doc.conceptDisplayTitles;
    cache.schoolFullNames = doc.schoolFullNames;

    logger.info('Display config saved');
    return doc;
}

/**
 * Save concept labels to Firestore + update cache.
 */
async function saveConceptLabels(labels) {
    if (!db) throw new Error('Firestore not available');

    await db.collection('displayConfig').doc('conceptLabels').set({ labels });
    Object.assign(cache.conceptDisplayLabels, labels);

    logger.info('Concept labels saved: %d labels', Object.keys(labels).length);
}

module.exports = {
    init,
    refreshCache,
    getDataSource,

    // Accessors (sync, cached)
    listSchools,
    getSlots,
    getConceptConfig,
    getSchoolRuleMap,
    getSchoolLabels,
    getSchoolFullNames,
    getConceptDisplayLabels,
    getConceptExplanations,
    getConceptDisplayTitles,
    getTranslations,

    // Write helpers (async, Firestore)
    saveSchool,
    deleteSchool,
    saveDisplayConfig,
    saveConceptLabels,
    saveQuestionType,
    deleteQuestionType
};
