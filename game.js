// Distraction Blaster – Game logic (clean refactor)
// 3 options, randomised positions, no TOP display, fixed laser path

// ====== Config ======
const ROUNDS_TOTAL = 12;
const INITIAL_LIVES = 5;
const REACTION_BONUS_MS = 1000; // under this gets speed bonus
const STREAK_FOR_SHIELD = 3; // grant shield on this streak
const MIX = { rd: 0.6, ri: 0.4 }; // on‑mission vs distraction / off‑target only

// ====== Elements ======
const el = (id) => document.getElementById(id);
const livesEl = el("lives");
const roundIdxEl = el("roundIdx");
const roundTotalEl = el("roundTotal");
const bestRtEl = el("bestRt");
const streakEl = el("streak");
const scoreEl = el("score");
const missionPanel = el("missionPanel");
const missionInput = el("missionInput");
const startBtn = el("startBtn");
const arena = el("arena");
const fx = el("fx");
const leftCard = el("leftCard");
const rightCard = el("rightCard");
const bear = el("bear");
const laser = el("laser");
const toast = el("toast");
const endPanel = el("endPanel");
const accEl = el("acc");
const fastEl = el("fast");
const bestStreakEl = el("bestStreak");
const focusMeter = el("focusMeter");
const restartBtn = el("restartBtn");
const startTaskBtn = el("startTaskBtn");
const muteBtn = el("muteBtn");

// ====== State ======
const state = {
  round: 0,
  lives: INITIAL_LIVES,
  shield: 0,
  streak: 0,
  bestStreak: 0,
  score: 0,
  hits: 0,
  fastest: Infinity,
  mission: "",
  relevant: [],
  irrelevant: [],
  distractions: [],
  topPick: null,
  shotStart: 0,
  muted: false,
};

// ====== Utils ======
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const rand = (a, b) => Math.floor(Math.random() * (b - a + 1)) + a;
const choice = (arr) => arr[rand(0, arr.length - 1)];
const shuffle = (arr) =>
  arr
    .map((v) => [Math.random(), v])
    .sort((a, b) => a[0] - b[0])
    .map((x) => x[1]);

function makeDeck(arr) {
  let deck = [];
  function refill() {
    deck = shuffle(arr.slice());
  }
  refill();
  return {
    draw() {
      if (deck.length === 0) refill();
      return deck.pop();
    },
    drawN(n) {
      const out = [];
      const used = new Set();
      while (out.length < n) {
        const it = this.draw();
        const key = it.label; // avoid dupes in the same round
        if (!used.has(key)) {
          used.add(key);
          out.push(it);
        }
      }
      return out;
    },
  };
}

// Canvas for confetti
const fxCtx = () => fx.getContext("2d");
function resizeFx() {
  fx.width = fx.clientWidth;
  fx.height = fx.clientHeight;
}
window.addEventListener("resize", resizeFx);

// ====== Audio (calmer loop + proper stop) ======
const AudioCtx = window.AudioContext || window.webkitAudioContext;
const audioCtx = new AudioCtx();
let music = { osc: null, lfo: null, gain: null, interval: null };

function sfx(seq = [440, 660, 880], dur = 0.06, type = "sine", gain = 0.15) {
  if (state.muted) return;
  let when = audioCtx.currentTime;
  seq.forEach((f) => {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type;
    o.frequency.value = f;
    o.connect(g);
    g.gain.value = gain;
    g.connect(audioCtx.destination);
    g.gain.setValueAtTime(0.0001, when);
    g.gain.exponentialRampToValueAtTime(gain, when + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, when + dur);
    o.start(when);
    o.stop(when + dur);
    when += dur * 0.8;
  });
}
const hit = () => sfx([520, 880, 1240], 0.05, "triangle", 0.12);
const miss = () => sfx([180, 140, 110], 0.1, "sawtooth", 0.12);
const powerup = () => sfx([600, 900, 1200, 1500], 0.045, "sine", 0.1);

