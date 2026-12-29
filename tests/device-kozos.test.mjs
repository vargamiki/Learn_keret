// ===== Közös eszközazonosító (learn_device): az appok ugyanazt az azonosítót használják =====
// Futtatás: node tests/device-kozos.test.mjs
const mkStorage = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k) }; };
let fails = 0;
const ok = (c, msg) => { console.log((c ? "✓ " : "✗ ") + msg); if (!c) fails++; };
const { createDevice } = await import("../js/core/device.js");

// 1) új eszköz: az első app azonosítója közös lesz, a második ugyanazt kapja
globalThis.localStorage = mkStorage();
const a = createDevice("matek"); await a.ready;   // az azonosító a ready után kerül a közös kulcsra
const b = createDevice("helyesiras"); await b.ready;
ok(a.id === b.id && /^d[0-9a-f]{12}$/.test(a.id), "két app ugyanazon az eszközön ugyanazt az azonosítót kapja");
ok(JSON.parse(localStorage.getItem("learn_device")).id === a.id, "a közös kulcs (learn_device) létrejön");

// 2) régi eszköz: az első app régi azonosítóját veszi át közösnek, a másik app régi azonosítója helyett azt használja
globalThis.localStorage = mkStorage();
localStorage.setItem("matek_device", JSON.stringify({ id: "dREGI1", name: "iPad", firstSeen: 1, syncMode: "task", kids: ["u1"], kidsUpd: 5 }));
localStorage.setItem("helyes_device", JSON.stringify({ id: "dREGI2", name: "iPad", firstSeen: 2 }));
const m = createDevice("matek"); await m.ready;
const h = createDevice("helyes"); await h.ready;
ok(m.id === "dREGI1" && h.id === "dREGI1", "az első app régi azonosítója közös lesz, a másik is azt használja");
ok(m.kids && m.kids[0] === "u1" && m.name === "iPad", "a régi helyi adat (név, hozzárendelés) megmarad");
ok(JSON.parse(localStorage.getItem("helyes_device")).id === "dREGI1", "a másik app helyi rekordja is a közös azonosítót tartja");

// 3) újraindítás: ugyanaz az azonosító
const m2 = createDevice("matek"); await m2.ready;
ok(m2.id === "dREGI1", "újraindítás után is ugyanaz");

if (fails) { console.log(`\n${fails} hiba`); process.exit(1); }
console.log("\nMinden teszt rendben.");
