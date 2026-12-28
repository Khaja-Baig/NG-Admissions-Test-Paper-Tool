// The server.   Start: npm start
//
//   /app.html                          the tool, from public/
//   GET  /api/health                   is it running, is the database there
//   GET  /api/data                     schools, blueprints, concepts, question types, and who is logged in
//   POST /api/papers/<action>          generate, variation, mix, check, translate
//   POST /api/types/<id>/<action>      generate, try, stress     (both: engine/api.js)
//        /api/admin/...                Setup                     (server/admin.js)
//   GET  /engine.js                    the question engine, for use without internet
//
// Everything under /api/ except health needs a login of a person on the list (server/people.js).

require('dotenv').config();

const path = require('path');
const express = require('express');
const helmet = require('helmet');
const { rateLimit } = require('express-rate-limit');
const logger = require('./logger');
const store = require('./store');
const people = require('./people');
const { needsLogin } = require('./auth');
const { answer, refuse } = require('../engine/api');
const { build } = require('./engineForBrowser');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, '..', 'public');

app.set('trust proxy', 1); // Render passes on the address of the visitor, for the limits below
app.use(helmet({
    contentSecurityPolicy: false,                                        // the page has scripts in its buttons
    crossOriginOpenerPolicy: { policy: 'same-origin-allow-popups' }      // the window of "Sign in with Google" answers the page
}));
app.use(express.json({ limit: '3mb' }));           // 26 sets of 60 questions

app.use('/api/', rateLimit({
    windowMs: 15 * 60 * 1000,
    max: Number(process.env.RATE_LIMIT_API_MAX) || 1000, // people in one office share an address
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Wait a few minutes.' }
}));

app.use('/api/', (req, res, next) => {
    const start = Date.now();
    res.on('finish', () => logger.info('%s %s → %d (%dms)', req.method, req.originalUrl, res.statusCode, Date.now() - start));
    next();
});

// ---- The tool ----

app.get('/', (req, res) => res.redirect('/app.html'));
app.use(express.static(PUBLIC));

const engineScript = build();
app.get('/engine.js', (req, res) => res.type('js').send(engineScript));

// ---- Its questions to the server ----

app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', database: store.getSource() === 'firestore' });
});

app.use('/api', needsLogin);

app.get('/api/data', (req, res) => res.json({ ...store.everything(), me: { email: req.user.email, role: req.user.role } }));

app.post(['/api/papers/:action', '/api/types/:id/:action'], (req, res) => {
    res.json(answer(req.path, req.body, store.getSchools()));
});

app.use('/api/admin', require('./admin'));
app.use('/api', () => refuse('There is nothing here', 404));

// Every error ends here. One with a "status" is written for the screen.
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    const status = err.status || 500;
    if (status >= 500) logger.error('%s %s: %s', req.method, req.path, err.stack);
    res.status(status).json({ kind: err.kind, error: status === 500 && !err.message.startsWith('Not saved') ? 'Something went wrong on the server.' : err.message });
});

Promise.all([store.load(), people.load()]).then(() => app.listen(PORT, '0.0.0.0', () => logger.info('The tool is at http://localhost:%d/app.html', PORT)));
