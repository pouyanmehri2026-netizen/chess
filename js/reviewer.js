// Game Review computed in the browser (same rules as the bot's server-side review):
// Book, Best, Brilliant (sound sacrifice), Great (only good move), Excellent, Good,
// Inaccuracy, Mistake, Miss, Blunder — with accuracy and a "played like" rating.
import { Chess } from "./vendor/chess.js?v=a986ff8aa6";
import { getEngine, MATE } from "./engine.js?v=a986ff8aa6";
import { winPct } from "./util.js?v=a986ff8aa6";

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const CLASSES = ["brilliant", "great", "best", "excellent", "good", "book", "inaccuracy", "mistake", "miss", "blunder"];
let BOOK = null;

async function loadBook() {
  if (BOOK) return BOOK;
  BOOK = new Set();
  try {
    const list = await (await fetch("data/openings.json?v=a986ff8aa6")).json();
    for (const [moves] of list) {
      if (moves.includes("#")) continue;
      const seq = moves.split(" ");
      for (let i = 1; i <= seq.length; i++) BOOK.add(seq.slice(0, i).join(" "));
    }
  } catch { /* no book */ }
  return BOOK;
}

let OPENINGS = null;
export async function openingName(sans, fa) {
  if (!OPENINGS) { try { OPENINGS = await (await fetch("data/openings.json?v=a986ff8aa6")).json(); } catch { OPENINGS = []; } }
  const seq = sans.join(" ");
  let best = null;
  for (const [moves, en, f] of OPENINGS) {
    if ((seq === moves || seq.startsWith(moves + " ")) && (!best || moves.length > best[0].length)) best = [moves, en, f];
  }
  return best ? (fa ? best[2] : best[1]) : null;
}

const toObj = (u) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || undefined });

// Legal Static Exchange Evaluation on `sq`: how much net material `pos.turn()` can LEGALLY win on `sq`
export function seeOnSquare(pos, sq, depth = 0) {
  const victim = pos.get(sq);
  if (!victim || victim.type === "k" || depth >= 6) return 0;
  const legalCaps = pos.moves({ verbose: true }).filter((m) => m.to === sq);
  if (!legalCaps.length) return 0;
  legalCaps.sort((a, b) => (a.piece === "k" ? 99 : VAL[a.piece]) - (b.piece === "k" ? 99 : VAL[b.piece]));
  let best = 0;
  for (const cap of legalCaps.slice(0, 2)) {
    const next = new Chess(pos.fen());
    next.move(cap);
    const promoBonus = cap.promotion ? (VAL[cap.promotion] || 9) - 1 : 0;
    const gain = VAL[victim.type] + promoBonus - seeOnSquare(next, sq, depth + 1);
    if (gain > best) best = gain;
  }
  return Math.max(0, best);
}

function couldSavePiece(chessBefore, targetSq) {
  const moves = chessBefore.moves({ verbose: true });
  for (const alt of moves) {
    const gain = (alt.captured ? VAL[alt.captured] : 0) + (alt.promotion ? (VAL[alt.promotion] || 9) - 1 : 0);
    const next = new Chess(chessBefore.fen());
    next.move(alt);
    if (next.isCheckmate()) return true;
    const newSq = alt.from === targetSq ? alt.to : targetSq;
    if (seeOnSquare(next, newSq) <= 1 && (seeOnSquare(next, alt.to) - gain) <= 1) return true;
  }
  return false;
}

// Chess.com-style true piece sacrifice detector (direct or indirect, legal captures only, voluntary).
// Returns `{ piece, sq, net, indirect }` if `uci` genuinely sacrifices a piece/exchange (net >= 2), else `null`.
export function sacrificeInfo(chessBefore, uci) {
  const from = uci.slice(0, 2), to = uci.slice(2, 4), promo = uci[4] || undefined;
  const mover = chessBefore.get(from);
  if (!mover) return null;
  const after = new Chess(chessBefore.fen());
  let mv;
  try { mv = after.move({ from, to, promotion: promo }); } catch { return null; }
  if (!mv || after.isCheckmate() || after.isGameOver()) return null;
  const gain = (mv.captured ? VAL[mv.captured] : 0) + (mv.promotion ? (VAL[mv.promotion] || 9) - 1 : 0);
  const us = mover.color;

  let bestSac = null;
  // 1) Direct sacrifice on `to`
  const landed = after.get(to);
  if (landed && landed.type !== "p" && landed.type !== "k") {
    const netDirect = seeOnSquare(after, to) - gain;
    if (netDirect >= 2 && couldSavePiece(chessBefore, from)) {
      bestSac = { piece: landed.type, sq: to, net: netDirect, indirect: false };
    }
  }

  // 2) Indirect sacrifice: voluntarily leaving another non-pawn piece (`n, b, r, q`) en prise for tactical attack
  for (const row of after.board()) {
    for (const pc of row) {
      if (!pc || pc.square === to || pc.color !== us || pc.type === "p" || pc.type === "k") continue;
      const netInd = seeOnSquare(after, pc.square) - gain;
      if (netInd >= 2 && (!bestSac || netInd > bestSac.net) && couldSavePiece(chessBefore, pc.square)) {
        bestSac = { piece: pc.type, sq: pc.square, net: netInd, indirect: true };
      }
    }
  }
  return bestSac;
}