function startMusic() {
  if (state.muted || music.osc) return;
  const osc = audioCtx.createOscillator();
  osc.type = "sine";
  osc.frequency.value = 196; // calm base (G3)
  const lfo = audioCtx.createOscillator();
  lfo.type = "sine";
  lfo.frequency.value = 0.2; // gentle wobble
  const lfoGain = audioCtx.createGain();
  lfoGain.gain.value = 35;
  lfo.connect(lfoGain);
  lfoGain.connect(osc.frequency);
  const filt = audioCtx.createBiquadFilter();
  filt.type = "lowpass";
  filt.frequency.value = 1400;
  const gain = audioCtx.createGain();
  gain.gain.value = 0.05; // low volume
  osc.connect(filt);
  filt.connect(gain);
  gain.connect(audioCtx.destination);
  osc.start();
  lfo.start();
  music.osc = osc;
  music.lfo = lfo;
  music.gain = gain;
  const scale = [0, 2, 4, 7, 9];
  let step = 0;
  music.interval = setInterval(() => {
    if (!music.osc) return;
    const deg = scale[step % scale.length];
    step++;
    music.osc.frequency.setTargetAtTime(
      196 * Math.pow(2, deg / 12),
      audioCtx.currentTime,
      0.12
    );
  }, 700);
}
function stopMusic() {
  if (music.interval) {
    clearInterval(music.interval);
    music.interval = null;
  }
  if (music.osc) {
    try {
      music.osc.stop();
    } catch (_) {}
    music.osc.disconnect();
    music.osc = null;
  }
  if (music.lfo) {
    try {
      music.lfo.stop();
    } catch (_) {}
    music.lfo.disconnect();
    music.lfo = null;
  }
  if (music.gain) {
    music.gain.disconnect();
    music.gain = null;
  }
}

muteBtn?.addEventListener("click", () => {
  state.muted = !state.muted;
  muteBtn.textContent = state.muted ? "🔇" : "🔊";
  if (state.muted) {
    stopMusic();
  } else {
    startMusic();
  }
  muteBtn.setAttribute("aria-pressed", String(!state.muted));
});

// ====== Generators (AI-ready) ======
const USE_AI = false; // wire backend and set true
function categoryFromMission(m) {
  const s = m.toLowerCase();
  if (/report|paper|proposal|brief|essay/.test(s)) return "report";
  if (/slide|deck|presentation/.test(s)) return "slides";
  if (/code|bug|feature|implement|refactor|deploy/.test(s)) return "code";
  if (/study|revise|exam|chapter|read/.test(s)) return "study";
  if (/email|inbox|reply|follow up/.test(s)) return "email";
  if (/meeting|workshop|kickoff|agenda/.test(s)) return "meeting";
  return "generic";
}

// Per-category templates with explicit TOP weights (1..3)
const TEMPLATES = {
  slides: [
    { text: "Define story arc", T: 2, O: 3, P: 2 },
    { text: "Collect 3 key charts", T: 1, O: 2, P: 3 },
    { text: "Build 5 core slides", T: 2, O: 2, P: 3 },
    { text: "Add speaker notes", T: 1, O: 2, P: 2 },
    { text: "Rehearse once", T: 1, O: 1, P: 1 },
    { text: "Export & share", T: 3, O: 2, P: 1 },
  ],
  code: [
    { text: "Clarify acceptance criteria", T: 2, O: 3, P: 1 },
    { text: "Write happy‑path unit test", T: 1, O: 2, P: 2 },
    { text: "Implement core logic", T: 2, O: 3, P: 3 },
    { text: "Handle edge cases", T: 2, O: 2, P: 3 },
    { text: "Run linter & tests", T: 1, O: 2, P: 1 },
    { text: "Write PR description", T: 1, O: 2, P: 1 },
  ],
  study: [
    { text: "Skim chapter", T: 1, O: 2, P: 1 },
    { text: "Write 5 key points", T: 1, O: 2, P: 1 },
    { text: "Practice questions", T: 2, O: 3, P: 3 },
    { text: "Flashcards ×20", T: 2, O: 2, P: 2 },
    { text: "Explain concept aloud", T: 2, O: 2, P: 2 },
    { text: "Schedule next session", T: 1, O: 1, P: 1 },
  ],
  email: [
    { text: "Process inbound emails", T: 2, O: 2, P: 1 },
    { text: "Write concise ask", T: 2, O: 3, P: 1 },
    { text: "Add links/files", T: 1, O: 2, P: 1 },
    { text: "Proof for clarity", T: 1, O: 2, P: 1 },
    { text: "Send to recipient", T: 3, O: 3, P: 1 },
    { text: "Create follow‑up task", T: 2, O: 2, P: 1 },
  ],
  meeting: [
    { text: "Draft agenda bullets", T: 2, O: 2, P: 1 },
    { text: "Invite attendees", T: 2, O: 2, P: 1 },
    { text: "Prep doc/template", T: 2, O: 3, P: 2 },
    { text: "Define decisions needed", T: 3, O: 3, P: 2 },
    { text: "Timebox items", T: 2, O: 2, P: 1 },
    { text: "Send pre‑reads", T: 2, O: 2, P: 1 },
  ],
  generic: [
    { text: "Outline plan", T: 2, O: 2, P: 1 },
    { text: "List top 3 actions", T: 2, O: 3, P: 1 },
    { text: "Do first small step", T: 2, O: 2, P: 1 },
    { text: "Remove blockers", T: 3, O: 3, P: 2 },
    { text: "Review progress", T: 1, O: 2, P: 1 },
    { text: "Share update", T: 2, O: 2, P: 1 },
  ],
};

