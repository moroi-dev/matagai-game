(function () {
  'use strict';

  // ---- 調整用の値 ----
  var GAME_SECONDS = 60;   // 制限時間
  var SHOW_MS = 1500;      // マテ貝が顔を出す時間
  var PENALTY_SEC = 2;     // 穴のない所に塩をまいたときの減り時間
  var SIZE = 4;            // 4x4 マス
  var HOLES = 3;           // 穴の数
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
  function svgFor(c) {
    var s = '<svg viewBox="0 0 100 100" aria-hidden="true">';
    if (!c.dug && !c.shell) {
      // 掘っていない砂
      s += sandBase('#f6dca6') +
        '<circle cx="26" cy="30" r="3" fill="#e8c585"/><circle cx="68" cy="24" r="2.5" fill="#e8c585"/>' +
        '<circle cx="50" cy="62" r="3" fill="#e8c585"/><circle cx="76" cy="72" r="2.5" fill="#e8c585"/>' +
        '<circle cx="24" cy="76" r="2.5" fill="#e8c585"/>';
    } else if (c.shell) {
      // マテ貝が顔を出している
      s += sandBase('#e9c88a') +
        '<ellipse cx="50" cy="66" rx="30" ry="18" fill="#7a5230"/>' +
        '<ellipse cx="50" cy="63" rx="26" ry="14" fill="#5b3b20"/>' +
        '<rect x="36" y="8" width="28" height="62" rx="14" fill="#f2d9a6" stroke="#b07a3e" stroke-width="3"/>' +
        '<path d="M36 22 h28 M36 34 h28 M36 46 h28" stroke="#c4904f" stroke-width="3" stroke-linecap="round"/>' +
        '<path d="M44 12 v52" stroke="#fff" stroke-opacity=".55" stroke-width="4" stroke-linecap="round"/>' +
        '<ellipse cx="50" cy="70" rx="30" ry="9" fill="#e9c88a" fill-opacity="0"/>';
    } else if (c.hole) {
      // 掘って穴が見えた
      s += sandBase('#e9c88a') +
        '<ellipse cx="50" cy="55" rx="28" ry="20" fill="#7a5230"/>' +
        '<ellipse cx="50" cy="58" rx="22" ry="14" fill="#4a2f18"/>' +
        '<circle cx="42" cy="54" r="3" fill="#6b4627"/>';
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
      cells.push({ hole: false, dug: false, shell: false, timer: null, el: b });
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
  function onCell(i) {
    if (!running) return;
    var c = cells[i];
    if (tool === 'shovel') {
      if (c.dug || c.shell) return;
      c.dug = true;
      sfx.dig();
      render(i);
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
    } else if (tool === 'hand') {
      if (!c.shell) return;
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
    cells.forEach(function (c) { clearTimeout(c.timer); });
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
