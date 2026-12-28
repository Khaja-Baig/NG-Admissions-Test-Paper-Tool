# Question types

Each file holds question types for one concept. A question type is data, not code.
To add one, add an entry here and run `npm test`, which checks every type.

| Field | Meaning |
|---|---|
| `id`, `concept`, `name`, `description` | What it is. `concept` must match the concept key used in the school blueprint. |
| `variables` | What changes in each question (see below). |
| `difficulties` | The levels easy, medium and hard. Each may replace or add variables, `{}` uses them as they are. The first one is the usual level: "Any question" in a blueprint prefers types whose usual level it asks for. |
| `derive` | Extra values worked out from the variables, in order. |
| `conditions` | Rules every question must meet. `ans` is the answer. |
| `avoid` | Numbers that are right but unfair, such as a total of 100 in a percentage question. The tool does not choose them; a person still can. |
| `answer` | Formula, or named formulas when the answer has two parts. |
| `steps` | How it is solved, as named formulas in order; the last one is the answer. Each must give a whole number. Shown as the working, and used to check the answer. |
| `decimals` | `true` allows fractions and decimals. |
| `mistakes` | The wrong options: `{ "why": "Forgets the second kind", "is": formula }`. Each is what a student gets by one real mistake, never just a number near the answer. Give some smaller and some larger than the answer. `"slip": true` marks a small error in calculating; at most one option is a slip. |
| `optionLimit` | Rule each wrong option must meet, e.g. `value < 100`. |
| `alsoCorrectWhen` | Drops a wrong option that would in fact be right. |
| `contexts` | One or more wordings, per language. A context may have its own `option`. |
| `option` | How an option is written, per language. |
| `words` | Text for words used as values, per language. |

**Variables**: `{ "int": [min, max], "step": 5 }`, `{ "pick": [...] }` or `{ "pool": "names" }`
(from `data/pools.json`). Limits can use variables above them, e.g. `"total - 5"`.
`"keep": true` means the value stays the same when a variation is made.
`"more": [min, max]` are harder numbers, used only when a paper has so many sets that the others run out.

**Text** uses `{variable}` or any formula, e.g. `{name.he}`, `{r1 * 2}`.
The formula language is described in `engine/expression.js`.

**Languages**: write the question once per language, next to `en`. Words used as values
(`apples`, `Aman`) are translated in `data/words.json`, which also keeps the forms a sentence
may need. In a wording:

| Write | To get |
|---|---|
| `{item}` | the word itself |
| `{item\|o}` | one of its other forms, here the one before को, में, का |
| `{item\|=थे/थीं}` | the first for a masculine word, the second for feminine, a third for neuter |
| `{colour\|for item}` | the colour in the gender of the item |
| `{name.female ? 'करती' : 'करता'}` | the verb for the person |

A missing word or form is an error, so nothing is printed half translated.
