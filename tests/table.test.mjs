// X-es táblázat felület (answer kind: "table") – szimulált DOM
import assert from "node:assert/strict";
import { installFakeDom } from "../tools/fake-dom.mjs";
const { box } = installFakeDom();
const { normalizePack } = await import("../js/core/pack-contract.js");
const { answerSpecProblem } = await import("../js/core/answer-spec.js");
const { makeRng } = await import("../js/core/rng.js");

const answer = { kind: "table", options: ["igaz", "hamis"], rows: ["A", "B"], correct: [0, 1] };
const t = normalizePack({ contractVersion: 1, version: "1", id: "t", topics: [{ id: "a", name: "A" }],
  makeTask: () => ({ q: "Jelöld!", answer }) }).makeTask({ topic: "a" }, makeRng(1), {});
assert.deepEqual(t.solution, [0, 1]);
assert.equal(t.correctText, "1. igaz · 2. hamis");
assert.ok(t.check([0, 1]).ok && !t.check([0, 0]).ok && !t.check(null).ok);

const root = box(), ui = t.render(root, { answering: () => true, submit() {}, toast() {}, focus() {} });
const cells = root.querySelectorAll(".xcell"), cell = (r, c) => cells[r * 2 + c];
assert.equal(cells.length, 4);
cell(0, 0).click(); assert.equal(ui.read(), null, "félig kitöltve nincs válasz");
cell(1, 0).click(); assert.deepEqual(ui.read(), [0, 0]);
ui.markWrong();
assert.deepEqual(cells.map(c => c.classList.contains("wrong")), [false, false, true, false], "csak a hibás sor piros");
ui.showCorrect();
assert.deepEqual(ui.read(), [0, 1]);
assert.ok(cells.every(c => c.disabled));

for (const bad of [{ ...answer, options: ["a"] }, { ...answer, rows: [] }, { ...answer, correct: [0] }, { ...answer, correct: [0, 2] }])
  assert.ok(answerSpecProblem(bad), JSON.stringify(bad));
assert.equal(answerSpecProblem(answer), null);
console.log("X-es táblázat (table): rendben.");
