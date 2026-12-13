// Games against the bots. Everything runs in the browser (Stockfish 19 in a Web Worker),
// so the bots answer instantly and keep working even when the game server is offline.
// Includes Gotham Chess: custom 1–2500 Elo, iconic lines, eye-lightning blunder takeback,
// repeat-blunder piece laser vaporization, and winning-position stalemate laser massacre!
import { Chess } from "./vendor/chess.js?v=a986ff8aa6";
import { GameView, START_FEN, CLS } from "./gameview.js?v=a986ff8aa6";
import { getEngine, MATE } from "./engine.js?v=a986ff8aa6";
import { sacrificeInfo } from "./reviewer.js?v=a986ff8aa6";
import { t, fa } from "./i18n.js?v=a986ff8aa6";
import "./i18n3.js?v=a986ff8aa6";
import { store, toast, confirmBox, sleep, esc, winPct } from "./util.js?v=a986ff8aa6";
import { play } from "./sound.js?v=a986ff8aa6";
import * as api from "./api.js?v=a986ff8aa6";

// How each bot chooses its moves (club 1–11, all 19 Stockfishes: 21–28 & 31–41, Gotham 30).
const PLAY = {
  1: { rand: 0.45, depth: 1, skill: 0, multipv: 4 },
  2: { rand: 0.2, depth: 2, skill: 0, multipv: 3 },
  3: { rand: 0.08, depth: 3, skill: 3, multipv: 2 },
  4: { rand: 0.03, depth: 5, skill: 6, multipv: 2 },
  5: { elo: 1400, movetime: 350 }, 6: { elo: 1600, movetime: 400 }, 7: { elo: 1800, movetime: 450 },
  8: { elo: 2000, movetime: 500 }, 9: { elo: 2200, movetime: 600 }, 10: { elo: 2400, movetime: 700 },
  11: { elo: 2650, movetime: 900 },
  // Stockfish 1 .. Stockfish 19
  21: { rand: 0.55, skill: 0, depth: 1, multipv: 4, movetime: 30 },
  22: { rand: 0.30, skill: 0, depth: 1, multipv: 3, movetime: 40 },
  23: { rand: 0.14, skill: 1, depth: 1, multipv: 3, movetime: 50 },
  24: { rand: 0.06, skill: 2, depth: 2, multipv: 2, movetime: 60 },
  25: { skill: 3, depth: 2, movetime: 75 },
  26: { skill: 5, depth: 3, movetime: 90 },
  27: { skill: 6, depth: 4, elo: 1400, movetime: 110 },
  28: { skill: 8, depth: 5, elo: 1550, movetime: 140 },
  31: { skill: 9, depth: 6, elo: 1700, movetime: 170 },
  32: { skill: 11, depth: 7, elo: 1850, movetime: 210 },
  33: { skill: 12, depth: 8, elo: 2000, movetime: 260 },
  34: { skill: 14, depth: 10, elo: 2200, movetime: 320 },
  35: { skill: 15, depth: 11, elo: 2400, movetime: 400 },
  36: { skill: 16, depth: 13, elo: 2600, movetime: 500 },
  37: { skill: 17, depth: 15, elo: 2800, movetime: 620 },
  38: { skill: 18, depth: 17, elo: 3000, movetime: 780 },
  39: { skill: 19, depth: 19, movetime: 1000 },
  40: { skill: 20, depth: 22, movetime: 1350 },
  41: { skill: 20, movetime: 2000 },
  // Gotham Chess
  30: { elo: 1660, movetime: 420 },
};

function cfgForCustomElo(rawElo) {
  const elo = Math.max(1, Math.min(2500, Math.round(+rawElo || 1660)));
  if (elo <= 60) {
    return { potato: 1 - elo / 72, rand: 0.9, depth: 1, skill: 0, multipv: 6 };
  }
  if (elo < 1320) {
    const k = (elo - 60) / 1260;
    return {
      rand: Math.max(0.02, 0.76 * (1 - k) ** 1.85),
      depth: elo < 420 ? 1 : elo < 780 ? 2 : elo < 1080 ? 3 : 4,
      skill: Math.round(k * 7),
      multipv: elo < 550 ? 4 : elo < 1000 ? 3 : 2,
    };
  }
  return { elo, movetime: Math.round(280 + ((elo - 1320) / 1180) * 620) };
}

let BOTS = null;
export async function loadBots() {
  if (!BOTS) BOTS = await (await fetch("data/bots.json?v=a986ff8aa6")).json();
  return BOTS;
}
export function botName(b) { return (b.title ? b.title + " " : "") + (fa() ? b.name_fa : b.name); }

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

function fallbackMove(chess) {  // if WebAssembly is unavailable: grab material, otherwise random
  const moves = chess.moves({ verbose: true });
  moves.sort((a, b) => (VAL[b.captured] || 0) - (VAL[a.captured] || 0) + (Math.random() - 0.5));
  return moves[0];
}

