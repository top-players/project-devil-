(() => {
  "use strict";

  // DEVILISH - a troll platformer. Every level is a lie.
  // HTML5 Canvas + Web Audio API port of devilish/main.gd.

  const State = { TITLE: 0, PLAY: 1, DEAD: 2, WON: 3, END: 4 };

  const TS = 32;
  const COLS = 40;
  const ROWS = 22;
  const W = 1280.0;
  const H = 704.0;
  const LEVEL_COUNT = 8;
  const TIME_LIMIT = 600.0; // 10 minutes
  const PASSCODE = "1000";
  const STORAGE_TIME_KEY = "devilish_session_time";
  const STORAGE_LOCK_KEY = "devilish_session_locked";

  // Gesture controls (Webcam + MediaPipe HandLandmarker)
  const GESTURE_DEADZONE = 0.10;
  const GESTURE_FULL = 0.30;
  const GESTURE_TIMEOUT = 0.65;
  const GESTURE_ALPHA = 0.4;

  // Player tuning
  const PW = 20.0;
  const PH = 28.0;
  const RUN = 235.0;
  const ACC_G = 2800.0;
  const ACC_A = 1800.0;
  const FRIC_G = 3200.0;
  const FRIC_A = 700.0;
  const GRAV = 1700.0;
  const MAX_FALL = 900.0;
  const JUMP_V = -680.0;
  const SPRING_V = -960.0;
  const JUMP_CUT = -250.0;

  const canvas = document.getElementById("game");
  const ctx = canvas.getContext("2d");
  const lockOverlay = document.getElementById("lock-overlay");
  const passcodeInput = document.getElementById("passcode-input");
  const unlockBtn = document.getElementById("unlock-btn");
  const lockError = document.getElementById("lock-error");
  const camPreview = document.getElementById("cam-preview");
  const camCtx = camPreview.getContext("2d");
  const camBtn = document.getElementById("cam-btn");
  const camVideo = document.getElementById("cam-video");

  let state = State.TITLE;
  let levelIdx = 0;
  let level = null;
  let grid = [];
  let startCell = { x: 2, y: 19 };
  let fakes = new Map();
  let ents = [];
  let revealed = new Set();
  let springAnim = new Map();

  let pos = { x: 0, y: 0 };
  let vel = { x: 0, y: 0 };
  let onGround = false;
  let coyote = 0.0;
  let jumpBuf = 0.0;
  let jumping = false;
  let face = 1;
  let squash = { x: 1, y: 1 };
  let animT = 0.0;

  let deaths = 0;
  let totalTime = 0.0;
  let limitTime = Number(localStorage.getItem(STORAGE_TIME_KEY)) || 0.0;
  let isLocked = localStorage.getItem(STORAGE_LOCK_KEY) === "1" || limitTime >= TIME_LIMIT;
  let levelTime = 0.0;
  let shake = 0.0;
  let flash = 0.0;
  let stateT = 0.0;
  let bannerT = 0.0;
  let fadeIn = 0.0;
  let clock = 0.0;
  let taunt = "";
  let camOff = { x: 0, y: 0 };

  let gEnabled = false;
  let gCamActive = false;
  let gCamStarting = false;
  let gHand = false;
  let gX = 0.5;
  let gCenter = 0.5;
  let gPalm = false;
  let gPrevPalm = false;
  let gAge = 999.0;
  let gPalmStreak = 0;
  let gSmoothedX = null;
  let gLastLms = null;
  let gLastVideoTime = -1;
  let gLastFrameAdvanceAt = 0;
  let gLastDetectAt = 0;
  let gLastDetectTs = 0;
  let gDetectErrors = 0;
  let gRecreatingLandmarker = false;
  let gRestartingCam = false;
  let handLandmarker = null;
  let visionFileset = null;
  let visionModule = null;
  let camStream = null;
  const camProcCanvas = document.createElement("canvas");
  camProcCanvas.width = 320;
  camProcCanvas.height = 240;
  const camProcCtx = camProcCanvas.getContext("2d");

  let parts = [];
  let embers = [];

  const taunts = [
    "Ouch.", "Did you not see that?", "Really?", "That was on purpose.",
    "Skill issue.", "Trust no one.", "The floor lied.", "Try again!",
    "So close!", "Devil: 1   You: 0", "Nice try.", "Have you tried not dying?",
    "Whoopsie.", "It was right there!", "Classic.",
  ];

  // --------------------------------------------------------------------------
  // Math / Color helpers
  // --------------------------------------------------------------------------
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const randRange = (lo, hi) => lo + Math.random() * (hi - lo);
  const moveToward = (cur, target, maxDelta) => {
    if (Math.abs(target - cur) <= maxDelta) return target;
    return cur + Math.sign(target - cur) * maxDelta;
  };
  const cellKey = (x, y) => `${x},${y}`;
  const rgba = (r, g, b, a = 1) =>
    `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, ${clamp(a, 0, 1)})`;
  const lerpColor = (c1, c2, t, a = 1) =>
    rgba(lerp(c1[0], c2[0], t), lerp(c1[1], c2[1], t), lerp(c1[2], c2[2], t), a);

  // --------------------------------------------------------------------------
  // Audio (synthesized via Web Audio API)
  // --------------------------------------------------------------------------
  let audioCtx = null;
  let masterGain = null;
  const sfxBuffers = {};

  function makeSfxBuffer(ac, f0, f1, dur, vol, wave, noise) {
    const rate = 22050;
    const n = Math.floor(rate * dur);
    const buf = ac.createBuffer(1, n, rate);
    const ch = buf.getChannelData(0);
    let phase = 0.0;
    for (let i = 0; i < n; i++) {
      const t = i / n;
      const f = lerp(f0, f1, t);
      phase += f / rate;
      let s = 0.0;
      if (wave === 0) {
        s = Math.sign(Math.sin(Math.PI * 2 * phase));
      } else if (wave === 1) {
        s = Math.sin(Math.PI * 2 * phase);
      } else {
        s = 2.0 * (phase - Math.floor(phase + 0.5));
      }
      s = s * (1.0 - noise) + (Math.random() * 2 - 1) * noise;
      const env = (1.0 - t) * Math.min(1.0, t * 40.0);
      ch[i] = clamp(s * env * vol, -1.0, 1.0);
    }
    return buf;
  }

  function ensureAudio() {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = 0.5; // -6 dB
      masterGain.connect(audioCtx.destination);

      sfxBuffers.jump = makeSfxBuffer(audioCtx, 260, 620, 0.14, 0.28, 0, 0.0);
      sfxBuffers.land = makeSfxBuffer(audioCtx, 120, 60, 0.06, 0.3, 1, 0.5);
      sfxBuffers.die = makeSfxBuffer(audioCtx, 520, 40, 0.45, 0.5, 2, 0.35);
      sfxBuffers.win = makeSfxBuffer(audioCtx, 440, 1320, 0.45, 0.35, 1, 0.0);
      sfxBuffers.pop = makeSfxBuffer(audioCtx, 900, 250, 0.1, 0.25, 0, 0.0);
      sfxBuffers.thud = makeSfxBuffer(audioCtx, 140, 40, 0.18, 0.5, 1, 0.5);
      sfxBuffers.boing = makeSfxBuffer(audioCtx, 180, 900, 0.3, 0.35, 1, 0.0);
      sfxBuffers.vanish = makeSfxBuffer(audioCtx, 300, 90, 0.12, 0.25, 1, 0.7);
      sfxBuffers.reveal = makeSfxBuffer(audioCtx, 500, 900, 0.2, 0.3, 1, 0.0);
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume();
    }
  }

  function playSfx(name) {
    if (!audioCtx || !sfxBuffers[name]) return;
    const src = audioCtx.createBufferSource();
    src.buffer = sfxBuffers[name];
    src.connect(masterGain);
    src.start();
  }

  // --------------------------------------------------------------------------
  // Level building helpers
  // --------------------------------------------------------------------------
  function blankGrid() {
    const g = [];
    for (let y = 0; y < ROWS; y++) {
      g.push(new Array(COLS).fill("."));
    }
    return g;
  }

  function rectTile(g, ch, x, y, w = 1, h = 1) {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        if (xx >= 0 && xx < COLS && yy >= 0 && yy < ROWS) {
          g[yy][xx] = ch;
        }
      }
    }
  }

  function makeLevel(i) {
    switch (i) {
      case 0: return lvl1();
      case 1: return lvl2();
      case 2: return lvl3();
      case 3: return lvl4();
      case 4: return lvl5();
      case 5: return lvl6();
      case 6: return lvl7();
      case 7: return lvl8();
      default: return lvl1();
    }
  }

  function lvl1() {
    const g = blankGrid();
    rectTile(g, "#", 0, 20, 40, 2);
    rectTile(g, "h", 11, 19);
    rectTile(g, "h", 20, 19);
    rectTile(g, "^", 27, 19, 2);
    rectTile(g, "h", 33, 19);
    rectTile(g, "E", 37, 19);
    return {
      name: "Easy Peasy",
      sub: "What could go wrong?",
      grid: g,
      start: { x: 3, y: 19 },
      texts: [[150.0, 560.0, "Totally safe. Go ahead >>"]],
    };
  }

  function lvl2() {
    const g = blankGrid();
    rectTile(g, "#", 0, 20, 10, 2);
    rectTile(g, "#", 22, 20, 18, 2);
    rectTile(g, "#", 10, 20, 12, 1);
    for (const x of [12, 15, 16, 18]) g[20][x] = "f";
    rectTile(g, "^", 10, 21, 12);
    rectTile(g, "h", 30, 19);
    rectTile(g, "E", 37, 19);
    return {
      name: "Solid Ground",
      sub: "Bridges are sturdy. Usually.",
      grid: g,
      start: { x: 2, y: 19 },
      texts: [[300.0, 590.0, "Looks sturdy to me."]],
    };
  }

  function lvl3() {
    const g = blankGrid();
    rectTile(g, "#", 0, 20, 40, 2);
    rectTile(g, "#", 7, 14, 25, 1);
    for (const x of [10, 14, 19, 25, 29]) g[15][x] = "d";
    rectTile(g, "^", 22, 19, 2);
    rectTile(g, "E", 37, 19);
    return {
      name: "Look Up",
      sub: "No, higher.",
      grid: g,
      start: { x: 2, y: 19 },
      texts: [[100.0, 560.0, "Don't look up."]],
    };
  }

  function lvl4() {
    const g = blankGrid();
    rectTile(g, "#", 0, 20, 12, 2);
    rectTile(g, "#", 16, 20, 24, 2);
    rectTile(g, "^", 12, 21, 4);
    rectTile(g, "D", 23, 19);
    rectTile(g, "h", 27, 19);
    rectTile(g, "h", 30, 19);
    rectTile(g, "#", 33, 18, 1, 2);
    return {
      name: "Runaway",
      sub: "The exit is shy.",
      grid: g,
      start: { x: 2, y: 19 },
      texts: [[100.0, 560.0, "Just grab the door."]],
    };
  }

  function lvl5() {
    const g = blankGrid();
    rectTile(g, "#", 0, 20, 4, 2);
    rectTile(g, "#", 35, 20, 5, 2);
    rectTile(g, "^", 4, 21, 31);
    rectTile(g, "#", 5, 17, 2);
    rectTile(g, "i", 9, 15, 3);
    rectTile(g, "i", 14, 13, 3);
    rectTile(g, "i", 19, 11, 3);
    rectTile(g, "i", 24, 13, 3);
    rectTile(g, "i", 29, 15, 3);
    rectTile(g, "E", 37, 19);
    return {
      name: "Leap of Faith",
      sub: "Not everything is visible.",
      grid: g,
      start: { x: 2, y: 19 },
      texts: [[100.0, 450.0, "Have a little faith."]],
    };
  }

  function lvl6() {
    const g = blankGrid();
    rectTile(g, "#", 0, 20, 40, 2);
    rectTile(g, "#", 5, 17, 3);
    rectTile(g, "X", 6, 16);
    rectTile(g, "#", 17, 19);
    rectTile(g, "#", 31, 19);
    rectTile(g, "o", 24, 19);
    rectTile(g, "h", 34, 19);
    rectTile(g, "E", 37, 19);
    return {
      name: "Two Doors",
      sub: "Pick one.",
      grid: g,
      start: { x: 2, y: 19 },
      texts: [[260.0, 450.0, "<< The exit is right there!"]],
    };
  }

  function lvl7() {
    const g = blankGrid();
    rectTile(g, "#", 0, 20, 9, 2);
    rectTile(g, "=", 6, 19);
    rectTile(g, "^", 9, 21, 30);
    rectTile(g, "#", 11, 13, 4);
    rectTile(g, "#", 18, 13, 4);
    rectTile(g, "#", 25, 13, 4);
    rectTile(g, "#", 32, 13, 6);
    rectTile(g, "#", 22, 8, 9);
    rectTile(g, "v", 22, 9, 9);
    rectTile(g, "E", 35, 12);
    return {
      name: "Boing",
      sub: "Mind your head.",
      grid: g,
      start: { x: 2, y: 19 },
      texts: [[700.0, 190.0, "Tap, don't hold."]],
    };
  }

  function lvl8() {
    const g = blankGrid();
    rectTile(g, "#", 0, 20, 10, 2);
    rectTile(g, "F", 10, 20, 12);
    rectTile(g, "^", 10, 21, 12);
    rectTile(g, "#", 22, 20, 18, 2);
    rectTile(g, "#", 12, 17, 2);
    rectTile(g, "#", 16, 17, 2);
    rectTile(g, "#", 24, 14, 10);
    for (const x of [26, 29, 32]) g[15][x] = "d";
    rectTile(g, "h", 33, 19);
    rectTile(g, "D", 35, 19);
    rectTile(g, "h", 37, 19);
    return {
      name: "The Finale",
      sub: "Everything, all at once.",
      grid: g,
      start: { x: 2, y: 19 },
      texts: [[100.0, 560.0, "Last one. Promise."]],
    };
  }

  // --------------------------------------------------------------------------
  // Level loading
  // --------------------------------------------------------------------------
  function loadLevel(i, keepReveal = false) {
    level = makeLevel(i);
    if (!keepReveal) {
      revealed.clear();
      bannerT = 2.6;
      levelTime = 0.0;
    }
    grid = level.grid;
    for (let y = 0; y < ROWS; y++) {
      grid[y][0] = "#";
      grid[y][COLS - 1] = "#";
    }
    for (let x = 0; x < COLS; x++) {
      grid[0][x] = "#";
    }
    startCell = level.start;
    fakes.clear();
    ents = [];
    springAnim.clear();

    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const c = grid[y][x];
        if (c === "f" || c === "F") {
          fakes.set(cellKey(x, y), { x, y, kind: c, t: -1.0 });
        } else if (c === "h") {
          ents.push({ type: "h", x, y, p: 0.0, state: 0 });
          grid[y][x] = ".";
        } else if (c === "d") {
          ents.push({ type: "d", x: x * TS, y: y * TS, vy: 0.0, state: 0, t: 0.5 });
          grid[y][x] = ".";
        } else if (c === "o") {
          ents.push({ type: "saw", x: x * TS + 16, y: y * TS + 16, dir: 1, rot: 0.0 });
          grid[y][x] = ".";
        } else if (c === "D") {
          ents.push({ type: "door", x: x * TS, y: y * TS, fleeing: false, done: false, dir: 1 });
          grid[y][x] = ".";
        }
      }
    }
    pos = { x: startCell.x * TS + TS / 2.0, y: (startCell.y + 1) * TS };
    vel = { x: 0, y: 0 };
  }

  function beginPlay() {
    state = State.PLAY;
    fadeIn = 1.0;
    jumpBuf = 0.0;
    coyote = 0.0;
    onGround = false;
    jumping = false;
    squash = { x: 1, y: 1 };
    face = 1;
  }

  function nextLevel() {
    levelIdx += 1;
    if (levelIdx >= LEVEL_COUNT) {
      state = State.END;
      stateT = 0.0;
      playSfx("win");
    } else {
      loadLevel(levelIdx);
      beginPlay();
    }
  }

  // --------------------------------------------------------------------------
  // 10-Minute Lock & Passcode Unlock
  // --------------------------------------------------------------------------
  function lockGame() {
    isLocked = true;
    limitTime = TIME_LIMIT;
    keys.clear();
    localStorage.setItem(STORAGE_TIME_KEY, String(limitTime));
    localStorage.setItem(STORAGE_LOCK_KEY, "1");
    lockError.textContent = "";
    passcodeInput.value = "";
    lockOverlay.classList.add("active");
    setTimeout(() => passcodeInput.focus(), 0);
  }

  function tryUnlock() {
    if (passcodeInput.value.trim() === PASSCODE) {
      isLocked = false;
      limitTime = 0.0;
      localStorage.setItem(STORAGE_TIME_KEY, "0");
      localStorage.setItem(STORAGE_LOCK_KEY, "0");
      lockError.textContent = "";
      passcodeInput.value = "";
      lockOverlay.classList.remove("active");
      canvas.focus();
    } else {
      lockError.textContent = "Incorrect passcode.";
      passcodeInput.value = "";
      passcodeInput.focus();
    }
  }

  unlockBtn.addEventListener("click", tryUnlock);
  passcodeInput.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter") {
      tryUnlock();
    }
  });

  // --------------------------------------------------------------------------
  // Hand Cam (Browser MediaPipe Hands)
  // --------------------------------------------------------------------------
  const FINGER_PAIRS = [[8, 6], [12, 10], [16, 14], [20, 18]];
  const HAND_CONNECTIONS = [
    [0, 1], [1, 2], [2, 3], [3, 4],
    [0, 5], [5, 6], [6, 7], [7, 8],
    [5, 9], [9, 10], [10, 11], [11, 12],
    [9, 13], [13, 14], [14, 15], [15, 16],
    [13, 17], [17, 18], [18, 19], [19, 20],
    [0, 17],
  ];

  function lmDist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function isOpenPalm(lms) {
    const wrist = lms[0];
    for (const [tipIdx, pipIdx] of FINGER_PAIRS) {
      if (lmDist(wrist, lms[tipIdx]) <= lmDist(wrist, lms[pipIdx]) * 1.1) {
        return false;
      }
    }
    return true;
  }

  function drawCamPreview(lms) {
    const pw = camPreview.width;
    const ph = camPreview.height;
    camCtx.save();
    camCtx.translate(pw, 0);
    camCtx.scale(-1, 1);
    camCtx.drawImage(camVideo, 0, 0, pw, ph);
    camCtx.restore();

    const dzL = (0.5 - GESTURE_DEADZONE) * pw;
    const dzR = (0.5 + GESTURE_DEADZONE) * pw;
    camCtx.strokeStyle = "rgba(180, 180, 220, 0.35)";
    camCtx.lineWidth = 1;
    camCtx.strokeRect(dzL, 0, dzR - dzL, ph);
    camCtx.beginPath();
    camCtx.moveTo(pw * 0.5, 0);
    camCtx.lineTo(pw * 0.5, ph);
    camCtx.stroke();

    if (lms) {
      const pts = lms.map((lm) => [(1.0 - lm.x) * pw, lm.y * ph]);
      camCtx.strokeStyle = "rgba(180, 120, 255, 0.85)";
      camCtx.lineWidth = 1.5;
      for (const [a, b] of HAND_CONNECTIONS) {
        camCtx.beginPath();
        camCtx.moveTo(pts[a][0], pts[a][1]);
        camCtx.lineTo(pts[b][0], pts[b][1]);
        camCtx.stroke();
      }
      for (let i = 0; i < pts.length; i++) {
        camCtx.fillStyle = i === 9 ? "#00ffb4" : "#ffdcb4";
        camCtx.beginPath();
        camCtx.arc(pts[i][0], pts[i][1], i === 9 ? 3.5 : 2, 0, Math.PI * 2);
        camCtx.fill();
      }
    }

    let label = "NO HAND";
    let col = "#ff5a5a";
    if (lms) {
      if (gPalm) {
        label = "PALM - JUMP";
        col = "#50ff78";
      } else if (gX < gCenter - GESTURE_DEADZONE) {
        label = "LEFT";
        col = "#ffc850";
      } else if (gX > gCenter + GESTURE_DEADZONE) {
        label = "RIGHT";
        col = "#ffc850";
      } else {
        label = "CENTER";
        col = "#dce0ff";
      }
    }
    camCtx.font = "bold 11px system-ui, sans-serif";
    camCtx.fillStyle = "rgba(0,0,0,0.6)";
    camCtx.fillText(label, 7, 16);
    camCtx.fillStyle = col;
    camCtx.fillText(label, 6, 15);
  }

  function processLandmarks(lms) {
    gLastLms = lms || null;
    gAge = 0.0;
    if (lms) {
      const rawX = 1.0 - lms[9].x;
      gSmoothedX = gSmoothedX === null ? rawX : GESTURE_ALPHA * rawX + (1.0 - GESTURE_ALPHA) * gSmoothedX;
      gX = clamp(gSmoothedX, 0.0, 1.0);
      gHand = true;

      const rawPalm = isOpenPalm(lms);
      if (rawPalm !== gPalm) {
        gPalmStreak += 1;
        if (gPalmStreak >= 2) {
          gPalm = rawPalm;
          gPalmStreak = 0;
        }
      } else {
        gPalmStreak = 0;
      }
    } else {
      gHand = false;
      gSmoothedX = null;
      gPalm = false;
      gPalmStreak = 0;
    }
  }

  async function initLandmarker() {
    if (!visionModule) {
      visionModule = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs");
    }
    if (!visionFileset) {
      visionFileset = await visionModule.FilesetResolver.forVisionTasks(
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
      );
    }
    if (handLandmarker) {
      try {
        handLandmarker.close();
      } catch (_) {}
      handLandmarker = null;
    }
    const modelUrl =
      "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
    const baseOpts = {
      runningMode: "VIDEO",
      numHands: 1,
      minHandDetectionConfidence: 0.55,
      minHandPresenceConfidence: 0.55,
      minTrackingConfidence: 0.55,
    };
    try {
      handLandmarker = await visionModule.HandLandmarker.createFromOptions(visionFileset, {
        ...baseOpts,
        baseOptions: { modelAssetPath: modelUrl, delegate: "GPU" },
      });
    } catch (_) {
      handLandmarker = await visionModule.HandLandmarker.createFromOptions(visionFileset, {
        ...baseOpts,
        baseOptions: { modelAssetPath: modelUrl, delegate: "CPU" },
      });
    }
  }

  async function openCameraStream() {
    if (camStream) {
      for (const t of camStream.getTracks()) t.stop();
      camStream = null;
    }
    camStream = await navigator.mediaDevices.getUserMedia({
      video: { width: 640, height: 480, facingMode: "user" },
      audio: false,
    });
    const track = camStream.getVideoTracks()[0];
    if (track) {
      track.onended = () => {
        if (!gCamActive || gRestartingCam) return;
        restartCameraStream();
      };
    }
    camVideo.srcObject = camStream;
    await camVideo.play();
    gLastVideoTime = -1;
    gLastFrameAdvanceAt = performance.now();
  }

  async function restartCameraStream() {
    if (gRestartingCam || !gCamActive) return;
    gRestartingCam = true;
    try {
      await openCameraStream();
    } catch (_) {
      gCamActive = false;
      gEnabled = false;
      gHand = false;
      gPalm = false;
      gPrevPalm = false;
      camPreview.classList.remove("active");
      camBtn.textContent = "Cam Lost - Click (G)";
    } finally {
      gRestartingCam = false;
    }
  }

  async function recreateLandmarker() {
    if (gRecreatingLandmarker) return;
    gRecreatingLandmarker = true;
    try {
      await initLandmarker();
      gDetectErrors = 0;
    } catch (_) {
      // Retry on next failure cycle
    } finally {
      gRecreatingLandmarker = false;
    }
  }

  function pumpCamFrame() {
    if (!gCamActive) return;
    requestAnimationFrame(pumpCamFrame);

    if (!gEnabled) return;

    const now = performance.now();
    if (camVideo.paused && camStream && camStream.active) {
      camVideo.play().catch(() => {});
    }

    if (camVideo.readyState >= 2) {
      drawCamPreview(gLastLms);

      if (camVideo.currentTime !== gLastVideoTime) {
        gLastVideoTime = camVideo.currentTime;
        gLastFrameAdvanceAt = now;
      } else if (now - gLastFrameAdvanceAt > 3000 && !gRestartingCam) {
        restartCameraStream();
        return;
      }

      if (handLandmarker && !gRecreatingLandmarker && now - gLastDetectAt >= 33) {
        gLastDetectAt = now;
        const detectTs = Math.max(gLastDetectTs + 1, Math.floor(now));
        gLastDetectTs = detectTs;
        try {
          camProcCtx.drawImage(camVideo, 0, 0, camProcCanvas.width, camProcCanvas.height);
          const res = handLandmarker.detectForVideo(camProcCanvas, detectTs);
          gDetectErrors = 0;
          const lms = res && res.landmarks && res.landmarks[0];
          processLandmarks(lms || null);
        } catch (_) {
          gDetectErrors += 1;
          if (gDetectErrors >= 5) {
            recreateLandmarker();
          }
        }
      }
    }
  }

  async function startHandCam() {
    if (gCamActive || gCamStarting) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      camBtn.textContent = "No Camera API";
      return;
    }
    gCamStarting = true;
    camBtn.textContent = "Starting Cam...";
    try {
      await openCameraStream();
      await initLandmarker();

      gCamActive = true;
      gEnabled = true;
      gDetectErrors = 0;
      gLastDetectAt = 0;
      camPreview.classList.add("active");
      camBtn.textContent = "Hand Cam: ON (G)";
      requestAnimationFrame(pumpCamFrame);
    } catch (_) {
      camBtn.textContent = "Cam Denied / Unavailable";
      gEnabled = false;
      gCamActive = false;
    } finally {
      gCamStarting = false;
    }
  }

  function toggleHandCam() {
    if (!gCamActive) {
      startHandCam();
      return;
    }
    gEnabled = !gEnabled;
    if (gEnabled) {
      camPreview.classList.add("active");
      camBtn.textContent = "Hand Cam: ON (G)";
    } else {
      camPreview.classList.remove("active");
      camBtn.textContent = "Hand Cam: OFF (G)";
      gHand = false;
      gPalm = false;
      gPrevPalm = false;
    }
  }

  camBtn.addEventListener("click", () => {
    ensureAudio();
    toggleHandCam();
    camBtn.blur();
  });

  function pollGesture(dt) {
    if (!gEnabled || !gCamActive || isLocked) {
      gHand = false;
      gPalm = false;
      gPrevPalm = false;
      return;
    }
    gAge += dt;
    if (gAge > GESTURE_TIMEOUT || !gHand) {
      gHand = false;
      gPalm = false;
      gPrevPalm = false;
      return;
    }
    if (gPalm && !gPrevPalm) {
      pressJump();
    }
    gPrevPalm = gPalm;
  }

  // --------------------------------------------------------------------------
  // Input
  // --------------------------------------------------------------------------
  const keys = new Set();

  function pressJump() {
    if (state === State.TITLE || state === State.END) {
      deaths = 0;
      totalTime = 0.0;
      levelIdx = 0;
      loadLevel(0);
      beginPlay();
    } else {
      jumpBuf = 0.12;
    }
  }

  window.addEventListener("keydown", (e) => {
    if (isLocked) return;
    if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code)) {
      e.preventDefault();
    }
    ensureAudio();
    if (e.repeat) return;
    keys.add(e.code);

    const isJump = e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW" || e.code === "KeyZ";
    if (isJump) {
      pressJump();
    } else if (e.code === "KeyG") {
      toggleHandCam();
      return;
    } else if (e.code === "KeyC") {
      gCenter = gX;
      return;
    }

    if (state === State.TITLE || state === State.END) {
      if (e.code === "Enter") {
        deaths = 0;
        totalTime = 0.0;
        levelIdx = 0;
        loadLevel(0);
        beginPlay();
      }
    } else if (state === State.PLAY || state === State.DEAD) {
      if (e.code === "KeyR") {
        loadLevel(levelIdx, true);
        beginPlay();
      } else if (e.code === "KeyN") {
        nextLevel();
      } else if (e.code === "Escape") {
        state = State.TITLE;
      }
    }
  });

  window.addEventListener("keyup", (e) => {
    keys.delete(e.code);
  });

  window.addEventListener("blur", () => {
    keys.clear();
  });

  // --------------------------------------------------------------------------
  // Physics & World Update
  // --------------------------------------------------------------------------
  function isSolid(cx, cy) {
    if (cx < 0 || cx >= COLS || cy < 0) return true;
    if (cy >= ROWS) return false;
    const c = grid[cy][cx];
    return c === "#" || c === "f" || c === "F" || c === "i";
  }

  function touchSolid(cx, cy) {
    if (cx < 0 || cx >= COLS || cy < 0 || cy >= ROWS) return;
    if (grid[cy][cx] === "i") {
      const k = cellKey(cx, cy);
      if (!revealed.has(k)) {
        revealed.add(k);
        playSfx("reveal");
        burst({ x: cx * TS + 16, y: cy * TS + 16 }, 10, [[0.8, 0.5, 1.0]], 120.0, 0.0, 0.5, 3.0);
      }
    }
  }

  function resolveX() {
    const l = Math.floor((pos.x - PW / 2.0) / TS);
    const r = Math.floor((pos.x + PW / 2.0 - 0.01) / TS);
    const t = Math.floor((pos.y - PH) / TS);
    const b = Math.floor((pos.y - 0.01) / TS);
    for (let cy = t; cy <= b; cy++) {
      for (let cx = l; cx <= r; cx++) {
        if (isSolid(cx, cy)) {
          touchSolid(cx, cy);
          if (cx * TS + TS / 2.0 > pos.x) {
            pos.x = cx * TS - PW / 2.0;
          } else {
            pos.x = (cx + 1) * TS + PW / 2.0;
          }
          vel.x = 0.0;
          return;
        }
      }
    }
  }

  function resolveY() {
    const l = Math.floor((pos.x - PW / 2.0 + 0.01) / TS);
    const r = Math.floor((pos.x + PW / 2.0 - 0.01) / TS);
    const t = Math.floor((pos.y - PH) / TS);
    const b = Math.floor((pos.y - 0.01) / TS);
    for (let cy = t; cy <= b; cy++) {
      for (let cx = l; cx <= r; cx++) {
        if (isSolid(cx, cy)) {
          touchSolid(cx, cy);
          if (cy * TS + TS / 2.0 > pos.y - PH / 2.0) {
            pos.y = cy * TS;
            onGround = true;
          } else {
            pos.y = (cy + 1) * TS + PH;
          }
          vel.y = 0.0;
          return;
        }
      }
    }
  }

  function updatePlayer(dt) {
    let dir = 0.0;
    if (keys.has("ArrowLeft") || keys.has("KeyA")) dir -= 1.0;
    if (keys.has("ArrowRight") || keys.has("KeyD")) dir += 1.0;
    if (dir === 0.0 && gEnabled && gHand) {
      const off = gX - gCenter;
      const mag = Math.abs(off);
      if (mag > GESTURE_DEADZONE) {
        const norm = clamp((mag - GESTURE_DEADZONE) / (GESTURE_FULL - GESTURE_DEADZONE), 0.0, 1.0);
        dir = Math.sign(off) * norm;
      }
    }
    const held = keys.has("Space") || keys.has("ArrowUp") || keys.has("KeyW") || keys.has("KeyZ")
      || (gEnabled && gHand && gPalm);

    if (dir !== 0.0) face = dir > 0.0 ? 1 : -1;
    let acc = onGround ? ACC_G : ACC_A;
    if (dir === 0.0) acc = onGround ? FRIC_G : FRIC_A;
    vel.x = moveToward(vel.x, dir * RUN, acc * dt);

    jumpBuf -= dt;
    coyote -= dt;
    if (onGround) coyote = 0.1;

    if (jumpBuf > 0.0 && coyote > 0.0) {
      vel.y = JUMP_V;
      jumpBuf = 0.0;
      coyote = 0.0;
      jumping = true;
      onGround = false;
      squash = { x: 0.7, y: 1.3 };
      playSfx("jump");
      burst(pos, 5, [[0.8, 0.7, 0.9, 0.8]], 70.0, 100.0, 0.3, 3.0);
    }
    if (jumping && !held && vel.y < JUMP_CUT) {
      vel.y = JUMP_CUT;
      jumping = false;
    }
    if (vel.y >= 0.0) jumping = false;
    vel.y = Math.min(vel.y + GRAV * dt, MAX_FALL);

    const wasGround = onGround;
    const impact = vel.y;
    pos.x += vel.x * dt;
    resolveX();
    pos.y += vel.y * dt;
    onGround = false;
    resolveY();

    if (onGround && !wasGround && impact > 250.0) {
      squash = { x: 1.3, y: 0.7 };
      playSfx("land");
      burst(pos, 6, [[0.8, 0.7, 0.9, 0.8]], 80.0, 100.0, 0.3, 3.0);
    }

    const sLerp = Math.min(1.0, dt * 14.0);
    squash.x = lerp(squash.x, 1.0, sLerp);
    squash.y = lerp(squash.y, 1.0, sLerp);

    if (onGround) {
      animT += dt * Math.abs(vel.x) / RUN;
    }
    if (pos.y > H + 40.0) {
      die("");
    }
  }

  function updateWorld(dt) {
    const playing = state === State.PLAY;
    const gone = [];

    for (const [k, f] of fakes.entries()) {
      const ccx = f.x * TS + TS / 2.0;
      const ccy = f.y * TS + TS / 2.0;
      if (f.t < 0.0 && playing) {
        if (f.kind === "f") {
          if (onGround && Math.abs(f.y * TS - pos.y) < 1.0 && Math.abs(ccx - pos.x) < TS / 2.0 + PW / 2.0 - 1.0) {
            f.t = 0.05;
          }
        } else {
          if (Math.abs(ccx - pos.x) < 96.0 && Math.abs(ccy - pos.y) < 140.0) {
            f.t = 0.0;
          }
        }
      } else if (f.t >= 0.0) {
        f.t -= dt;
        if (f.t <= 0.0) gone.push(k);
      }
    }

    for (const k of gone) {
      const f = fakes.get(k);
      grid[f.y][f.x] = ".";
      fakes.delete(k);
      burst(
        { x: f.x * TS + 16, y: f.y * TS + 16 },
        8,
        [[0.17, 0.12, 0.27], [0.6, 0.25, 0.75]],
        120.0,
        1200.0,
        0.8,
        8.0
      );
    }
    if (gone.length > 0) playSfx("vanish");

    for (const e of ents) {
      if (e.type === "h") {
        if (e.state === 0) {
          const bx = e.x * TS + 16.0;
          const by = e.y * TS + 32.0;
          if (playing && Math.abs(pos.x - bx) < 60.0 && Math.abs(pos.y - by) < 100.0) {
            e.state = 1;
            playSfx("pop");
            shake = Math.max(shake, 3.0);
          }
        } else if (e.state === 1) {
          e.p = Math.min(1.0, e.p + dt / 0.06);
          if (e.p >= 1.0) e.state = 2;
        }
      } else if (e.type === "d") {
        if (e.state === 0) {
          if (playing && Math.abs(pos.x - (e.x + 16.0)) < 36.0 && pos.y > e.y + 20.0) {
            e.state = 1;
            playSfx("pop");
          }
        } else if (e.state === 1) {
          e.vy = Math.min(e.vy + 5000.0 * dt, 1400.0);
          e.y += e.vy * dt;
          const cxx = Math.floor((e.x + 16.0) / TS);
          const cyy = Math.floor((e.y + 32.0) / TS);
          if (isSolid(cxx, cyy)) {
            e.y = cyy * TS - 32.0;
            e.state = 2;
            shake = Math.max(shake, 5.0);
            playSfx("thud");
            burst({ x: e.x + 16, y: e.y + 32 }, 8, [[0.8, 0.7, 0.9, 0.8]], 110.0, 200.0, 0.4, 3.0);
          } else if (e.y > H + 100.0) {
            e.state = 3;
          }
        } else if (e.state === 2) {
          e.t -= dt;
          if (e.t <= 0.0) e.state = 3;
        }
      } else if (e.type === "saw") {
        e.x += e.dir * 90.0 * dt;
        if (isSolid(Math.floor((e.x + e.dir * 14.0) / TS), Math.floor(e.y / TS))) {
          e.dir = -e.dir;
        }
        e.rot += dt * 14.0 * e.dir;
      } else if (e.type === "door") {
        const cx = e.x + 16;
        const cy = e.y + 16;
        if (!e.done) {
          if (!e.fleeing) {
            if (playing && Math.abs(pos.x - cx) < 130.0 && Math.abs((pos.y - 14.0) - cy) < 70.0) {
              e.fleeing = true;
              e.dir = cx >= pos.x ? 1 : -1;
              playSfx("pop");
            }
          } else {
            e.x += e.dir * 300.0 * dt;
            const edgeX = e.x + (e.dir > 0 ? TS : 0.0) + e.dir;
            const ecx = Math.floor(edgeX / TS);
            if (isSolid(ecx, Math.floor(cy / TS))) {
              e.x = e.dir > 0 ? ecx * TS - TS : (ecx + 1) * TS;
              e.fleeing = false;
              e.done = true;
              shake = Math.max(shake, 3.0);
            }
          }
        }
      }
    }
  }

  function rectsIntersect(a, b) {
    return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  }

  function circleHitsRect(cx, cy, rad, r) {
    const nx = clamp(cx, r.x, r.x + r.w);
    const ny = clamp(cy, r.y, r.y + r.h);
    const dx = nx - cx;
    const dy = ny - cy;
    return Math.hypot(dx, dy) < rad;
  }

  function checkHazards() {
    const pr = { x: pos.x - PW / 2.0 + 3.0, y: pos.y - PH + 3.0, w: PW - 6.0, h: PH - 6.0 };
    const l = clamp(Math.floor(pr.x / TS), 0, COLS - 1);
    const r = clamp(Math.floor((pr.x + pr.w) / TS), 0, COLS - 1);
    const t = clamp(Math.floor(pr.y / TS), 0, ROWS - 1);
    const b = clamp(Math.floor((pr.y + pr.h) / TS), 0, ROWS - 1);

    for (let cy = t; cy <= b; cy++) {
      for (let cx = l; cx <= r; cx++) {
        const c = grid[cy][cx];
        const px = cx * TS;
        const py = cy * TS;
        if (c === "^") {
          if (rectsIntersect(pr, { x: px + 5, y: py + 14, w: 22, h: 18 })) {
            die("");
            return;
          }
        } else if (c === "v") {
          if (rectsIntersect(pr, { x: px + 5, y: py, w: 22, h: 18 })) {
            die("");
            return;
          }
        } else if (c === "X") {
          if (rectsIntersect(pr, { x: px + 4, y: py + 2, w: 24, h: 30 })) {
            die("That door was a lie.");
            return;
          }
        } else if (c === "E") {
          if (rectsIntersect(pr, { x: px + 6, y: py + 2, w: 20, h: 30 })) {
            win({ x: px + 16, y: py + 16 });
            return;
          }
        } else if (c === "=") {
          if (rectsIntersect(pr, { x: px + 2, y: py + 18, w: 28, h: 14 }) && vel.y >= -50.0) {
            vel.y = SPRING_V;
            jumping = false;
            onGround = false;
            coyote = 0.0;
            squash = { x: 0.7, y: 1.35 };
            springAnim.set(cellKey(cx, cy), 0.3);
            playSfx("boing");
          }
        }
      }
    }

    for (const e of ents) {
      if (e.type === "h") {
        if (e.state >= 1 && e.p > 0.3) {
          const hr = { x: e.x * TS + 5.0, y: e.y * TS + 32.0 - 18.0 * e.p, w: 22.0, h: 18.0 * e.p };
          if (rectsIntersect(pr, hr)) {
            die("");
            return;
          }
        }
      } else if (e.type === "d") {
        if (e.state === 0 && rectsIntersect(pr, { x: e.x + 5.0, y: e.y, w: 22.0, h: 18.0 })) {
          die("");
          return;
        }
        if (e.state === 1 && rectsIntersect(pr, { x: e.x + 6.0, y: e.y + 2.0, w: 20.0, h: 28.0 })) {
          die("");
          return;
        }
      } else if (e.type === "saw") {
        if (circleHitsRect(e.x, e.y, 12.0, pr)) {
          die("");
          return;
        }
      } else if (e.type === "door") {
        if (rectsIntersect(pr, { x: e.x + 4.0, y: e.y + 2.0, w: 24.0, h: 30.0 })) {
          win({ x: e.x + 16, y: e.y + 16 });
          return;
        }
      }
    }
  }

  function die(msg) {
    if (state !== State.PLAY) return;
    state = State.DEAD;
    stateT = 0.0;
    deaths += 1;
    shake = 14.0;
    flash = 0.35;
    taunt = msg !== "" ? msg : taunts[Math.floor(Math.random() * taunts.length)];
    burst(
      { x: pos.x, y: pos.y - 14 },
      46,
      [[0.93, 0.18, 0.24], [1.0, 0.86, 0.5], [0.55, 0.07, 0.15]],
      320.0,
      900.0,
      0.9,
      5.0
    );
    playSfx("die");
  }

  function win(at) {
    if (state !== State.PLAY) return;
    state = State.WON;
    stateT = 0.0;
    playSfx("win");
    burst(
      at,
      60,
      [[1, 0.85, 0.3], [1, 0.4, 0.5], [0.6, 0.9, 1.0], [1, 1, 1]],
      380.0,
      700.0,
      1.1,
      5.0
    );
  }

  // --------------------------------------------------------------------------
  // Particles & Embers
  // --------------------------------------------------------------------------
  function burst(p, n, cols, spd, grav, life, size) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = randRange(0.3, 1.0) * spd;
      parts.push({
        x: p.x,
        y: p.y,
        vx: Math.cos(a) * s,
        vy: Math.sin(a) * s,
        l: life * randRange(0.6, 1.0),
        m: life,
        c: cols[Math.floor(Math.random() * cols.length)],
        s: size * randRange(0.6, 1.2),
        g: grav,
      });
    }
  }

  function updateParticles(dt) {
    for (let i = parts.length - 1; i >= 0; i--) {
      const pt = parts[i];
      pt.l -= dt;
      if (pt.l <= 0.0) {
        parts.splice(i, 1);
        continue;
      }
      pt.vy += pt.g * dt;
      pt.vx *= (1.0 - 1.2 * dt);
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
    }
  }

  function updateEmbers(dt) {
    for (const e of embers) {
      e.y -= e.s * dt;
      e.x += Math.sin(clock + e.ph) * 12.0 * dt;
      if (e.y < -10.0) {
        e.y = H + 10.0;
        e.x = randRange(0.0, W);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Drawing
  // --------------------------------------------------------------------------
  function resetTf() {
    ctx.setTransform(1, 0, 0, 1, camOff.x, camOff.y);
  }

  function drawText(s, x, y, size, col, align = "left", width = -1) {
    ctx.font = `bold ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
    ctx.textBaseline = "alphabetic";
    let drawX = x;
    if (align === "center") {
      ctx.textAlign = "center";
      drawX = x + (width > 0 ? width / 2.0 : 0);
    } else if (align === "right") {
      ctx.textAlign = "right";
      drawX = x + (width > 0 ? width : 0);
    } else {
      ctx.textAlign = "left";
    }
    const alpha = col[3] !== undefined ? col[3] : 1.0;
    ctx.fillStyle = rgba(0, 0, 0, alpha * 0.6);
    ctx.fillText(s, drawX + 2, y + 2);
    ctx.fillStyle = rgba(col[0], col[1], col[2], alpha);
    ctx.fillText(s, drawX, y);
  }

  function fmtTime(t) {
    const mins = Math.floor(t / 60.0);
    const secs = Math.floor(t) % 60;
    return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
  }

  function drawBg() {
    const grad = ctx.createLinearGradient(0, -20, 0, H + 20);
    grad.addColorStop(0, rgba(0.09, 0.04, 0.16));
    grad.addColorStop(1, rgba(0.24, 0.05, 0.13));
    ctx.fillStyle = grad;
    ctx.fillRect(-20, -20, W + 40, H + 40);

    ctx.fillStyle = rgba(0.05, 0.02, 0.1, 0.55);
    for (let i = 0; i < 12; i++) {
      const hh = 120.0 + ((i * 53) % 200);
      ctx.fillRect(i * 110.0 - 10.0, H - hh, 70.0, hh);
      ctx.fillRect(i * 110.0 + 10.0, H - hh - 30.0, 30.0, 30.0);
    }

    for (const e of embers) {
      const a = 0.25 + 0.2 * Math.sin(clock * 2.0 + e.ph);
      ctx.fillStyle = rgba(1.0, 0.5, 0.25, a);
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function solidVis(x, y) {
    if (x < 0 || x >= COLS || y < 0) return true;
    if (y >= ROWS) return false;
    const c = grid[y][x];
    if (c === "#" || c === "f" || c === "F") return true;
    if (c === "i") return revealed.has(cellKey(x, y));
    return false;
  }

  function drawBlock(px, py, x, y, ghost) {
    const base = ghost ? [0.32, 0.2, 0.5] : [0.17, 0.12, 0.27];
    ctx.fillStyle = rgba(base[0], base[1], base[2]);
    ctx.fillRect(px, py, TS, TS);

    const dk = rgba(base[0] * 0.65, base[1] * 0.65, base[2] * 0.65);
    ctx.strokeStyle = dk;
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(px, py + 15.5);
    ctx.lineTo(px + TS, py + 15.5);
    const vx = y % 2 === 0 ? 8.0 : 24.0;
    ctx.moveTo(px + vx, py);
    ctx.lineTo(px + vx, py + 15.5);
    ctx.moveTo(px + TS - vx, py + 15.5);
    ctx.lineTo(px + TS - vx, py + TS);
    ctx.stroke();

    if (!solidVis(x, y - 1)) {
      ctx.fillStyle = rgba(0.78, 0.3, 0.88);
      ctx.fillRect(px, py, TS, 4);
      ctx.fillStyle = rgba(0.45, 0.18, 0.6);
      ctx.fillRect(px, py + 4, TS, 2);
    }
    if (!solidVis(x, y + 1)) {
      ctx.fillStyle = rgba(0.08, 0.05, 0.14);
      ctx.fillRect(px, py + TS - 3, TS, 3);
    }
  }

  function drawSpike(px, py, dir, alpha) {
    const col = rgba(0.92, 0.92, 1.0, alpha);
    const edge = rgba(0.9, 0.15, 0.25, alpha);
    for (let k = 0; k < 2; k++) {
      const bx = px + k * 16.0;
      let p0, p1, p2;
      if (dir === 0) {
        p0 = [bx + 1, py + 32];
        p1 = [bx + 15, py + 32];
        p2 = [bx + 8, py + 12];
      } else {
        p0 = [bx + 1, py];
        p1 = [bx + 15, py];
        p2 = [bx + 8, py + 20];
      }
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.moveTo(p0[0], p0[1]);
      ctx.lineTo(p1[0], p1[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = edge;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(p0[0], p0[1]);
      ctx.lineTo(p2[0], p2[1]);
      ctx.lineTo(p1[0], p1[1]);
      ctx.stroke();
    }
  }

  function drawDoor(px, py) {
    const pulse = 0.5 + 0.5 * Math.sin(clock * 3.0);
    ctx.fillStyle = rgba(1.0, 0.8, 0.3, 0.1);
    ctx.beginPath();
    ctx.arc(px + 16, py + 18, 22.0 + pulse * 3.0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = rgba(0.42, 0.25, 0.1);
    ctx.fillRect(px + 3, py, 26, 32);

    ctx.fillStyle = lerpColor([1.0, 0.85, 0.45], [1, 1, 0.8], pulse * 0.4);
    ctx.fillRect(px + 6, py + 3, 20, 29);

    ctx.fillStyle = rgba(0.42, 0.25, 0.1);
    ctx.fillRect(px + 21, py + 17, 3, 3);
  }

  function drawSpring(px, py, key) {
    const k = springAnim.get(key) || 0.0;
    const hh = 12.0 + 10.0 * (k / 0.3);
    const top = py + 30.0 - hh;
    ctx.fillStyle = rgba(0.6, 0.6, 0.7);
    ctx.fillRect(px + 4, py + 29, 24, 3);

    ctx.strokeStyle = rgba(0.85, 0.85, 0.95);
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    for (let i = 0; i < 7; i++) {
      const yy = py + 29.0 - hh * i / 6.0;
      const xx = px + (i % 2 === 0 ? 9.0 : 23.0);
      if (i === 0) ctx.moveTo(xx, yy);
      else ctx.lineTo(xx, yy);
    }
    ctx.stroke();

    ctx.fillStyle = rgba(0.95, 0.3, 0.35);
    ctx.fillRect(px + 3, top - 4, 26, 4);
  }

  function drawSaw(cx, cy, rot) {
    const n = 16;
    ctx.fillStyle = rgba(1.0, 0.2, 0.3, 0.12);
    ctx.beginPath();
    ctx.arc(cx, cy, 20.0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = rgba(0.8, 0.82, 0.9);
    ctx.beginPath();
    for (let i = 0; i < n * 2; i++) {
      const a = rot + i * Math.PI / n;
      const rr = i % 2 === 0 ? 15.0 : 10.0;
      const x = cx + Math.cos(a) * rr;
      const y = cy + Math.sin(a) * rr;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = rgba(0.3, 0.1, 0.2);
    ctx.beginPath();
    ctx.arc(cx, cy, 5.0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = rgba(0.9, 0.2, 0.3);
    ctx.beginPath();
    ctx.arc(cx, cy, 2.0, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawTiles() {
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const c = grid[y][x];
        if (c === ".") continue;
        const px = x * TS;
        const py = y * TS;
        if (c === "#" || c === "f" || c === "F") {
          let jx = 0;
          let jy = 0;
          if (c !== "#") {
            const fk = fakes.get(cellKey(x, y));
            if (fk && fk.t >= 0.0) {
              jx = randRange(-1.5, 1.5);
              jy = randRange(-1.5, 1.5);
            }
          }
          drawBlock(px + jx, py + jy, x, y, false);
        } else if (c === "i") {
          if (revealed.has(cellKey(x, y))) {
            drawBlock(px, py, x, y, true);
          }
        } else if (c === "^") {
          drawSpike(px, py, 0, 1.0);
        } else if (c === "v") {
          drawSpike(px, py, 1, 1.0);
        } else if (c === "E" || c === "X") {
          drawDoor(px, py);
        } else if (c === "=") {
          drawSpring(px, py, cellKey(x, y));
        }
      }
    }
  }

  function drawEnts() {
    for (const e of ents) {
      if (e.type === "d") {
        if (e.state === 0) {
          drawSpike(e.x, e.y, 1, 1.0);
        } else if (e.state === 1) {
          ctx.fillStyle = rgba(1, 1, 1, 0.12);
          ctx.fillRect(e.x + 12, e.y - 40, 8, 40);
          drawSpike(e.x, e.y, 1, 1.0);
        } else if (e.state === 2) {
          drawSpike(e.x, e.y, 1, clamp(e.t / 0.4, 0.0, 1.0));
        }
      } else if (e.type === "saw") {
        drawSaw(e.x, e.y, e.rot);
      } else if (e.type === "door") {
        drawDoor(e.x, e.y);
      }
    }
  }

  function drawDevil(at, sc, fc, phase, moving) {
    ctx.setTransform(sc.x, 0, 0, sc.y, at.x + camOff.x, at.y + camOff.y);
    const red = rgba(0.93, 0.18, 0.24);
    const dark = rgba(0.55, 0.07, 0.15);
    const f = fc;
    let lift = 0.0;
    let lift2 = 0.0;
    if (moving) {
      lift = Math.max(0.0, Math.sin(phase)) * 3.0;
      lift2 = Math.max(0.0, -Math.sin(phase)) * 3.0;
    }

    ctx.strokeStyle = dark;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(-f * 9.0, -8.0);
    ctx.lineTo(-f * 16.0, -14.0);
    ctx.stroke();

    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.arc(-f * 16.5, -14.5, 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillRect(-9, -4 - lift, 7, 4);
    ctx.fillRect(2, -4 - lift2, 7, 4);

    ctx.fillStyle = red;
    ctx.fillRect(-10, -22, 20, 18);
    ctx.fillRect(-8, -26, 16, 22);

    ctx.fillStyle = dark;
    ctx.fillRect(-10, -8, 20, 4);

    // Horns
    ctx.fillStyle = rgba(1.0, 0.86, 0.5);
    ctx.beginPath();
    ctx.moveTo(-8, -24);
    ctx.lineTo(-3, -26);
    ctx.lineTo(-10, -35);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(8, -24);
    ctx.lineTo(3, -26);
    ctx.lineTo(10, -35);
    ctx.closePath();
    ctx.fill();

    // Eyes
    ctx.fillStyle = rgba(1, 1, 1);
    ctx.beginPath();
    ctx.arc(-4.0 + f * 1.5, -17, 3.6, 0, Math.PI * 2);
    ctx.arc(4.0 + f * 1.5, -17, 3.6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = rgba(0, 0, 0);
    ctx.beginPath();
    ctx.arc(-4.0 + f * 2.7, -16.6, 1.8, 0, Math.PI * 2);
    ctx.arc(4.0 + f * 2.7, -16.6, 1.8, 0, Math.PI * 2);
    ctx.fill();

    // Eyebrows
    ctx.strokeStyle = rgba(0.2, 0.0, 0.05);
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-8, -23);
    ctx.lineTo(-1, -20.5);
    ctx.moveTo(8, -23);
    ctx.lineTo(1, -20.5);
    ctx.stroke();

    resetTf();
  }

  function drawHud() {
    ctx.fillStyle = rgba(0, 0, 0, 0.55);
    ctx.fillRect(0, 0, W, 26);

    drawText(`LEVEL ${levelIdx + 1}/${LEVEL_COUNT}  -  ${level.name}`, 14, 19, 16, [1, 0.8, 0.85]);
    const remaining = Math.max(0.0, TIME_LIMIT - limitTime);
    const timeCol = remaining <= 60.0 ? [1, 0.4, 0.4] : [0.9, 0.9, 1.0];
    drawText(fmtTime(Math.ceil(remaining)), 0, 19, 16, timeCol, "center", W);
    drawText(`DEATHS: ${deaths}`, 0, 19, 16, [1, 0.45, 0.5], "right", W - 14.0);

    let gLabel = "HAND: OFF";
    let gCol = [0.6, 0.6, 0.65];
    if (gEnabled) {
      if (gHand) {
        gLabel = "HAND: ON";
        gCol = [0.35, 0.95, 0.45];
      } else {
        gLabel = "HAND: LOST";
        gCol = [1.0, 0.35, 0.4];
      }
    }
    drawText(gLabel, 14, 44, 13, gCol);
    const barX = 112.0;
    const barY = 37.0;
    const barW = 90.0;
    ctx.fillStyle = rgba(0, 0, 0, 0.55);
    ctx.fillRect(barX, barY, barW, 6);
    ctx.strokeStyle = rgba(1, 1, 1, 0.35);
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(barX + barW * 0.5, barY - 1);
    ctx.lineTo(barX + barW * 0.5, barY + 7);
    ctx.stroke();
    if (gEnabled && gHand) {
      const normOff = clamp((gX - gCenter) / GESTURE_FULL, -1.0, 1.0);
      const mx = barX + barW * 0.5 + normOff * (barW * 0.5 - 3.0);
      ctx.fillStyle = rgba(gCol[0], gCol[1], gCol[2]);
      ctx.fillRect(mx - 2.0, barY - 1.0, 4.0, 8.0);
    }
    ctx.fillStyle = (gEnabled && gHand && gPalm)
      ? rgba(0.35, 0.95, 0.45)
      : rgba(0.35, 0.35, 0.4, 0.6);
    ctx.beginPath();
    ctx.arc(barX + barW + 12.0, barY + 3.0, 4.0, 0, Math.PI * 2);
    ctx.fill();

    if (bannerT > 0.0 && state === State.PLAY) {
      const a = Math.min(clamp(bannerT / 0.6, 0.0, 1.0), clamp((2.6 - bannerT) / 0.3, 0.0, 1.0));
      drawText(`LEVEL ${levelIdx + 1}`, 0, 120, 22, [1, 0.6, 0.6, a], "center", W);
      drawText(level.name, 0, 170, 52, [1, 1, 1, a], "center", W);
      drawText(level.sub, 0, 205, 22, [0.9, 0.8, 1, a], "center", W);
    }
    if (levelIdx === 0 && levelTime < 8.0 && state === State.PLAY) {
      drawText("Arrows / WASD: move     SPACE: jump     R: restart     G: hand cam     C: recenter", 0, 500, 18, [1, 1, 1, 0.6], "center", W);
    }
    if (state === State.DEAD) {
      const a2 = clamp(stateT * 6.0, 0.0, 1.0);
      drawText(taunt, 0, H / 2.0 - 40.0, 40, [1, 0.85, 0.85, a2], "center", W);
    }
  }

  function drawGame() {
    // Hidden spikes first, so the ground covers their base
    for (const e of ents) {
      if (e.type === "h" && e.state >= 1) {
        drawSpike(e.x * TS, e.y * TS + (1.0 - e.p) * 22.0, 0, 1.0);
      }
    }
    drawTiles();
    drawEnts();
    for (const tx of level.texts) {
      drawText(tx[2], tx[0], tx[1], 18, [1, 1, 1, 0.5]);
    }
    if (state === State.PLAY) {
      drawDevil(pos, squash, face, animT * 18.0, onGround && Math.abs(vel.x) > 30.0);
    }
    resetTf();
    for (const pt of parts) {
      const baseA = pt.c[3] !== undefined ? pt.c[3] : 1.0;
      const a = baseA * clamp(pt.l / pt.m, 0.0, 1.0);
      ctx.fillStyle = rgba(pt.c[0], pt.c[1], pt.c[2], a);
      ctx.fillRect(pt.x - pt.s / 2.0, pt.y - pt.s / 2.0, pt.s, pt.s);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    drawHud();
  }

  function drawTitle() {
    const wob = Math.sin(clock * 2.0) * 6.0;
    drawText("DEVILISH", 0, 220.0 + wob, 110, [0.95, 0.2, 0.25], "center", W);
    drawText("every level is a lie", 0, 275, 26, [0.9, 0.8, 1.0], "center", W);
    drawDevil(
      { x: W / 2.0, y: 430.0 + Math.abs(Math.sin(clock * 3.0)) * -10.0 },
      { x: 3, y: 3 },
      1,
      clock * 8.0,
      false
    );
    if (clock % 1.2 < 0.8) {
      drawText("Press SPACE to start", 0, 560, 30, [1, 1, 1], "center", W);
    }
    drawText("Arrows / WASD: move     SPACE: jump     R: restart     G: hand cam     C: recenter", 0, 620, 18, [1, 1, 1, 0.6], "center", W);
    drawText("Press G or click Enable Hand Cam: move hand left/right to run, open palm to jump", 0, 650, 15, [0.85, 0.78, 1.0, 0.75], "center", W);
  }

  function drawEnd() {
    drawText("YOU WON!?", 0, 220, 96, [1.0, 0.85, 0.3], "center", W);
    drawText("The devil is mildly impressed.", 0, 275, 26, [0.9, 0.8, 1.0], "center", W);
    drawText(`Deaths: ${deaths}     Time: ${fmtTime(totalTime)}`, 0, 380, 36, [1, 1, 1], "center", W);
    if (clock % 1.2 < 0.8) {
      drawText("Press SPACE to play again", 0, 520, 28, [1, 1, 1], "center", W);
    }
  }

  function render() {
    camOff = { x: 0, y: 0 };
    if (shake > 0.0) {
      camOff = { x: randRange(-1.0, 1.0) * shake, y: randRange(-1.0, 1.0) * shake };
    }
    resetTf();
    drawBg();
    if (state === State.TITLE) {
      drawTitle();
    } else if (state === State.END) {
      drawEnd();
    } else {
      drawGame();
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (flash > 0.0) {
      ctx.fillStyle = rgba(1, 0.9, 0.9, flash);
      ctx.fillRect(0, 0, W, H);
    }
    let fa = 0.0;
    if (state === State.WON) {
      fa = clamp(stateT / 0.8, 0.0, 1.0);
    } else if (fadeIn > 0.0) {
      fa = fadeIn;
    }
    if (fa > 0.0) {
      ctx.fillStyle = rgba(0, 0, 0, fa);
      ctx.fillRect(0, 0, W, H);
    }
  }

  // --------------------------------------------------------------------------
  // Main loop
  // --------------------------------------------------------------------------
  let lastTs = performance.now();

  function tick(ts) {
    const rawDt = (ts - lastTs) / 1000.0;
    lastTs = ts;
    const dt = Math.min(Math.max(rawDt, 0), 1.0 / 30.0);

    pollGesture(dt);
    clock += dt;
    updateEmbers(dt);
    updateParticles(dt);
    shake = Math.max(0.0, shake - dt * 30.0);
    flash = Math.max(0.0, flash - dt * 1.5);
    bannerT = Math.max(0.0, bannerT - dt);
    fadeIn = Math.max(0.0, fadeIn - dt * 2.5);

    for (const [k, v] of springAnim.entries()) {
      const nv = Math.max(0.0, v - dt);
      if (nv === 0.0) springAnim.delete(k);
      else springAnim.set(k, nv);
    }

    if (!isLocked) {
      if (state === State.PLAY || state === State.DEAD || state === State.WON) {
        limitTime += dt;
        localStorage.setItem(STORAGE_TIME_KEY, limitTime.toFixed(2));
        if (limitTime >= TIME_LIMIT) {
          lockGame();
        }
      }
      if (!isLocked) {
        if (state === State.PLAY) {
          levelTime += dt;
          totalTime += dt;
          updatePlayer(dt);
          updateWorld(dt);
          if (state === State.PLAY) {
            checkHazards();
          }
        } else if (state === State.DEAD) {
          stateT += dt;
          updateWorld(dt);
          if (stateT > 0.85) {
            loadLevel(levelIdx, true);
            beginPlay();
          }
        } else if (state === State.WON) {
          stateT += dt;
          if (stateT >= 0.9) {
            nextLevel();
          }
        }
      }
    }

    render();
    requestAnimationFrame(tick);
  }

  // Init
  for (let i = 0; i < 45; i++) {
    embers.push({
      x: randRange(0.0, W),
      y: randRange(0.0, H),
      s: randRange(12.0, 40.0),
      r: randRange(1.0, 2.6),
      ph: Math.random() * Math.PI * 2,
    });
  }
  loadLevel(0);
  state = State.TITLE;
  if (isLocked) {
    lockGame();
  }
  requestAnimationFrame(tick);
})();
