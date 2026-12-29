// ===== Közös gyerekjegyzék a váz oldalán: eszköz–gyerek párosítás, migráció, automatikus játékos, átnevezés-követés =====
// A tiszta logika a core/profiles.js-ben van; ez a modul köti az app állapotához (C), a felhőhöz és a felülethez.
import { $, el, btn, escHtml as esc } from "../core/dom.js";
import { modal, isOpen as isModalOpen } from "../core/modal.js";
import * as P from "../core/profiles.js";
import { C, G, persist } from "./ctx.js";
import { newUser } from "./user.js";

// A jegyzék helyi gyorsítótára (learn_profiles): az appok egy eredeten futnak, ezért közös
export const store = { load: () => P.loadProfiles(localStorage), save: p => P.saveProfiles(localStorage, p) };

export const startAvatars = () => G().ranks.RANKS[0].unlocks.filter(id => id.startsWith("av:")).map(id => id.slice(3));

// ---- az eszköz gyerekei ----
// null = nincs megadva (mindenki játszhat); különben [{ id, name }]
export function deviceKids() {
  const ks = P.kidsOfDevice(store.load(), C.device.id);
  return ks && ks.length ? ks : null;
}
export const playerIsKid = (u, kids) => kids.some(k => u.kidId === k.id || (!u.kidId && P.normName(u.name) === P.normName(k.name)));
export function setDeviceKidIds(devId, ids, ts = Date.now()) {
  const p = store.load(); P.setDevice(p, devId, { kids: ids }, ts); store.save(p);
  return C.cloud.pushProfiles();
}
export function setDeviceName(devId, name, ts = Date.now()) {
  const p = store.load(); P.setDevice(p, devId, { name }, ts); store.save(p);
  return C.cloud.pushProfiles();
}

// ---- játékos létrehozása ----
export function addPlayer(name, avatar, kidId) {
  const g = G(), nu = newUser(name, avatar, C.pack);
  nu.prefs = { ...(C.state.settings.childDefaults || {}) }; nu.id = g.migrate.newId(); if (kidId) nu.kidId = kidId;
  C.state.users[name] = g.migrate.user(nu, C.state); delete C.state.deleted[name];
  return C.state.users[name];
}
// Új gyerek a közös jegyzékben (vagy a már meglévő ugyanilyen nevű). A név lefoglalása tranzakcióval, a háttérben;
// ha közben másik app nyerte, a helyi azonosítót a nyertesre cseréljük.
export function registerKid(name) {
  const p = store.load(), ex = P.findKidByName(p, name);
  if (ex) return ex.id;
  const id = P.addKid(p, name); store.save(p);
  C.cloud.claimKidName(name, id).then(async w => {   // a claim szinkron indul: a mentés és a foglalás között nem fut le letöltés
    if (w !== id) {
      try { await C.cloud.pullProfiles(); } catch { /* a következő letöltés pótolja */ }
      const q = store.load(); P.replaceKid(q, id, w); store.save(q);
      Object.values(C.state.users).forEach(u => { if (u.kidId === id) { u.kidId = w; C.cloud.queue(u.name); } });
      persist();
    }
    C.cloud.pushProfiles();
  });
  return id;
}

// Az eszköz gyerekeihez tartozó játékosok: ha az appban még nincs, létrehozzuk (üres haladás, kezdő avatar); a kidId-t pótoljuk.
// A gyereknek nem kell semmit felvennie. Amit ebben az appban a szülő törölt, azt nem hozzuk vissza.
export function ensureDevicePlayers() {
  const ks = deviceKids(); if (!ks) return false;
  const users = C.state.users, START = startAvatars(), touched = [];
  for (const k of ks) {
    const u = P.playerForKid(users, k);
    if (u) { if (!u.kidId) { u.kidId = k.id; touched.push(u.name); } continue; }
    if (C.state.deleted[k.name] || users[k.name]) continue;
    addPlayer(k.name, START[Object.keys(users).length % START.length], k.id); touched.push(k.name);
  }
  if (!touched.length) return false;
  if (!C.state.users[C.state.current]) C.state.current = touched.find(n => users[n]) || Object.keys(users)[0] || "";
  persist(); touched.forEach(n => C.cloud.queue(n));
  return true;
}

// Átnevezés követése: a jegyzékben megváltozott név az app játékosán is megjelenik (a kulcs a név, ezért a játékos kulcsot vált)
export function syncPlayerNames() {
  const p = store.load(); let ch = false;
  for (const u of Object.values(C.state.users)) {
    const k = u.kidId && p.kids[u.kidId];
    if (!k || k.deleted || !k.name || k.name === u.name || C.state.users[k.name]) continue;
    const old = u.name, ts = Date.now();
    C.state.users[k.name] = { ...u, name: k.name, upd: ts }; delete C.state.users[old];
    C.state.deleted[old] = ts; delete C.state.deleted[k.name];
    if (C.state.current === old) C.state.current = k.name;
    C.cloud.markDeleted(old, ts); C.cloud.queue(k.name); ch = true;
  }
  if (ch) persist();
  return ch;
}

