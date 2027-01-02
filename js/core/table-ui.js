// ===== X-es táblázat: soronként egy állítás, oszloponként egy válasz, minden sorba egy X =====
// Felületleírás: answer: { kind: "table", options: ["igaz", "hamis"], rows: ["…", "…"], correct: [0, 1], header: "Állítás" }
// A válasz a soronként választott oszlop sorszáma (0-tól). A rows HTML-szöveg, az options sima szöveg.
import { el, btn, escHtml } from "./dom.js";

export function tableUI(box, io, { options, rows, correct, header = "Állítás" }) {
  const t = el("table", "xtable"), head = el("thead"), hr = el("tr"), body = el("tbody");
  const sel = rows.map(() => null), cells = [];
  let locked = false;
  hr.append(el("th", "", escHtml(header)), ...options.map(o => el("th", "", escHtml(o)))); head.append(hr);
  const draw = r => cells[r].forEach((b, c) => {
    const on = sel[r] === c;
    b.textContent = on ? "✕" : ""; b.setAttribute("aria-pressed", String(on)); b.classList.remove("wrong");
  });
  rows.forEach((html, r) => {
    const tr = el("tr"); tr.append(el("th", "", html));
    cells.push(options.map((o, c) => {
      const td = el("td"), b = btn("xcell", "", () => {
        if (locked || !io.answering()) return;
        sel[r] = sel[r] === c ? null : c; draw(r);
      });
      b.setAttribute("aria-label", `${r + 1}. sor: ${o}`); b.setAttribute("aria-pressed", "false");
      td.append(b); tr.append(td); return b;
    }));
    body.append(tr);
  });
  t.append(head, body); box.append(t);
  const lock = () => { locked = true; cells.flat().forEach(b => { b.disabled = true; }); };
  return {
    auto: false, empty: "Minden sorba tegyél egy X-et!", lock,
    read: () => (sel.includes(null) ? null : sel.slice()),
    // csak a hibás sorok X-e lesz piros
    markWrong: () => sel.forEach((c, r) => {
      if (c === null || c === correct?.[r]) return;
      const b = cells[r][c]; b.classList.remove("wrong"); void b.offsetWidth; b.classList.add("wrong");
    }),
    markRight: () => { lock(); sel.forEach((c, r) => cells[r][c]?.classList.add("right")); },
    showCorrect: () => { lock(); correct?.forEach((c, r) => { sel[r] = c; draw(r); cells[r][c].classList.add("right"); }); },
  };
}