function makeTaskFromTemplate(tpl, mission) {
  const label = `${tpl.text}`;
  const T = clamp(tpl.T, 1, 3),
    O = clamp(tpl.O, 1, 3),
    P = clamp(tpl.P, 1, 3);
  return { kind: "task", label, top: { T, O, P, total: T + O + (4 - P) } };
}

const MISSION_ALIASES = [
  "today's priority",
  "current goal",
  "this deliverable",
  "key objective",
  "the main task",
  "target outcome",
];

function missionAlias(mission) {
  let sum = 0;
  for (let i = 0; i < mission.length; i++)
    sum = (sum + mission.charCodeAt(i)) & 1023;
  return MISSION_ALIASES[sum % MISSION_ALIASES.length];
}

function generateRelevant(mission) {
  const cat = categoryFromMission(mission);
  const list = TEMPLATES[cat] || TEMPLATES.generic;
  return list.map((tpl) => makeTaskFromTemplate(tpl, mission));
}

function generateIrrelevant(mission) {
  const thisCat = categoryFromMission(mission);
  const otherCats = Object.keys(TEMPLATES).filter((c) => c !== thisCat);

  // Pick two *different* categories for variety
  const pickCats = otherCats.sort(() => 0.5 - Math.random()).slice(0, 2);

  const items = [];
  pickCats.forEach((c) => {
    (TEMPLATES[c] || []).slice(0, 2).forEach((tpl) => {
      const T = Math.max(1, tpl.T - 1);
      const O = Math.max(1, tpl.O - 1);
      const P = Math.min(3, tpl.P + 1);
      items.push({
        kind: "offtask",
        label: tpl.text, // no "— other work"
        top: { T, O, P, total: T + O + (4 - P) },
      });
    });
  });
  return items;
}

function generateDistractions() {
  const ds = [
    "Check Instagram feed",
    "Watch a YouTube clip",
    "Scroll TikTok",
    "Read news headlines",
    "Browse Reddit",
    "Open Twitter/X",
    "Check Steam store",
    "Refresh email",
  ];
  return ds.map((label) => ({
    kind: "distraction",
    label,
    top: { T: 1, O: 1, P: 3, total: 1 + 1 + (4 - 3) },
  }));
}
async function generateTargets(mission) {
  if (USE_AI) {
    /* call backend */
  }
  state.relevant = generateRelevant(mission);
  state.irrelevant = generateIrrelevant(mission);
  state.distractions = generateDistractions();

  state.decks = {
    relevant: makeDeck(state.relevant),
    off: makeDeck([...state.irrelevant, ...state.distractions]),
  };
}