function potatoMove(chess, moves) {
  // True 1-Elo behavior: avoid checkmates and big captures, prefer aimless or hanging moves
  const nonMate = moves.filter((m) => {
    const c = new Chess(chess.fen());
    c.move(m);
    return !c.isCheckmate();
  });
  const pool = nonMate.length ? nonMate : moves;
  const quiet = pool.filter((m) => !m.captured && !m.promotion);
  const pick = quiet.length && Math.random() < 0.85 ? quiet : pool;
  return pick[Math.floor(Math.random() * pick.length)];
}

// Gotham Chess Tactical Sacrifice Hunter: scans top engine lines at full Skill 20 to spot genuine
// sound piece/exchange sacrifices (`!!`) that achieve a better or winning position!
async function findGothamBrilliantMove(chess, moves, elo) {
  if (elo < 200) return null;
  try {
    const res = await getEngine("analysis").search({ fen: chess.fen(), depth: 12, movetime: 240, multipv: 6, skill: 20 });
    if (!res.lines || !res.lines.length) return null;
    const top = res.lines[0];
    const topCp = top.cp;
    const beforePct = winPct(topCp);
    const matedSoon = MATE - 1000;
    for (const line of res.lines) {
      const candUci = line.pv && line.pv[0];
      if (!candUci) continue;
      const afterPct = winPct(line.cp);
      const loss = Math.max(0, beforePct - afterPct);
      const findsMate = (topCp < matedSoon && line.cp >= matedSoon) || (line.mate !== null && line.mate > 0 && line.mate <= 7);
      const isSound = line === top || (loss <= 4.0 && line.cp >= topCp - 60) || findsMate;
      const betterPos = afterPct >= 52 && line.cp >= 15;
      const notTrivial = beforePct < 93 || findsMate;
      if (!isSound || !betterPos || !notTrivial) continue;
      const sac = sacrificeInfo(chess, candUci);
      if (sac) {
        const mv = moves.find((m) => m.lan === candUci);
        if (mv) {
          mv._brilliant = sac;
          return mv;
        }
      }
    }
  } catch { /* fallback to standard move */ }
  return null;
}

export async function botMove(chess, level, customElo = null) {
  const cfg = customElo != null ? cfgForCustomElo(customElo) : (PLAY[level] || PLAY[3]);
  const moves = chess.moves({ verbose: true });
  if (moves.length <= 1) return moves[0] || null;
  if (level === 30) {
    const brilliantMv = await findGothamBrilliantMove(chess, moves, customElo ?? 1660);
    if (brilliantMv) return brilliantMv;
  }
  if (cfg.potato && Math.random() < cfg.potato) {
    return potatoMove(chess, moves);
  }
  if (cfg.rand && Math.random() < cfg.rand) {
    const caps = moves.filter((m) => m.captured);
    const pool = caps.length && Math.random() < 0.45 ? caps : moves;
    return pool[Math.floor(Math.random() * pool.length)];
  }
  try {
    const res = await getEngine("play").search({ fen: chess.fen(), depth: cfg.depth, movetime: cfg.movetime,
      multipv: cfg.multipv || 1, skill: cfg.skill ?? 20, elo: cfg.elo });
    let uci = res.best;
    if ((cfg.multipv || 1) > 1 && res.lines.length > 1) {
      if (cfg.potato) {
        const worst = res.lines[res.lines.length - 1];
        uci = (worst && worst.pv[0]) || uci;
      } else {
        const w = [0.55, 0.25, 0.12, 0.08];
        let r = Math.random(), k = 0;
        for (; k < res.lines.length - 1; k++) { if (r < w[k]) break; r -= w[k]; }
        uci = res.lines[k].pv[0] || uci;
      }
    }
    return moves.find((m) => m.lan === uci) || moves.find((m) => m.lan === res.best) || fallbackMove(chess);
  } catch {
    return fallbackMove(chess);
  }
}

function result(chess) {
  if (chess.isCheckmate()) return { winner: chess.turn() === "w" ? "b" : "w", reason: "checkmate" };
  if (chess.isStalemate()) return { winner: null, reason: "stalemate" };
  if (chess.isInsufficientMaterial()) return { winner: null, reason: "insufficient" };
  if (chess.isThreefoldRepetition()) return { winner: null, reason: "threefold" };
  if (chess.isDrawByFiftyMoves()) return { winner: null, reason: "fifty" };
  return null;
}

function uciMove(chess, uci) {
  return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
}

// Safely remove a non-King piece at `sq` from `chess` if the resulting position remains legal in chess.js.
// Returns { ok: true, chess } or { ok: false, fatal: true } if removing it leaves the king fatally exposed / was king.
function removePieceSafe(chess, sq) {
  const pc = chess.get(sq);
  if (!pc) return { ok: true, chess };
  if (pc.type === "k") return { ok: false, fatal: true };
  try {
    const copy = new Chess(chess.fen());
    copy.remove(sq);
    const reloaded = new Chess(copy.fen());
    return { ok: true, chess: reloaded };
  } catch {
    return { ok: false, fatal: true };
  }
}

