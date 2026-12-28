// Stands in for Claude, so the tests need no key and cost nothing:
//   node -r ./tests/fakeFirebase.js -r ./tests/fakeClaude.js server/index.js
// It "writes" one question type about sharing sweets, and solves its questions.

const path = require('path');

const sharing = {
    type: {
        name: 'Share Equally',
        description: 'Sweets are shared equally between children. Find how many each child gets.',
        difficulties: { easy: {}, medium: { each: { int: [11, 40] } }, hard: { each: { int: [41, 90] } } },
        variables: { children: { int: [3, 20] }, each: { int: [2, 15] } },
        derive: { total: 'children * each' },
        conditions: ['ans != children'],
        answer: 'total / children',
        steps: { result: 'total / children' },
        mistakes: ['total - children', 'children', 'ans + 1', 'ans - 1'],
        contexts: [{ text: {
            en: '{total} laddoos are shared equally between {children} children.\nHow many laddoos does each child get?',
            hi: '{total} लड्डू {children} बच्चों में बराबर बाँटे जाते हैं।\nहर बच्चे को कितने लड्डू मिलते हैं?',
            mr: '{total} लाडू {children} मुलांमध्ये समान वाटले.\nप्रत्येक मुलाला किती लाडू मिळतील?'
        } }],
        option: { en: '{value}', hi: '{value}', mr: '{value}' }
    },
    conceptInfo: {
        title: { en: 'Sharing', hi: 'बाँटना', mr: 'वाटणी' },
        explanation: { en: ['Sharing equally means dividing.'], hi: ['बराबर बाँटने का मतलब है भाग देना।'], mr: ['समान वाटणी म्हणजे भागाकार.'] }
    }
};

/** Solves "total shared between children" from the words of the questions. */
function solve(paper) {
    return JSON.stringify(paper.split(/Question \d+\n/).slice(1).map((q, i) => {
        const [total, children] = q.match(/\d+/g).map(Number);
        const option = q.split('\n').find(l => /^[A-D]\) /.test(l) && Number(l.slice(3)) === total / children);
        return { n: i + 1, letter: option ? option[0] : '', problem: '', note: '' };
    }));
}

async function ask({ messages, task }) {
    await new Promise(r => setTimeout(r, 150));
    const last = messages[messages.length - 1].content;
    if (task === 'solve') return solve(last);
    if (last.includes('impossible')) return '{ "cannot": "It needs a picture." }';
    return JSON.stringify({ ...sharing, sampleValues: { children: 4, each: 6 } });
}

module.exports = { sharing, solve };

const file = path.join(__dirname, '..', 'server', 'claude.js');
require.cache[file] = { id: file, filename: file, loaded: true, exports: { ask, isReady: () => true } };
