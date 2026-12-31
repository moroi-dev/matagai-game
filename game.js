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
      // マテ貝が穴から顔を出している（リアル寄り。穴の手前のふちで根もとを隠す）
      s += sandBase('#e9c88a') + holeBack() +
        '<g transform="rotate(-12 50 76)">' +
        '<path d="M43 14 Q41 6 46 4 Q50 7 54 4 Q59 6 57 14 Z" fill="url(#fleshGrad)" stroke="#c98f86" stroke-width="1.4" stroke-linejoin="round"/>' +
        '<rect x="41" y="11" width="18" height="72" rx="4" fill="url(#shellGrad)" stroke="#7a5424" stroke-width="1.8"/>' +
        '<path d="M42 18 H58 M42 23 H58 M42 28 H58 M42 33 H58 M42 38 H58 M42 43 H58 M42 48 H58 M42 53 H58 M42 58 H58 M42 63 H58 M42 68 H58 M42 73 H58" stroke="#6e4a1c" stroke-opacity=".28" stroke-width="1"/>' +
        '<path d="M44 12 V82" stroke="#5e3d14" stroke-opacity=".55" stroke-width="1.5"/>' +
        '<path d="M47.5 16 V70" stroke="#fff6d2" stroke-opacity=".7" stroke-width="2.4" stroke-linecap="round"/>' +
        '<ellipse cx="50" cy="11.5" rx="9" ry="2.4" fill="#5e3d14" fill-opacity=".75"/>' +
        '</g>' + holeFront();
    } else if (c.hole) {
      // 掘って穴が見えた（暗い穴）
      s += sandBase('#e9c88a') + holeBack() + holeFront();
    } else {
      // 掘ったけれど何もない（浅いくぼみ。穴よりずっと明るく、×じるしつき）
      s += sandBase('#dcb470') +
        '<ellipse cx="50" cy="54" rx="36" ry="30" fill="#c79a55"/>' +
        '<ellipse cx="52" cy="58" rx="31" ry="24" fill="#ecd09a"/>' +
        '<path d="M30 44 Q50 34 72 44" stroke="#a9803f" stroke-width="3" fill="none" stroke-linecap="round" stroke-opacity=".7"/>' +
        '<path d="M41 49 L59 67 M59 49 L41 67" stroke="#b48a47" stroke-width="5" stroke-linecap="round"/>' +
        '<circle cx="28" cy="72" r="2.4" fill="#bd9150"/><circle cx="74" cy="72" r="2.2" fill="#bd9150"/><circle cx="70" cy="34" r="2" fill="#bd9150"/>';
    }
    return s + '</svg>';
  }
  function render(i) {
    cells[i].el.innerHTML = svgFor(cells[i]);
    cells[i].el.setAttribute('aria-label', 'マス ' + (i + 1));
    cells[i].el.classList.toggle('has-shell', cells[i].shell);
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
        say('出た！ タップでつかまえて！');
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