// Pure-JS FEN helper to strip all pieces of `color` visually after Gotham's stalemate laser sweep
function stripColorFromFen(fen, color) {
  const parts = fen.split(" ");
  const rows = parts[0].split("/").map((row) => {
    let out = "", empty = 0;
    for (const ch of row) {
      if (ch >= "1" && ch <= "8") { empty += +ch; continue; }
      const c = ch === ch.toUpperCase() ? "w" : "b";
      if (c === color) { empty++; }
      else { if (empty) { out += empty; empty = 0; } out += ch; }
    }
    if (empty) out += empty;
    return out;
  });
  parts[0] = rows.join("/");
  return parts.join(" ");
}

// Quick tactical check: did `moveObj` place a piece onto `to` where opponent immediately wins >= 2 points of material?
function detectTacticalHang(fenBefore, moveObj, fenAfter) {
  try {
    const moverVal = VAL[moveObj.piece] || 0;
    const gained = (VAL[moveObj.captured] || 0) + (moveObj.promotion ? (VAL[moveObj.promotion] || 9) - 1 : 0);
    const after = new Chess(fenAfter);
    if (after.isCheckmate() || after.isDraw()) return 0;
    const oppMoves = after.moves({ verbose: true });
    // 1) Check if opponent now has mate in 1!
    for (const om of oppMoves) {
      const c2 = new Chess(fenAfter);
      c2.move(om);
      if (c2.isCheckmate()) return 99;
    }
    // 2) Check immediate profitable capture on `moveObj.to`
    const capsOnTo = oppMoves.filter((m) => m.to === moveObj.to);
    if (!capsOnTo.length) return 0;
    let worstNetLoss = 0;
    for (const om of capsOnTo) {
      const attackerVal = VAL[om.piece] || 0;
      const c2 = new Chess(fenAfter);
      c2.move(om);
      const recaptures = c2.moves({ verbose: true }).filter((r) => r.to === moveObj.to);
      // If undefended, player loses `moverVal - gained`; if defended, player trades `moverVal` for `attackerVal + gained`
      const netLost = recaptures.length === 0 ? (moverVal - gained) : (moverVal - attackerVal - gained);
      if (netLost > worstNetLoss) worstNetLoss = netLost;
    }
    return worstNetLoss;
  } catch {
    return 0;
  }
}

export class LocalGame {
  // settings: { level, color: "w"|"b"|"r", tc: null | [minutes, increment], customElo } or a saved game
  constructor(root, settings, nav) {
    this.root = root;
    this.nav = nav;
    const saved = settings.saved ? settings.saved : null;
    this.s = saved || {
      id: settings.id || Date.now(),
      level: settings.level,
      customElo: settings.customElo || null,
      color: settings.color === "r" ? (Math.random() < 0.5 ? "w" : "b") : settings.color,
      tc: settings.tc || null, moves: [], hints: 3, assisted: false, over: null, reported: false,
      clocks: settings.tc ? { w: settings.tc[0] * 60, b: settings.tc[0] * 60 } : null, turnAt: null,
      fen: settings.fen || null,  // a custom start position (Position Editor)
      warnedBlunders: [],
      lasered: {},
    };
    if (!this.s.warnedBlunders) this.s.warnedBlunders = [];
    if (!this.s.lasered) this.s.lasered = {};
    if (saved && !saved.over) this.s.turnAt = Date.now();  // the clock doesn't run while the page was closed
    this.alive = true;
    this.busyFx = false;
    this.lastEvalCp = null;
    this.start();
  }

  botElo() {
    if (this.bot?.gotham) {
      const e = this.s.customElo || store.get("gothamElo", 1660) || this.bot.elo;
      this.s.customElo = Math.max(1, Math.min(2500, Math.round(+e || 1660)));
      return this.s.customElo;
    }
    return this.bot?.elo || 1200;
  }

  replayState() {
    const start = this.s.fen || START_FEN;
    let c;
    try { c = new Chess(start); } catch { this.s.fen = null; c = new Chess(); }
    const fens = [c.fen()], sans = [], ucis = [];
    for (let i = 0; i < this.s.moves.length; i++) {
      const u = this.s.moves[i];
      const m = uciMove(c, u);
      let san = m.san;
      const lSq = this.s.lasered?.[i];
      if (lSq) {
        const r = removePieceSafe(c, lSq);
        if (r.ok) { c = r.chess; san += " ⚡"; }
      }
      fens.push(c.fen());
      sans.push(san);
      ucis.push(u);
    }
    return { chess: c, fens, sans, ucis };
  }

