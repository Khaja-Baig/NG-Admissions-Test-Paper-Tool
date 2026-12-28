// Small, safe expression language used inside question types.
//
// Question types are data that staff (and later AI) can write, so formulas are
// parsed and evaluated here instead of being run as JavaScript.
//
// Supports: numbers, 'text', true/false, names, a.b, + - * / % ^,
//           == != < <= > >=, && || !, cond ? a : b, and the functions below.
// noCarry(47, 38) is 75: adds without carrying. noBorrow(52, 38) is 26: takes the smaller digit
// from the larger one. keepBorrow(52, 38) is 24: borrows, but forgets that the ten is gone.
// list(i, from, to, expr) builds a sequence, e.g. list(i, 0, 3, start + i*2).

// Adding and subtracting on paper, with the errors that students make most often
const columns = (a, b, digit) => {
    let out = 0;
    for (let place = 1; place <= Math.max(a, b); place *= 10) {
        const digits = digit(Math.floor(a / place) % 10, Math.floor(b / place) % 10);
        out += place * (place * 10 > Math.max(a, b) ? digits : digits % 10); // the first column is written in full
    }
    return out;
};
const noCarry = (a, b) => columns(a, b, (x, y) => x + y);
const noBorrow = (a, b) => columns(a, b, (x, y) => Math.abs(x - y));
const keepBorrow = (a, b) => {
    const [big, small] = [Math.max(a, b), Math.min(a, b)];
    for (let place = 10; place <= big; place *= 10) if (big % place < small % place) return big - small + place;
    return big - small;
};

const FUNCTIONS = {
    abs: Math.abs, min: Math.min, max: Math.max,
    round: Math.round, floor: Math.floor, ceil: Math.ceil,
    isInt: Number.isInteger,
    noCarry, noBorrow, keepBorrow
};
const MAX_LIST = 100;

const TOKEN = /\s*(?:(\d+(?:\.\d+)?)|'([^']*)'|([A-Za-z_]\w*)|(==|!=|<=|>=|&&|\|\||[-+*\/%^<>!?:().,]))/y;

const BINARY = {
    '||': 1, '&&': 2, '==': 3, '!=': 3, '<': 4, '<=': 4, '>': 4, '>=': 4,
    '+': 5, '-': 5, '*': 6, '/': 6, '%': 6, '^': 8
};

function tokenize(src) {
    const tokens = [];
    TOKEN.lastIndex = 0;
    const text = src.trimEnd();
    while (TOKEN.lastIndex < text.length) {
        const at = TOKEN.lastIndex;
        const m = TOKEN.exec(text);
        if (!m) throw new Error(`Cannot read "${src}" at position ${at + 1}`);
        if (m[1] !== undefined) tokens.push({ type: 'value', value: Number(m[1]) });
        else if (m[2] !== undefined) tokens.push({ type: 'value', value: m[2] });
        else if (m[3] !== undefined) tokens.push({ type: 'name', value: m[3] });
        else tokens.push({ type: 'op', value: m[4] });
    }
    return tokens;
}