// ====== UI ======
function honeyLivesUI() {
  livesEl.innerHTML = "";
  for (let i = 0; i < state.lives; i++) {
    const d = document.createElement("div");
    d.className = "life";
    livesEl.appendChild(d);
  }
  if (state.shield > 0) {
    const s = document.createElement("div");
    s.className = "shield";
    livesEl.appendChild(s);
  }
}
function setHUD() {
  roundIdxEl.textContent = state.round;
  roundTotalEl.textContent = ROUNDS_TOTAL;
  bestRtEl.textContent =
    state.fastest === Infinity ? "—" : Math.round(state.fastest);
  streakEl.textContent = state.streak;
  scoreEl.textContent = state.score;
  honeyLivesUI();
}
function renderCard(elm, item) {
  elm.className = "card";
  const h = document.createElement("h3");
  h.textContent = item.label;
  const meta = document.createElement("div");
  meta.className = "meta";
  // No TOP pills shown per request
  elm.innerHTML = "";
  elm.appendChild(h);
  elm.appendChild(meta);
}

// ====== Pairing (4 options, randomised) ======
function ensureOptionCards(n = 4) {
  // we already have leftCard/rightCard; create the extra middles as needed
  const mids = [];
  const neededMids = Math.max(0, n - 2);
  for (let i = 0; i < neededMids; i++) {
    const id = `midCard${i + 1}`;
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement("div");
      el.id = id;
      el.className = "card";
      arena.insertBefore(el, bear); // grid will flow them into place
    }
    mids.push(el);
  }
  return [leftCard, ...mids, rightCard];
}

function pickQuartet() {
  const onMission = state.decks.relevant.draw();
  const offs = state.decks.off.drawN(3);
  const items = [onMission, ...offs];
  const ideal = (x) => (x.kind === "task" ? 1 : 0);
  return { items, ideal };
}

// ====== FX (fixed laser pathing, arena‑relative) ======
function centerInArena(elm) {
  const ar = arena.getBoundingClientRect();
  const r = elm.getBoundingClientRect();
  return {
    x: r.left - ar.left + r.width / 2,
    y: r.top - ar.top + r.height / 2,
  };
}
function startShot(toEl, correct, onDone) {
  const fromC = centerInArena(bear);
  const toC = centerInArena(toEl);
  const dx = toC.x - fromC.x,
    dy = toC.y - fromC.y;
  const dist = Math.hypot(dx, dy);
  const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
  Object.assign(laser.style, {
    left: fromC.x + "px",
    top: fromC.y + "px",
    width: dist + "px",
    transform: `rotate(${ang}deg)`,
    opacity: 1,
    transition: "none",
  });
  // force reflow then fade
  void laser.offsetWidth;
  laser.style.transition = "opacity 150ms linear";
  setTimeout(() => {
    if (!correct) {
      // bounce back visual: quick flip without recomputing origin
      laser.style.transform = `rotate(${ang + 180}deg)`;
    }
    laser.style.opacity = 0;
    setTimeout(onDone, 160);
  }, 140);
}

function toastMsg(text) {
  toast.textContent = text;
  toast.style.opacity = 1;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (toast.style.opacity = 0), 900);
}

function confettiAt(x, y) {
  resizeFx();
  const ctx = fxCtx();
  const parts = Array.from({ length: 42 }, () => ({
    x,
    y,
    r: Math.random() * 2 + 2,
    a: Math.random() * Math.PI * 2,
    v: 2 + Math.random() * 3,
    life: 600 + Math.random() * 400,
  }));
  const start = performance.now();
  function tick(now) {
    const t = now - start;
    ctx.clearRect(0, 0, fx.width, fx.height);
    parts.forEach((p) => {
      p.x += Math.cos(p.a) * p.v;
      p.y += Math.sin(p.a) * p.v + 0.6;
      p.v *= 0.99;
      p.life -= 16;
    });
    ctx.globalCompositeOperation = "lighter";
    parts.forEach((p) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = `hsl(${Math.random() * 360},90%,70%)`;
      ctx.fill();
    });
    if (t < 800) requestAnimationFrame(tick);
    else ctx.clearRect(0, 0, fx.width, fx.height);
  }
  requestAnimationFrame(tick);
}

