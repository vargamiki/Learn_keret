// ===== Közös gyerekjegyzék: a gyerek neve és az eszköz–gyerek párosítás, az appok között közös =====
// Tiszta logika: nincs benne DOM, Firebase és localStorage-hívás (a tárolót a hívó adja), ezért Node-ban tesztelhető.
// Szerkezet (helyi gyorsítótár `learn_profiles`, a felhőben a families/{fam}/kids, devices, kidNames):
//   kids:    { [kidId]: { name, nameUpd, created, deleted? } }
//   devices: { [devId]: { name, nameUpd, kids: [kidId], kidsUpd } }
//   kidNames:{ [nameKey]: kidId }   (a magvetés versenyének védelme: egy név = egy gyerek)
// A haladás (pont, rang, napló) NEM ide tartozik, az appnként külön marad.
// A függvények a kapott `p` jegyzéket helyben módosítják, kivéve a `mergeProfiles`-t (új objektumot ad).

export const PROFILES_KEY = "learn_profiles";
export const DEVICE_KEY = "learn_device";

const hexRnd = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, "0")).join("");

export const newKidId = (rnd = hexRnd) => "k" + rnd(6);

// A név összehasonlítási alakja: kis-/nagybetű és a szóközök nem számítanak, az ékezet igen (Panni ≠ Panna)
export const normName = name => String(name ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase("hu");

// Firebase-kulcs a normalizált névből (tiltott karakterek: . $ # [ ] / % és a vezérlőkarakterek)
export const nameKey = name => normName(name).replace(/[.$#[\]/%\u0000-\u001f]/g, c => "%" + c.charCodeAt(0).toString(16).padStart(2, "0").toUpperCase());

export const emptyProfiles = () => ({ kids: {}, devices: {}, kidNames: {}, upd: 0, migrated: 0 });

// Firebase a tömböket objektummá alakíthatja, a hiányzó ágakat pótoljuk
const arr = x => Array.isArray(x) ? x.filter(v => v != null) : Object.values(x || {});
export function normProfiles(raw) {
  const p = emptyProfiles();
  if (!raw || typeof raw !== "object") return p;
  for (const [id, k] of Object.entries(raw.kids || {})) if (k && typeof k === "object") p.kids[id] = { name: String(k.name || ""), nameUpd: k.nameUpd || 0, created: k.created || 0, ...(k.deleted ? { deleted: k.deleted } : {}) };
  for (const [id, d] of Object.entries(raw.devices || {})) if (d && typeof d === "object") p.devices[id] = { name: String(d.name || ""), nameUpd: d.nameUpd || 0, kids: [...new Set(arr(d.kids))], kidsUpd: d.kidsUpd || 0 };
  for (const [key, id] of Object.entries(raw.kidNames || {})) if (typeof id === "string") p.kidNames[key] = id;
  p.upd = raw.upd || 0; p.migrated = raw.migrated === 1 ? 1 : 0;
  return p;
}

// Helyi tároló (a hívó adja a `storage`-t: localStorage vagy álobjektum, getItem/setItem)
export function loadProfiles(storage) {
  try { return normProfiles(JSON.parse(storage.getItem(PROFILES_KEY) || "null")); } catch { return emptyProfiles(); }
}
export function saveProfiles(storage, p) {
  try { storage.setItem(PROFILES_KEY, JSON.stringify(p)); return true; } catch { return false; }   // privát mód
}

// Az eszközazonosító: a közös kulcs nyer; ha nincs, az első app régi azonosítója; ha az sincs, új
export function adoptDeviceId({ shared = null, legacy = null } = {}, rnd = hexRnd) {
  if (shared) return { id: shared, adopted: false };
  if (legacy) return { id: legacy, adopted: true };
  return { id: "d" + rnd(6), adopted: false };
}

// ---- gyerekek ----
export const liveKids = p => Object.entries(p.kids).filter(([, k]) => !k.deleted).map(([id, k]) => ({ id, ...k }));
export const kidName = (p, kidId) => p.kids[kidId] ? p.kids[kidId].name : null;
export const findKidByName = (p, name) => { const n = normName(name); return n ? liveKids(p).find(k => normName(k.name) === n) || null : null; };

export function addKid(p, name, { now = Date.now(), rnd = hexRnd } = {}) {
  const clean = String(name ?? "").trim().replace(/\s+/g, " ");
  const existing = findKidByName(p, clean);
  if (existing) return existing.id;   // egy név = egy gyerek
  const id = newKidId(rnd);
  p.kids[id] = { name: clean, nameUpd: now, created: now };
  p.kidNames[nameKey(clean)] = id;
  p.upd = now;
  return id;
}

export function renameKid(p, kidId, name, ts = Date.now()) {
  const k = p.kids[kidId], clean = String(name ?? "").trim().replace(/\s+/g, " ");
  if (!k || !clean || ts < (k.nameUpd || 0)) return false;   // a régebbi átnevezés nem írja felül az újabbat
  if (nameKey(k.name) !== nameKey(clean) && p.kidNames[nameKey(k.name)] === kidId) delete p.kidNames[nameKey(k.name)];
  k.name = clean; k.nameUpd = ts; p.kidNames[nameKey(clean)] = kidId; p.upd = Math.max(p.upd, ts);
  return true;
}

// „Törlés mindenhol”: jelölés, nem fizikai törlés; az eszközökről kikerül, a haladás (az appokban) érintetlen
export function deleteKidEverywhere(p, kidId, ts = Date.now()) {
  const k = p.kids[kidId]; if (!k) return false;
  k.deleted = ts;
  if (p.kidNames[nameKey(k.name)] === kidId) delete p.kidNames[nameKey(k.name)];
  for (const d of Object.values(p.devices)) if (d.kids.includes(kidId)) { d.kids = d.kids.filter(x => x !== kidId); d.kidsUpd = ts; }
  p.upd = Math.max(p.upd, ts);
  return true;
}

// ---- eszközök ----
export function setDevice(p, devId, { name, kids } = {}, ts = Date.now()) {
  const d = p.devices[devId] = p.devices[devId] || { name: "", nameUpd: 0, kids: [], kidsUpd: 0 };
  if (name !== undefined && ts >= d.nameUpd) { d.name = String(name || "").trim().slice(0, 40); d.nameUpd = ts; }
  if (kids !== undefined && ts >= d.kidsUpd) { d.kids = [...new Set(arr(kids))].filter(id => p.kids[id] && !p.kids[id].deleted); d.kidsUpd = ts; }
  p.upd = Math.max(p.upd, ts);
  return d;
}
// Az eszköz gyerekei: null = nincs megadva (az eszközt még senkihez nem rendelték)
export function kidsOfDevice(p, devId) {
  const d = p.devices[devId];
  if (!d || !d.kidsUpd) return null;
  return d.kids.filter(id => p.kids[id] && !p.kids[id].deleted).map(id => ({ id, ...p.kids[id] }));
}
// A mai `device.kids` (az app belső `u.id` listája) átalakítása `kidId` listává; kidId nélküli játékos kimarad
export function deviceKidsToKidIds(userIds, players) {
  const byId = new Map(arr(players).map(u => [u.id, u]));
  return (userIds || []).map(id => byId.get(id)?.kidId).filter(Boolean);
}

// Két app egyszerre vetette magnak ugyanazt a nevet, és a kidNames-tranzakciót a másik nyerte: a helyi (még fel nem küldött)
// gyerek helyett a nyertes azonosítót használjuk. A hívó a feltöltés (pushProfiles) ELŐTT hívja.
export function replaceKid(p, oldId, newId) {
  if (!oldId || !newId || oldId === newId || !p.kids[oldId]) return false;
  for (const d of Object.values(p.devices)) if (d.kids.includes(oldId)) d.kids = [...new Set(d.kids.map(x => x === oldId ? newId : x))];
  for (const [key, id] of Object.entries(p.kidNames)) if (id === oldId) delete p.kidNames[key];
  delete p.kids[oldId];
  return true;
}

// ---- az app játékosai és a jegyzék ----
// Üres „Valaki”: az új app alapértelmezett játékosa, amelyik még semmit nem csinált (0 feladat, nincs napló, alapértelmezett avatar)
export function isEmptyPlaceholder(u, { defaultAvatar } = {}) {
  if (normName(u.name) !== "valaki") return false;
  if ((u.total || 0) > 0 || (u.pts || 0) > 0 || arr(u.log).length > 0 || Object.keys(u.days || {}).length > 0) return false;
  return defaultAvatar === undefined || !u.avatar || u.avatar === defaultAvatar;
}

// Migráció (idempotens). A jegyzék üres → magvetés az app játékosaiból; nem üres → név szerinti párosítás.
// Eredmény: links { játékosNév: kidId } (a hívó írja a játékosra a `kidId`-t), unmatched [játékosNév] (szülői kérdés kell),
// skipped [játékosNév] (üres „Valaki”), created [kidId].
export function migratePlayers(p, players, { now = Date.now(), rnd = hexRnd, defaultAvatar } = {}) {
  const list = arr(players), links = {}, unmatched = [], skipped = [], created = [];
  const seeding = liveKids(p).length === 0;
  for (const u of list) {
    if (u.kidId && p.kids[u.kidId] && !p.kids[u.kidId].deleted) { links[u.name] = u.kidId; continue; }   // már párosítva
    if (isEmptyPlaceholder(u, { defaultAvatar })) { skipped.push(u.name); continue; }
    const hit = findKidByName(p, u.name);
    if (hit) { links[u.name] = hit.id; continue; }
    if (seeding) { const id = addKid(p, u.name, { now, rnd }); created.push(id); links[u.name] = id; } else unmatched.push(u.name);
  }
  return { links, unmatched, skipped, created };
}
// A szülő válasza a párosítási kérdésre: meglévő gyerek (kidId) vagy új gyerek (null)
export function resolveUnmatched(p, playerName, kidId, { now = Date.now(), rnd = hexRnd } = {}) {
  if (kidId && p.kids[kidId] && !p.kids[kidId].deleted) return kidId;
  return addKid(p, playerName, { now, rnd });
}

// Az eszköz indulásakor melyik játékos induljon: ha az eszköz egy gyereké, az ő játékosa (kidId, azután név alapján)
export function playerForKid(players, kid) {
  const list = arr(players);
  return list.find(u => u.kidId === kid.id) || list.find(u => !u.kidId && normName(u.name) === normName(kid.name)) || null;
}

// ---- összefésülés (felhő ↔ helyi), időbélyeg szerint: a legfrissebb nyer ----
export function mergeProfiles(a, b) {
  const out = emptyProfiles(), A = normProfiles(a), B = normProfiles(b);
  for (const id of new Set([...Object.keys(A.kids), ...Object.keys(B.kids)])) {
    const x = A.kids[id], y = B.kids[id];
    if (!x || !y) { out.kids[id] = { ...(x || y) }; continue; }
    const win = (y.nameUpd || 0) > (x.nameUpd || 0) ? y : x;
    out.kids[id] = { name: win.name, nameUpd: win.nameUpd, created: Math.min(x.created || Infinity, y.created || Infinity) === Infinity ? 0 : Math.min(x.created || Infinity, y.created || Infinity) };
    const del = Math.max(x.deleted || 0, y.deleted || 0); if (del) out.kids[id].deleted = del;
  }
  for (const id of new Set([...Object.keys(A.devices), ...Object.keys(B.devices)])) {
    const x = A.devices[id], y = B.devices[id];
    if (!x || !y) { out.devices[id] = { ...(x || y), kids: [...(x || y).kids] }; continue; }
    const n = (y.nameUpd || 0) > (x.nameUpd || 0) ? y : x, k = (y.kidsUpd || 0) > (x.kidsUpd || 0) ? y : x;
    out.devices[id] = { name: n.name, nameUpd: n.nameUpd, kids: [...k.kids], kidsUpd: k.kidsUpd };
  }
  for (const d of Object.values(out.devices)) d.kids = d.kids.filter(id => out.kids[id] && !out.kids[id].deleted);
  out.kidNames = { ...B.kidNames, ...A.kidNames };
  for (const [key, id] of Object.entries(out.kidNames)) if (!out.kids[id] || out.kids[id].deleted) delete out.kidNames[key];
  out.upd = Math.max(A.upd, B.upd); out.migrated = A.migrated || B.migrated ? 1 : 0;
  return out;
}
