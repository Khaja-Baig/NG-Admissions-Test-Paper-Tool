// The first start with a new, empty database, and the starts after it.

process.env.EMPTY_DATABASE = 'yes';
process.env.LOG_LEVEL = 'error';
require('./fakeFirebase');
const { run } = require('./http');
const store = require('../server/store');
const startSchools = require('../data/schools.json');

run('First start', async t => {
    await store.load();
    t('the schools are there, in the same order', JSON.stringify(store.getSchools()) === JSON.stringify(startSchools));
    t('and can be saved', store.getSource() === 'firestore');
    const blueprint = { percentages: [{ difficulty: 'hard', count: 2 }] };
    await store.saveSchool('SOP', { label: 'Changed', fullName: 'Changed', blueprint });
    await store.deleteSchool('BCA');
    await store.load();
    t('the next start keeps a change', store.getSchools().SOP.label === 'Changed' && Object.keys(store.getSchools().SOP.blueprint).join() === 'percentages');
    t('and does not bring back a deleted school', !store.getSchools().BCA && Object.keys(store.getSchools()).length === 3);
});
