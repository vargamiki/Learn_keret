// ===== Közös gyerekjegyzék (profiles.js): névnormalizálás, magvetés, párosítás, átnevezés, törlés, offline =====
// Futtatás: node tests/profiles.test.mjs
import {
  PROFILES_KEY, normName, nameKey, newKidId, emptyProfiles, normProfiles, loadProfiles, saveProfiles, adoptDeviceId,
  liveKids, findKidByName, addKid, renameKid, deleteKidEverywhere, setDevice, kidsOfDevice, deviceKidsToKidIds,
  isEmptyPlaceholder, migratePlayers, resolveUnmatched, playerForKid, mergeProfiles,
} from "../js/core/profiles.js";

let fails = 0;
const ok = (c, msg) => { console.log((c ? "✓ " : "✗ ") + msg); if (!c) fails++; };
let seq = 0;
const rnd = () => String(++seq).padStart(12, "0");   // determinisztikus „véletlen”
const mem = () => { const m = new Map(); return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)) }; };
const player = (name, extra = {}) => ({ id: "u" + name, name, avatar: "🙂", pts: 0, total: 0, log: [], days: {}, ...extra });

// ---- névnormalizálás ----
ok(normName("  Panni ") === normName("panni") && normName("PANNI") === "panni", "kis-/nagybetű és a szélső szóköz nem számít");
ok(normName("Panni  Kis") === normName("panni kis"), "a belső többszörös szóköz egy szóköz");
ok(normName("Panni") !== normName("Panna"), "Panni ≠ Panna");
ok(normName("Ádám") !== normName("Adam") && normName("Ádám") === "ádám", "az ékezet számít");
ok(normName(null) === "" && normName(undefined) === "", "üres bemenet üres név");
ok(!/[.$#[\]/]/.test(nameKey("A.b$c#d[e]f/g")) && nameKey("a.b") !== nameKey("a%2Eb"), "a Firebase-kulcs nem tartalmaz tiltott karaktert, és ütközésmentes");
ok(/^k[0-9a-f]{12}$/.test(newKidId()), "a kidId: k + 12 hex");

// ---- magvetés ----
{
  const p = emptyProfiles();
  const players = [player("Panni", { total: 30, pts: 100 }), player("Valaki"), player("Kristóf", { log: [{ q: 1 }] })];
  const r = migratePlayers(p, players, { now: 1000, rnd, defaultAvatar: "🙂" });
  ok(liveKids(p).length === 2 && r.created.length === 2, "magvetés: két gyerek jön létre");
  ok(r.skipped.join() === "Valaki" && !r.links.Valaki, "az üres „Valaki” kimarad");
  ok(r.links.Panni && p.kids[r.links.Panni].name === "Panni" && p.kidNames[nameKey("Panni")] === r.links.Panni, "a játékos kidId-t kap, a kidNames bejegyzés megvan");
  ok(r.unmatched.length === 0, "üres jegyzéknél nincs szülői kérdés");
}
{
  const p = emptyProfiles();
  const r = migratePlayers(p, [player("Valaki", { total: 5 })], { rnd });
  ok(liveKids(p).length === 1 && r.skipped.length === 0, "a „Valaki”, amelynek van haladása, bekerül");
  ok(isEmptyPlaceholder(player("valaki ")) && !isEmptyPlaceholder(player("Valaki", { pts: 1 })) && !isEmptyPlaceholder(player("Valaki", { avatar: "🦊" }), { defaultAvatar: "🙂" }), "üres „Valaki” felismerése (név, haladás, avatar)");
}
{
  const p = emptyProfiles();
  const r = migratePlayers(p, { a: player("Panni"), b: player("panni") }, { rnd });
  ok(liveKids(p).length === 1 && r.links.Panni === r.links.panni, "két, csak betűnagyságban eltérő játékos egy gyerek");
}

// ---- párosítás ----
{
  const p = emptyProfiles(); const k = addKid(p, "Panni", { rnd });
  const r = migratePlayers(p, [player("panni "), player("Dani")], { rnd });
  ok(r.links["panni "] === k, "egyező név (kis-/nagybetű és szóköz nélkül) → ugyanaz a kidId");
  ok(r.unmatched.join() === "Dani" && liveKids(p).length === 1, "nincs egyezés → szülői kérdés, nem jön létre új gyerek magától");
  const kid2 = resolveUnmatched(p, "Dani", null, { rnd });
  ok(liveKids(p).length === 2 && p.kids[kid2].name === "Dani", "a kérdésre „Új gyerek”: új bejegyzés");
  ok(resolveUnmatched(p, "Dani2", k, { rnd }) === k && liveKids(p).length === 2, "a kérdésre meglévő gyerek: nincs új bejegyzés");
}
{
  // idempotens: kétszer futtatva nem hoz létre duplát
  const p = emptyProfiles(); const players = [player("Panni", { total: 3 }), player("Kristóf", { total: 2 })];
  const r1 = migratePlayers(p, players, { rnd });
  for (const u of players) u.kidId = r1.links[u.name];
  const snap = JSON.stringify(p), r2 = migratePlayers(p, players, { rnd });
  ok(JSON.stringify(p) === snap && r2.created.length === 0 && r2.unmatched.length === 0, "kétszer futtatva nem hoz létre duplát és nem változtat");
  ok(r2.links.Panni === r1.links.Panni, "a második futás ugyanazt a kidId-t adja");
}
{
  // a második app (kidId nélküli, a jegyzékben már meglévő nevekkel) párosít, nem vet magot
  const p = emptyProfiles(); migratePlayers(p, [player("Panni", { total: 1 })], { rnd });
  const r = migratePlayers(p, [player("Panni"), player("Valaki")], { rnd });
  ok(liveKids(p).length === 1 && Object.keys(r.links).join() === "Panni" && r.skipped.join() === "Valaki", "a második app név szerint párosít, a „Valaki” kimarad");
}

// ---- eszköz: kids lista átalakítása, azonosító átvétele ----
{
  const players = [player("Panni", { id: "u1", kidId: "kAAA" }), player("Dani", { id: "u2", kidId: "kBBB" }), player("Régi", { id: "u3" })];
  ok(deviceKidsToKidIds(["u1", "u2", "u3", "uX"], players).join() === "kAAA,kBBB", "u.id lista → kidId lista (kidId nélküli és ismeretlen kimarad)");
  ok(deviceKidsToKidIds(null, players).length === 0, "nincs lista → üres");
  const t = adoptDeviceId({ shared: "dShared", legacy: "dOld" }), o = adoptDeviceId({ legacy: "dOld" }), n = adoptDeviceId({}, rnd);
  ok(t.id === "dShared" && !t.adopted, "a közös learn_device azonosító nyer");
  ok(o.id === "dOld" && o.adopted, "nincs közös: az első app régi azonosítóját átveszi");
  ok(/^d/.test(n.id) && !n.adopted, "egyik sincs: új azonosító");
}
{
  const p = emptyProfiles(); const a = addKid(p, "Panni", { rnd }), b = addKid(p, "Dani", { rnd });
  ok(kidsOfDevice(p, "d1") === null, "ismeretlen eszköz: nincs megadva (null)");
  setDevice(p, "d1", { name: "iPad", kids: [a, b, "kNincs"] }, 100);
  ok(kidsOfDevice(p, "d1").map(k => k.name).join() === "Panni,Dani", "az eszköz gyerekei (ismeretlen kidId kiszűrve)");
  ok(playerForKid([player("dani"), player("Panni", { kidId: a })], p.kids[a] && { id: a, ...p.kids[a] }).kidId === a, "indításkor a kidId szerinti játékos indul");
  ok(playerForKid([player("dani")], { id: b, ...p.kids[b] }).name === "dani", "kidId nélküli játékos név alapján");
  ok(playerForKid([player("Más")], { id: b, ...p.kids[b] }) === null, "nincs ilyen játékos → null (a keret létrehozza)");
}

// ---- átnevezés: a legfrissebb nameUpd nyer ----
{
  const p = emptyProfiles(); const a = addKid(p, "Panni", { now: 10, rnd });
  ok(renameKid(p, a, "Panna", 20) && p.kids[a].name === "Panna", "átnevezés");
  ok(!renameKid(p, a, "Régebbi", 15) && p.kids[a].name === "Panna", "a régebbi átnevezés nem írja felül az újabbat");
  ok(p.kidNames[nameKey("Panna")] === a && !p.kidNames[nameKey("Panni")], "a kidNames követi az átnevezést");
  const l = mergeProfiles(p, { ...normProfiles(p), kids: { [a]: { name: "Anna", nameUpd: 30, created: 10 } } });
  ok(l.kids[a].name === "Anna", "összefésülés: a felhő újabb neve nyer");
  const m = mergeProfiles({ ...normProfiles(p), kids: { [a]: { name: "Helyi", nameUpd: 99, created: 10 } } }, p);
  ok(m.kids[a].name === "Helyi", "összefésülés: a helyi újabb név nyer");
}

// ---- törlés ----
{
  const p = emptyProfiles(); const a = addKid(p, "Panni", { rnd }), b = addKid(p, "Dani", { rnd });
  setDevice(p, "d1", { kids: [a, b] }, 50);
  const players = [player("Panni", { kidId: a, total: 9 })];
  // „Törlés csak itt”: az app játékosát törli, a jegyzékhez nem nyúl (nincs függvény: a kids marad)
  const before = JSON.stringify(p.kids);
  players.length = 0;
  ok(JSON.stringify(p.kids) === before && liveKids(p).length === 2, "törlés csak az appban: a kids bejegyzés marad");
  const keep = player("Panni", { kidId: a, total: 9 });
  ok(deleteKidEverywhere(p, a, 60) && p.kids[a].deleted === 60 && liveKids(p).length === 1, "„Törlés mindenhol”: deleted jelölés, nem fizikai törlés");
  ok(p.devices.d1.kids.join() === b && !(nameKey("Panni") in p.kidNames), "az eszközről és a kidNames-ből kikerül");
  ok(keep.total === 9 && keep.kidId === a, "a haladás nem törlődik (a játékos árván marad)");
  ok(findKidByName(p, "Panni") === null, "törölt gyerekre a név szerinti keresés nem talál");
  const z = mergeProfiles(p, { kids: { [a]: { name: "Panni", nameUpd: 1, created: 1 } }, devices: { d1: { kids: [a], kidsUpd: 10 } } });
  ok(z.kids[a].deleted === 60 && z.devices.d1.kids.length === 1 && z.devices.d1.kids[0] === b, "összefésülés: a törlés megmarad, a törölt gyerek nem kerül vissza az eszközre");
}

// ---- offline: a gyorsítótárból indul ----
{
  const st = mem(), p = emptyProfiles(); const a = addKid(p, "Panni", { rnd }); setDevice(p, "d1", { kids: [a] }, 5); p.migrated = 1;
  ok(saveProfiles(st, p) && st.getItem(PROFILES_KEY).includes("Panni"), "mentés a learn_profiles kulcsra");
  const q = loadProfiles(st);
  ok(q.migrated === 1 && kidsOfDevice(q, "d1").map(k => k.name).join() === "Panni", "felhő nélkül a gyorsítótárból indul, az eszköz gyerekét ismeri");
  ok(loadProfiles(mem()).kids && Object.keys(loadProfiles(mem()).kids).length === 0, "üres tároló: üres jegyzék");
  const bad = mem(); bad.setItem(PROFILES_KEY, "{nem json"); ok(Object.keys(loadProfiles(bad).kids).length === 0, "sérült tároló: üres jegyzék, nincs kivétel");
  ok(saveProfiles({ setItem() { throw new Error("privát mód"); } }, p) === false, "privát mód: a mentés hibája nem dob kivételt");
  const fb = normProfiles({ devices: { d1: { kids: { 0: "kA", 1: "kB" }, kidsUpd: 1 } }, kids: { kA: { name: "A" }, kB: { name: "B" } } });
  ok(fb.devices.d1.kids.join() === "kA,kB", "a Firebase objektummá alakított tömbje visszaalakul");
}

// ---- visszafelé kompatibilitás: a jegyzék nem nyúl a játékosokhoz ----
{
  const players = [player("Panni", { total: 4, log: [1, 2] })], snap = JSON.stringify(players);
  migratePlayers(emptyProfiles(), players, { rnd });
  ok(JSON.stringify(players) === snap, "a migráció a játékos rekordját nem írja át (a kidId-t a hívó teszi rá)");
}

if (fails) { console.log(`\n${fails} hiba`); process.exit(1); }
console.log("\nMinden teszt rendben.");
