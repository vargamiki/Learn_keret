// Közös gyerekjegyzék a felhőben (families/{fam}/kids · devices · kidNames): szinkron, átnevezés, törlés, névfoglalás.
// Futtatás: node tests/profil-felho.test.mjs – a memóriabeli „ál-Firebase” a kozos-felho.test.mjs-ből van átvéve.
const mkStorage = () => { const m = new Map(); return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k), clear: () => m.clear() }; };
globalThis.localStorage = mkStorage();
globalThis.document = { visibilityState: "visible", addEventListener() {}, querySelector: () => null };
const winL = {}; globalThis.addEventListener = (ev, fn) => { (winL[ev] = winL[ev] || []).push(fn); };

// ---- memóriabeli Realtime Database ----
const clone = v => (v === undefined ? null : JSON.parse(JSON.stringify(v)));
function prune(v) {
  if (Array.isArray(v)) { const a = v.map(prune).filter(x => x !== null); return a.length ? a : null; }
  if (v && typeof v === "object") { const o = {}; for (const [k, x] of Object.entries(v)) { const p = prune(x); if (p !== null) o[k] = p; } return Object.keys(o).length ? o : null; }
  return v === undefined ? null : v;
}
function makeServer() {
  let root = {};
  const listeners = [];
  const parts = p => p.split("/").filter(Boolean);
  const getAt = p => parts(p).reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), root);
  function setAt(p, v) {
    const ks = parts(p); if (!ks.length) { root = prune(v) || {}; return; }
    let o = root; ks.slice(0, -1).forEach(k => { if (!o[k] || typeof o[k] !== "object") o[k] = {}; o = o[k]; });
    o[ks[ks.length - 1]] = clone(v); root = prune(root) || {};
  }
  const notify = () => listeners.forEach(l => { const v = clone(getAt(l.path)) ?? null; const s = JSON.stringify(v); if (s !== l.last) { l.last = s; l.cb({ val: () => clone(v) }); } });
  return { getAt, setAt, notify, listeners, dump: () => clone(root) };
}
function fakeFirebase(server, email, net = { down: false, calls: 0 }) {
  let online = true;
  const conn = [];
  const db = {};
  const dbm = {
    getDatabase: () => db,
    ref: (_db, path) => ({ path }),
    get: async r => { net.calls++; if (net.down) throw { code: "network-request-failed" }; if (!online) throw { code: "offline" }; return { val: () => clone(server.getAt(r.path)) ?? null }; },
    set: async (r, v) => { net.calls++; if (net.down) throw { code: "network-request-failed" }; if (!online) throw { code: "offline" }; server.setAt(r.path, v); server.notify(); },
    update: async (r, obj) => { net.calls++; if (net.down) throw { code: "network-request-failed" }; if (!online) throw { code: "offline" }; for (const [k, v] of Object.entries(obj)) { if (/\.|#|\$|\[|\]/.test(k)) throw new Error("invalid key " + k); server.setAt(r.path + "/" + k, v); } server.notify(); },
    runTransaction: async (r, fn) => { net.calls++; if (net.down) throw { code: "network-request-failed" }; const cur = clone(server.getAt(r.path)) ?? null; const nv = fn(cur); if (nv === undefined) return { committed: false, snapshot: { val: () => cur } }; server.setAt(r.path, nv); server.notify(); return { committed: true, snapshot: { val: () => clone(nv) } }; },
    remove: async r => { server.setAt(r.path, null); server.notify(); },
    onValue: (r, cb) => {
      if (r.path === ".info/connected") { const l = { cb }; conn.push(l); setTimeout(() => cb({ val: () => online }), 0); return () => conn.splice(conn.indexOf(l), 1); }
      const l = { path: r.path, cb, last: undefined }; server.listeners.push(l); setTimeout(() => server.notify(), 0);
      return () => server.listeners.splice(server.listeners.indexOf(l), 1);
    },
    goOnline: () => { if (!online) { online = true; conn.forEach(l => setTimeout(() => l.cb({ val: () => true }), 0)); } },
    goOffline: () => { if (online) { online = false; conn.forEach(l => l.cb({ val: () => false })); } },
  };
  const am = {
    getAuth: () => ({}),
    onAuthStateChanged: (_a, cb) => setTimeout(() => cb({ email }), 0),
    GoogleAuthProvider: class { setCustomParameters() {} },
    signInWithPopup: async () => {}, signOut: async () => {},
  };
  const app = { initializeApp: () => ({}) };
  return { load: async () => [app, dbm, am], get online() { return online; } };
}


const { createCloud } = await import("../js/core/cloud.js");
const { createDevice } = await import("../js/core/device.js");
const P = await import("../js/core/profiles.js");
const { newUser, normUser } = await import("../js/shell/user.js");
const { PACK } = await import("../js/pack/index.js");
const { migrateUser, migrateFamily } = await import("../js/game/migrate.js");
const E = { newUser: (n, a) => newUser(n, a, PACK), normUser: u => normUser(u, PACK) };

let fails = 0;
const ok = (c, msg) => { console.log((c ? "✓ " : "✗ ") + msg); if (!c) fails++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const FAM = "fprofil0000000000000000";
const server = makeServer();
server.setAt(`families/${FAM}/members/szulo@example,com`, true);
server.setAt(`memberOf/szulo@example,com/${FAM}`, true);
const waitReady = async c => { for (let i = 0; i < 100 && !(c.ready && c.status().text.startsWith("Szinkronban")); i++) await sleep(20); };

// egy eszköz egy appja: saját tároló (eszközazonosító, jegyzék-gyorsítótár), közös család
async function game(app, { mode = "task" } = {}) {
  globalThis.localStorage = mkStorage();
  const store = localStorage;
  const state = { familyCode: FAM, current: "", users: {}, settings: {}, deleted: {}, parent: { salt: "s", hash: "h" } };
  migrateFamily(state);
  const dev = createDevice("p_" + app); await dev.ready; dev.setSyncMode(mode);
  const seen = [];
  const profiles = { load: () => P.loadProfiles(store), save: p => P.saveProfiles(store, p) };
  const cloud = createCloud({
    app, state: () => state, persist: () => {}, refresh: () => {}, normUser: u => migrateUser(E.normUser(u), state), device: dev, storeKey: "p_" + app,
    onDevice: () => {}, firebase: fakeFirebase(server, "szulo@example.com").load, profiles, onProfiles: p => seen.push(p),
  });
  await cloud.init(); await waitReady(cloud);
  return { state, dev, cloud, profiles, seen, store };
}

// 1) az első app a helyi jegyzékét feltölti
const A = await game("matek");
{
  const p = A.profiles.load(); const kid = P.addKid(p, "Panni"); P.setDevice(p, A.dev.id, { name: "iPad", kids: [kid] }); A.profiles.save(p); A.kid = kid;
  await A.cloud.pushProfiles();
  const k = server.getAt(`families/${FAM}/kids/${kid}`);
  ok(k && k.name === "Panni", "a gyerek a families/{fam}/kids alá kerül (nem az app ágára)");
  ok(server.getAt(`families/${FAM}/kidNames/${P.nameKey("Panni")}`) === kid, "a kidNames bejegyzés is felmegy");
  const d = server.getAt(`families/${FAM}/devices/${A.dev.id}`);
  ok(d && d.name === "iPad" && Object.values(d.kids)[0] === kid, "az eszköz közös rekordja: név és hozzárendelt gyerek");
  ok(!server.getAt(`families/${FAM}/apps/matek/devices/${A.dev.id}`).kids, "a régi, appnkénti eszközrekord nem kapja meg a hozzárendelést");
}

// 2) egy másik eszköz másik appja induláskor megkapja
const B = await game("helyesiras");
{
  await B.cloud.pullProfiles();
  const p = B.profiles.load();
  ok(p.kids[A.kid] && p.kids[A.kid].name === "Panni", "a másik eszköz appja ugyanazt a gyereket (kidId) kapja");
  ok(B.seen.length >= 1, "az onProfiles visszahívás megkapja a változást");
  ok(p.devices[A.dev.id] && p.devices[A.dev.id].kids[0] === A.kid, "az első eszköz hozzárendelése is látszik");
}

// 3) átnevezés: a másik gép a következő letöltéskor átveszi
{
  const p = B.profiles.load(); P.renameKid(p, A.kid, "Panna"); B.profiles.save(p); await B.cloud.pushProfiles();
  ok(server.getAt(`families/${FAM}/kids/${A.kid}`).name === "Panna" && server.getAt(`families/${FAM}/kidNames/${P.nameKey("Panna")}`) === A.kid && !server.getAt(`families/${FAM}/kidNames/${P.nameKey("Panni")}`), "az átnevezés felmegy, a kidNames követi");
  await A.cloud.pullProfiles();
  ok(A.profiles.load().kids[A.kid].name === "Panna", "az első eszköz a következő letöltéskor átveszi az új nevet");
}

// 4) névfoglalás: két app egyszerre ugyanazt a nevet veti magnak – egy gyerek lesz
{
  const [w1, w2] = await Promise.all([A.cloud.claimKidName("Dani", "kAAAAAAAAAAAA"), B.cloud.claimKidName("dani", "kBBBBBBBBBBBB")]);
  ok(w1 === w2 && (w1 === "kAAAAAAAAAAAA" || w1 === "kBBBBBBBBBBBB"), "a két egyidejű foglalás ugyanazt a nyertes kidId-t adja");
  const lose = w1 === "kAAAAAAAAAAAA" ? "kBBBBBBBBBBBB" : "kAAAAAAAAAAAA";
  const p = B.profiles.load(); const mine = P.addKid(p, "Dani"); P.setDevice(p, B.dev.id, { kids: [mine] }); P.replaceKid(p, mine, w1); 
  ok(!p.kids[mine] || mine === w1, "a vesztes helyi gyereket a nyertes váltja (replaceKid)");
  void lose;
  ok(await A.cloud.claimKidName("Dani", "kCCCCCCCCCCCC") === w1, "későbbi foglalás is a már lefoglalt azonosítót kapja");
}

// 5) törlés mindenhol: a jelölés, az eszközlista és a kidNames is követi
{
  const p = A.profiles.load(); P.deleteKidEverywhere(p, A.kid); A.profiles.save(p); await A.cloud.pushProfiles();
  ok(server.getAt(`families/${FAM}/kids/${A.kid}`).deleted > 0, "a törölt gyerek jelölve marad a felhőben (nem fizikai törlés)");
  ok(!server.getAt(`families/${FAM}/kidNames/${P.nameKey("Panna")}`), "a törölt gyerek neve felszabadul");
  await B.cloud.pullProfiles();
  const q = B.profiles.load();
  ok(q.kids[A.kid].deleted > 0 && P.liveKids(q).every(k => k.id !== A.kid), "a másik eszköz is töröltnek látja");
  ok(!(q.devices[A.dev.id].kids || []).includes(A.kid), "és az eszközök listájáról is kiesett");
}

// 6) eszköz törlése: a közös és az appnkénti rekord is eltűnik
{
  ok(await B.cloud.removeDevice(A.dev.id) && !server.getAt(`families/${FAM}/devices/${A.dev.id}`) && !server.getAt(`families/${FAM}/apps/helyesiras/devices/${A.dev.id}`), "az eszköz törlése a közös rekordot is viszi");
}

// 7) jegyzék nélküli app (régi viselkedés): nem ír közös ágat
{
  globalThis.localStorage = mkStorage();
  const state = { familyCode: FAM, current: "", users: {}, settings: {}, deleted: {}, parent: { salt: "s", hash: "h" } }; migrateFamily(state);
  const dev = createDevice("p_regi"); await dev.ready;
  const before = JSON.stringify(server.getAt(`families/${FAM}/kids`));
  const c = createCloud({ app: "regi", state: () => state, persist: () => {}, refresh: () => {}, normUser: u => migrateUser(E.normUser(u), state), device: dev, storeKey: "p_regi", onDevice: () => {}, firebase: fakeFirebase(server, "szulo@example.com").load });
  await c.init(); await waitReady(c);
  ok(JSON.stringify(server.getAt(`families/${FAM}/kids`)) === before && (await c.pullProfiles()) === false, "profiles nélkül a jegyzék érintetlen marad");
}

// 8) a „Törlés mindenhol” felhős törlése: a gyerek játékosa minden app ágáról törlődik (kidId vagy név alapján), a többi gyerek marad
{
  const base = `families/${FAM}/apps`;
  server.setAt(`${base}/matek/users/Zoli`, { name: "Zoli", kidId: "kZZZZZZZZZZZZ", pts: 40, total: 12 });
  server.setAt(`${base}/matek/logs/Zoli/1`, { x: 1 });
  server.setAt(`${base}/helyesiras/users/zoli_`, { name: "Zoli" });   // még párosítatlan: a név egyezik
  server.setAt(`${base}/helyesiras/users/Mari`, { name: "Mari", kidId: "kMMMMMMMMMMMM" });
  server.setAt(`${base}/betu/users/Teszt`, { name: "Teszt", kidId: "kZZZZZZZZZZZZ", pts: 7, total: 3 });   // eltérő név, azonos kidId (a Teszt–Valaki eset)
  const before = JSON.stringify(server.dump());
  const list = await A.cloud.purgeKid("kZZZZZZZZZZZZ", "Zoli", { dryRun: true });
  ok(JSON.stringify(server.dump()) === before, "dryRun: a felhőhöz nem ír");
  ok(list.length === 3 && list.some(x => x.app === "betu" && x.name === "Teszt" && x.pts === 7 && x.total === 3) && list.some(x => x.app === "matek" && x.pts === 40 && x.total === 12), "dryRun: felsorolja az eltérő nevű, azonos kidId-jű játékost is (app, név, pont, feladat)");
  ok(!list.some(x => x.name === "Mari"), "dryRun: a másik gyerek nincs a listán");
  const n = (await A.cloud.purgeKid("kZZZZZZZZZZZZ", "Zoli")).length;
  ok(n === 3, "három app játékosa törlődik (kidId és név alapján)");
  ok(!server.getAt(`${base}/matek/users/Zoli`) && !server.getAt(`${base}/matek/logs/Zoli`) && !server.getAt(`${base}/helyesiras/users/zoli_`), "a játékos és a naplója eltűnik a felhőből");
  ok(server.getAt(`${base}/matek/deleted/Zoli`) && server.getAt(`${base}/helyesiras/deleted/zoli_`), "törlésjelzés marad, hogy a többi eszköz ne töltse vissza");
  ok(server.getAt(`${base}/helyesiras/users/Mari`), "a másik gyerek érintetlen");
}

// 9) közös gyorsítótár: ha a helyi jegyzék már friss (egy másik app ugyanazon az eredeten beírta), az indulás utáni letöltés akkor is szól az appnak (átnevezés követése)
{
  const G = await game("ujrainditott");
  await G.cloud.pullProfiles();   // a gyorsítótár most már megegyezik a felhővel
  const seen2 = [];
  const c2 = createCloud({
    app: "ujrainditott", state: () => G.state, persist: () => {}, refresh: () => {}, normUser: u => migrateUser(E.normUser(u), G.state), device: G.dev, storeKey: "p_ujrainditott",
    onDevice: () => {}, firebase: fakeFirebase(server, "szulo@example.com").load, profiles: G.profiles, onProfiles: p => seen2.push(p),
  });
  await c2.init(); await waitReady(c2); await c2.pullProfiles();
  ok(seen2.length >= 1, "friss gyorsítótárnál is meghívódik az onProfiles az első letöltés után");
}

// 10) élő mód, két app közös gyorsítótárral: az egyik átnevez, a másik appot akkor is értesíteni kell, ha a gyorsítótár már az új nevet tartalmazza
{
  const X = await game("elo_x", { mode: "live" });
  { const p = X.profiles.load(); const k = P.addKid(p, "Bence"); P.setDevice(p, X.dev.id, { kids: [k] }); X.profiles.save(p); X.kid = k; }
  await X.cloud.pushProfiles();
  const seenY = [];
  const Ydev = createDevice("p_elo_y"); await Ydev.ready; Ydev.setSyncMode("live");
  const Y = createCloud({   // ugyanaz a gyorsítótár (X.profiles), mint a valódi appoknál: azonos eredet, azonos localStorage
    app: "elo_y", state: () => X.state, persist: () => {}, refresh: () => {}, normUser: u => migrateUser(E.normUser(u), X.state), device: Ydev, storeKey: "p_elo_y",
    onDevice: () => {}, firebase: fakeFirebase(server, "szulo@example.com").load, profiles: X.profiles, onProfiles: p => seenY.push(p),
  });
  await Y.init(); await waitReady(Y); await sleep(50);
  const before = seenY.length;
  const p = X.profiles.load(); P.renameKid(p, X.kid, "Benedek"); X.profiles.save(p); await X.cloud.pushProfiles();   // az X írja a közös gyorsítótárat és a felhőt
  for (let i = 0; i < 50 && seenY.length === before; i++) await sleep(20);
  ok(seenY.length > before && seenY[seenY.length - 1].kids[X.kid].name === "Benedek", "élő módban a követő app is megkapja az átnevezést, ha a gyorsítótár már friss");
}

if (fails) { console.log(`\n${fails} hiba`); process.exit(1); }
console.log("\nMinden teszt rendben.");
process.exit(0);