  async start() {
    const bots = await loadBots();
    this.bot = bots.find((b) => b.level === this.s.level) || bots[0];
    const elo = this.botElo();
    const { chess, fens, sans, ucis } = this.replayState();
    this.chess = chess;
    const me = this.s.color, botColor = me === "w" ? "b" : "w";
    const myName = store.get("me")?.name || t("you");
    this.view = new GameView(this.root, {
      mode: "local", orient: me, me, startFen: fens[0],
      onMove: (f, to, p, meta) => this.userMove(f, to, p, meta),
      onBack: () => this.nav("#/bots"),
      onFlag: (c) => this.flag(c),
    });
    const bot = this.bot;
    const players = {};
    const mf = store.get("me")?.flair || {};
    players[me] = { name: myName, elo: store.get("me")?.elo || "", bot: false, title: mf.title, title_color: mf.title_color,
      tag: mf.tag, show: mf.showcase || [], flag: mf.flag };
    players[botColor] = {
      name: botName(bot), elo, bot: true, color: bot.color, initials: bot.initials,
      title: bot.title, avatar: bot.avatar || "", gotham: !!bot.gotham,
    };
    this.view.setPlayers(players);
    this.view.setTitle(`<span class="gt-ic">${bot.gotham ? "👀" : "🤖"}</span>${esc(botName(bot))} <span class="muted">(${elo}) · ${esc(this.tcLabel())}</span>`);
    this.view.setHistory(fens, sans, ucis, { sound: false, animate: false });
    if (this.s.over?.reason === "gotham_laser" && this.s.over?.kind === "stalemate") {
      this.view.board.setPosition(stripColorFromFen(this.chess.fen(), me), false);
    }
    this.save();
    if (this.s.over) { this.updateUi(); this.finish(true); return; }
    if (!this.s.moves.length) {
      play("start");
      this.say("start", 1);
      this.view.status(t("first_move_bot", { color: t(me === "w" ? "white" : "black") }));
    }
    this.updateUi();
    if (this.chess.turn() !== me) this.think();
  }

  tcLabel() { return this.s.tc ? `${this.s.tc[0]}+${this.s.tc[1]}` : t("no_timer"); }

  save() { if (!this.s.over || !this.s.reported) store.set("botgame", this.s); }

  say(event, chance = 0.5, ms = 4800) {
    const lines = this.bot?.lines?.[event];
    if (!lines || !lines.length || Math.random() > chance) return;
    const [en, fav] = lines[Math.floor(Math.random() * lines.length)];
    this.view.say(this.s.color === "w" ? "b" : "w", fa() ? fav : en, ms);
  }

  myTurn() { return !this.s.over && !this.busyFx && this.chess.turn() === this.s.color; }

  updateUi() {
    const me = this.s.color;
    if (this.myTurn()) {
      const dests = new Map();
      for (const m of this.chess.moves({ verbose: true })) {
        if (!dests.has(m.from)) dests.set(m.from, []);
        dests.get(m.from).push(m.to);
      }
      this.view.setMovable({ color: me, dests });
    } else if (this.busyFx || this.s.over) {
      this.view.setMovable(null, null);
    } else {
      this.view.setMovable(null, { color: me, dests: this.premoveDests() });
    }
    this.updateClock();
    const acts = [];
    if (!this.s.over) {
      acts.push({ id: "hint", label: t("hint"), icon: "💡", badge: String(this.s.hints), disabled: !this.myTurn() || this.s.hints <= 0, onClick: () => this.hint() });
      acts.push({ id: "undo", label: t("takeback"), icon: "↶", disabled: this.busyFx || this.s.moves.length < 1, onClick: () => this.takeback() });
      acts.push({ id: "draw", label: t("draw"), icon: "½", disabled: this.busyFx, onClick: () => this.offerDraw() });
      acts.push({ id: "resign", label: t("resign"), icon: "⚑", cls: "warn", disabled: this.busyFx, onClick: () => this.resign() });
    } else {
      acts.push({ id: "review", label: t("game_review"), icon: "★", cls: "primary", onClick: () => this.openReview() });
      acts.push({ id: "again", label: t("rematch"), icon: "↻", onClick: () => this.rematch() });
      acts.push({ id: "new", label: t("new_game"), icon: "+", onClick: () => this.nav("#/bots") });
    }
    this.view.setActions(acts);
  }

  premoveDests() {
    try {
      const parts = this.chess.fen().split(" ");
      parts[1] = this.s.color;
      parts[3] = "-";
      const c = new Chess(parts.join(" "), { skipValidation: true });
      const dests = new Map();
      for (const m of c.moves({ verbose: true })) {
        if (!dests.has(m.from)) dests.set(m.from, []);
        dests.get(m.from).push(m.to);
      }
      return dests;
    } catch { return new Map(); }
  }

  updateClock() {
    if (!this.s.clocks) { this.view.setClock(null); return; }
    const running = !this.s.over && !this.busyFx && this.s.moves.length > 0 ? this.chess.turn() : null;
    const c = { ...this.s.clocks };
    if (running && this.s.turnAt) c[running] = Math.max(0, c[running] - (Date.now() - this.s.turnAt) / 1000);
    this.view.setClock({ w: c.w, b: c.b, running });
  }

  spendClock() {  // charge the side that is moving now (White's very first move is free: clocks start after it)
    if (!this.s.clocks || !this.s.moves.length || !this.s.turnAt) return;
    const mover = this.chess.turn();
    this.s.clocks[mover] = Math.max(0, this.s.clocks[mover] - (Date.now() - this.s.turnAt) / 1000) + this.s.tc[1];
  }

