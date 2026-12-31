(function () {
  'use strict';

  // ---- 調整用の値 ----
  var GAME_SECONDS = 60;   // 制限時間
  var SHOW_MS = 1500;      // マテ貝が顔を出す時間
  var PENALTY_SEC = 2;     // 穴のない所に塩をまいたときの減り時間
  var SIZE = 4;            // 4x4 マス
  var HOLES = 4;           // 穴の数（マテ貝の穴＋はずれの穴）
  var MIN_CLAM_HOLES = 2;  // マテ貝の穴は最低これだけ残す
  var DECOY_CHANCE = 0.4;  // 新しい穴が「はずれ」になる確率
  var REFILL_MS = 8000;    // 掘った「何もない」くぼみが砂に戻るまでの時間
  var DIG_COOLDOWN_MS = 500; // 掘ったあと、次に掘れるまでの待ち時間
  var BIG_CHANCE = 0.2;    // マテ貝の穴が大物になる確率
  var BIG_SHOW_MS = 1000;  // 大物が顔を出す時間
  var BIG_POINTS = 3;      // 大物の得点
  var COMBO_STEP = 3;      // 連続何匹ごとにボーナス +1 か（最大 +3）
  // はずれの穴から出る生き物。w: 出やすさ、ms: いる時間、pen: さわると減る秒、pts: さわると増える点
  var CREATURES = {
    crab:   { name: 'カニ',     w: 35, ms: 1500, pen: 2 },
    hermit: { name: 'ヤドカリ', w: 20, ms: 1000, pen: 3 },
    boot:   { name: '長靴',     w: 20, ms: 1500, pen: 1 },
    asari:  { name: 'アサリ',   w: 25, ms: 1500, pts: 2 }
  };
  var URGENT_SEC = 10;     // のこりこの秒数以下で、時間を強調する
  var BEST_KEY = 'matagai-best';

  var N = SIZE * SIZE;
  var $ = function (id) { return document.getElementById(id); };

  // ---- 状態 ----
  // cell: { hole, kind('clam'|'decoy'), big, dug, shell, creature, timer, refill, el }
  var cells = [];
  var tool = 'shovel';
  var score = 0;
  var endAt = 0;
  var running = false;
  var tick = null;
  var msgTimer = null;
  var nextDigAt = 0;
  var combo = 0;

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
    penalty: function () { beep(220, 0.3, 'sawtooth', 0.1, 110); },
    zap: function () { beep(1400, 0.22, 'sawtooth', 0.05, 180); setTimeout(function () { beep(900, 0.15, 'square', 0.04, 150); }, 90); }
  };

  // ---- 絵（SVG） ----
  function sandBase(fill) {
    return '<rect x="2" y="2" width="96" height="96" rx="22" fill="' + fill + '"/>';
  }
  // 穴の奥（暗い楕円）と、手前のふち（根もとを隠す）
  function holeBack() {
    return '<ellipse cx="50" cy="72" rx="31" ry="14" fill="#7a5230"/><ellipse cx="50" cy="72" rx="26" ry="10.5" fill="#3f2814"/>';
  }
  function holeFront() {
    return '<path d="M19 72 A31 14 0 0 0 81 72 Q50 66 19 72 Z" fill="#dcb676" stroke="#c79a55" stroke-width="2" stroke-linejoin="round"/>';
  }
  // 大物は穴も貝も横に太くする
  function bigWrap(c, inner) {
    return c.big ? '<g transform="translate(50 0) scale(1.3 1) translate(-50 0)">' + inner + '</g>' : inner;
  }
  // きらきら（4つの角の星）。大物の演出
  function sparkle(x, y, delay, size) {
    return '<g transform="translate(' + x + ' ' + y + ') scale(' + (size || 1) + ')"><path class="spark" style="animation-delay:' + delay + 's" d="M0 -8 L2.2 -2.2 L8 0 L2.2 2.2 L0 8 L-2.2 2.2 L-8 0 L-2.2 -2.2Z" fill="#fff7c2" stroke="#f4b400" stroke-width="1.2" stroke-linejoin="round"/></g>';
  }
  function bigSparkles() {
    return sparkle(16, 26, 0, 1.1) + sparkle(86, 44, .25, 1.3) + sparkle(22, 62, .5, 0.9) +
      sparkle(80, 12, .7, 0.8) + sparkle(50, 6, .15, 0.9) + sparkle(90, 78, .4, 0.8);
  }
  // 大物のバッジ（×3）
  function bigBadge() {
    return '<g><rect x="62" y="5" width="34" height="22" rx="11" fill="#f4b400" stroke="#a87400" stroke-width="2"/>' +
      '<text x="79" y="21" text-anchor="middle" font-size="15" font-weight="bold" fill="#5a3a00" font-family="sans-serif">×' + BIG_POINTS + '</text></g>';
  }

  // はずれの穴から出る生き物
  function creatureSvg(type) {
    if (type === 'crab') {
      return '<g stroke="#8a2a1c" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M34 62 L24 70 M38 66 L30 76 M66 62 L76 70 M62 66 L70 76" fill="none"/>' +
        '<path d="M36 56 L26 44 M64 56 L74 44" fill="none" stroke-width="3"/>' +
        '<circle cx="24" cy="40" r="8" fill="#ee6a4c"/><circle cx="76" cy="40" r="8" fill="#ee6a4c"/>' +
        '<path d="M24 40 L22 31 M76 40 L78 31" fill="none"/>' +
        '<ellipse cx="50" cy="62" rx="20" ry="13" fill="#ee6a4c"/>' +
        '<path d="M44 50 V45 M56 50 V45" fill="none"/>' +
        '<circle cx="44" cy="43" r="4" fill="#fff"/><circle cx="56" cy="43" r="4" fill="#fff"/>' +
        '<circle cx="44" cy="43.5" r="1.8" fill="#222" stroke="none"/><circle cx="56" cy="43.5" r="1.8" fill="#222" stroke="none"/>' +
        '</g>';
    }
    if (type === 'hermit') {
      return '<g stroke="#7a3c1e" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
        '<circle cx="24" cy="64" r="7" fill="#f08a4c"/>' +
        '<path d="M28 58 L34 52" fill="none" stroke-width="3"/>' +
        '<path d="M32 70 Q30 30 56 32 Q80 34 76 60 Q74 74 58 72 Z" fill="#f3d9b4"/>' +
        '<path d="M56 40 Q70 42 68 55 Q64 64 54 60 Q48 54 55 49" fill="none" stroke="#c28a5a" stroke-width="2.6"/>' +
        '<path d="M34 62 V54 M42 64 V56" fill="none"/>' +
        '<circle cx="34" cy="52" r="3.4" fill="#fff"/><circle cx="42" cy="54" r="3.4" fill="#fff"/>' +
        '<circle cx="34" cy="52.4" r="1.5" fill="#222" stroke="none"/><circle cx="42" cy="54.4" r="1.5" fill="#222" stroke="none"/>' +
        '</g>';
    }
    if (type === 'boot') {
      return '<g stroke="#1f5a40" stroke-width="2" stroke-linejoin="round">' +
        '<path d="M38 24 H60 V56 Q60 60 66 62 Q84 66 84 78 H38 Z" fill="#3fa77a"/>' +
        '<rect x="36" y="20" width="26" height="9" rx="3" fill="#2f7f5c"/>' +
        '<path d="M43 34 V54" stroke="#b9f0d8" stroke-opacity=".7" stroke-width="3" stroke-linecap="round" fill="none"/>' +
        '</g>';
    }
    // アサリ
    return '<g stroke="#7a5a30" stroke-width="1.8" stroke-linejoin="round" fill="#efdcb8">' +
      '<ellipse cx="38" cy="60" rx="17" ry="13"/><ellipse cx="64" cy="54" rx="14" ry="11"/>' +
      '<path d="M26 56 Q38 50 50 56 M25 62 Q38 56 51 62 M54 50 Q64 45 74 50 M53 56 Q64 51 75 56" fill="none" stroke-opacity=".7"/>' +
      '</g>';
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
      // マテ貝が穴から顔を出している（穴の手前のふちで根もとを隠す）
      var grad = c.big ? 'url(#shellGradBig)' : 'url(#shellGrad)';
      s += sandBase('#e9c88a') + (c.big ? '<circle class="glow" cx="50" cy="46" r="46" fill="url(#goldGlow)"/>' : '') + bigWrap(c, holeBack() +
        '<g transform="rotate(-12 50 76)">' +
        '<path d="M43 14 Q41 6 46 4 Q50 7 54 4 Q59 6 57 14 Z" fill="url(#fleshGrad)" stroke="#c98f86" stroke-width="1.4" stroke-linejoin="round"/>' +
        '<rect x="41" y="11" width="18" height="72" rx="4" fill="' + grad + '" stroke="' + (c.big ? '#8a5c0c' : '#7a5424') + '" stroke-width="1.8"/>' +
        '<path d="M42 18 H58 M42 23 H58 M42 28 H58 M42 33 H58 M42 38 H58 M42 43 H58 M42 48 H58 M42 53 H58 M42 58 H58 M42 63 H58 M42 68 H58 M42 73 H58" stroke="#6e4a1c" stroke-opacity=".28" stroke-width="1"/>' +
        '<path d="M44 12 V82" stroke="#5e3d14" stroke-opacity=".55" stroke-width="1.5"/>' +
        '<path d="M47.5 16 V70" stroke="#fff6d2" stroke-opacity=".7" stroke-width="2.4" stroke-linecap="round"/>' +
        '<ellipse cx="50" cy="11.5" rx="9" ry="2.4" fill="#5e3d14" fill-opacity=".75"/>' +
        '</g>' + holeFront()) +
        (c.big ? '<circle class="burst" cx="50" cy="60" r="40" fill="none" stroke="#ffd23c" stroke-width="5"/>' + bigSparkles() + bigBadge() : '');
    } else if (c.creature) {
      // はずれの穴から、生き物が出ている
      s += sandBase('#e9c88a') + holeBack() + creatureSvg(c.creature) + holeFront();
    } else if (c.hole) {
      // 掘って穴が見えた（マテ貝の穴もはずれの穴も同じ見た目。大物だけバッジが付く）
      s += sandBase('#e9c88a') + bigWrap(c,
        '<ellipse cx="50" cy="58" rx="33" ry="22" fill="#c79a55"/>' +
        '<ellipse cx="50" cy="58" rx="28" ry="17.5" fill="#7a5230"/>' +
        '<ellipse cx="50" cy="60" rx="24" ry="14" fill="#3f2814"/>' +
        '<path d="M32 50 Q50 42 68 50" stroke="#fff" stroke-opacity=".18" stroke-width="3" fill="none" stroke-linecap="round"/>') +
        (c.big ? sparkle(18, 30, 0, 1) + sparkle(84, 70, .4, 0.9) + bigBadge() : '');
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
    var c = cells[i];
    c.el.innerHTML = svgFor(c);
    c.el.setAttribute('aria-label', 'マス ' + (i + 1));
    c.el.classList.toggle('has-shell', c.shell);
    c.el.classList.toggle('big-shell', c.shell && c.big);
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
      cells.push({ hole: false, kind: null, big: false, dug: false, shell: false, creature: null, timer: null, refill: null, el: b });
    }
    board.onclick = function (e) {
      var b = e.target.closest ? e.target.closest('.cell') : null;
      if (b) onCell(parseInt(b.dataset.i, 10));
    };
  }
  function placeHole() {
    var cand = [];
    var clams = 0;
    for (var i = 0; i < N; i++) {
      if (!cells[i].hole) cand.push(i);
      else if (cells[i].kind === 'clam') clams++;
    }
    var pick = cand[Math.floor(Math.random() * cand.length)];
    var c = cells[pick];
    clearTimeout(c.refill);
    c.hole = true; c.dug = false; c.shell = false; c.creature = null;
    var decoy = clams >= MIN_CLAM_HOLES && Math.random() < DECOY_CHANCE;
    c.kind = decoy ? 'decoy' : 'clam';
    c.big = !decoy && Math.random() < BIG_CHANCE;
    render(pick);
  }
  // 穴を閉じて、別のマスに新しい穴を作る
  function closeHole(i) {
    var c = cells[i];
    clearTimeout(c.timer);
    c.timer = null;
    c.shell = false; c.creature = null;
    c.hole = false; c.kind = null; c.big = false; c.dug = false;
    render(i);
    placeHole();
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
    msgTimer = setTimeout(function () { $('message').textContent = ''; }, 1000);
  }
  // マスの上に、点数や減る秒数をバッジで浮かべる
  function popBadge(i, text, bad) {
    var board = $('board');
    var el = cells[i].el;
    var p = document.createElement('div');
    p.className = 'pop' + (bad ? ' bad' : '');
    p.textContent = text;
    p.style.left = (el.offsetLeft + el.offsetWidth / 2) + 'px';
    p.style.top = (el.offsetTop + el.offsetHeight * 0.3) + 'px';
    board.appendChild(p);
    setTimeout(function () { if (p.parentNode) p.parentNode.removeChild(p); }, 900);
  }
  function updateCombo() { $('combo').textContent = combo; }
  function updateScore() { $('score').textContent = score; }
  function breakCombo() { combo = 0; updateCombo(); }
  function penalty(i, sec, text) {
    sfx.penalty();
    endAt -= sec * 1000;
    flash(i, 'shake');
    say(text + ' -' + sec + '秒');
    popBadge(i, '-' + sec + '秒', true);
    breakCombo();
    updateHud();
  }
  function startRefill(i) {
    var c = cells[i];
    clearTimeout(c.refill);
    c.refill = setTimeout(function () {
      if (running && c.dug && !c.hole && !c.shell) { c.dug = false; render(i); }
    }, REFILL_MS);
  }
  // 顔を出していたマテ貝が逃げる：穴は埋まる
  function escapeShell(i) {
    sfx.penalty();
    say('逃げられた… 穴が埋まった');
    breakCombo();
    closeHole(i);
  }
  // まとめどりのとき、とれたマスどうしを、ギザギザのいなずまでつなぐ
  var ZAP_MS = 600;
  function zap(ids) {
    var board = $('board');
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'zap-svg');
    svg.setAttribute('width', board.clientWidth);
    svg.setAttribute('height', board.clientHeight);
    var pts = ids.map(function (k) {
      var el = cells[k].el;
      return { x: el.offsetLeft + el.offsetWidth / 2, y: el.offsetTop + el.offsetHeight / 2 };
    });
    var d = '';
    for (var s = 0; s + 1 < pts.length; s++) {
      var a = pts[s], b = pts[s + 1];
      var dx = b.x - a.x, dy = b.y - a.y;
      var len = Math.sqrt(dx * dx + dy * dy) || 1;
      var nx = -dy / len, ny = dx / len;
      var steps = Math.max(5, Math.round(len / 16));
      d += 'M' + a.x.toFixed(1) + ' ' + a.y.toFixed(1);
      for (var t = 1; t < steps; t++) {
        var f = t / steps;
        var off = (Math.random() - 0.5) * 22;
        d += ' L' + (a.x + dx * f + nx * off).toFixed(1) + ' ' + (a.y + dy * f + ny * off).toFixed(1);
      }
      d += ' L' + b.x.toFixed(1) + ' ' + b.y.toFixed(1);
    }
    ['zap-glow', 'zap-core'].forEach(function (cls) {
      var p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      p.setAttribute('class', cls);
      svg.appendChild(p);
    });
    board.appendChild(svg);
    ids.forEach(function (k) { flash(k, 'zapped'); });
    setTimeout(function () { if (svg.parentNode) svg.parentNode.removeChild(svg); }, ZAP_MS);
  }
  var CHAIN_NAMES = ['', '', 'ダブル', 'トリプル', 'クアッド'];
  // 顔を出しているマテ貝を1匹タップすると、出ているマテ貝がいっきにとれる（まとめどり）
  function catchShell(i) {
    var out = [];
    for (var k = 0; k < N; k++) if (cells[k].shell) out.push(k);
    if (out.indexOf(i) < 0) out.push(i);
    var n = out.length;
    var total = 0;
    var anyBig = false;
    var maxBonus = 0;
    out.forEach(function (k) {
      var c = cells[k];
      var wasBig = c.big;
      if (wasBig) anyBig = true;
      combo++;
      var bonus = Math.min(Math.floor(combo / COMBO_STEP), 3);
      if (bonus > maxBonus) maxBonus = bonus;
      var pts = (wasBig ? BIG_POINTS : 1) + bonus;
      total += pts;
      popBadge(k, '+' + pts, false);
    });
    var chain = n * (n - 1) / 2;   // 2匹+1、3匹+3、4匹+6
    total += chain;
    score += total;
    updateScore();
    updateCombo();
    sfx.catchIt();
    if (n >= 2) { setTimeout(function () { sfx.catchIt(); }, 160); }
    if (n >= 3) { setTimeout(function () { sfx.catchIt(); }, 320); }
    var text;
    if (n >= 2) {
      text = (CHAIN_NAMES[n] || n + '匹') + '！ まとめどり +' + chain + '（合計 +' + total + '）';
    } else {
      text = (anyBig ? '大物！ ' : 'つかまえた！ ') + '+' + total + (maxBonus ? '（れんぞく +' + maxBonus + '）' : '');
    }
    say(text);
    if (n >= 2) { zap(out); sfx.zap(); }
    out.forEach(function (k) { closeHole(k); });
  }
  // はずれの穴に塩をまくと、生き物が出てくる
  function pickCreature() {
    var total = 0, k;
    for (k in CREATURES) total += CREATURES[k].w;
    var r = Math.random() * total;
    for (k in CREATURES) { r -= CREATURES[k].w; if (r < 0) return k; }
    return 'crab';
  }
  function showCreature(i) {
    var c = cells[i];
    var type = pickCreature();
    c.creature = type;
    render(i);
    say(CREATURES[type].name + ' が出てきた！');
    clearTimeout(c.timer);
    c.timer = setTimeout(function () { closeHole(i); }, CREATURES[type].ms);
  }
  function tapCreature(i) {
    var c = cells[i];
    var def = CREATURES[c.creature];
    if (def.pts) {
      sfx.catchIt();
      score += def.pts;
      updateScore();
      say(def.name + 'をゲット！ +' + def.pts);
      popBadge(i, '+' + def.pts, false);
    } else {
      penalty(i, def.pen, def.name + 'だ！');
    }
    closeHole(i);
  }
  function onCell(i) {
    if (!running) return;
    var c = cells[i];
    // 顔を出しているマテ貝は、どの道具でもタップでつかまえる
    if (c.shell) { catchShell(i); return; }
    // 生き物をタップした
    if (c.creature) { tapCreature(i); return; }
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
      // 塩が効くのは、掘って穴が見えているマスだけ
      if (c.hole && c.dug) {
        sfx.salt();
        if (c.kind === 'clam') {
          c.shell = true;
          render(i);
          say(c.big ? '大物が出た！ すぐタップ！' : '出た！ タップでつかまえて！');
          clearTimeout(c.timer);
          c.timer = setTimeout(function () { escapeShell(i); }, c.big ? BIG_SHOW_MS : SHOW_MS);
        } else {
          showCreature(i);
        }
      } else {
        penalty(i, PENALTY_SEC, c.hole ? '先に掘ろう！' : '穴がない！');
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
  function updateHud() {
    var sec = Math.ceil(remaining());
    $('time').textContent = sec;
    var urgent = running && sec <= URGENT_SEC;
    $('hud-time').classList.toggle('urgent', urgent);
    $('vignette').classList.toggle('on', urgent);
    // 数字が変わるたびに、脈打つアニメーションをやり直す
    if (urgent && $('hud-time').dataset.sec !== String(sec)) {
      $('hud-time').dataset.sec = String(sec);
      var el = $('hud-time');
      el.classList.remove('beat');
      void el.offsetWidth;
      el.classList.add('beat');
    }
  }
  function show(id) {
    ['screen-start', 'screen-game', 'screen-result'].forEach(function (s) {
      $(s).classList.toggle('active', s === id);
    });
  }
  function selectTool(t) {
    tool = t;
    $('board').className = 'tool-' + t;
    var lab = $('tool-label');
    lab.className = 'tool-label ' + t;
    lab.textContent = t === 'salt' ? 'いま：塩（穴にまく）' : 'いま：シャベル（砂を掘る）';
    var btns = document.querySelectorAll('.tool');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('selected', btns[i].dataset.tool === t);
  }
  function start() {
    initAudio();
    buildBoard();
    for (var i = 0; i < HOLES; i++) placeHole();
    for (var j = 0; j < N; j++) render(j);
    score = 0;
    combo = 0;
    updateScore();
    updateCombo();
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
    $('vignette').classList.remove('on');
    $('hud-time').classList.remove('urgent', 'beat');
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