// ====== Game flow ======
function handlePick(pickedEl, pickedItem, ideal) {
  // disable all
  arena.querySelectorAll(".card").forEach((c) => c.classList.add("disabled"));
  const correctness = ideal(pickedItem);
  const isCorrect = correctness === 1; // by design only one on‑mission card
  const rt = performance.now() - state.shotStart;
  state.fastest = Math.min(state.fastest, rt);

  startShot(pickedEl, isCorrect, () => {
    const rect = pickedEl.getBoundingClientRect(),
      arenaRect = arena.getBoundingClientRect();
    const cx = rect.left - arenaRect.left + rect.width / 2,
      cy = rect.top - arenaRect.top + rect.height / 2;

    let reason = "";
    if (pickedItem.kind === "distraction")
      reason = "That was a distraction (off‑focus).";
    else if (pickedItem.kind === "offtask")
      reason = "Off‑mission. Stick to your intention.";
    else reason = "Nice call — on mission.";

    if (isCorrect) {
      pickedEl.classList.add("explode", "bounce");
      confettiAt(cx, cy);
      hit();
      state.hits++;
      state.streak++;
      state.bestStreak = Math.max(state.bestStreak, state.streak);
      let delta = 10;
      if (rt < REACTION_BONUS_MS) delta += 5;
      state.score += delta;
      if (state.streak % STREAK_FOR_SHIELD === 0) {
        state.shield++;
        powerup();
      }
      state.topPick = pickedItem;
      toastMsg(`✔ ${reason}`);
    } else {
      pickedEl.classList.add("shake");
      miss();
      if (state.shield > 0) {
        state.shield--;
      } else {
        state.lives--;
      }
      state.streak = 0;
      state.score = Math.max(0, state.score - 5);
      toastMsg(`✖ ${reason}`);
    }
    setHUD();
    setTimeout(nextRound, 320);
  });
}

function nextRound() {
  if (state.lives <= 0 || state.round >= ROUNDS_TOTAL) {
    return endGame();
  }
  state.round++;

  const { items, ideal } = pickQuartet();
  const cards = shuffle(ensureOptionCards(4)); // now 4 options

  cards.forEach((c, i) => {
    const item = items[i];
    renderCard(c, item);
    c.onclick = () => handlePick(c, item, ideal);
    c.classList.remove("disabled");
  });

  state.shotStart = performance.now();
  setHUD();
}

missionInput.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    startBtn.click();
  }
});

async function startGame() {
  Object.assign(state, {
    round: 0,
    lives: INITIAL_LIVES,
    shield: 0,
    streak: 0,
    bestStreak: 0,
    score: 0,
    hits: 0,
    fastest: Infinity,
    topPick: null,
  });
  state.mission = missionInput.value.trim() || "Finish the report";
  await generateTargets(state.mission);
  missionPanel.style.display = "none";
  endPanel.style.display = "none";
  arena.style.display = "grid";
  setHUD();
  startMusic();
  nextRound();
}

function endGame() {
  arena.style.display = "none";
  endPanel.style.display = "grid";
  stopMusic();
  const accuracy = state.round
    ? Math.round((state.hits / state.round) * 100)
    : 0;
  accEl.textContent = accuracy + "%";
  fastEl.textContent =
    state.fastest === Infinity ? "—" : Math.round(state.fastest);
  bestStreakEl.textContent = state.bestStreak;
  focusMeter.style.width = clamp(Math.round(accuracy * 0.9), 5, 100) + "%";
  startTaskBtn.textContent = state.topPick
    ? `Start: ${state.topPick.label}`
    : "Start Top Task";
}

startBtn.onclick = () => {
  audioCtx.resume();
  startGame();
};
restartBtn.onclick = () => {
  stopMusic();
  missionPanel.style.display = "grid";
  endPanel.style.display = "none";
};
startTaskBtn.onclick = () =>
  alert(
    state.topPick
      ? `Go time → ${state.topPick.label}`
      : "Pick a top task from your list."
  );

(function init() {
  resizeFx();
  roundTotalEl.textContent = ROUNDS_TOTAL;
  setHUD();
})();
