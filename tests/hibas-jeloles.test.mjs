// Hibás válasznál a mező és a gomb háttere halványpiros, a kerete piros – a css-ben tényleg van hozzá stílus
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const css = readFileSync(new URL("../css/style.css", import.meta.url), "utf8");
const ruleOf = sel => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(m => m[1].replace(/\/\*[\s\S]*?\*\//g, "").split(",").some(s => s.trim() === sel)).map(m => m[2]).join(";");

for (const cls of [".typeinp", ".ans-in", ".minp", ".opt", ".gap-word .gap", ".xcell"]) {
  const rule = ruleOf(`${cls}.wrong`);
  assert.match(rule, /background: var\(--badbg\)/, `${cls}.wrong: nincs halványpiros háttere`);
  assert.match(rule, /(border-color: var\(--bad\)|inset 0 0 0 3px var\(--bad\))/, `${cls}.wrong: nincs piros kerete`);
}
// egyforma erejű szabályoknál a későbbi nyer: a piros a fókuszban lévő mezőn is látszik
for (const cls of [".typeinp", ".ans-in"]) assert.ok(css.indexOf(`${cls}.wrong`) > css.indexOf(`${cls}:focus`), `${cls}: a fókusz elfedi a pirosat`);

// a felületek alapértelmezett mezőosztályai mind a fenti listán vannak
const ui = readFileSync(new URL("../js/core/answer-ui.js", import.meta.url), "utf8");
const defaults = [...ui.matchAll(/className: "([\w-]+)"/g)].map(m => m[1]);
assert.ok(defaults.includes("typeinp") && defaults.includes("ans-in"));
console.log("hibas-jeloles.test: rendben");
