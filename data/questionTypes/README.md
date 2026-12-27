# Question types

Each file holds question types for one concept. A question type is data, not code.
To add one, add an entry here and run `npm run test:engine`, which checks every type.

| Field | Meaning |
|---|---|
| `id`, `concept`, `name`, `description` | What it is. `concept` must match the concept key used in the school blueprint. |
| `variables` | What changes in each question (see below). |
| `difficulties` | Levels. Each may replace or add variables, `{}` uses them as they are. |
| `derive` | Extra values worked out from the variables, in order. |
| `conditions` | Rules every question must meet. `ans` is the answer. |
| `answer` | Formula, or named formulas when the answer has two parts. |
| `mistakes` | Formulas for wrong options: what a student gets by a common error. |
| `optionLimit` | Rule each wrong option must meet, e.g. `value < 100`. |
| `alsoCorrectWhen` | Drops a wrong option that would in fact be right. |
| `contexts` | One or more wordings, per language. A context may have its own `option`. |
| `option` | How an option is written, per language. |
| `words` | Text for words used as values, per language. |

**Variables**: `{ "int": [min, max], "step": 5 }`, `{ "pick": [...] }` or `{ "pool": "names" }`
(from `data/pools.json`). Limits can use variables above them, e.g. `"total - 5"`.
`"keep": true` means the value stays the same when a variation is made.

**Text** uses `{variable}` or any formula, e.g. `{name.he}`, `{r1 * 2}`.
The formula language is described in `engine/expression.js`.