  // Check if the player (`me`) had a winning / guaranteed-checkmate position when stalemating Gotham Chess
  isGothamWinningStalemate() {
    if (!this.bot?.gotham) return false;
    const me = this.s.color, botColor = me === "w" ? "b" : "w";
    // Player must be the one who just stalemated Gotham (so it is Gotham's turn with 0 legal moves)
    if (this.chess.turn() !== botColor) return false;
    const cnt = { w: { q: 0, r: 0, b: 0, n: 0, p: 0 }, b: { q: 0, r: 0, b: 0, n: 0, p: 0 } };
    for (const row of this.chess.board()) {
      for (const p of row) {
        if (p && p.type !== "k") cnt[p.color][p.type]++;
      }
    }
    const mine = cnt[me], opp = cnt[botColor];
    const myMat = 9 * mine.q + 5 * mine.r + 3 * mine.b + 3 * mine.n + mine.p;
    const botMat = 9 * opp.q + 5 * opp.r + 3 * opp.b + 3 * opp.n + opp.p;
    const hasMating = mine.q >= 1 || mine.r >= 1 || (mine.b + mine.n) >= 2 || mine.p >= 1;
    if (!hasMating) return false;
    return (myMat - botMat >= 3) || (mine.p >= 1 && botMat === 0) || (this.lastEvalCp != null && this.lastEvalCp >= 250);
  }

  async runStalemateLaserMassacre() {
    const me = this.s.color, botColor = me === "w" ? "b" : "w";
    this.busyFx = true;
    this.s.over = { winner: botColor, reason: "gotham_laser", kind: "stalemate", result: botColor === "w" ? "1-0" : "0-1" };
    this.view.setMovable(null, null);
    this.view.setClock(this.s.clocks ? { ...this.s.clocks, running: null } : null);
    this.say("stalemate_laser", 1, 6500);

    // Collect every single piece belonging to the player, saving the player's King for the grand finale
    const orderRank = { p: 1, n: 2, b: 2, r: 3, q: 4, k: 5 };
    const myPieces = [];
    for (const row of this.chess.board()) {
      for (const p of row) {
        if (p && p.color === me) myPieces.push(p);
      }
    }
    myPieces.sort((a, b) => (orderRank[a.type] || 1) - (orderRank[b.type] || 1));
    const targets = myPieces.map((p) => p.square);

    await this.view.fireGothamLaser(targets, {
      perSquareMs: Math.max(48, Math.min(80, Math.round(620 / Math.max(2, targets.length)))),
    });
    if (!this.alive) return;

    this.view.board.setPosition(stripColorFromFen(this.chess.fen(), me), false);
    this.busyFx = false;
    play("end");
    this.save();
    this.updateUi();
    this.finish(false);
    this.report();
  }

  apply(uci, { skipEnd = false } = {}) {
    if (this.s.clocks) this.spendClock();
    const m = uciMove(this.chess, uci);
    this.s.moves.push(uci);
    this.s.turnAt = Date.now();
    this.view.pushMove(this.chess.fen(), m.san, uci, { animate: true });
    if (!skipEnd) {
      const r = result(this.chess);
      if (r) {
        if (r.reason === "stalemate" && this.isGothamWinningStalemate()) {
          this.runStalemateLaserMassacre();
        } else {
          this.end(r.winner, r.reason);
        }
      }
    }
    this.save();
    return m;
  }

  // Evaluate whether the user's move `legal` from `fenBefore` -> `fenAfter` is a blunder (`??`) or a true Brilliant sacrifice (`!!`)
  async evaluateUserMove(fenBefore, legal, fenAfter) {
    const hangLoss = detectTacticalHang(fenBefore, legal, fenAfter);
    const matedSoon = MATE - 1000;
    try {
      const eng = getEngine("analysis");
      const beforeRes = await eng.search({ fen: fenBefore, depth: 10, movetime: 90, multipv: 2 });
      const topBefore = beforeRes.lines[0];
      const sB = topBefore ? topBefore.cp : 0; // side-to-move in fenBefore IS `me`
      this.lastEvalCp = sB;
      const isBest = !!(beforeRes.best && beforeRes.best === legal.lan);

      const afterRes = await eng.search({ fen: fenAfter, depth: 10, movetime: 90, multipv: 1 });
      const topAfter = afterRes.lines[0];
      const sA = topAfter ? -topAfter.cp : 0;
      const beforePct = winPct(sB), afterPct = winPct(sA);
      const winLoss = Math.max(0, beforePct - afterPct);
      const cpLoss = sB - sA;
      const walksIntoMate = sA <= -matedSoon && sB > -matedSoon;
      const findsForcedMate = sB < matedSoon && sA >= matedSoon;

      if (!isBest && (walksIntoMate || (winLoss >= 19 && cpLoss >= 170) || (hangLoss >= 2 && cpLoss >= 190))) {
        return { blunder: true, brilliant: null };
      }

      const nearBest = isBest || (winLoss <= 2.8 && sA >= sB - 45);
      if (nearBest && afterPct >= 50 && (beforePct < 91 || findsForcedMate)) {
        const sac = sacrificeInfo(new Chess(fenBefore), legal.lan);
        if (sac) return { blunder: false, brilliant: sac };
      }
      return { blunder: false, brilliant: null };
    } catch {
      return { blunder: hangLoss >= 2, brilliant: null };
    }
  }

