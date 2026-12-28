# Test Paper Tool

Makes maths test papers for school admissions. A school has a blueprint (which questions its
paper has). From it the tool makes Set A, B, C and more: the same kind of questions, each set
with its own names and numbers, checked, with answer key and solutions, in English, Hindi and
Marathi, ready to print.

## Run it

```
npm install
npm start          # http://localhost:3000/app.html
npm test           # every test; needs no key and no database
npm run start:fake # with stand-ins for the database and Claude, to try Setup. The login is not real.
```

Without a database the tool uses the schools in `data/schools.json`: papers work, but Setup
cannot save. Copy `.env.example` to `.env` to connect one, then `npm run seed` once to put the
schools in it. A school that is already there is not changed.

## Where things are

| Folder | What |
|---|---|
| `public/` | The screens: `app.html`, `styles.css` and one script for each part. `sw.js` keeps the tool working without internet. |
| `engine/` | Makes and checks questions and papers. Used by the server, and by the browser without internet. `api.js` lists what it can be asked. |
| `data/` | Schools, concepts, words and question types, as plain data. How to write a question type: `data/questionTypes/README.md`. |
| `server/` | `index.js` (addresses), `admin.js` (Setup, with a login), `store.js` (database), `claude.js` and `typeJobs.js` (new question types with AI). |
| `tests/` | `run.js` runs them all. |
| `Reference Sets/` | The papers the tool started from. |

Papers are kept in the browser of the person who made them, not on the server.

## AI

Making papers, new sets, checks, translations and number patterns use no AI and cost nothing.
Only a **new question type with words** uses Claude: it writes the type once, the tool checks
it, a person approves it, and after that it makes any number of questions for free. This needs
`ANTHROPIC_API_KEY` and `CLAUDE_MODEL` on the server. Without them the rest works as before.

## Without internet

After one visit, the browser keeps the tool. Making, changing and printing papers then works
offline. Setup, the login and AI need internet.

## Going live

Render builds the `main` branch and starts it by itself (`render.yaml`).
