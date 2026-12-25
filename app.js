'use strict';
// Blockfehde Web: Das Original-ROM läuft beim Host im N64-Emulator (EmulatorJS, mupen64plus-next).
// Freunde bekommen Bild und Ton direkt vom Host (WebRTC) und schicken ihre Controller-Eingaben zurück.
const $ = i => document.getElementById(i), clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const VER = 'v10-20251225', PRE = 'blockfehde-web-v2-';
let mode = 2, role = null, code = '', peer = null, slots = [null, null, null, null], mySlot = 0, running = false, stream = null, autoMode = true;
const guests = new Map(); // id -> {c, slot, name, inp, t, call}
let save = { name: '', sens: 1 }; try { save = { ...save, ...JSON.parse(localStorage.getItem('blockfehde2') || '{}') }; } catch (e) { } const store = () => { try { localStorage.setItem('blockfehde2', JSON.stringify(save)); } catch (e) { } };

// ---------- Eingabe: ein PS5-Controller als {b: Knopf-Bits, a: [lx, ly, rx, ry]} ----------
// Bits: 0 X, 1 Kreis, 2 Viereck, 3 Dreieck, 4 L1, 5 R1, 6 L2, 7 R2, 8 L3, 9 R3, 10 Options, 11 hoch, 12 runter, 13 links, 14 rechts
const PADMAP = [0, 1, 2, 3, 4, 5, 6, 7, 10, 11, 9, 12, 13, 14, 15], keys = {}, KEY = { Space: 0, KeyC: 1, KeyR: 2, KeyE: 3, KeyQ: 4, KeyG: 5, ShiftLeft: 8, KeyV: 9, KeyP: 10, Enter: 10, ArrowUp: 11, ArrowDown: 12, ArrowLeft: 13, ArrowRight: 14 };
let mb = 0, mdx = 0, mdy = 0, mrx = 0, mry = 0, wheel = 0, tBits = 0, tA = [0, 0, 0, 0];
const typing = e => /INPUT|TEXTAREA/.test(e.target.tagName || ''), playing = () => document.body.classList.contains('play') && $('keys').hidden;
addEventListener('keydown', e => { if (!playing() || typing(e)) return; if (e.code in KEY || /^Key[WASD]$/.test(e.code)) { e.preventDefault(); e.stopImmediatePropagation(); keys[e.code] = 1; } }, true);
addEventListener('keyup', e => { keys[e.code] = 0; if (playing() && !typing(e)) e.stopImmediatePropagation(); }, true);
addEventListener('blur', () => { for (const k in keys) keys[k] = 0; mb = 0; });
const lock = () => { if (document.body.classList.contains('touch') || document.pointerLockElement) return; try { const p = $('stage').requestPointerLock(); if (p && p.catch) p.catch(() => { }); } catch (e) { } };
$('stage').addEventListener('mousedown', e => { if (!playing()) return; e.preventDefault(); if (!document.pointerLockElement) return lock(); mb |= e.button === 0 ? 128 : e.button === 2 ? 64 : 0; }, true);
addEventListener('mouseup', e => { mb &= ~(e.button === 0 ? 128 : e.button === 2 ? 64 : 0); }); addEventListener('contextmenu', e => { if (playing()) e.preventDefault(); });
addEventListener('mousemove', e => { if (document.pointerLockElement) { mdx += e.movementX; mdy += e.movementY; } }); addEventListener('wheel', () => { if (playing()) wheel = 6; }, { passive: true });
function readInput(dt) {
  let b = 0, a = [0, 0, 0, 0], g = null; try { for (const p of navigator.getGamepads()) if (p && p.connected && p.buttons.length > 11) { g = p; break; } } catch (e) { }
  if (g) { PADMAP.forEach((k, i) => { const q = g.buttons[k]; if (q && (q.pressed || q.value > .5)) b |= 1 << i; }); a = [0, 1, 2, 3].map(i => { const v = g.axes[i] || 0, s = Math.abs(v); return s < .0763 ? 0 : Math.sign(v) * Math.min(1, (s - .0763) / (.9766 - .0763)); }); } // wie auf dem Pi: Totzone 2500, Anschlag 32000
  for (const k in KEY) if (keys[k]) b |= 1 << KEY[k]; b |= mb | tBits; if (wheel > 0) { wheel--; if (wheel > 2) b |= 8; }
  const kx = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0), ky = (keys.KeyS ? 1 : 0) - (keys.KeyW ? 1 : 0); if (kx || ky) { a[0] = kx; a[1] = ky; }
  const k = save.sens * .055 * (16.7 / Math.max(4, dt)); mrx = mrx * .35 + mdx * k * .65; mry = mry * .35 + mdy * k * .65; mdx = mdy = 0; if (Math.abs(mrx) > .02) a[2] = clamp(a[2] + mrx, -1, 1); if (Math.abs(mry) > .02) a[3] = clamp(a[3] + mry, -1, 1);
  for (let i = 0; i < 4; i++) if (tA[i]) a[i] = tA[i]; return { b, a };
}
// ---------- N64-Anschlüsse, genau nach ps5-2.ini und ps5-4.ini vom RetroPie ----------
// Emulator-Eingänge: 0 A, 1 B, 3 Start, 4-7 Kreuz, 10 L, 11 R, 12 Z, 13+(1|8) C links|rechts, 16-19 Stick, 20-23 C-Tasten
const last = {}; const put = (p, i, v) => { const k = p * 32 + i; if (last[k] === v) return; last[k] = v; try { EJS_emulator.gameManager.functions.simulateInput(p, i, v); } catch (e) { } };
const AX = v => Math.round(clamp(v, 0, 1) * 32767);
function stick(p, x, y) { put(p, 16, AX(x)); put(p, 17, AX(-x)); put(p, 18, AX(y)); put(p, 19, AX(-y)); }
function feed(slot, s) {
  const B = i => (s.b >> i) & 1;
  if (mode === 2) { if (slot > 1) return; const p = slot * 2, q = p + 1; stick(p, s.a[0], s.a[1]); stick(q, s.a[2], s.a[3]);
    put(p, 0, B(0)); put(p, 1, B(2)); put(p, 12, B(6)); put(p, 11, B(7)); put(p, 10, B(4)); put(p, 3, B(10)); put(p, 4, B(11)); put(p, 5, B(12)); put(p, 6, B(13)); put(p, 7, B(14));
    put(q, 0, B(0)); put(q, 1, B(1)); put(q, 12, B(3)); put(q, 11, B(5)); put(q, 10, B(8)); put(q, 3, B(9));
  } else { const p = slot, r3 = B(9), dx = B(14) - B(13), dy = B(12) - B(11); stick(p, s.a[0] || dx, s.a[1] || dy); // Steuerkreuz hilft hier in den Menüs
    put(p, 13, r3); put(p, 0, r3 ? 0 : B(0)); put(p, 1, r3 ? 1 : B(2)); put(p, 8, r3); put(p, 12, B(6)); put(p, 11, B(7)); put(p, 10, B(4)); put(p, 3, B(10)); put(p, 7, B(5)); put(p, 6, B(8)); put(p, 5, B(1)); put(p, 4, B(3));
    put(p, 20, !r3 && s.a[2] > .5 ? 32767 : 0); put(p, 21, !r3 && s.a[2] < -.5 ? 32767 : 0); put(p, 22, s.a[3] > .5 ? 32767 : 0); put(p, 23, s.a[3] < -.5 ? 32767 : 0); }
}
const NIL = { b: 0, a: [0, 0, 0, 0] };
let lt = performance.now(), sentAt = 0, sentS = '';
function tick() {
  requestAnimationFrame(tick); const n = performance.now(), dt = n - lt; lt = n; if (!running) { menuPad(); return; } const s = playing() ? readInput(dt) : NIL;
  if (role === 'host') { feed(0, s); for (const g of guests.values()) if (g.slot > 0) feed(g.slot, n - g.t > 1500 ? NIL : g.inp); }
  else if (role === 'guest' && gc && gc.open) { const m = [s.b, ...s.a.map(v => Math.round(v * 100))], j = m.join(); if (j !== sentS || n - sentAt > 100) { sentS = j; sentAt = n; gc.send({ i: m, q: ++seq }); } }
}
let seq = 0, mp = {}; function menuPad() { let g = null; try { for (const p of navigator.getGamepads()) if (p && p.connected && p.buttons.length > 11) { g = p; break; } } catch (e) { } if (!g) return; const d = i => { const v = g.buttons[i] && g.buttons[i].pressed, r = v && !mp[i]; mp[i] = v; return r; }, f = [...document.querySelectorAll('.scr button,.scr input')].filter(e => e.offsetParent && !e.disabled), i = f.indexOf(document.activeElement), dn = d(13), up = d(12), x = d(0); if (dn && f.length) f[(i + 1) % f.length].focus(); if (up && f.length) f[(i - 1 + f.length) % f.length].focus(); if (x && document.activeElement && document.activeElement.click) document.activeElement.click(); }