  async userMove(from, to, promo, meta) {
    if (!this.myTurn()) return;
    const legal = this.chess.moves({ verbose: true }).find((m) => m.from === from && m.to === to && (!m.promotion || m.promotion === (promo || "q")));
    if (!legal) { this.view.show(false); return; }
    this.view.board.setAutoShapes([]);
    this.view.board.setHint(null);
    this.view.board.setMarks([]);
    this.view.status("");

    const fenBefore = this.chess.fen();
    const clocksBefore = this.s.clocks ? { ...this.s.clocks } : null;
    const posKey = fenBefore.split(" ").slice(0, 3).join(" ");
    const exactKey = `${posKey}|${legal.from}${legal.to}`;
    const pieceMoveKey = `pm|${legal.piece}|${legal.from}${legal.to}`;

    // Apply immediately so drag/click feels 0ms responsive like Chess.com
    const m = this.apply(legal.lan, { skipEnd: !!this.bot?.gotham });

    if (!this.bot?.gotham) {
      if (m && m.captured && Math.random() < 0.45) this.say("hurt", 1);
      this.updateUi();
      if (!this.s.over) this.think();
      return;
    }

    // Check game-ending states first (Checkmate / Winning-position Stalemate Laser!)
    const rNow = result(this.chess);
    if (rNow) {
      if (rNow.reason === "stalemate" && this.isGothamWinningStalemate()) {
        await this.runStalemateLaserMassacre();
      } else {
        this.end(rNow.winner, rNow.reason);
        this.updateUi();
      }
      return;
    }

    // Gotham Chess Blunder Watcher: check if this move repeats a warned blunder or is a new blunder!
    this.busyFx = true;
    this.updateUi();
    const fenAfter = this.chess.fen();
    const warned = new Set(this.s.warnedBlunders || []);
    const isExactRepeat = warned.has(exactKey);
    const evalRes = isExactRepeat ? { blunder: true, brilliant: null } : await this.evaluateUserMove(fenBefore, legal, fenAfter);
    const isBlunder = evalRes.blunder;
    if (!this.alive || this.s.over) return;

    if (isBlunder) {
      const isRepeat = isExactRepeat || warned.has(pieceMoveKey);
      const bCls = CLS.blunder;
      this.view.board.setMarks([{ sq: legal.to, color: bCls.color, icon: bCls.icon, tint: "rgba(214,58,50,.42)" }]);

      if (!isRepeat) {
        // 1st time blundering: silent tiny yellow eye lightnings + small glowing yellow dot for ~1 second + move piece back!
        this.view.setGothamLightning(true);
        if (legal.piece === "r") this.say("rook", 1, 7500);
        else this.say("blunder_warn", 1, 7500);
        await sleep(680);
        if (!this.alive || this.s.over) return;

        this.view.board.setMarks([]);
        this.chess.undo();
        this.s.moves.pop();
        if (clocksBefore) this.s.clocks = clocksBefore;
        this.s.turnAt = Date.now();
        this.s.warnedBlunders.push(exactKey, pieceMoveKey);
        this.rebuild({ animate: true });

        await sleep(320);
        if (!this.alive) return;
        this.view.setGothamLightning(false);
        this.busyFx = false;
        this.save();
        this.updateUi();
        return;
      }

      // 2nd time repeating the same blunder: LASER THAT PIECE OFF THE BOARD!!
      this.say("blunder_laser", 1, 5800);
      await this.view.fireGothamLaser([legal.to], { holdMs: 145 });
      if (!this.alive || this.s.over) return;
      this.view.board.setMarks([]);

      const moveIdx = this.s.moves.length - 1;
      const rem = removePieceSafe(this.chess, legal.to);
      if (!rem.ok && rem.fatal) {
        // Blundered piece was the King (or royal shield leaving King directly dead): Gotham wins by Laser!
        const botColor = this.s.color === "w" ? "b" : "w";
        this.s.over = { winner: botColor, reason: "gotham_laser", kind: "king", result: botColor === "w" ? "1-0" : "0-1" };
        this.view.board.els.get(legal.to)?.remove();
        this.busyFx = false;
        play("end");
        this.save();
        this.updateUi();
        this.finish(false);
        this.report();
        return;
      }

      this.chess = rem.chess;
      this.s.lasered[moveIdx] = legal.to;
      const h = this.view.hist;
      h.fens[h.fens.length - 1] = this.chess.fen();
      h.sans[h.sans.length - 1] = (h.sans[h.sans.length - 1] || "") + " ⚡";
      this.view.show(false);
      this.busyFx = false;
      this.save();

      const rAfterLaser = result(this.chess);
      if (rAfterLaser) {
        this.end(rAfterLaser.winner, rAfterLaser.reason);
        this.updateUi();
        return;
      }
      this.updateUi();
      this.think();
      return;
    }

    // Not a blunder: show Brilliant (`!!`) badge if player found a true piece sacrifice, + Gotham's reply!
    this.busyFx = false;
    if (evalRes.brilliant) {
      const br = CLS.brilliant;
      this.view.board.setMarks([{ sq: legal.to, color: br.color, icon: br.icon, tint: "rgba(31,183,176,.38)" }]);
      play("good");
      this.say(evalRes.brilliant.piece === "r" ? "brilliant_rook" : "hurt", 1, 8000);
    } else if (m && (m.piece === "r" || m.captured === "r") && Math.random() < 0.7) this.say("rook", 1);
    else if (m && m.captured === "p" && Math.random() < 0.7) this.say("pawn", 1);
    else if (m && m.captured && Math.random() < 0.65) this.say("hurt", 1);
    this.updateUi();
    if (!this.s.over) this.think();
  }