function parse(src) {
    const tokens = tokenize(src);
    let pos = 0;
    const isOp = v => tokens[pos] && tokens[pos].type === 'op' && tokens[pos].value === v;
    const expect = v => {
        if (!isOp(v)) throw new Error(`Expected "${v}" in "${src}"`);
        pos++;
    };

    function ternary() {
        const test = binary(1);
        if (!isOp('?')) return test;
        pos++;
        const yes = ternary();
        expect(':');
        return { kind: 'if', test, yes, no: ternary() };
    }

    function binary(minPower) {
        let left = unary();
        while (tokens[pos] && tokens[pos].type === 'op' && BINARY[tokens[pos].value] >= minPower) {
            const op = tokens[pos++].value;
            // ^ groups to the right, everything else to the left
            left = { kind: 'binary', op, left, right: binary(BINARY[op] + (op === '^' ? 0 : 1)) };
        }
        return left;
    }

    function unary() {
        if (isOp('-') || isOp('!')) {
            const op = tokens[pos++].value;
            return { kind: 'unary', op, arg: binary(7) }; // weaker than ^, so -2^2 is -4
        }
        return postfix();
    }

    function postfix() {
        let node = primary();
        while (isOp('.')) {
            pos++;
            const t = tokens[pos++];
            if (!t || t.type !== 'name') throw new Error(`Expected a name after "." in "${src}"`);
            node = { kind: 'member', object: node, key: t.value };
        }
        return node;
    }

    function primary() {
        const t = tokens[pos++];
        if (!t) throw new Error(`"${src}" ends too early`);
        if (t.type === 'value') return { kind: 'value', value: t.value };
        if (t.type === 'op' && t.value === '(') {
            const inner = ternary();
            expect(')');
            return inner;
        }
        if (t.type !== 'name') throw new Error(`Unexpected "${t.value}" in "${src}"`);
        if (t.value === 'true' || t.value === 'false') return { kind: 'value', value: t.value === 'true' };
        if (!isOp('(')) return { kind: 'name', name: t.value };

        pos++;
        const args = [];
        while (!isOp(')')) {
            args.push(ternary());
            if (!isOp(')')) expect(',');
        }
        pos++;
        if (t.value === 'list') {
            if (args.length !== 4 || args[0].kind !== 'name') {
                throw new Error(`Use list(i, from, to, expression) in "${src}"`);
            }
        } else if (!Object.hasOwn(FUNCTIONS, t.value)) {
            throw new Error(`Unknown function "${t.value}" in "${src}"`);
        }
        return { kind: 'call', name: t.value, args };
    }

    const tree = ternary();
    if (pos < tokens.length) throw new Error(`Unexpected "${tokens[pos].value}" in "${src}"`);
    return tree;
}

function lookup(object, key) {
    if (object === null || typeof object !== 'object' || !Object.hasOwn(object, key)) {
        throw new Error(`Unknown name "${key}"`);
    }
    return object[key];
}

function run(node, scope) {
    switch (node.kind) {
        case 'value': return node.value;
        case 'name': return lookup(scope, node.name);
        case 'member': return lookup(run(node.object, scope), node.key);
        case 'if': return run(node.test, scope) ? run(node.yes, scope) : run(node.no, scope);
        case 'unary': return node.op === '-' ? -run(node.arg, scope) : !run(node.arg, scope);
        case 'call': {
            if (node.name !== 'list') return FUNCTIONS[node.name](...node.args.map(a => run(a, scope)));
            const from = run(node.args[1], scope);
            const to = run(node.args[2], scope);
            if (!(to - from < MAX_LIST)) throw new Error('list() is too long');
            const out = [];
            for (let i = from; i <= to; i++) out.push(run(node.args[3], { ...scope, [node.args[0].name]: i }));
            return out;
        }
    }
    const a = run(node.left, scope);
    if (node.op === '&&') return a && run(node.right, scope);
    if (node.op === '||') return a || run(node.right, scope);
    const b = run(node.right, scope);
    switch (node.op) {
        case '==': return a === b;
        case '!=': return a !== b;
        case '<': return a < b;
        case '<=': return a <= b;
        case '>': return a > b;
        case '>=': return a >= b;
    }
    if (typeof a !== 'number' || typeof b !== 'number') throw new Error(`"${node.op}" needs two numbers`);
    switch (node.op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': return a / b;
        case '%': return a % b;
        case '^': return a ** b;
    }
}

const cache = new Map();

/** Evaluate an expression. Values that are not strings are returned as they are. */
function evaluate(src, scope) {
    if (typeof src !== 'string') return src;
    if (!cache.has(src)) {
        if (cache.size > 5000) cache.clear();
        cache.set(src, parse(src));
    }
    return run(cache.get(src), scope);
}

const SIGNS = { '*': '×', '/': '÷', '-': '−' };

/**
 * A calculation written out with its numbers: "6000 × 12 ÷ 100".
 * "whole" is false when a division on the way does not come out even.
 */
function explain(src, scope) {
    let whole = true;
    const write = node => {
        if (node.kind === 'if') return write(run(node.test, scope) ? node.yes : node.no);
        const value = run(node, scope);
        if (node.kind !== 'binary' || !SIGNS[node.op] && node.op !== '+') return { text: String(value), power: 9 };
        const power = BINARY[node.op];
        const left = write(node.left);
        const right = write(node.right);
        if (!Number.isInteger(value)) whole = false;
        return {
            text: `${left.power < power ? `(${left.text})` : left.text} ${SIGNS[node.op] || node.op} ${right.power <= power ? `(${right.text})` : right.text}`,
            power
        };
    };
    const { text } = write(parse(src));
    return { text, value: evaluate(src, scope), whole };
}

module.exports = { evaluate, parse, explain };
