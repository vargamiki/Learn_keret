// ===== Közös gyerekjegyzék a váz oldalán (profile-sync.js): migráció, automatikus játékos, átnevezés-követés =====
// Futtatás: node tests/profil-shell.test.mjs – a felhő és az eszköz egyszerű helyettesítő, a felugró kérdés (modal) nincs tesztelve.
import { installFakeDom } from "../tools/fake-dom.mjs";
const mkStorage = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), clear: () => m.clear() }; };
globalThis.localStorage = mkStorage();
const { doc } = installFakeDom();
const home = doc.createElement("div"); home.id = "scr-home"; home.className = "on"; doc.body.append(home);

const { C } = await import("../js/shell/ctx.js");
const { GAME } = await import("../js/game/config.js");
const { PACK } = await import("../js/pack/index.js");
const { newUser, normUser } = await import("../js/shell/user.js");
const S = await import("../js/shell/profile-sync.js");
const P = await import("../js/core/profiles.js");

let fails = 0;
const ok = (c, msg) => { console.log((c ? "✓ " : "✗ ") + msg); if (!c) fails++; };

// egy „app egy eszközön”: tiszta tároló, helyettesítő felhő és eszköz
function setup({ users = {}, legacyKids = null, claim = async (n, id) => id, pull = async () => false } = {}) {
  globalThis.localStorage = mkStorage();
  C.game = GAME; C.pack = PACK; C.storeKey = "t_app"; C.localSave = null;
  C.state = { familyCode: "", current: "", users: {}, settings: {}, deleted: {}, parent: null };
  let i = 0;
  for (const [name, x] of Object.entries(users)) C.state.users[name] = { ...normUser(newUser(name, x.avatar || "🧑‍🚀", PACK), PACK), id: "u" + ++i, ...x };
  const queued = [], dev = { id: "dX", name: "iPad", nameUpd: 0, kidsUpd: legacyKids ? 5 : 0, kids: legacyKids, setName(n, ts) { this.name = n; this.nameUpd = ts; } };
  C.device = dev;
  C.cloud = { settled: true, ready: false, queue: n => queued.push(n), markDeleted() {}, pullProfiles: pull, pushProfiles: async () => true, claimKidName: claim };
  return { queued, dev };
}
const players = () => Object.values(C.state.users);

// 1) migráció: magvetés, kidId a játékosokon, az üres „Valaki” kimarad, az eszköz hozzárendelése kidId-ra alakul
{
  setup({ users: { Panni: { total: 3, pts: 30 }, Dani: { total: 1 }, Valaki: {} }, legacyKids: ["u1"] });
  ok(await S.maybeMigrate(async () => true) === true, "a migráció lefut");
  const [panni, dani, valaki] = [C.state.users.Panni, C.state.users.Dani, C.state.users.Valaki];
  ok(panni.kidId && dani.kidId && panni.kidId !== dani.kidId, "a játékosok kidId-t kapnak");
  ok(!valaki.kidId, "az üres „Valaki” kimarad");
  const p = S.store.load();
  ok(P.liveKids(p).length === 2 && p.kids[panni.kidId].name === "Panni", "a jegyzékben két gyerek van");
  ok(S.deviceKids() && S.deviceKids().map(k => k.name).join() === "Panni", "az eszköz régi hozzárendelése (u.id) kidId-ra alakult");
  ok(localStorage.getItem("t_app_kidid_migrated") === "1", "az app jelzi: kész");
  const snap = JSON.stringify(p), before = panni.kidId;
  ok(await S.maybeMigrate(async () => true) === true && JSON.stringify(S.store.load()) === snap && C.state.users.Panni.kidId === before, "újra futtatva nem változtat (idempotens)");
}

// 2) a névfoglalást másik app nyerte: a nyertes kidId-t veszi át
{
  const WIN = "kWINNERWINNER";
  const s = setup({ users: { Panni: { total: 2 } },
    claim: async (n, id) => WIN,
    pull: async () => { const q = S.store.load(); q.kids[WIN] = { name: "Panni", nameUpd: 1, created: 1 }; q.kidNames[P.nameKey("Panni")] = WIN; S.store.save(q); return true; } });
  await S.maybeMigrate(async () => true);
  const p = S.store.load();
  ok(C.state.users.Panni.kidId === WIN && P.liveKids(p).length === 1, "a vesztes helyi gyerek helyett a nyertes azonosító kerül a játékosra (nincs duplikátum)");
  ok(s.queued.includes("Panni"), "a változott játékos feltöltésre kerül");
}