export function perfRating(acc) {
  const pts = [[0, 100], [50, 400], [70, 900], [80, 1200], [90, 1600], [95, 1950], [100, 2400]];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a0, r0] = pts[i], [a1, r1] = pts[i + 1];
    if (acc <= a1) return Math.round((r0 + ((r1 - r0) * (acc - a0)) / (a1 - a0)) / 10) * 10;
  }
  return 2400;
}

export async function reviewGame(startFen, ucis, onProgress, fensOverride = null, sansOverride = null) {
  const book = await loadBook();
  const eng = getEngine("analysis");
  let c = new Chess(startFen);
  const pos = [];
  const mates = [];
  const fast = /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) ? 110 : 150;
  for (let i = 0; i <= ucis.length; i++) {
    if (fensOverride && fensOverride[i]) c = new Chess(fensOverride[i]);
    const fen = c.fen();
    let score = 0, best = null, roots = [], mate = null;
    if (c.isGameOver()) {
      score = c.isCheckmate() ? (c.turn() === "w" ? -MATE : MATE) : 0;
      if (c.isCheckmate()) mate = 0;
    } else {
      const res = await eng.search({ fen, movetime: fast, depth: 18, multipv: 2 });
      const sign = c.turn() === "w" ? 1 : -1;
      const top = res.lines[0];
      score = top ? sign * top.cp : 0;
      if (top && top.mate !== null) mate = sign * top.mate;
      best = res.best;
      roots = res.lines.map((l) => l.cp);
    }
    pos.push({ score, best, roots, fen });
    mates.push(mate);
    if (onProgress) onProgress((i + 1) / (ucis.length + 1));
    if (!fensOverride && i < ucis.length) c.move(toObj(ucis[i]));
  }
  let b = new Chess(startFen);
  const moves = [];
  const stats = { w: { acc: [], counts: Object.fromEntries(CLASSES.map((k) => [k, 0])) },
    b: { acc: [], counts: Object.fromEntries(CLASSES.map((k) => [k, 0])) } };
  const sans = [];
  let prev = null, inBook = !fensOverride && startFen.split(" ")[0] === "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR";
  const matedSoon = MATE - 1000;
  ucis.forEach((uci, i) => {
    if (fensOverride && fensOverride[i]) b = new Chess(fensOverride[i]);
    const color = b.turn(), sign = color === "w" ? 1 : -1;
    const p = pos[i], n = pos[i + 1];
    const before = winPct(sign * p.score), after = winPct(sign * n.score);
    const loss = Math.max(0, before - after);
    let bestSan = null;
    if (p.best) { try { const t = new Chess(p.fen); bestSan = t.move(toObj(p.best)).san; } catch { /* ignore */ } }
    const sB = sign * p.score, sA = sign * n.score;
    const walksIntoMate = sA <= -matedSoon && -matedSoon < sB;
    const dropsOwnMate = sB >= matedSoon && matedSoon > sA;
    const findsForcedMate = sB < matedSoon && sA >= matedSoon;
    const isBest = p.best && uci === p.best;
    const nearBest = isBest || (loss <= 2.8 && sA >= sB - 45);
    const canBeBrilliant = nearBest && after >= 50 && (before < 91 || findsForcedMate);
    const sac = canBeBrilliant ? !!sacrificeInfo(b, uci) : false;
    const m = b.move(toObj(uci));
    const displaySan = (sansOverride && sansOverride[i]) || m.san;
    sans.push(m.san);
    inBook = inBook && book.has(sans.join(" "));
    const r = p.roots;
    const only = r.length >= 2 && winPct(r[0]) - winPct(r[1]) >= 25;
    let cls;
    if (inBook && i < 24) cls = "book";
    else if (walksIntoMate && !isBest) cls = "blunder";
    else if (dropsOwnMate && !isBest) cls = "miss";
    else if (canBeBrilliant && sac) cls = "brilliant";
    else if (isBest) cls = only && after >= 40 ? "great" : "best";
    else if (loss < 2) cls = "excellent";
    else if (loss < 6) cls = "good";
    else if ((prev === "mistake" || prev === "blunder") && loss >= 10) cls = "miss";
    else if (loss < 12) cls = "inaccuracy";
    else if (loss < 22) cls = "mistake";
    else cls = "blunder";
    prev = cls;
    const acc = ["book", "best", "brilliant", "great"].includes(cls) ? 100
      : Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * loss) - 3.1669));
    stats[color].acc.push(acc);
    stats[color].counts[cls]++;
    moves.push({ san: displaySan, uci, cls, color, best: bestSan, best_uci: p.best, loss: Math.round(loss * 10) / 10 });
  });
  const evals = pos.map((p) => (Math.abs(p.score) < MATE - 1000 ? Math.max(-1500, Math.min(1500, p.score)) : p.score > 0 ? 1500 : -1500));
  const accuracy = {}, rating = {};
  for (const k of ["w", "b"]) {
    const a = stats[k].acc;
    accuracy[k] = a.length ? Math.round((a.reduce((s, x) => s + x, 0) / a.length) * 10) / 10 : null;
    rating[k] = accuracy[k] != null ? perfRating(accuracy[k]) : null;
  }
  return { moves, evals, mates, fens: pos.map((p) => p.fen), accuracy, rating,
    counts: { w: stats.w.counts, b: stats.b.counts } };
}