  async think() {
    const ply = this.s.moves.length;
    const botColor = this.s.color === "w" ? "b" : "w";
    this.view.status(`<span class="dots">${esc(botName(this.bot))} ${t("bot_thinking")}</span>`);
    const t0 = Date.now();
    const customElo = this.bot?.gotham ? this.botElo() : null;
    const mv = await botMove(this.chess, this.s.level, customElo);
    const fast = this.s.tc && this.s.tc[0] <= 3;
    const want = fast ? 220 + Math.random() * 280 : 380 + Math.random() * 550;
    const left = want - (Date.now() - t0);
    if (left > 0) await sleep(left);
    if (!this.alive || this.s.over || this.s.moves.length !== ply || this.chess.turn() !== botColor || !mv) return;
    this.view.status("");
    this.view.board.setMarks([]);
    const m = this.apply(mv.lan);
    if (m && mv._brilliant) {
      const br = CLS.brilliant;
      this.view.board.setMarks([{ sq: mv.to, color: br.color, icon: br.icon, tint: "rgba(31,183,176,.38)" }]);
      play("good");
      if (!this.s.over) this.say(mv._brilliant.piece === "r" ? "brilliant_rook" : "brilliant", 1, 8000);
    } else if (m && !this.s.over) {
      if (this.bot?.gotham) {
        if (m.captured === "b") this.say("bishop", 1);
        else if (m.captured === "q") this.say("queen", 1);
        else if (m.piece === "r" && (m.captured || this.chess.inCheck() || Math.random() < 0.55)) this.say("rook", 1);
        else if (m.captured || this.chess.inCheck()) this.say("taunt", 0.8);
        else if (Math.random() < 0.35) this.say("taunt", 1);
      } else if (m.captured || this.chess.inCheck()) {
        this.say("taunt", 0.45);
      }
    }
    this.updateUi();
    this.tryPremove();
  }

  tryPremove() {
    const pre = this.view.board.takePremove();
    if (!pre || !this.myTurn()) return;
    const legal = this.chess.moves({ verbose: true }).find((m) => m.from === pre.from && m.to === pre.to);
    if (legal) this.userMove(pre.from, pre.to, legal.promotion ? "q" : undefined, { drag: false });
  }

  flag(color) {
    if (this.s.over || !this.s.clocks) return;
    const other = color === "w" ? "b" : "w";
    const hasMating = (c) => this.chess.board().flat().some((p) => p && p.color === c && p.type !== "k");
    this.s.clocks[color] = 0;
    this.end(hasMating(other) ? other : null, hasMating(other) ? "timeout" : "timeout_insufficient");
    this.updateUi();
  }

  async hint() {
    if (!this.myTurn() || this.s.hints <= 0) { toast(t("no_hints")); return; }
    this.s.hints--;
    this.s.assisted = true;
    this.save();
    this.updateUi();
    try {
      const res = await getEngine("play").search({ fen: this.chess.fen(), movetime: 900, depth: 16, skill: 20 });
      if (res.best && this.myTurn()) {
        this.view.board.setHint(res.best.slice(0, 2));
        this.view.board.setAutoShapes([{ from: res.best.slice(0, 2), to: res.best.slice(2, 4), color: "hint" }]);
      }
    } catch { toast("Engine unavailable"); }
  }

  takeback() {
    if (this.s.over || this.busyFx || !this.s.moves.length) return;
    const n = this.chess.turn() === this.s.color ? 2 : 1;
    for (let i = 0; i < n && this.s.moves.length; i++) {
      const idx = this.s.moves.length - 1;
      this.s.moves.pop();
      if (this.s.lasered) delete this.s.lasered[idx];
    }
    this.s.assisted = true;
    this.s.turnAt = Date.now();
    this.rebuild({ animate: true });
    this.save();
    this.updateUi();
    if (!this.myTurn() && !this.s.over) this.think();
  }

  rebuild({ animate = true } = {}) {
    const { chess, fens, sans, ucis } = this.replayState();
    this.chess = chess;
    this.view.setHistory(fens, sans, ucis, { sound: false, animate });
  }