// 3) a nem egyező nevű játékosról szülői kérdés kell (a kérdés nélkül nem fejeződik be): PIN nélkül itt a modal nyílna – a PIN-elutasítás ágát tesztelhetjük
{
  setup({ users: { Anna: { total: 1 } } });
  const p = S.store.load(); P.addKid(p, "Panni"); S.store.save(p);   // a jegyzék már nem üres, „Anna” nem egyezik
  C.state.parent = { salt: "s", hash: "h" };
  ok(await S.maybeMigrate(async () => false) === false && !C.state.users.Anna.kidId, "PIN nélkül (elutasítva) a párosítási kérdés nem jelenik meg, a migráció nem fejeződik be");
  ok(localStorage.getItem("t_app_kidid_migrated") !== "1", "és nem jelöli késznek");
}

// 4) másik appban már beállított eszköz: a gyerek játékosa magától létrejön
{
  const s = setup({});
  const p = S.store.load(), a = P.addKid(p, "Panni"), b = P.addKid(p, "Dani"); P.setDevice(p, "dX", { kids: [a, b] }, 10); S.store.save(p);
  ok(S.ensureDevicePlayers() === true && Object.keys(C.state.users).sort().join() === "Dani,Panni", "az eszköz gyerekeihez létrejönnek a játékosok");
  ok(C.state.users.Panni.kidId === a && C.state.users.Panni.total === 0 && C.state.current, "üres haladással, kidId-val, és van aktuális játékos");
  ok(s.queued.includes("Panni") && S.ensureDevicePlayers() === false, "feltöltésre kerülnek, másodszor nincs teendő");
  // amit az appban a szülő törölt, azt nem hozza vissza
  delete C.state.users.Dani; C.state.deleted.Dani = Date.now();
  ok(S.ensureDevicePlayers() === false && !C.state.users.Dani, "az appban törölt játékos nem jön vissza");
}

// 5) átnevezés követése
{
  setup({});
  const p = S.store.load(), a = P.addKid(p, "Panni"); P.setDevice(p, "dX", { kids: [a] }, 10); S.store.save(p);
  S.ensureDevicePlayers();
  C.state.users.Panni.pts = 77;
  const q = S.store.load(); P.renameKid(q, a, "Panna", Date.now() + 5); S.store.save(q);
  ok(S.syncPlayerNames() === true && C.state.users.Panna && !C.state.users.Panni, "a jegyzékbeli új név az app játékosán is megjelenik");
  ok(C.state.users.Panna.pts === 77 && C.state.users.Panna.kidId === a && C.state.deleted.Panni, "a haladás és a kidId megmarad, a régi név törlési jelölést kap");
  ok(C.state.current === "Panna", "az aktuális játékos követi");
}

// 6) új gyerek: a közös jegyzékbe kerül; ugyanaz a név ugyanaz a gyerek
{
  setup({});
  const id = S.registerKid("Panni"), again = S.registerKid("panni ");
  ok(id === again && P.liveKids(S.store.load()).length === 1, "ugyanaz a név ugyanaz a gyerek");
  const u = S.addPlayer("Panni", "🧑‍🚀", id);
  ok(u.kidId === id && C.state.users.Panni === u && u.id, "a játékos kidId-t és belső azonosítót kap");
}

// 7) az eszköz gyerekei: pipa nélkül mindenki, egy gyerek esetén ő
{
  setup({ users: { Panni: {}, Dani: {} } });
  ok(S.deviceKids() === null, "nincs megadva: null (mindenki játszhat)");
  const p = S.store.load(), a = P.addKid(p, "Panni"); P.setDevice(p, "dX", { kids: [a] }, 10); S.store.save(p);
  ok(S.deviceKids().length === 1 && S.playerIsKid(C.state.users.Panni, S.deviceKids()) && !S.playerIsKid(C.state.users.Dani, S.deviceKids()), "név alapján is felismeri a kidId nélküli játékost");
  P.setDevice(p, "dX", { kids: [] }, 20); S.store.save(p);
  ok(S.deviceKids() === null, "üres lista = nincs megadva");
}

if (fails) { console.log(`\n${fails} hiba`); process.exit(1); }
console.log("\nMinden teszt rendben.");