// ---------- Emulator ----------
// Ton des Emulators zusätzlich als Stream abgreifen
let aDest = null; { const o = AudioNode.prototype.connect; AudioNode.prototype.connect = function (d, ...r) { if (d instanceof AudioDestinationNode) { try { if (!aDest || aDest.context !== this.context) aDest = this.context.createMediaStreamDestination(); o.call(this, aDest); } catch (e) { } } return o.call(this, d, ...r); }; }
function bootEmu() {
  return new Promise((ok, no) => {
    window.EJS_DEBUG_XX = true; window.EJS_player = '#game'; window.EJS_core = 'mupen64plus_next'; window.EJS_pathtodata = 'ejs/'; window.EJS_gameName = 'Blockfehde'; window.EJS_gameUrl = `rom/blockfehde-${mode}.z64?${VER}`; window.EJS_startOnLoaded = true; window.EJS_threads = false; window.EJS_volume = .8; window.EJS_language = 'en-US'; window.EJS_disableAutoLang = false; window.EJS_disableDatabases = false; window.EJS_noAutoFocus = true;
    window.EJS_defaultControls = { 0: {}, 1: {}, 2: {}, 3: {} }; window.EJS_defaultOptions = { 'mupen64plus-astick-deadzone': '0', 'mupen64plus-43screensize': '640x480', 'mupen64plus-EnableCopyColorToRDRAM': 'Off', 'mupen64plus-EnableCopyDepthToRDRAM': 'Off', 'mupen64plus-pak1': 'none' }; window.EJS_disableLocalStorage = true;
    const t = setTimeout(() => no(new Error('Das Spiel startet nicht. Lade die Seite neu und nutze einen aktuellen Chrome oder Edge.')), 120000); window.EJS_onGameStart = () => { clearTimeout(t); setTimeout(ok, 300); };
    const s = document.createElement('script'); s.src = 'ejs/loader.js'; s.onerror = () => no(new Error('Der Emulator konnte nicht geladen werden.')); document.body.append(s);
    const iv = setInterval(() => { const l = document.querySelector('.ejs_loading_text'); if (running) return clearInterval(iv); if (l && l.textContent) { const m = l.textContent.match(/\d+%/); $('wS').textContent = 'Beim ersten Mal werden rund 23 MB geladen' + (m ? ': ' + m[0] : ''); } }, 200);
  });
}
function makeStream() { if (stream) return stream; const c = document.querySelector('#game canvas'); stream = c.captureStream(60); const v = stream.getVideoTracks()[0]; if (v) v.contentHint = 'motion'; if (aDest) for (const t of aDest.stream.getAudioTracks()) stream.addTrack(t); return stream; }
// ---------- Bildausschnitt: im Splitscreen nur das eigene Bild groß zeigen ----------
let viewM = 'auto', split = 0, probe = null; const pc = document.createElement('canvas'), pg = pc.getContext('2d', { willReadFrequently: true });
function layout() { // Emulatorbild bleibt immer 960 x 720, nur die Anzeige wird gezoomt
  const W = innerWidth, H = innerHeight, n = viewM === 'all' ? 0 : split, rw = n === 4 ? 480 : 960, rh = n ? 360 : 720, k = Math.min(W / rw, H / rh), b = $('box'), x = n === 4 ? (mySlot % 2) * 480 : 0, y = n === 4 ? (mySlot >> 1) * 360 : n === 2 ? mySlot * 360 : 0;
  b.style.width = rw * k + 'px'; b.style.height = rh * k + 'px'; $('view').style.transform = `scale(${k}) translate(${-x}px,${-y}px)`;
}
addEventListener('resize', layout);
setInterval(() => { // schwarze Trennlinien im Bild erkennen
  if (!running || (role === 'host' && slots.filter(Boolean).length < 2)) return; let s = 0; const v = role === 'guest' ? $('vid') : probe; try { if (v && v.videoWidth) { const w = v.videoWidth, h = v.videoHeight; pc.width = 40; pc.height = 80; pg.drawImage(v, w / 2 - 1, 0, 2, h, 0, 0, 1, 80); pg.drawImage(v, w * .03, h / 2 - 1, w * .95, 2, 0, 0, 40, 1); const V = pg.getImageData(0, 1, 1, 78).data, Q = pg.getImageData(1, 0, 38, 1).data, dark = d => { let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 75) n++; return n / (d.length / 4); }; const vl = dark(V) > .9, hl = dark(Q) > .9; let bright = 0; pg.drawImage(v, 0, 0, 40, 80); const F = pg.getImageData(0, 0, 40, 80).data; for (let i = 0; i < F.length; i += 64) bright += F[i] + F[i + 1] + F[i + 2]; if (bright / (F.length / 64) > 60) s = hl ? (vl ? 4 : 2) : 0; } } catch (e) { } if (s !== split) { split = s; layout(); }
}, 500);
$('bView').onclick = () => { viewM = viewM === 'auto' ? 'all' : 'auto'; $('bView').textContent = viewM === 'auto' ? 'Bild: automatisch' : 'Bild: ganz'; layout(); };