  async offerDraw() {
    if (this.s.over || this.busyFx) return;
    let botView = 0;
    try {
      const res = await getEngine("play").search({ fen: this.chess.fen(), depth: 10, skill: 20 });
      const cp = res.lines[0] ? res.lines[0].cp : 0;
      botView = this.chess.turn() === this.s.color ? -cp : cp;
    } catch { /* keep 0 */ }
    if (botView < -150 || (this.s.moves.length > 80 && Math.abs(botView) < 40)) {
      toast(fa() ? "ربات تساوی را قبول کرد" : "The bot accepts the draw");
      this.end(null, "agreement");
      this.updateUi();
    } else {
      toast(fa() ? "ربات تساوی را قبول نکرد" : "The bot declines the draw");
      this.say("taunt", 1);
    }
  }

  async resign() {
    if (this.s.over || this.busyFx) return;
    if (await confirmBox(t("resign_q"), t("yes_resign"), t("keep_playing"))) {
      this.end(this.s.color === "w" ? "b" : "w", "resignation");
      this.updateUi();
    }
  }

  end(winner, reason) {
    if (this.s.over) return;
    this.s.over = { winner, reason, result: winner === "w" ? "1-0" : winner === "b" ? "0-1" : "½-½" };
    play("end");
    const me = this.s.color;
    this.say(winner === null ? "lose" : winner === me ? "lose" : "win", 1);
    if (winner === me && !this.s.assisted && !this.s.fen) {
      const beaten = new Set(store.get("beaten", []));
      beaten.add(this.s.level);
      store.set("beaten", [...beaten]);
    }
    this.save();
    this.finish(false);
    this.report();
  }

  finish(quiet) {
    const o = this.s.over, me = this.s.color;
    const isGothamLaser = o.reason === "gotham_laser";
    const title = isGothamLaser
      ? t("gotham_won")
      : o.winner === null ? t("draw_title") : o.winner === me ? t("you_won") : t("you_lost");
    const icon = isGothamLaser ? "👀⚡" : o.winner === null ? "½" : o.winner === me ? "🏆" : "🏳";
    const sub = t("by", { reason: t("r_" + o.reason) });
    const extraLines = [];
    if (isGothamLaser) {
      extraLines.push(`<b>${esc(t(o.kind === "king" ? "gotham_king_sub" : "gotham_stale_sub"))}</b>`);
    }
    extraLines.push(`${esc(botName(this.bot))} · ${this.botElo()}`);
    this.view.setClock(this.s.clocks ? { ...this.s.clocks, running: null } : null);
    const show = () => this.view.showOver({
      title, icon, sub,
      lines: extraLines,
      buttons: [
        { label: t("game_review"), cls: "primary big", onClick: () => this.openReview() },
        { label: t("rematch"), onClick: () => this.rematch() },
        { label: t("new_game"), cls: "ghost", onClick: () => this.nav("#/bots") },
      ],
    });
    if (quiet) show(); else setTimeout(show, isGothamLaser ? 260 : 600);
  }

  async report() {
    const u = api.auth();
    if (!u || this.s.reported) return;
    try {
      const r = await api.post("bot_result", {
        t: u, level: this.s.level, color: this.s.color, moves: this.s.moves,
        result: this.s.over.result, reason: this.s.over.reason,
        tc: this.s.tc ? `${this.s.tc[0]}+${this.s.tc[1]}` : "none",
        assisted: this.s.assisted, fen: this.s.fen || "",
        custom_elo: this.bot?.gotham ? this.botElo() : undefined,
        lasered: this.s.lasered && Object.keys(this.s.lasered).length ? this.s.lasered : undefined,
      });
      if (r && r.ok) {
        this.s.reported = true;
        // If pieces were lasered mid-game, use local browser review (which supports fens/lasered)
        this.s.review = (this.s.lasered && Object.keys(this.s.lasered).length) ? null : (r.review || null);
        store.set("botgame", this.s);
        toast(t("saved_result"));
      }
    } catch { /* offline: the game still has a local review */ }
  }

  openReview() {
    const hasLasered = this.s.lasered && Object.keys(this.s.lasered).length > 0;
    const { fens, sans } = this.replayState();
    store.set("lastLocal", {
      moves: this.s.moves, color: this.s.color, level: this.s.level, over: this.s.over, tc: this.s.tc,
      fen: this.s.fen || null, customElo: this.bot?.gotham ? this.botElo() : null,
      lasered: hasLasered ? this.s.lasered : null,
      fens: hasLasered ? fens : null,
      sans: hasLasered ? sans : null,
    });
    if (this.s.review && !hasLasered) this.nav(`#/review/${this.s.review}`);
    else this.nav("#/lreview");
  }

  rematch() {
    store.del("botgame");
    const eloParam = this.bot?.gotham ? `&elo=${this.botElo()}` : "";
    this.nav(`#/bot?level=${this.s.level}&color=${this.s.color}&tc=${this.s.tc ? this.s.tc.join("+") : "none"}${eloParam}&new=${Date.now()}` +
      (this.s.fen ? `&fen=${encodeURIComponent(this.s.fen)}` : ""));
  }

  destroy() {
    this.alive = false;
    if (this.view) {
      this.view.setGothamLightning(false);
      this.view.destroy();
    }
  }
}
export const V = "a986ff8aa6";  // the site version this file belongs to (main.js reloads the page after an update)