// A közös jegyzék változott (másik eszközről / appból): név, eszköznév, automatikus játékosok
export function onProfilesRemote() {
  const rec = store.load().devices[C.device.id];
  if (rec && rec.name && (rec.nameUpd || 0) > C.device.nameUpd) C.device.setName(rec.name, rec.nameUpd);
  const a = syncPlayerNames(), b = ensureDevicePlayers();
  return a || b;
}

// ---- migráció: a meglévő játékosok bekerülnek a közös jegyzékbe ----
const doneKey = () => C.storeKey + "_kidid_migrated";   // appnként (a jegyzék gyorsítótára közös, ez nem)
const isDone = () => { try { return localStorage.getItem(doneKey()) === "1"; } catch { return false; } };
const markDone = () => { try { localStorage.setItem(doneKey(), "1"); } catch { /* privát mód */ } };
let migrating = false, declined = false;

// Igaz, ha a migráció kész (vagy nem kell); a hívó ezután kérdezheti meg az eszköz gyerekeit
export async function maybeMigrate(requirePin) {
  if (isDone()) return true;
  if (migrating || declined || !C.cloud.settled || isModalOpen() || !$("scr-home").classList.contains("on")) return false;
  migrating = true;
  try {
    if (C.cloud.ready) { try { await C.cloud.pullProfiles(); } catch { /* helyi gyorsítótárból dolgozunk */ } }
    let p = store.load();
    const r = P.migratePlayers(p, Object.values(C.state.users), { defaultAvatar: startAvatars()[0] });
    // szülői kérdés a névegyezés nélküli játékosokról (PIN mögött, ha van PIN)
    if (r.unmatched.length) {
      if (C.state.parent && !(await requirePin())) { declined = true; return false; }
      for (const name of r.unmatched) {
        const choice = await askWhichKid(name, P.liveKids(p));
        if (choice === undefined) { declined = true; return false; }   // „Később”
        r.links[name] = P.resolveUnmatched(p, name, choice);
        if (!choice) r.created.push(r.links[name]);
      }
    }
    // névfoglalás tranzakcióval: ha egy másik app egyszerre ugyanazt a nevet vetette magnak, a nyertes azonosítót vesszük át
    const lost = {};
    for (const id of r.created) { const w = await C.cloud.claimKidName(p.kids[id].name, id); if (w !== id) lost[id] = w; }
    if (Object.keys(lost).length) {
      try { await C.cloud.pullProfiles(); } catch { /* lásd fent */ }
      const q = store.load();
      for (const id of r.created) if (!lost[id]) { q.kids[id] = p.kids[id]; q.kidNames[P.nameKey(p.kids[id].name)] = id; }
      for (const [n, id] of Object.entries(r.links)) if (lost[id]) r.links[n] = lost[id];
      p = q;
    }
    // a játékosok megkapják a kidId-t; a mai eszköz-hozzárendelés (u.id lista) kidId listává alakul
    for (const [n, id] of Object.entries(r.links)) if (C.state.users[n] && C.state.users[n].kidId !== id) { C.state.users[n].kidId = id; C.cloud.queue(n); }
    const legacy = C.device.kids;
    if (legacy && !(p.devices[C.device.id] && p.devices[C.device.id].kidsUpd)) {
      const ids = P.deviceKidsToKidIds(legacy, Object.values(C.state.users));
      if (ids.length) P.setDevice(p, C.device.id, { name: C.device.name, kids: ids }, C.device.kidsUpd || Date.now());
    }
    store.save(p); persist(); markDone();
    C.cloud.pushProfiles();
    return true;
  } finally { migrating = false; }
}

// „Melyik gyerek ez?” – meglévő gyerek (kidId), új gyerek (null) vagy később (undefined)
function askWhichKid(name, kids) {
  return new Promise(resolve => {
    let answered = false;
    const done = v => { if (!answered) { answered = true; resolve(v); } };
    modal((box, close) => {
      box.append(el("h3", null, "👧 Melyik gyerek ez?"));
      box.append(el("p", null, `A(z) <b>${esc(name)}</b> nevű játékos neve nem egyezik egyik ismert gyerekével sem. Hogy a gyerek minden játékban ugyanaz legyen, válaszd ki, ki ő.`));
      box.append(el("p", "soft small", "⚠️ Vigyázz: a kiválasztott gyerekhez ez a játékos is hozzátartozik, ezért ha később a gyereket a „Törlés mindenhol” gombbal törlöd, ennek a játékosnak a haladása és naplója is törlődik (a törlés előtt a lista megmutatja). Ha nem biztos, hogy ugyanaz a gyerek, válaszd az „Új gyerek” gombot."));
      const list = el("div", "userlist");
      kids.forEach(k => list.append(btn("", esc(k.name), () => { done(k.id); close(); })));
      box.append(list);
      const row = el("div", "mbtns");
      row.append(btn("secondary", "Később", () => { done(undefined); close(); }));
      row.append(btn("primary", "Új gyerek", () => { done(null); close(); }));
      box.append(row);
    }, { onClose: () => done(undefined) });
  });
}