// ---------- Netz ----------
const opt = () => window.KS_PEER || {}; let gc = null;
const mkPeer = id => new Promise((ok, no) => { const p = id ? new Peer(id, opt()) : new Peer(opt()), t = setTimeout(() => no(new Error('Der Vermittlungsserver antwortet nicht. Versuch es gleich noch einmal.')), 12000); p.on('open', () => { clearTimeout(t); ok(p); }); p.on('error', e => { clearTimeout(t); no(new Error(e.type === 'unavailable-id' ? 'Bitte noch einmal versuchen.' : 'Verbindungsfehler: ' + e.type)); }); p.on('disconnected', () => { if (peer === p) try { p.reconnect(); } catch (e) { } }); });
const roster = () => ({ L: [save.name, ...[1, 2, 3].map(i => { for (const g of guests.values()) if (g.slot === i) return g.name; return null; })], mode, run: running });
function cast() { const r = roster(); slots = r.L; for (const g of guests.values()) if (g.c.open) g.c.send({ ...r, you: g.slot }); if (autoMode && !running) mode = slots.filter(Boolean).length > 2 ? 4 : 2; draw(); }
function sendStream(g) { if (!running || g.call || g.slot < 1) return; g.call = peer.call(g.c.peer, makeStream()); const tune = () => { const pcn = g.call.peerConnection; if (!pcn) return; for (const s of pcn.getSenders()) if (s.track && s.track.kind === 'video') { const p = s.getParameters(); if (!p.encodings || !p.encodings.length) p.encodings = [{}]; p.encodings[0].maxBitrate = 6e6; p.encodings[0].maxFramerate = 60; p.degradationPreference = 'maintain-framerate'; s.setParameters(p).catch(() => { }); } }; setTimeout(tune, 1200); setTimeout(tune, 4000); }
async function host() {
  err(); busy(1); try { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; code = [...crypto.getRandomValues(new Uint8Array(4))].map(v => a[v % 32]).join(''); peer = await mkPeer(PRE + code); role = 'host'; mySlot = 0;
    peer.on('connection', c => { c.on('open', () => { const max = running ? mode : 4, used = new Set([...guests.values()].map(g => g.slot)); let s = -1; for (let i = 1; i < max; i++) if (!used.has(i)) { s = i; break; } if (s < 0) { c.send({ voll: 1 }); setTimeout(() => c.close(), 500); return; } const g = { c, slot: s, name: String((c.metadata || {}).n || 'Gast').slice(0, 14), inp: NIL, t: 0, q: 0, seen: performance.now() }; guests.set(c.peer, g); cast(); toast(g.name + ' ist dabei'); sendStream(g); });
      c.on('data', d => { const g = guests.get(c.peer); if (!g || !d) return; g.seen = performance.now(); if (Array.isArray(d.i) && d.i.length === 5 && d.i.every(Number.isFinite) && d.q > g.q) { g.q = d.q; g.t = performance.now(); g.inp = { b: d.i[0] | 0, a: d.i.slice(1).map(v => clamp(v / 100, -1, 1)) }; } });
      const x = () => { const g = guests.get(c.peer); if (g) { guests.delete(c.peer); if (running) feed(g.slot, NIL); cast(); toast(g.name + ' ist weg'); } }; c.on('close', x); c.on('error', x); });
    setInterval(() => { const n = performance.now(); for (const g of [...guests.values()]) if (running && n - g.seen > 10000 && g.live) { g.c.close(); } else if (running && n - g.seen < 3000) g.live = 1; }, 1000);
    try { history.replaceState(null, '', '#' + code); } catch (e) { } cast(); show('lobby');
  } catch (e) { quit(e.message); } busy(0);
}
async function join() {
  code = $('code').value.toUpperCase().replace(/[^A-Z0-9]/g, ''); if (code.length !== 4) return err('Der Spielcode hat 4 Zeichen.'); err(); busy(1);
  try { peer = await mkPeer(); role = 'guest'; let bad = 0; peer.on('error', e => { if (e.type === 'peer-unavailable') bad = 1; });
    peer.on('call', k => { k.answer(); k.on('stream', s => { const v = $('vid'); v.hidden = false; $('game').hidden = true; if (v.srcObject !== s) { v.srcObject = s; } for (const r of (k.peerConnection ? k.peerConnection.getReceivers() : [])) try { r.playoutDelayHint = 0; if ('jitterBufferTarget' in r) r.jitterBufferTarget = 0; } catch (e) { } v.play().catch(() => { v.muted = true; v.play().catch(() => { }); toast('Klicke ins Bild, dann kommt der Ton', 6000); addEventListener('pointerdown', () => { v.muted = false; }, { once: true }); }); enter(); }); });
    gc = peer.connect(PRE + code, { reliable: false, serialization: 'json', metadata: { n: save.name } });
    gc.on('data', d => { if (d.voll) return quit('Dieses Spiel ist schon voll.'); if (!Array.isArray(d.L)) return; slots = d.L; mode = d.mode; mySlot = d.you | 0; if (!running) { show('lobby'); if (d.run) { wait('Verbinde', 'Bild vom Host kommt gleich'); } } draw(); }); const lost = () => { if (role === 'guest') quit('Der Host hat das Spiel beendet.'); }; gc.on('close', lost); gc.on('error', lost);
    await new Promise((ok, no) => { const t0 = performance.now(), iv = setInterval(() => { if (gc && gc.open) { clearInterval(iv); ok(); } else if (bad || !gc || performance.now() - t0 > 15000) { clearInterval(iv); no(new Error(bad ? 'Kein Spiel mit diesem Code gefunden.' : 'Verbindung zum Host klappt nicht. Oft hilft ein anderes Netz, zum Beispiel WLAN statt Firmennetz.')); } }, 80); });
  } catch (e) { quit(e.message); } busy(0);
}
// ---------- Ablauf ----------
let tt = 0; const toast = (t, ms = 4000) => { $('msg').textContent = t; $('msg').hidden = false; clearTimeout(tt); tt = setTimeout(() => $('msg').hidden = true, ms); };
const err = t => { $('err').textContent = t || ''; }, busy = v => { for (const b of document.querySelectorAll('#menu button')) b.disabled = !!v; }, wait = (a, b) => { $('wT').textContent = a; $('wS').textContent = b || ''; $('wait').hidden = !a; };
const show = s => { for (const k of ['menu', 'lobby']) $(k).hidden = k !== s; };
function enter() { running = true; show(null); wait(''); $('stage').hidden = false; $('bar').hidden = false; if (role === 'guest') setInterval(() => { if (gc && gc.open) gc.send({ h: 1 }); }, 1000); document.body.classList.add('play'); layout(); if (role === 'guest') toast(`Du bist Spieler ${mySlot + 1}`, 5000); }
async function start() {
  wait('Lädt', 'Beim ersten Mal werden rund 23 MB geladen'); $('stage').hidden = false; layout(); show(null);
  try { await bootEmu(); enter(); makeStream(); probe = document.createElement('video'); probe.muted = true; probe.srcObject = new MediaStream(stream.getVideoTracks()); probe.play().catch(() => { }); const n = slots.filter(Boolean).length; if (n > 1) toast(`Stell unter SPIEL ERSTELLEN die Mitspieler auf ${n}`, 12000); cast(); for (const g of guests.values()) sendStream(g); } catch (e) { quit(e.message); }
}
function quit(msg) { if (running || role === 'host') { try { sessionStorage.setItem('bf_msg', msg || ''); } catch (e) { } role = null; if (peer) peer.destroy(); location.href = location.pathname + location.search; if (running) setTimeout(() => location.reload(), 50); return; } role = null; if (peer) { const p = peer; peer = null; p.destroy(); } gc = null; wait(''); show('menu'); err(msg); }
function draw() { $('lcode').textContent = code; const h = role === 'host'; $('hostUi').hidden = !h; $('gW').hidden = h; $('slots').replaceChildren(...[0, 1, 2, 3].slice(0, mode).map(i => { const d = document.createElement('div'); d.className = 'pl' + (slots[i] ? '' : ' leer'); const a = document.createElement('span'), b = document.createElement('span'); a.textContent = slots[i] || 'frei'; b.textContent = 'Spieler ' + (i + 1) + (i === mySlot ? ' (du)' : ''); d.append(a, b); return d; })); $('m2').className = mode === 2 ? 'on' : ''; $('m4').className = mode === 4 ? 'on' : ''; $('m2').disabled = slots.filter(Boolean).length > 2; $('mI').textContent = mode === 2 ? 'Stufenloses Umschauen, volle Steuerung.' : 'Datei für 3 bis 4 Spieler: Umschauen in 8 Richtungen, wie auf dem N64.'; }
const setName = () => { save.name = $('name').value.trim().slice(0, 14) || 'Spieler' + (10 + Math.random() * 89 | 0); $('name').value = save.name; store(); };
$('bNew').onclick = () => { setName(); host(); }; $('jf').onsubmit = e => { e.preventDefault(); setName(); join(); }; $('bSolo').onclick = () => { setName(); role = 'host'; mode = 2; autoMode = false; slots = [save.name, null, null, null]; start(); };
$('m2').onclick = () => { autoMode = false; mode = 2; cast(); }; $('m4').onclick = () => { autoMode = false; mode = 4; cast(); }; $('bGo').onclick = start; for (const b of document.querySelectorAll('[data-quit]')) b.onclick = () => quit(''); $('bQuit').onclick = () => quit('');
$('bCopy').onclick = async () => { const t = location.href.split('#')[0] + '#' + code; try { await navigator.clipboard.writeText(t); $('bCopy').textContent = 'Kopiert'; } catch (e) { $('bCopy').textContent = t; } setTimeout(() => $('bCopy').textContent = 'Einladungslink kopieren', 2000); };
$('bKeys').onclick = $('bHelp').onclick = () => { $('keys').hidden = false; if (document.pointerLockElement) document.exitPointerLock(); }; $('kB').onclick = () => { $('keys').hidden = true; }; $('bFull').onclick = () => { document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => { }); };
$('sens').value = save.sens; $('sens').oninput = e => { save.sens = +e.target.value; store(); }; $('name').value = save.name;
// Touch
if (matchMedia('(pointer:coarse)').matches && !matchMedia('(any-pointer:fine)').matches) {
  document.body.classList.add('touch'); const T = {}, tb = $('tb'); tb.addEventListener('touchstart', e => { e.preventDefault(); for (const t of e.changedTouches) { const k = t.target.dataset.b; if (k) { tBits |= 1 << k; T[t.identifier] = { k }; } else T[t.identifier] = { l: t.clientX < innerWidth * .42, x: t.clientX, y: t.clientY }; } }, { passive: false });
  tb.addEventListener('touchmove', e => { e.preventDefault(); for (const t of e.changedTouches) { const o = T[t.identifier]; if (!o || o.k) continue; const x = clamp((t.clientX - o.x) / 55, -1, 1), y = clamp((t.clientY - o.y) / 55, -1, 1); if (o.l) { tA[0] = x; tA[1] = y; } else { tA[2] = x; tA[3] = y; } } }, { passive: false });
  const end = e => { for (const t of e.changedTouches) { const o = T[t.identifier]; delete T[t.identifier]; if (!o) continue; if (o.k) tBits &= ~(1 << o.k); else if (o.l) tA[0] = tA[1] = 0; else tA[2] = tA[3] = 0; } }; tb.addEventListener('touchend', end); tb.addEventListener('touchcancel', end);
}
let mvT = 0; addEventListener('mousemove', () => { if (document.pointerLockElement) return; document.body.classList.add('mv'); clearTimeout(mvT); mvT = setTimeout(() => document.body.classList.remove('mv'), 2500); });
document.addEventListener('visibilitychange', () => { if (document.hidden && role === 'host' && running && guests.size) toast('Bleib auf dieser Seite, sonst steht das Spiel für alle still', 8000); });
const h0 = location.hash.slice(1).toUpperCase(); if (/^[A-Z0-9]{4}$/.test(h0)) { $('code').value = h0; err('Einladung erkannt: Namen eintragen und auf Beitreten klicken.'); } try { const m = sessionStorage.getItem('bf_msg'); if (m) { err(m); sessionStorage.removeItem('bf_msg'); } } catch (e) { }
tick();
