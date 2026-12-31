(function () {
  'use strict';

  // ---- 調整用の値 ----
  var GAME_SECONDS = 60;   // 制限時間
  var SHOW_MS = 1500;      // マテ貝が顔を出す時間
  var PENALTY_SEC = 2;     // 穴のない所に塩をまいたときの減り時間
  var SIZE = 4;            // 4x4 マス
  var HOLES = 3;           // 穴の数
  var REFILL_MS = 8000;    // 掘った「何もない」くぼみが砂に戻るまでの時間
  var DIG_COOLDOWN_MS = 500; // 掘ったあと、次に掘れるまでの待ち時間
  var BEST_KEY = 'matagai-best';

  var N = SIZE * SIZE;
  var $ = function (id) { return document.getElementById(id); };

  // ---- 状態 ----
  var cells = [];   // { hole, dug, shell, timer, el }
  var tool = 'shovel';
  var score = 0;
  var endAt = 0;
  var running = false;
  var tick = null;
  var msgTimer = null;
  var nextDigAt = 0;

  // ---- 版番号 ----
  $('version').textContent = 'v' + (window.APP_VERSION || '?');

  // ---- 最高スコア ----
  function getBest() {
    try { return parseInt(localStorage.getItem(BEST_KEY), 10) || 0; } catch (e) { return 0; }
  }
  function setBest(v) {
    try { localStorage.setItem(BEST_KEY, String(v)); } catch (e) { /* 保存できなくても続行 */ }
  }
  $('best-start').textContent = getBest();

  // ---- 効果音（ブラウザの機能のみ） ----
  var actx = null;
  function initAudio() {
    if (actx) { if (actx.state === 'suspended') actx.resume(); return; }
    var AC = window.AudioContext || window.webkitAudioContext;
    if (AC) { try { actx = new AC(); } catch (e) { actx = null; } }
  }
  function beep(freq, dur, type, vol, slideTo) {
    if (!actx) return;
    var t = actx.currentTime;
    var o = actx.createOscillator();
    var g = actx.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol || 0.15, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(actx.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  var sfx = {
    dig: function () { beep(180, 0.12, 'triangle', 0.2, 90); },
    salt: function () { beep(1800, 0.1, 'square', 0.04, 2600); },
    catchIt: function () { beep(660, 0.1, 'sine', 0.18); setTimeout(function () { beep(990, 0.16, 'sine', 0.18); }, 90); },
    penalty: function () { beep(220, 0.3, 'sawtooth', 0.1, 110); }
  };

  // ---- 絵（SVG） ----
  function sandBase(fill) {
    return '<rect x="2" y="2" width="96" height="96" rx="22" fill="' + fill + '"/>';
  }
  // 穴の奥（暗い楕円）と、手前のふち（貝の根もとを隠す）
  function holeBack() {
    return '<ellipse cx="50" cy="72" rx="31" ry="14" fill="#7a5230"/><ellipse cx="50" cy="72" rx="26" ry="10.5" fill="#3f2814"/>';
  }
  function holeFront() {
    return '<path d="M19 72 A31 14 0 0 0 81 72 Q50 66 19 72 Z" fill="#dcb676" stroke="#c79a55" stroke-width="2" stroke-linejoin="round"/>';
  }
  function svgFor(c) {
    var s = '<svg viewBox="0 0 100 100" aria-hidden="true">';
    if (!c.dug && !c.shell) {
      // 掘っていない砂
      s += sandBase('#f6dca6') +
        '<circle cx="26" cy="30" r="3" fill="#e8c585"/><circle cx="68" cy="24" r="2.5" fill="#e8c585"/>' +
        '<circle cx="50" cy="62" r="3" fill="#e8c585"/><circle cx="76" cy="72" r="2.5" fill="#e8c585"/>' +
        '<circle cx="24" cy="76" r="2.5" fill="#e8c585"/>';
    } else if (c.shell) {
      // マテ貝が穴から顔を出している（穴の手前のふちで、根もとを隠す）
      s += sandBase('#e9c88a') + holeBack() +
        '<g transform="rotate(-7 50 72)">' +
        '<path d="M40 78 V22 Q40 13 47 13 H53 Q60 13 60 22 V78 Z" fill="url(#shellGrad)" stroke="#9a6a32" stroke-width="3" stroke-linejoin="round"/>' +
        '<path d="M50 14 H53 Q59 14 59 22 V78 H50 Z" fill="#b9853f" fill-opacity=".28"/>' +
        '<path d="M50 16 V78" stroke="#a8743a" stroke-width="2.2" stroke-linecap="round"/>' +
        '<path d="M41 30 Q50 33 59 30 M41 42 Q50 45 59 42 M41 54 Q50 57 59 54 M41 66 Q50 69 59 66" stroke="#c9994f" stroke-opacity=".7" stroke-width="1.8" fill="none" stroke-linecap="round"/>' +
        '<path d="M44 24 V64" stroke="#fff" stroke-opacity=".65" stroke-width="3" stroke-linecap="round"/>' +
        '<ellipse cx="50" cy="14" rx="10.5" ry="4.8" fill="#8a5a2a"/>' +
        '<ellipse cx="50" cy="12.5" rx="7.5" ry="3.8" fill="#ffc4bb"/>' +
        '<ellipse cx="50" cy="11.3" rx="3.6" ry="1.9" fill="#ffe8e2"/>' +
        '</g>' + holeFront();
    } else if (c.hole) {
      // 掘って穴が見えた
      s += sandBase('#e9c88a') + holeBack() + holeFront();
    } else {
      // 掘ったけれど何もない
      s += sandBase('#e0bb7a') +
        '<ellipse cx="50" cy="55" rx="30" ry="22" fill="#d2a862"/>' +
        '<ellipse cx="50" cy="52" rx="24" ry="16" fill="#e8c88c"/>' +
        '<path d="M38 52 q12 8 24 0" stroke="#c19a55" stroke-width="3" fill="none" stroke-linecap="round"/>';
    }
    return s + '</svg>';
  }
  function render(i) {
    cells[i].el.innerHTML = svgFor(cells[i]);
    cells[i].el.setAttribute('aria-label', 'マス ' + (i + 1));
  }

  // ---- 盤面 ----
  function buildBoard() {
    var board = $('board');
    board.innerHTML = '';
    cells = [];
    for (var i = 0; i < N; i++) {
      var b = document.createElement('button');
      b.className = 'cell';
      b.type = 'button';
      b.dataset.i = i;
      board.appendChild(b);
      cells.push({ hole: false, dug: false, shell: false, timer: null, refill: null, el: b });
    }
    board.onclick = function (e) {
      var b = e.target.closest ? e.target.closest('.cell') : null;
      if (b) onCell(parseInt(b.dataset.i, 10));
    };
  }
  function placeHole() {
    var cand = [];
    for (var i = 0; i < N; i++) if (!cells[i].hole) cand.push(i);
    var pick = cand[Math.floor(Math.random() * cand.length)];
    var c = cells[pick];
    clearTimeout(c.refill);
    c.hole = true; c.dug = false; c.shell = false;
    render(pick);
  }

  // ---- 操作 ----
  function flash(i, cls) {
    var el = cells[i].el;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    setTimeout(function () { el.classList.remove(cls); }, 500);
  }
  function say(text) {
    $('message').textContent = text;
    clearTimeout(msgTimer);
    msgTimer = setTimeout(function () { $('message').textContent = ''; }, 900);
  }
  function hideShell(i) {
    var c = cells[i];
    clearTimeout(c.timer);
    c.timer = null;
    c.shell = false;
    render(i);
  }
  function startRefill(i) {
    var c = cells[i];
    clearTimeout(c.refill);
    c.refill = setTimeout(function () {
      if (running && c.dug && !c.hole && !c.shell) { c.dug = false; render(i); }
    }, REFILL_MS);
  }
  function catchShell(i) {
    var c = cells[i];
    sfx.catchIt();
    clearTimeout(c.timer);
    c.timer = null;
    c.shell = false; c.hole = false; c.dug = false;
    render(i);
    score++;
    $('score').textContent = score;
    say('つかまえた！');
    placeHole();
  }
  function onCell(i) {
    if (!running) return;
    var c = cells[i];
    // 顔を出しているマテ貝は、どの道具でもタップでつかまえる
    if (c.shell) { catchShell(i); return; }
    if (tool === 'shovel') {
      var now = Date.now();
      if (c.dug || now < nextDigAt) return;
      nextDigAt = now + DIG_COOLDOWN_MS;
      coolShovel();
      c.dug = true;
      sfx.dig();
      render(i);
      if (!c.hole) startRefill(i);
    } else if (tool === 'salt') {
      flash(i, 'salted');
      if (c.hole) {
        sfx.salt();
        c.dug = true;
        c.shell = true;
        render(i);
        clearTimeout(c.timer);
        c.timer = setTimeout(function () { hideShell(i); }, SHOW_MS);
      } else {
        sfx.penalty();
        endAt -= PENALTY_SEC * 1000;
        flash(i, 'shake');
        say('穴がない！ -' + PENALTY_SEC + '秒');
        updateHud();
      }
    }
  }
  function coolShovel() {
    var b = document.querySelector('[data-tool=shovel]');
    b.classList.add('cooling');
    setTimeout(function () { b.classList.remove('cooling'); }, DIG_COOLDOWN_MS);
  }

  // ---- 進行 ----
  function remaining() { return Math.max(0, (endAt - Date.now()) / 1000); }
  function updateHud() { $('time').textContent = Math.ceil(remaining()); }
  function show(id) {
    ['screen-start', 'screen-game', 'screen-result'].forEach(function (s) {
      $(s).classList.toggle('active', s === id);
    });
  }
  function selectTool(t) {
    tool = t;
    var btns = document.querySelectorAll('.tool');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('selected', btns[i].dataset.tool === t);
  }
  function start() {
    initAudio();
    buildBoard();
    for (var i = 0; i < HOLES; i++) placeHole();
    for (var j = 0; j < N; j++) render(j);
    score = 0;
    $('score').textContent = 0;
    $('message').textContent = '';
    selectTool('shovel');
    nextDigAt = 0;
    endAt = Date.now() + GAME_SECONDS * 1000;
    running = true;
    updateHud();
    show('screen-game');
    clearInterval(tick);
    tick = setInterval(function () {
      updateHud();
      if (remaining() <= 0) finish();
    }, 100);
  }
  function finish() {
    running = false;
    clearInterval(tick);
    cells.forEach(function (c) { clearTimeout(c.timer); clearTimeout(c.refill); });
    var best = getBest();
    var isNew = score > best;
    if (isNew) { best = score; setBest(best); }
    $('final-score').textContent = score;
    $('best-result').textContent = best;
    $('best-start').textContent = best;
    $('newbest').hidden = !isNew;
    show('screen-result');
  }

  $('btn-start').addEventListener('click', start);
  $('btn-retry').addEventListener('click', start);
  document.querySelectorAll('.tool').forEach(function (b) {
    b.addEventListener('click', function () { selectTool(b.dataset.tool); });
  });
})();
