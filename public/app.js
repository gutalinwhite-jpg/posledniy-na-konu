const tg = window.Telegram?.WebApp;
if (tg) { tg.ready(); tg.expand(); try { tg.setHeaderColor('#101510'); tg.setBackgroundColor('#101510'); } catch {} }
const tgUser = tg?.initDataUnsafe?.user;
function getPlayerToken() {
  let token = localStorage.getItem('posledniy_player_token');
  if (!token) { token = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`); localStorage.setItem('posledniy_player_token', token); }
  return token;
}
const $ = id => document.getElementById(id);
const socket = io({ transports: ['websocket', 'polling'], upgrade: true, rememberUpgrade: true, auth: { initData: tg?.initData || '', playerToken: getPlayerToken() } });

/* Голосовой чат комнаты: WebRTC mesh, микрофон включается только по нажатию. */
const VoiceChat = (() => {
  let localStream = null, enabled = false;
  const peers = new Map();
  const button = () => $('voiceToggle');
  const status = (text) => { if ($('voiceStatus')) $('voiceStatus').textContent = text; };
  function updateButton() {
    const b = button(); if (!b) return;
    b.classList.toggle('is-live', enabled); b.setAttribute('aria-pressed', String(enabled));
    b.textContent = enabled ? '🎙 Микрофон включён' : '🎙 Включить микрофон';
    b.title = enabled ? 'Выключить микрофон' : 'Включить голосовой чат';
  }
  function removePeer(id) {
    const pc = peers.get(id); if (pc) { pc.ontrack = pc.onicecandidate = pc.onconnectionstatechange = null; pc.close(); peers.delete(id); }
    const audio = document.getElementById(`voice-audio-${id}`); if (audio) audio.remove();
    status(enabled ? `В эфире · ${peers.size} собеседников` : 'Голос выключен');
  }
  function makePeer(id, initiator = false) {
    if (peers.has(id)) return peers.get(id);
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
    peers.set(id, pc); pc._pendingIce = [];
    localStream?.getTracks().forEach(track => pc.addTrack(track, localStream));
    pc.onicecandidate = e => { if (e.candidate) socket.emit('voice:signal', { to: id, signal: { candidate: e.candidate } }); };
    pc.ontrack = e => {
      let audio = document.getElementById(`voice-audio-${id}`);
      if (!audio) { audio = document.createElement('audio'); audio.id = `voice-audio-${id}`; audio.autoplay = true; audio.playsInline = true; audio.style.display = 'none'; $('voiceAudioPeers')?.appendChild(audio); }
      audio.srcObject = e.streams[0]; audio.play().catch(() => status('Нажмите на экран, чтобы разрешить звук собеседников'));
    };
    pc.onconnectionstatechange = () => { if (['failed','closed','disconnected'].includes(pc.connectionState)) { if (pc.connectionState !== 'disconnected') removePeer(id); } };
    if (initiator) pc.createOffer().then(offer => pc.setLocalDescription(offer)).then(() => socket.emit('voice:signal', { to: id, signal: { description: pc.localDescription } })).catch(() => removePeer(id));
    return pc;
  }
  async function start() {
    if (enabled) return stop();
    if (!state?.code) { toast('Сначала войдите за игровой стол.'); return; }
    if (!window.RTCPeerConnection || !navigator.mediaDevices?.getUserMedia) { toast('Голосовой чат требует HTTPS и разрешения на микрофон.'); return; }
    try {
      localStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      enabled = true; updateButton(); status('Подключаем участников…'); socket.emit('voice:join');
    } catch (error) {
      status('Микрофон недоступен'); toast(error.name === 'NotAllowedError' ? 'Разрешите доступ к микрофону в настройках браузера.' : 'Не удалось включить микрофон. Проверьте устройство и разрешения.');
    }
  }
  function stop() {
    enabled = false; socket.emit('voice:leave');
    for (const id of [...peers.keys()]) removePeer(id);
    localStream?.getTracks().forEach(track => track.stop()); localStream = null;
    updateButton(); status('Голос выключен');
  }
  socket.on('voice:peers', ids => { if (!enabled) return; (ids || []).forEach(id => makePeer(id, true)); status(`В эфире · ${peers.size} собеседников`); });
  socket.on('voice:peer-joined', ({ peerId }) => { if (enabled && peerId) makePeer(peerId, false); });
  socket.on('voice:peer-left', ({ peerId }) => removePeer(peerId));
  socket.on('voice:signal', async ({ from, signal }) => {
    if (!enabled || !from || !signal) return;
    const pc = makePeer(from, false);
    try {
      if (signal.description) {
        await pc.setRemoteDescription(signal.description);
        for (const candidate of pc._pendingIce.splice(0)) await pc.addIceCandidate(candidate);
        if (signal.description.type === 'offer') {
          const answer = await pc.createAnswer(); await pc.setLocalDescription(answer);
          socket.emit('voice:signal', { to: from, signal: { description: pc.localDescription } });
        }
      } else if (signal.candidate) { if (pc.remoteDescription) await pc.addIceCandidate(signal.candidate); else pc._pendingIce.push(signal.candidate); }
    } catch (error) { console.warn('Voice signaling error:', error); removePeer(from); }
  });
  button()?.addEventListener('click', start);
  socket.on('disconnect', () => { if (enabled) { for (const id of [...peers.keys()]) removePeer(id); status('Связь потеряна · переподключитесь к голосу'); } });
  return { stop };
})();
let appConfig = { botUsername: '', webAppUrl: '' };
fetch('/api/config').then(r => r.json()).then(c => { appConfig = c; });
let state = null, previousState = null, playerId = null, selected = [], selectedSuit = null, lastHandRenderKey = '', lastLogMarkup = '', toastTimer, statsData = null, lastStreak = null, streakTimer = null, newlyDrawnCardIds = new Set(), myProfile = null, uploadedAvatar = '', introTimer = null, selectedProfileId = null, tableLedTimer = null, tableChatTimer = null, lastPlayersMarkup = '', lastSeatsMarkup = '', lastDiscardMarkup = '', lastPlayerColorMarkup = '', lastLastMoveMarkup = '';


// Pause decorative motion while the app is backgrounded to save battery and CPU.
document.addEventListener('visibilitychange', () => {
  document.documentElement.classList.toggle('page-hidden', document.hidden);
});
document.documentElement.classList.toggle('page-hidden', document.hidden);

/* ========== Звуковые эффекты (Web Audio API, без внешних файлов) ========== */
const SFX = (() => {
  let ctx = null;
  let dryBus = null, reverb = null, reverbBus = null;
  let ambient = null, ambientWanted = false, ambientTimeout = null, ambientStopTimeout = null;
  let muted = localStorage.getItem('posledniy_sfx_muted') === '1';
  let unlocked = false;

  function ensure() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      dryBus = ctx.createGain();
      dryBus.gain.value = 0.88;
      dryBus.connect(ctx.destination);

      reverb = ctx.createConvolver();
      const length = Math.floor(ctx.sampleRate * 1.8);
      const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
      for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
        const samples = impulse.getChannelData(channel);
        for (let i = 0; i < length; i++) {
          samples[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, 3.4);
        }
      }
      reverb.buffer = impulse;
      reverbBus = ctx.createGain();
      reverbBus.gain.value = 0.2;
      reverb.connect(reverbBus);
      reverbBus.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function route(node) {
    node.connect(dryBus);
    node.connect(reverb);
  }

  function tone(freq, dur, type = 'sine', gain = 0.08, when = 0, slideTo = null) {
    const c = ensure(); if (!c || muted) return;
    const t0 = c.currentTime + when;
    const osc = c.createOscillator();
    const g = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo != null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g); route(g);
    osc.start(t0); osc.stop(t0 + dur + 0.02);
  }

  function rune(freq, dur, gain = 0.04, when = 0) {
    tone(freq, dur, 'sine', gain, when);
    tone(freq * 2.01, dur * 0.72, 'triangle', gain * 0.24, when + 0.006);
    tone(freq * 3.98, dur * 0.48, 'sine', gain * 0.09, when + 0.012);
  }

  function bass(freq, dur, gain = 0.06, when = 0) {
    tone(freq, dur, 'sine', gain, when, Math.max(28, freq * 0.72));
    tone(freq * 0.5, dur * 0.8, 'triangle', gain * 0.34, when + 0.015);
  }

  function noise(dur, gain = 0.05, when = 0, filterFreq = 1800) {
    const c = ensure(); if (!c || muted) return;
    const t0 = c.currentTime + when;
    const frames = Math.max(1, Math.floor(c.sampleRate * dur));
    const buf = c.createBuffer(1, frames, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames);
    const src = c.createBufferSource();
    src.buffer = buf;
    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = filterFreq;
    const g = c.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(filter); filter.connect(g); route(g);
    src.start(t0); src.stop(t0 + dur + 0.02);
  }

  function cardFoley(intensity = 1, when = 0) {
    noise(0.028, 0.034 * intensity, when, 2800);
    noise(0.09, 0.014 * intensity, when + 0.018, 5200);
    tone(155 + Math.random() * 45, 0.11, 'triangle', 0.021 * intensity, when + 0.004, 105);
  }

  function scheduleAmbientChime() {
    if (!ambientWanted || muted || !ambient || !unlocked) return;
    ambientTimeout = setTimeout(() => {
      if (!ambientWanted || muted || !ambient) return;
      const notes = [392, 440, 523.25, 587.33, 659.25, 783.99];
      const note = notes[Math.floor(Math.random() * notes.length)];
      tone(note, 0.72, 'sine', 0.007, 0);
      tone(note * 1.5, 0.48, 'sine', 0.0025, 0.16);
      scheduleAmbientChime();
    }, 4200 + Math.random() * 4800);
  }

  function startAmbient() {
    if (!ambientWanted || muted || !unlocked || !ctx || ctx.state !== 'running' || ambient) return;
    clearTimeout(ambientStopTimeout);
    const c = ctx;
    const bus = c.createGain();
    bus.gain.setValueAtTime(0.0001, c.currentTime);
    bus.gain.exponentialRampToValueAtTime(0.012, c.currentTime + 2.8);
    bus.connect(dryBus);
    bus.connect(reverb);

    const filter = c.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 360;
    filter.Q.value = 0.5;
    filter.connect(bus);
    const oscillators = [55, 82.41, 110].map((frequency, index) => {
      const osc = c.createOscillator();
      const voice = c.createGain();
      osc.type = 'sine';
      osc.frequency.value = frequency;
      osc.detune.value = index === 1 ? -3 : index === 2 ? 2 : 0;
      voice.gain.value = index === 0 ? 0.48 : 0.2;
      osc.connect(voice);
      voice.connect(filter);
      osc.start();
      return osc;
    });
    ambient = { bus, oscillators };
    scheduleAmbientChime();
  }

  function stopAmbient(disable = true) {
    if (disable) ambientWanted = false;
    clearTimeout(ambientTimeout);
    ambientTimeout = null;
    if (!ambient) return;
    const fading = ambient;
    const now = ctx.currentTime;
    fading.bus.gain.cancelScheduledValues(now);
    fading.bus.gain.setValueAtTime(Math.max(0.0001, fading.bus.gain.value), now);
    fading.bus.gain.exponentialRampToValueAtTime(0.0001, now + 0.8);
    fading.oscillators.forEach(osc => osc.stop(now + 0.85));
    ambient = null;
    ambientStopTimeout = setTimeout(() => {
      if (ambientWanted) startAmbient();
    }, 900);
  }

  function setAmbient(active) {
    ambientWanted = Boolean(active);
    if (ambientWanted) startAmbient();
    else stopAmbient(false);
  }

  function play(name, level = 2) {
    if (muted) return;
    ensure();
    switch (name) {
      case 'ui':
        tone(410, 0.07, 'triangle', 0.018);
        noise(0.025, 0.008, 0.005, 2600);
        break;
      case 'select':
        cardFoley(0.34);
        tone(520, 0.11, 'sine', 0.012, 0.025);
        break;
      case 'error':
        bass(98, 0.24, 0.045);
        tone(196, 0.2, 'triangle', 0.035, 0.04, 130);
        break;
      case 'deal':
        cardFoley(0.68);
        cardFoley(0.48, 0.13);
        noise(0.18, 0.018, 0.08, 1200);
        bass(92, 0.2, 0.025, 0.02);
        break;
      case 'draw':
        cardFoley(0.82);
        noise(0.12, 0.015, 0.025, 3600);
        tone(245, 0.16, 'triangle', 0.018, 0.025, 185);
        break;
      case 'play':
        cardFoley(1.1);
        noise(0.075, 0.018, 0.018, 900);
        bass(92, 0.18, 0.035, 0.005);
        break;
      case 'playSoft':
        cardFoley(0.48);
        bass(115, 0.13, 0.018, 0.01);
        break;
      case 'skip':
        cardFoley(1.05);
        noise(0.16, 0.028, 0.02, 720);
        bass(68, 0.34, 0.052, 0.015);
        tone(185, 0.24, 'triangle', 0.02, 0.045, 82);
        break;
      case 'drawExtra':
        cardFoley(0.92);
        cardFoley(0.62, 0.11);
        bass(76, 0.26, 0.04, 0.02);
        break;
      case 'heavy':
        cardFoley(1.45);
        bass(55, 0.48, 0.075);
        tone(110, 0.38, 'triangle', 0.032, 0.015, 72);
        noise(0.22, 0.04, 0, 650);
        break;
      case 'conduit':
        cardFoley(0.72);
        noise(0.18, 0.017, 0.02, 4200);
        bass(82, 0.3, 0.02);
        rune(392, 0.28, 0.024);
        rune(587, 0.3, 0.023, 0.07);
        rune(784, 0.32, 0.02, 0.14);
        rune(1175, 0.34, 0.009, 0.21);
        break;
      case 'wild':
        cardFoley(0.9);
        noise(0.14, 0.022, 0.04, 4600);
        bass(73, 0.38, 0.028);
        rune(294, 0.3, 0.025);
        rune(392, 0.32, 0.024, 0.07);
        rune(587, 0.34, 0.022, 0.14);
        rune(784, 0.42, 0.016, 0.21);
        break;
      case 'ace':
        cardFoley(1.15);
        noise(0.11, 0.025, 0.03, 6800);
        bass(65, 0.42, 0.038);
        rune(392, 0.28, 0.027, 0.025);
        rune(330, 0.34, 0.022, 0.13);
        rune(262, 0.4, 0.019, 0.24);
        break;
      case 'debuffDrawOne':
        cardFoley(0.82);
        noise(0.09, 0.018, 0.035, 1300);
        bass(104, 0.22, 0.032, 0.02);
        tone(208, 0.17, 'triangle', 0.016, 0.06, 144);
        break;
      case 'debuffDrawTwo':
        cardFoley(1.05);
        cardFoley(0.72, 0.12);
        bass(76, 0.32, 0.045, 0.025);
        noise(0.14, 0.024, 0.13, 900);
        break;
      case 'cardPlaceRed':
        cardFoley(0.88);
        tone(190, 0.13, 'triangle', 0.018, 0.01, 125);
        break;
      case 'cardPlaceDark':
        cardFoley(0.88);
        tone(145, 0.15, 'triangle', 0.02, 0.01, 98);
        break;
      case 'stack':
        cardFoley(1.2);
        noise(0.2, 0.034, 0.04, 780);
        bass(58, 0.48, 0.055, 0.035);
        tone(116, 0.34, 'triangle', 0.024, 0.08, 62);
        break;
      case 'introAvatar':
        noise(0.07, 0.008, 0, 2400);
        tone(220, 0.24, 'sine', 0.016, 0.02);
        break;
      case 'introProfile':
        tone(330, 0.2, 'sine', 0.014);
        tone(440, 0.26, 'triangle', 0.012, 0.08);
        break;
      case 'introStats':
        noise(0.035, 0.01, 0, 4300);
        tone(392, 0.24, 'sine', 0.016);
        tone(587, 0.32, 'sine', 0.012, 0.09);
        break;
      case 'streak': {
        const intensity = Math.max(2, Math.min(10, Number(level) || 2));
        const pitch = 1 + (intensity - 2) * 0.055;
        const power = 0.85 + (intensity - 2) * 0.055;
        bass(82 + intensity * 3, 0.48 + intensity * 0.035, 0.035 * power);
        rune(330 * pitch, 0.3, 0.021 * power);
        rune(415 * pitch, 0.34, 0.022 * power, 0.075);
        rune(523 * pitch, 0.38, 0.023 * power, 0.15);
        rune(659 * pitch, 0.42, 0.024 * power, 0.225);
        rune(784 * pitch, 0.48, 0.025 * power, 0.3);
        if (intensity >= 6) rune(988 * pitch, 0.52, 0.022 * power, 0.38);
        if (intensity >= 9) rune(1175 * pitch, 0.62, 0.024 * power, 0.46);
        break;
      }
      case 'roundWin':
        bass(98, 0.8, 0.045);
        rune(196, 0.55, 0.028);
        rune(294, 0.52, 0.03, 0.12);
        rune(392, 0.62, 0.032, 0.24);
        rune(587, 0.72, 0.028, 0.4);
        rune(784, 0.9, 0.024, 0.58);
        break;
      case 'matchWin':
        bass(73, 1.1, 0.052);
        rune(146, 0.8, 0.03);
        rune(220, 0.74, 0.032, 0.11);
        rune(294, 0.78, 0.034, 0.23);
        rune(392, 0.84, 0.034, 0.36);
        rune(587, 0.92, 0.03, 0.5);
        rune(784, 1.05, 0.026, 0.66);
        rune(988, 1.2, 0.022, 0.82);
        break;
      case 'eliminate':
        bass(110, 0.56, 0.055);
        tone(220, 0.34, 'triangle', 0.028, 0.02, 147);
        tone(165, 0.38, 'sine', 0.026, 0.14, 82);
        noise(0.28, 0.035, 0.06, 600);
        break;
      case 'turn':
        bass(110, 0.2, 0.03);
        rune(440, 0.26, 0.025);
        rune(660, 0.3, 0.02, 0.1);
        break;
      case 'join':
        bass(146, 0.3, 0.03);
        rune(294, 0.28, 0.025);
        rune(440, 0.32, 0.022, 0.11);
        break;
      case 'click':
        tone(440, 0.045, 'triangle', 0.022);
        break;
      default:
        break;
    }
  }

  function cardSound(card) {
    if (!card) return play('cardPlaceDark');
    if (card.rank === '6') return play('debuffDrawTwo');
    if (card.rank === '7') return play('debuffDrawOne');
    if (card.rank === '8') return play('skip');
    if (card.rank === '9') return play('conduit');
    if (card.rank === 'J') return play('wild');
    if (card.rank === 'A') return play('ace');
    if (card.rank === 'K' && card.suit === 'spades') return play('heavy');
    return play(['hearts','diamonds'].includes(card.suit) ? 'cardPlaceRed' : 'cardPlaceDark');
  }

  function stackSound(cards) {
    if (!Array.isArray(cards) || cards.length < 2) return;
    play('stack');
  }

  function setMuted(v) {
    muted = Boolean(v);
    localStorage.setItem('posledniy_sfx_muted', muted ? '1' : '0');
    updateMuteBtn();
    if (muted) stopAmbient(false);
    else { ensure(); startAmbient(); }
  }
  function toggleMute() { setMuted(!muted); }
  function isMuted() { return muted; }
  function unlock() {
    const c = ensure();
    if (!c) return;
    if (c.state === 'running') {
      unlocked = true;
      startAmbient();
      return;
    }
    c.resume().then(() => {
      unlocked = true;
      startAmbient();
    }).catch(() => {});
  }

  function updateMuteBtn() {
    const btn = $('sfxMuteBtn');
    if (!btn) return;
    btn.textContent = muted ? '🔇 Звук' : '🔊 Звук';
    btn.classList.toggle('is-muted', muted);
    btn.title = muted ? 'Включить звук' : 'Выключить звук';
  }

  // Разблокировка AudioContext по первому жесту пользователя (требование браузеров)
  ['pointerdown', 'keydown', 'touchstart'].forEach(ev => {
    window.addEventListener(ev, () => { if (!unlocked) unlock(); }, { once: true, passive: true });
  });

  return { play, cardSound, stackSound, toggleMute, isMuted, updateMuteBtn, unlock, setAmbient };
})();
const suitGlyph = { clubs: '♣', diamonds: '♦', hearts: '♥', spades: '♠' };
const suitLabel = { clubs: 'трефы', diamonds: 'бубны', hearts: 'червы', spades: 'пики' };
const rankLabel = { J: 'В', Q: 'Д', K: 'К', A: 'Т' };
const handRankOrder = { A: 9, K: 8, Q: 7, J: 6, '10': 5, '9': 4, '8': 3, '7': 2, '6': 1 };
const handSuitOrder = { diamonds: 0, hearts: 1, spades: 2, clubs: 3 };
function cardGrade(card) {
  // Грейд задаётся правилами игры и одинаков для подсветки карты и магического стола.
  if (card.rank === '6' || (card.rank === '9' && card.suit === 'spades')) return 'purple';
  if (card.rank === 'A' || card.rank === 'J' || (card.rank === 'K' && card.suit === 'spades')) return 'gold';
  if (card.rank === '8' || card.rank === '9') return 'blue';
  if (card.rank === '7') return 'yellow';
  return 'red';
}
function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600); }
function cardHTML(card, extra = '', suitOverride = null) {
  // Валет после заказа масти визуально принимает выбранную масть, сохраняя свой золотой грейд.
  const displaySuit = suitOverride && card.rank === 'J' ? suitOverride : card.suit;
  const red = displaySuit === 'hearts' || displaySuit === 'diamonds', rank = rankLabel[card.rank] || card.rank;
  const declaredClass = suitOverride && card.rank === 'J' ? ` declared-suit-${suitOverride}` : '';
  const effect = card.rank === '6' ? 'effect-draw2' : card.rank === '7' ? 'effect-draw1' : card.rank === '8' ? 'effect-skip' : card.rank === '9' ? 'effect-conduit' : card.rank === 'J' ? 'effect-wild' : card.rank === 'A' ? 'effect-ace' : (card.rank === 'K' && card.suit === 'spades') ? 'effect-heavy' : '';
  const mark = card.rank === '9' && card.suit === 'spades' ? '9♠ · НА ЛЮБУЮ' : card.rank === '9' ? 'ПРОВОД · ЛЮБАЯ' : (({'6':'＋2 · ПРОПУСК','7':'＋1','8':'＋1 · ПРОПУСК','J':'МАСТЬ','A':'ТУЗ'})[card.rank] || (card.rank === 'K' && card.suit === 'spades' ? '＋5 · ПРОПУСК' : ''));
  return `<div class="playing-card grade-${cardGrade(card)} ${red ? 'red' : ''}${declaredClass} ${effect} ${extra}" data-card-id="${card.id}"><div>${rank}<br>${suitGlyph[displaySuit]}</div><div class="card-center">${suitGlyph[displaySuit]}</div><div class="corner-bottom">${rank}<br>${suitGlyph[displaySuit]}</div>${mark ? `<span class="card-effect-mark">${mark}</span>` : ''}</div>`;
}
socket.on('connect', () => { $('connection').textContent = 'НА СВЯЗИ'; $('connection').classList.add('online'); });
socket.on('disconnect', () => { $('connection').textContent = 'СВЯЗЬ ПОТЕРЯНА'; $('connection').classList.remove('online'); });
socket.on('joined', data => {
  playerId = data.playerId; localStorage.setItem('posledniy_last_room', data.code);
  $('lobbyScreen').classList.add('hidden'); $('roomScreen').classList.remove('hidden'); $('roomCodeLabel').textContent = data.code;
  SFX.play('join');
  if (data.reconnected) toast('Ты вернулся за свой стол.');
});
socket.on('identity', data => { myProfile = data.profile || null; if (myProfile?.name) $('playerName').value = myProfile.name; document.body.dataset.element = myProfile?.element || 'fire'; });
socket.on('profileUpdated', profile => { myProfile = profile; $('playerName').value = profile.name; document.body.dataset.element = profile.element || 'fire'; toast('Профиль сохранён'); if (!$('profileModal').classList.contains('hidden')) openProfile(profile.profileId); });
function showTableChatMessage(message) {
  const overlay = $('tableChatOverlay');
  if (!overlay) return;
  const player = state?.players?.find(p => p.id === message.playerId);
  overlay.innerHTML = `<b>${escapeHTML(message.name)}</b><span>${escapeHTML(message.text)}</span>`;
  overlay.style.setProperty('--chat-player-color', player?.color || '#c8f169');
  overlay.classList.remove('hidden', 'show');
  void overlay.offsetWidth;
  overlay.classList.add('show');
  clearTimeout(tableChatTimer);
  tableChatTimer = setTimeout(() => {
    overlay.classList.remove('show');
    overlay.classList.add('hidden');
  }, 3000);
}
$('chatForm')?.addEventListener('submit', event => {
  event.preventDefault();
  const input = $('chatInput'); const message = input.value.trim();
  if (!message) return;
  socket.emit('chatMessage', message); input.value = ''; input.focus();
});
// Единый сценический стиль стола: пользовательские варианты оформления отключены.
document.body.dataset.theme = 'stage';

socket.on('state', s => {
  const prev = lastStreak; previousState = state;
  SFX.setAmbient(s.phase === 'playing');
  if (previousState && s.deckCount < previousState.deckCount) {
    $('deckPile')?.classList.remove('deck-draw-flash'); void $('deckPile')?.offsetWidth;
    $('deckPile')?.classList.add('deck-draw-flash');
    setTimeout(() => $('deckPile')?.classList.remove('deck-draw-flash'), 650);
  }
  if (s.log?.some(line => line.includes('КОЛОДА ПЕРЕВЕРНУТА')) &&
      !previousState?.log?.some(line => line.includes('КОЛОДА ПЕРЕВЕРНУТА'))) {
    $('deckPile')?.classList.add('deck-shuffle-flip');
    setTimeout(() => $('deckPile')?.classList.remove('deck-shuffle-flip'), 1100);
  }
  if (previousState?.phase === 'roundEnd' && s.phase === 'playing') {
    selected = []; selectedSuit = null; $('suitPicker').classList.add('hidden');
    $('feltTable').classList.remove('player-color-lit', 'card-led-flash');
    clearTimeout(tableLedTimer);
  }
  const oldIds = new Set((previousState?.hand || []).map(c => c.id));
  if (previousState && s.hand && previousState.hand && s.hand.length < previousState.hand.length) selected = [];
  newlyDrawnCardIds = new Set((s.hand || []).filter(c => !oldIds.has(c.id)).map(c => c.id));
  const discardChanged = previousState?.discard?.[0]?.id !== s.discard?.[0]?.id && Boolean(s.discard?.[0]);
  const previousActor = previousState?.players?.find(p => p.id === previousState?.currentPlayer);
  const playedCards = Array.isArray(s.lastPlayedCards) && s.lastPlayedCards.length ? s.lastPlayedCards : null;
  const playedBy = s.lastPlayedBy || previousActor?.id;
  const wasMyTurn = previousState?.isMyTurn;
  if (discardChanged && !playedCards) showCardImpact(s.discard[0]);
  state = s; if (myProfile?.profileId) { const mine = s.players.find(p => p.profileId === myProfile.profileId); if (mine) myProfile = { ...myProfile, ...mine }; } render();
  if (previousState?.phase === 'playing' && s.phase === 'roundEnd') SFX.play('roundWin');
  if (previousState?.phase !== 'finished' && s.phase === 'finished') SFX.play('matchWin');
  if (previousState?.phase === 'playing' && ['roundEnd','finished'].includes(s.phase)) showEliminationEffects(previousState, s);
  if (previousState?.phase === 'lobby' && s.phase === 'playing') { SFX.play('deal'); showMatchIntro(s); }
  // Последовательная анимация нескольких карт (шестёрки, девятки и т.д.)
  if (playedCards && playedBy) {
    animateCardSequence(playedBy, playedCards);
  } else if (discardChanged && previousActor) {
    animateCardPlay(previousActor.id, s.discard[0]);
    if (s.discard?.[0]) SFX.cardSound(s.discard[0]);
  }
  animateDraws(previousState, s);
  if (newlyDrawnCardIds.size) SFX.play('draw');
  const current = s.streak;
  if (current && current.count >= 2 && (!prev || prev.playerId !== current.playerId || current.count > prev.count)) {
    const player = s.players.find(p => p.id === current.playerId); const name = player?.name || 'Игрок';
    const text = current.count === 2 ? `${name} ДЕЛАЕТ ДАБЛСТРИК` : current.count === 3 ? `${name} ДЕЛАЕТ ТРИПЛСТРИК` : current.count === 4 ? `${name} ДЕЛАЕТ УЛЬТАСТРИК` : `${name} УЛЬТУЕТ ×${current.count}`;
    showStreak(text, current.count, player?.streakStyle || 'blue', player?.element || 'fire');
    SFX.play('streak', current.count);
  }
  // Звук «твой ход»
  if (!wasMyTurn && s.isMyTurn && s.phase === 'playing') SFX.play('turn');
  lastStreak = current ? { ...current } : null;
});
socket.on('chatUpdate', messages => {
  const previousIds = new Set((state?.chat || []).map(message => message.id));
  const newMessages = messages.filter(message => !previousIds.has(message.id));
  if (state) state.chat = messages;
  newMessages.forEach(showTableChatMessage);
});
socket.on('leftRoom', () => { state = null; previousState = null; playerId = null; $('roomScreen').classList.add('hidden'); $('lobbyScreen').classList.remove('hidden'); document.body.classList.remove('in-game'); toast('Ты покинул стол.'); });
socket.on('errorMessage', msg => { SFX.play('error'); toast(msg); });
socket.on('statsData', data => { statsData = data; myProfile = data.me || myProfile; renderStats(); });
if (tgUser) { $('playerName').value = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ').slice(0, 24) || 'Игрок'; $('telegramBadge').classList.remove('hidden'); }
$('sfxMuteBtn').onclick = () => { SFX.toggleMute(); SFX.play('click'); };
SFX.updateMuteBtn();
const launchMode = mode => { SFX.play('ui'); socket.emit('createRoom', { name: $('playerName').value.trim() || tgUser?.first_name || 'Игрок', mode }); };
$('playDuelBtn').onclick = () => launchMode('duel');
$('playKubrikBtn').onclick = () => launchMode('kubrik');
$('playQuickBtn').onclick = () => launchMode('kubrik');
$('joinBtn').onclick = () => { SFX.play('ui'); socket.emit('joinRoom', { code: $('roomCode').value.trim().toUpperCase(), name: $('playerName').value.trim() || tgUser?.first_name || 'Игрок' }); };
const inviteRoomFromUrl = new URLSearchParams(location.search).get('room');
if (inviteRoomFromUrl) { $('roomCode').value = inviteRoomFromUrl.toUpperCase(); setTimeout(() => $('joinBtn').click(), 700); }
$('roomCode').addEventListener('input', e => e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''));
$('inviteBtn').onclick = () => {
  SFX.play('click');
  const code = state?.code || $('roomCodeLabel').textContent; if (!code || code === '------') return toast('Сначала создай комнату.');
  const deepLink = appConfig.botUsername ? `https://t.me/${appConfig.botUsername}?start=join_${code}` : `${location.origin}/?room=${code}`;
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(deepLink)}&text=${encodeURIComponent(`Присоединяйся к моему столу «Последний на кону»! Код: ${code}`)}`;
  if (tg?.openTelegramLink) tg.openTelegramLink(shareUrl); else if (navigator.share) navigator.share({ title: 'Последний на кону', text: `Присоединяйся к столу! Код: ${code}`, url: deepLink }).catch(() => window.open(shareUrl, '_blank')); else window.open(shareUrl, '_blank');
};
$('copyCodeBtn').onclick = async () => { SFX.play('click'); try { await navigator.clipboard.writeText(state?.code || $('roomCodeLabel').textContent); toast('Код комнаты скопирован'); } catch { toast('Код комнаты: ' + (state?.code || '')); } };
$('addBotBtn').onclick = () => { SFX.play('click'); socket.emit('addBot', { difficulty: $('botDifficulty')?.value || 'normal' }); };
$('startBtn').onclick = () => { SFX.play('ui'); socket.emit('startGame'); };
$('nextRoundBtn').onclick = () => { if (state?.isReadyNextRound) return; SFX.play('ui'); socket.emit('readyNextRound'); };
const leaveMatch = () => { if (confirm('Покинуть этот матч? Если партия уже началась, это будет считаться выбыванием.')) { VoiceChat.stop(); socket.emit('leaveRoom'); } };
// Единый делегированный click для мыши и touch. pointerup на iOS/Telegram
// WebView мог теряться/дублироваться на веерных transform-картах, из-за чего
// выделение сбрасывалось до нажатия «Сыграть выбранные».
$('handCards').addEventListener('click', e => {
  const target = e.target instanceof Element ? e.target : null;
  const cardEl = target?.closest('.playing-card[data-card-id]');
  if (!cardEl || !state?.isMyTurn || state.phase !== 'playing') return;
  const cardId = String(cardEl.dataset.cardId || '');
  const card = state.hand.find(item => String(item.id) === cardId);
  if (!card) return;
  e.preventDefault();
  e.stopPropagation();
  const alreadySelected = selected.some(x => String(x) === cardId);
  selected = alreadySelected
    ? selected.filter(x => String(x) !== cardId)
    : [...selected, card.id];
  selectedSuit = null;
  SFX.play('select');
  $('suitPicker').classList.add('hidden');
  renderHand();
});
$('leaveRoomBtn').onclick = leaveMatch; $('leaveGameBtn').onclick = leaveMatch;
$('drawBtn').onclick = () => requestDrawFromDeck();
function requestDrawFromDeck() {
  if (!state || !canDrawFromDeck(state)) return;
  selected = []; SFX.play('draw'); socket.emit('drawCards');
}
function canDrawFromDeck(s) {
  return Boolean(s.isMyTurn && s.phase === 'playing' && !s.hasDrawnThisTurn && !s.roundFirstMovePending && !s.initialOpeningPending && !s.needsSuitChoice && s.deckCount > 0);
}
$('deckPile').addEventListener('click', requestDrawFromDeck);
$('deckPile').addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && canDrawFromDeck(state || {})) { e.preventDefault(); requestDrawFromDeck(); } });
$('passBtn').onclick = () => { selected = []; SFX.play('skip'); socket.emit('passTurn'); };
$('clearBtn').onclick = () => { selected = []; selectedSuit = null; SFX.play('click'); renderHand(); };
function selectionNeedsJackSuit() {
  // Девятки открывают проводники по порядку выбора карт.
  // Валет, который является картой, проведённой через девятку, НЕ заказывает масть.
  let pendingConductors = 0;
  const cards = selected.map(id => state.hand.find(c => c.id === id)).filter(Boolean);
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    if (card.rank === '9') { pendingConductors++; continue; }
    if (pendingConductors > 0) {
      pendingConductors--;
      // Дополнительные карты того же номинала — группа, проведённая через этот проводник.
      while (i + 1 < cards.length && cards[i + 1].rank === card.rank) i++;
      continue;
    }
    if (card.rank === 'J') return true;
  }
  return false;
}
$('playBtn').onclick = () => {
  const selectedIds = [...new Set(selected.map(String))];
  if (!selectedIds.length) return toast('Сначала выберите карты в руке.');
  const chosen = selectedIds.map(id => state?.hand?.find(card => String(card.id) === id)).filter(Boolean);
  if (chosen.length !== selectedIds.length) { selected = chosen.map(card => card.id); renderHand(); return toast('Обновил выбор карт. Проверь выделение и повтори ход.'); }
  if (!chosen.length) return toast('Выбранная карта больше не находится в руке. Выберите её ещё раз.');
  // При стартовом ходе старшая бубна должна идти первой независимо от порядка нажатий.
  if (state?.initialOpeningPending && state?.openingCardId) {
    const openingIndex = chosen.findIndex(card => String(card.id) === String(state.openingCardId));
    if (openingIndex >= 0) chosen.unshift(...chosen.splice(openingIndex, 1));
  }
  socket.emit('playCards', { cardIds: chosen.map(card => card.id), declaredSuit: null });
  // Не очищаем выбор до подтверждения сервера: при отказе игрок не теряет выделенные карты.
  selected = chosen.map(card => card.id); selectedSuit = null; $('suitPicker').classList.add('hidden');
};
document.querySelectorAll('.suit-picker button').forEach(btn => btn.onclick = () => {
  selectedSuit = btn.dataset.suit; $('suitPicker').classList.add('hidden');
  toast('Заказана масть ' + suitLabel[selectedSuit]); socket.emit('chooseSuit', { suit: selectedSuit }); selectedSuit = null;
});
$('statsBtn').onclick = () => { $('statsModal').classList.remove('hidden'); $('statsModal').dataset.element = myProfile?.element || 'fire'; showStatsHome(); socket.emit('requestStats'); };
$('openDuelRanking').onclick = () => showStatsView('duel');
$('openElementRanking').onclick = () => showStatsView('elements');
$('backFromDuel').onclick = showStatsHome; $('backFromElements').onclick = showStatsHome;
$('profileBtn').onclick = () => openProfile(myProfile?.profileId);
$('closeProfileBtn').onclick = () => $('profileModal').classList.add('hidden');
$('closeQuickProfileBtn').onclick = () => $('quickProfileModal').classList.add('hidden');
$('quickProfileModal').addEventListener('click', e => { if (e.target === $('quickProfileModal')) $('quickProfileModal').classList.add('hidden'); });
$('quickProfileOpenBtn').onclick = () => { $('quickProfileModal').classList.add('hidden'); openProfile(selectedProfileId); };
$('profileModal').addEventListener('click', e => { if (e.target === $('profileModal')) $('profileModal').classList.add('hidden'); });
$('profileAvatarFile').addEventListener('change', e => {
  const file = e.target.files?.[0]; if (!file) return;
  if (!file.type.startsWith('image/')) return toast('Выбери файл изображения.');
  if (file.size > 700 * 1024) { e.target.value = ''; return toast('Файл должен быть меньше 700 КБ.'); }
  const reader = new FileReader(); reader.onload = () => { uploadedAvatar = String(reader.result || ''); toast('Аватар загружен — сохрани профиль.'); }; reader.readAsDataURL(file);
});
function updateStreakStylePreview(profile = myProfile || {}) {
  const preview = $('streakStylePreview'); if (!preview) return;
  const color = ['green','blue','purple','orange','cyan','gold'].includes(profile.ratingColor) ? profile.ratingColor : 'green';
  preview.className = `streak-style-preview streak-color-${color}`;
  const total = Number(profile.duelRating ?? profile.rating ?? 0);
  preview.querySelector('span').textContent = `СТРИК · ${total} РЕЙТИНГА`;
}

$('saveProfileBtn').onclick = () => {
  const bio = $('profileBioInput').value.trim();
  if (bio && bio.split(/\s+/).length > 20) return toast('Описание — максимум 20 слов.');
  socket.emit('updateProfile', { name: $('profileNameInput').value.trim(), bio, avatarUrl: uploadedAvatar || myProfile?.photoUrl || '' });
};
$('closeStatsBtn').onclick = () => $('statsModal').classList.add('hidden');
$('statsModal').addEventListener('click', e => { if (e.target === $('statsModal')) $('statsModal').classList.add('hidden'); });
function showCardImpact(card) {
  const el = $('impactFlash'); if (!el) return;
  const effects = {
    '6': ['＋2 КАРТЫ', 'ПРОКЛЯТИЕ ДОБОРА', 'DEBUFF', 'impact-heavy'],
    '7': ['＋1 КАРТА', 'ПРИТЯЖЕНИЕ КОЛОДЫ', 'DEBUFF', 'impact-draw'],
    '8': ['＋1 КАРТА', 'ОТКАЗ ОТ ХОДА', 'DEBUFF', 'impact-skip'],
    '9': ['ПРОВОДНИК', 'ОТКРЫТАЯ ДОРОГА', 'ЭФФЕКТ', 'impact-conduit'],
    'J': ['ЗАКАЗ МАСТИ', 'МАГИЧЕСКАЯ ВОЛЯ', 'СКИЛЛ', 'impact-wild'],
    'A': ['ПРОПУСК', 'ПОРАЖЕНИЕ ХОДА', 'DEBUFF', 'impact-ace']
  };
  const info = (card.rank === 'K' && card.suit === 'spades')
    ? ['＋5 КАРТ', 'СМЕРТЕЛЬНЫЙ ПРОПУСК', 'DEBUFF', 'impact-heavy']
    : (card.rank === '9' && card.suit === 'spades')
      ? ['НА ЛЮБУЮ МАСТЬ', 'ПИКОВЫЙ ПРОВОДНИК', 'СКИЛЛ', 'impact-conduit']
      : effects[card.rank];
  showTableFog(card);
  if (!info) return;
  const suitName = suitLabel[card.suit] ? ` · ${suitLabel[card.suit]}` : '';
  el.innerHTML = `<span class="impact-rpg-sigil">${info[2]}</span><span class="impact-rpg-copy"><b>${escapeHTML(info[0])}</b><small>${escapeHTML(info[1])}${suitName}</small></span><span class="impact-rpg-slash">×</span>`;
  el.className = `impact-flash ${info[3]} grade-${cardGrade(card)}`;
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(el._timer); el._timer = setTimeout(() => el.classList.remove('show'), 1250);
}
function showStreak(text, count = 2, style = 'blue', element = 'fire') {
  const level = Math.max(2, Math.min(Number(count) || 2, 10));
  const el = $('streakFlash');
  const table = $('feltTable');
  element = ['fire','water','earth','air'].includes(element) ? element : 'fire';
  const elementMeta = { fire: ['🔥','fire'], water: ['💧','water'], earth: ['🪨','earth'], air: ['🌪️','air'] }[element];
  const elementalArt = {
    water: `<span class="streak-element-art water-art" aria-hidden="true"><i></i><i></i><i></i><b>〰</b></span>`,
    earth: `<span class="streak-element-art earth-art" aria-hidden="true"><i></i><i></i><i></i><b>◆</b></span>`,
    air: `<span class="streak-element-art air-art" aria-hidden="true"><i></i><i></i><i></i><b>〰</b></span>`
  };
  el.innerHTML = element === 'fire'
    ? `<span class="streak-flame-core" aria-hidden="true"></span><strong class="streak-multiplier" aria-label="Стрик ×${level}">×${level}</strong>`
    : `${elementalArt[element] || elementalArt.air}<strong class="streak-multiplier" aria-label="Стрик ×${level}">×${level}</strong>`;
  const palette = { blue: ['#54aaff','#1678ff'], red: ['#ff6868','#ed1838'], green: ['#65efaa','#13b96c'] };
  const chosen = palette[style] || palette.blue;
  const intensity = Math.min(2.8, 0.72 + (level - 1) * 0.23);
  el.dataset.element = elementMeta[1];
  const elementColors = { fire: chosen[0], water: '#55baff', earth: '#a8c46a', air: '#d8eaff' };
  el.style.setProperty('--streak-player-color', elementColors[elementMeta[1]] || chosen[0]);
  el.style.setProperty('--streak-heat', chosen[1]);
  el.style.setProperty('--streak-power', String(intensity));
  el.style.setProperty('--streak-brightness', String(1 + (level - 1) * 0.17));
  el.style.setProperty('--streak-level', String(level));
  el.className = `streak-flash streak-level-${level}`;
  if (table) {
    table.querySelectorAll('.element-streak').forEach(n => n.remove());
    const effect = document.createElement('div');
    effect.className = 'element-streak'; effect.dataset.element = element;
    effect.setAttribute('aria-hidden','true');
    effect.style.setProperty('--ec', elementColors[element]);
    const runes = {earth:'ᛟ', water:'ᛚ', air:'ᚨ', fire:'ᚲ'};
    effect.innerHTML = `<span class="halo"></span><span class="rune">${runes[element]}</span>` + Array.from({length:Math.min(24, 8+level*2)},(_,i)=>{
      const a=i*2.39996, r=65+(i%5)*24;
      return `<i class="mote" style="--dx:${Math.cos(a)*r}px;--dy:${Math.sin(a)*r}px;--delay:${(i%5)*0.06}s"></i>`;
    }).join('');
    table.appendChild(effect);
    setTimeout(()=>effect.remove(), 2900);
    table.classList.remove('streak-table-active');
    table.dataset.streakLevel = String(level);
    void table.offsetWidth;
    table.classList.add('streak-table-active');
  }
  void el.offsetWidth;
  el.classList.add('show');
  clearTimeout(streakTimer);
  streakTimer = setTimeout(() => {
    el.classList.remove('show');
    if (table) table.classList.remove('streak-table-active');
  }, 2600);
}
function showTableFog(card) {
  const fog = $('tableFog'); if (!fog || !card) return;
  fog.className = `table-fog fog-grade-${cardGrade(card)}`;
  const gradeColor = ({ gold: '#ffd45a', purple: '#bd78ff', blue: '#54aaff', yellow: '#ffe45c', red: '#ff5364' })[cardGrade(card)];
  fog.style.setProperty('--table-led-color', gradeColor); void fog.offsetWidth; fog.classList.add('active');
  clearTimeout(fog._timer); fog._timer = setTimeout(() => { fog.className = 'table-fog'; }, 1450);
}
function lightTableForCard(playerId, card) {
  const table = $('feltTable');
  if (!table || !card) return;
  const player = state?.players?.find(p => p.id === playerId);
  if (player?.color) table.style.setProperty('--table-player-color', player.color);
  const element = ['fire','water','earth','air'].includes(player?.element) ? player.element : 'fire';
  table.dataset.activeElement = element;
  table.style.setProperty('--active-element-color', ({fire:'#ff7138',water:'#55baff',earth:'#a8c46a',air:'#d8eaff'})[element]);
  table.classList.add('player-color-lit');
  const ledColor = ({ gold: '#ffd45a', purple: '#bd78ff', blue: '#54aaff', yellow: '#ffe45c', red: '#ff5364' })[cardGrade(card)];
  table.style.setProperty('--table-led-color', ledColor);
  table.classList.remove('card-led-flash');
  void table.offsetWidth;
  table.classList.add('card-led-flash');
  clearTimeout(tableLedTimer);
  tableLedTimer = setTimeout(() => table.classList.remove('card-led-flash'), 900);
}
function showMatchIntro(s) {
  const overlay = $('matchIntro'); if (!overlay) return;
  $('introMode').textContent = s.mode === 'duel' ? 'ДУЭЛЬ · 1 НА 1' : 'ОБЩИЙ КУБРИК';
  const players = Array.isArray(s.players) ? s.players : [];
  const list = $('introPlayers');
  clearTimeout(introTimer);
  overlay.classList.remove('hidden'); overlay.classList.remove('intro-out'); void overlay.offsetWidth; overlay.classList.add('intro-in');
  let index = 0;
  const championElement = s.championElement || s.seasonChampionElement || null;
  function closeIntro() {
    overlay.classList.add('intro-out');
    introTimer = setTimeout(() => { overlay.classList.add('hidden'); overlay.classList.remove('intro-in', 'intro-out'); }, 600);
  }
  function introduceNext() {
    if (index >= players.length) return closeIntro();
    const player = players[index];
    const avatar = player.photoUrl
      ? `<img src="${escapeHTML(player.photoUrl)}" alt="">`
      : `<span>${player.isBot ? '◈' : escapeHTML((player.name || 'И').slice(0,1).toUpperCase())}</span>`;
    const element = ['fire','water','earth','air'].includes(player.element) ? player.element : 'fire';
    const elementMeta = { fire: ['🔥','ОГОНЬ','#ff7138'], water: ['🌊','ВОДА','#55baff'], earth: ['🪨','ЗЕМЛЯ','#a8c46a'], air: ['🌪️','ВОЗДУХ','#d8eaff'] }[element];
    const isChampionFaction = Boolean(championElement && element === championElement);
    const medals = Array.isArray(player.achievements) ? player.achievements : [];
    const medalStrip = medals.length
      ? `<div class="intro-medal-strip">${medals.slice(0, 4).map(m => `<img src="/medal-${encodeURIComponent(m.icon || m.id)}.svg" alt="${escapeHTML(m.title)}" title="${escapeHTML(m.title)} — ${escapeHTML(m.description || '')}">`).join('')}${medals.length > 4 ? `<span>+${medals.length - 4}</span>` : ''}</div>`
      : '<div class="intro-no-medals">Медали пока не получены</div>';
    const championMark = isChampionFaction ? '<div class="intro-champion-mark">♛ ЧЕМПИОНСКАЯ СТИХИЯ</div>' : '';
    list.innerHTML = `<article class="intro-sequence-card profile-phase element-${element}"><div class="intro-element-aura" aria-hidden="true"><i></i><i></i><i></i><b>${elementMeta[0]}</b></div><div class="intro-element-label"><b>${escapeHTML(player.elementSymbol || 'ᚲ')}</b> ${elementMeta[1]}</div><div class="intro-avatar">${avatar}</div><div class="intro-sequence-copy"><div class="intro-profile-copy"><b>${escapeHTML(player.name || 'Игрок')}</b>${championMark}<p>${escapeHTML(player.bio || 'Без описания')}</p><p>✦ MVP раундов: ${Number(player.mvpRounds) || 0}</p>${medalStrip}<div class="intro-player-stats"><div><b>${player.rankPosition ? '#' + Number(player.rankPosition) : '—'}</b><span>МИРОВОЕ МЕСТО</span></div><div><b>${Number(player.duelRating ?? player.rating) || 0}</b><span>РЕЙТИНГ 1×1</span></div><div><b>${Number(player.mvpRounds) || 0}</b><span>MVP</span></div></div></div></div></article>`;
    overlay.dataset.element = element;
    overlay.style.setProperty('--intro-element-color', elementMeta[2]);
    const card = list.firstElementChild;
    card.style.setProperty('--player-color', elementMeta[2]);
    SFX.play('introAvatar');
    const copy = card.querySelector('.intro-sequence-copy');
    copy.classList.remove('intro-copy-in'); void copy.offsetWidth; copy.classList.add('intro-copy-in');
    // Полный экран участника остаётся достаточно долго, чтобы спокойно прочитать профиль и показатели.
    introTimer = setTimeout(() => { index++; introduceNext(); }, 5200);
  }
  if (players.length) introduceNext();
  else closeIntro();
}
function findProfile(profileId) {
  return profileId === myProfile?.profileId ? myProfile : (state?.players?.find(p => p.profileId === profileId) || statsData?.leaderboard?.find(p => p.profileId === profileId) || statsData?.friends?.find(p => p.profileId === profileId));
}
function openQuickProfile(profileId) {
  const profile = findProfile(profileId); if (!profile) return toast('Профиль пока недоступен.');
  selectedProfileId = profileId;
  $('quickProfileModal').dataset.element = profile.element || 'fire';
  $('quickProfileName').textContent = profile.name || 'Игрок';
  $('quickProfileBio').textContent = profile.bio || 'Пока ничего не рассказал о себе.';
  renderMedalShelf($('quickProfileMedals'), profile.achievements || []);
  $('quickProfileAvatar').innerHTML = profile.photoUrl ? `<img src="${escapeHTML(profile.photoUrl)}" alt="">` : escapeHTML((profile.name || 'И').slice(0,1).toUpperCase());
  $('quickProfileModal').classList.remove('hidden');
}
function renderMedalShelf(target, medals = []) {
  if (!target) return;
  const earned = Array.isArray(medals) ? medals : [];
  target.innerHTML = earned.length
    ? earned.map(m => `<button type="button" class="medal-mini medal-button" title="${escapeHTML(m.title)} — ${escapeHTML(m.description || '')}" aria-label="${escapeHTML(m.title)}"><img src="/medal-${encodeURIComponent(m.icon || m.id)}.svg" alt="${escapeHTML(m.title)}"></button>`).join('')
    : '<span class="medal-empty">Нет медалей</span>';
  target.querySelectorAll('button').forEach((btn, i) => btn.onclick = () => {
    const m = earned[i]; const panel = document.createElement('dialog');
    panel.className = 'medal-detail';
    panel.innerHTML = `<img src="/medal-${encodeURIComponent(m.icon || m.id)}.svg" alt=""><h3>${escapeHTML(m.title)}</h3><p>${escapeHTML(m.description || '')}</p><button>Закрыть</button>`;
    document.body.appendChild(panel); panel.querySelector('button').onclick = () => panel.close();
    panel.onclose = () => panel.remove(); panel.showModal();
  });
}
function showAchievementUnlock(medal) {
  const host = $('achievementToast'); if (!host || !medal) return;
  $('achievementToastTitle').textContent = medal.title || 'Новое достижение';
  $('achievementToastDescription').textContent = medal.description || 'Медаль добавлена в профиль';
  $('achievementToastIcon').src = `/medal-${encodeURIComponent(medal.icon || medal.id)}.svg`;
  host.classList.remove('hidden', 'achievement-out');
  void host.offsetWidth; host.classList.add('achievement-in');
  SFX.play('achievement');
  clearTimeout(window.achievementToastTimer);
  window.achievementToastTimer = setTimeout(() => { host.classList.remove('achievement-in'); host.classList.add('achievement-out'); setTimeout(() => host.classList.add('hidden'), 500); }, 4400);
  if (myProfile) { myProfile.achievements = [...(myProfile.achievements || []).filter(x => x.id !== medal.id), medal]; }
}
socket.on('achievementUnlocked', medal => showAchievementUnlock(medal));
function openProfile(profileId) {
  let profile = profileId === myProfile?.profileId ? myProfile : (state?.players?.find(p => p.profileId === profileId) || statsData?.leaderboard?.find(p => p.profileId === profileId) || statsData?.friends?.find(p => p.profileId === profileId));
  if (!profile) { if (profileId === myProfile?.profileId) profile = myProfile; else return toast('Профиль пока недоступен.'); }
  const isMine = profile.profileId && profile.profileId === myProfile?.profileId;
  $('profileModal').dataset.element = profile.element || 'fire';
  $('profileName').textContent = profile.name || 'Игрок';
  $('profileTelegram').textContent = profile.username ? `@${profile.username}` : (profile.isBot ? 'Компьютерный соперник' : '');
  $('profileBio').textContent = profile.bio || 'Пока ничего не рассказал о себе.';
  renderMedalShelf($('profileMedals'), profile.achievements || []);
  $('profileAvatar').innerHTML = profile.photoUrl ? `<img src="${escapeHTML(profile.photoUrl)}" alt="">` : escapeHTML((profile.name || 'И').slice(0,1).toUpperCase());
  $('profileEdit').classList.toggle('hidden', !isMine);
  if (isMine) { $('profileNameInput').value = profile.name || ''; $('profileBioInput').value = profile.bio || ''; const elMeta = {fire:'🔥 Огонь',water:'💧 Вода',earth:'🪨 Земля',air:'🌪️ Воздух'}; $('profileElementName').textContent = elMeta[profile.element || 'fire']; updateStreakStylePreview(profile); uploadedAvatar = ''; $('profileAvatarFile').value = ''; }
  $('profileModal').classList.remove('hidden');
}
function render() {
  if (!state) return;
  $('roomCodeLabel').textContent = state.code; $('playerCount').textContent = `${state.players.length}/${state.mode === 'duel' ? 2 : 8}`; $('deckLabel').textContent = `В КОЛОДЕ ${state.deckCount}`;
  $('lobbyControls').classList.toggle('hidden', state.phase !== 'lobby'); $('startBtn').disabled = state.players.length < 2; $('addBotBtn').disabled = state.players.length >= (state.mode === 'duel' ? 2 : 8); $('modeNote').textContent = state.mode === 'duel' ? 'Дуэль · строго 1 на 1.' : 'Общий кубрик · от 2 до 8 игроков.'; 
  const me = state.players.find(p => p.id === state.meId);
  const playerColorMarkup = `<span class="rating-color-chip" style="--rating-color:${escapeHTML(me?.color || '#42e58b')}">${escapeHTML(me?.ratingColorName || 'Зелёный')} · ${Number(me?.duelRating ?? me?.rating ?? 0)} рейтинга</span>`;
  if (playerColorMarkup !== lastPlayerColorMarkup) { $('playerColorOptions').innerHTML = playerColorMarkup; lastPlayerColorMarkup = playerColorMarkup; }
  const playerMarkup = p => {
    const avatar = p.photoUrl ? `<img src="${escapeHTML(p.photoUrl)}" alt="">` : (p.isBot ? '◈' : escapeHTML(p.name.slice(0,1).toUpperCase()));
    const streak = p.currentStreak >= 2 ? `<span class="player-streak streak-level-${Math.min(p.currentStreak, 10)} streak-color-${['green','blue','purple','orange','cyan','gold'].includes(p.streakStyle) ? p.streakStyle : 'green'} element-${p.element || 'fire'}" style="--streak-power:${Math.min(10,p.currentStreak)}">${({fire:'🔥',water:'💧',earth:'🪨',air:'🌪️'})[p.element || 'fire']} ×${p.currentStreak}</span>` : '';
    const previousCount = previousState?.players?.find(old => old.id === p.id)?.handCount;
    const gained = previousCount !== undefined && p.handCount > previousCount;
    const backs = state.phase === 'playing' && p.id !== state.meId && !p.eliminated ? `<div class="opponent-hand" aria-label="${p.handCount} карт на руке">${Array.from({length:Math.min(p.handCount,7)},(_,i)=>`<span class="mini-back" style="--back-index:${i}"><i>♠</i></span>`).join('')}<b>${p.handCount}</b></div>` : '';
    return { avatar, streak, gained, backs };
  };
  const playersMarkup = state.players.map(p => {
    const v = playerMarkup(p);
    return `<div class="player-row element-${p.element || 'fire'} ${p.isCurrent ? 'current' : ''} ${p.eliminated ? 'out' : ''} ${v.gained ? 'cards-gained' : ''}" style="--player-color:${escapeHTML(p.color || '#87ffd0')}"><div class="shield-avatar-wrap shield-stage-${Math.min(6,Math.floor((121-Math.max(0,p.shieldHp ?? 121))/20))}" style="--shield-color:${escapeHTML(p.color || '#87ffd0')};--shield-hp:${Math.max(0, p.shieldHp ?? 121)}"><button class="player-avatar profile-click" data-profile-id="${p.profileId || ''}">${v.avatar}</button><span class="shield-ring"></span><small class="shield-hp-label">${Math.max(0,p.shieldHp ?? 121)} HP</small></div><div class="player-main"><div class="player-name">${p.elementSymbol || "ᚲ"} ${escapeHTML(p.name)} ${p.id === state.meId ? '<small>(ты)</small>' : ''} ${v.streak}</div><div class="player-meta">${p.eliminated ? 'ВЫБЫЛ' : p.isBot ? 'КОМПЬЮТЕР' : state.phase === 'roundEnd' ? (p.readyNextRound ? 'ГОТОВ К РАУНДУ' : 'ОЖИДАЕТ') : p.isCurrent ? 'ХОДИТ СЕЙЧАС' : `${p.handCount} карт`} · макс. стрик ${p.maxStreak || 0}</div></div>${v.backs}<div class="player-score">${p.points} оч.</div></div>`;
  }).join('');
  if (playersMarkup !== lastPlayersMarkup) { $('playersList').innerHTML = playersMarkup; lastPlayersMarkup = playersMarkup; }
  const opponents = state.players.filter(p => p.id !== state.meId && !p.eliminated);
  const seatClasses = ['seat-top-left','seat-top','seat-top-right','seat-right','seat-bottom-right','seat-bottom-left','seat-left'];
  const seatsMarkup = !['roundEnd','finished'].includes(state.phase) ? opponents.map((p,i) => {
    const v = playerMarkup(p);
    return `<div class="table-seat element-${p.element || 'fire'} ${seatClasses[i % seatClasses.length]} ${p.isCurrent ? 'seat-active' : ''} ${v.gained ? 'seat-gained' : ''}" style="--player-color:${escapeHTML(p.color || '#87ffd0')}" data-player-id="${p.id}" data-profile-id="${p.profileId || ''}"><div class="shield-avatar-wrap seat-shield shield-stage-${Math.min(6,Math.floor((121-Math.max(0,p.shieldHp ?? 121))/20))}" style="--shield-color:${escapeHTML(p.color || '#87ffd0')};--shield-hp:${Math.max(0,p.shieldHp ?? 121)}"><button class="seat-avatar profile-click" data-profile-id="${p.profileId || ''}">${v.avatar}</button><span class="shield-ring"></span><small class="seat-shield-hp">${Math.max(0,p.shieldHp ?? 121)} HP</small></div><div class="seat-details"><b>${p.elementSymbol || "ᚲ"} ${escapeHTML(p.name)}</b><small>${p.isBot ? 'БОТ' : 'ИГРОК'}${state.phase === 'roundEnd' && !p.eliminated ? (p.readyNextRound ? ' · ГОТОВ' : ' · ОЖИДАЕТ') : p.isCurrent ? ' · ХОДИТ' : ''}</small><strong class="seat-score">${p.points || 0} оч.</strong><div class="seat-cards" aria-label="${p.handCount} карт">${Array.from({length:Math.min(p.handCount,7)},(_,n)=>`<i style="--back-index:${n}">♠</i>`).join('')}<strong>${p.handCount}</strong></div></div></div>`;
  }).join('') : '';
  if (seatsMarkup !== lastSeatsMarkup) { $('tableSeats').innerHTML = seatsMarkup; lastSeatsMarkup = seatsMarkup; }

  document.body.classList.toggle('in-game', state.phase === 'playing');
  const winnerAura = state.roundColor && ['roundEnd', 'finished'].includes(state.phase);
  $('feltTable').classList.toggle('round-winner-glow', Boolean(winnerAura));
  if (winnerAura) $('feltTable').style.setProperty('--round-winner-color', state.roundColor);
  else $('feltTable').style.removeProperty('--round-winner-color');
  $('deckCountOnTable').textContent = state.deckCount;
  $('deckPile').classList.toggle('deck-empty', state.deckCount <= 0);
  const deckCanDraw = canDrawFromDeck(state);
  $('deckPile').classList.toggle('deck-draw-available', deckCanDraw);
  $('deckPile').setAttribute('aria-disabled', String(!deckCanDraw));
  $('deckPile').setAttribute('tabindex', deckCanDraw ? '0' : '-1');
  $('deckPile').setAttribute('role', 'button');
  $('deckPile').setAttribute('aria-label', deckCanDraw ? 'Взять карту из колоды' : 'Сейчас нельзя брать карту');
  $('phaseLabel').textContent = state.phase === 'lobby' ? 'ОЖИДАНИЕ ИГРОКОВ' : state.phase === 'playing' ? 'ИДЁТ ПАРТИЯ' : state.phase === 'roundEnd' ? 'РАУНД ЗАВЕРШЁН' : 'МАТЧ ЗАВЕРШЁН';
  const top = state.discard[0]; const discardMarkup = top ? cardHTML(top, '', top.rank === 'J' ? state.activeSuit : null) : '<div class="empty-pile">Стол ждёт<br>первую карту</div>';
  if (discardMarkup !== lastDiscardMarkup) { $('discardStack').innerHTML = discardMarkup; lastDiscardMarkup = discardMarkup; }
  const lastMovePanel = $('lastMovePanel');
  if (lastMovePanel) {
    const played = Array.isArray(state.lastPlayedCards) ? state.lastPlayedCards : [];
    const actor = state.players.find(p => p.id === state.lastPlayedBy);
    lastMovePanel.classList.toggle('hidden', !played.length || !actor);
    const lastMoveMarkup = played.length && actor ? `<div class="last-move-caption">${escapeHTML(actor.name)} положил${actor.name.endsWith('а') ? 'а' : ''} · ${played.length} карт${played.length === 1 ? 'у' : ''}</div><div class="last-move-cards">${played.map((c,i) => cardHTML(c, 'move-card', i === played.length - 1 && c.rank === 'J' ? state.activeSuit : null)).join('')}</div>` : '';
    if (lastMoveMarkup !== lastLastMoveMarkup) { lastMovePanel.innerHTML = lastMoveMarkup; lastLastMoveMarkup = lastMoveMarkup; }
  }
  $('suitIndicator').textContent = suitGlyph[state.activeSuit] || '♣'; $('suitIndicator').style.color = ['hearts','diamonds'].includes(state.activeSuit) ? '#f08b83' : '#e1eee1';
  const current = state.players.find(p => p.id === state.currentPlayer);
  const activeElement = ['fire','water','earth','air'].includes(current?.element) ? current.element : 'fire';
  $('feltTable').dataset.activeElement = activeElement;
  const elementColor = ({fire:'#ff7138',water:'#55baff',earth:'#a8c46a',air:'#d8eaff'})[activeElement];
  $('feltTable').style.setProperty('--active-element-color', elementColor);
  if (current?.color) $('feltTable').style.setProperty('--table-player-color', current.color);
  $('feltTable').classList.toggle('player-color-lit', state.phase === 'playing');
  $('tableMessage').textContent = state.phase === 'playing' ? (state.isMyTurn ? 'ТВОЙ ХОД' : `ХОДИТ ${current?.name || 'ИГРОК'}`) : state.phase === 'lobby' ? 'Ожидаем начало игры' : 'Карты подсчитаны';
  $('turnBanner').classList.toggle('hidden', state.phase !== 'playing'); $('turnBanner').textContent = state.phase === 'playing' ? (state.isMyTurn ? 'ВАШ ХОД' : `ХОД: ${current?.name || ''}`) : '';
  // Журнал ходов появляется чуть медленнее — проще следить за партией.
  const logLines = state.log.slice().reverse();
  const logMarkup = logLines.map((line, i) =>
    `<div class="log-entry" style="animation-delay:${Math.min(i * 90, 720)}ms">${escapeHTML(line)}</div>`
  ).join('');
  if (logMarkup !== lastLogMarkup) { $('gameLog').innerHTML = logMarkup; lastLogMarkup = logMarkup; }
  $('roundEndPanel').classList.toggle('hidden', !['roundEnd','finished'].includes(state.phase));
  if (state.phase === 'roundEnd' || state.phase === 'finished') {
    const winner = state.players.find(p => p.id === state.roundWinner);
    const champion = state.players.find(p => p.id === state.champion);
    $('roundEndTitle').textContent = state.phase === 'finished' ? `${champion?.name || 'Игрок'} победил(а) в матче!` : `${winner?.name || 'Игрок'} выиграл раунд`;
    const summary = state.roundSummary || [];
    const reveal = summary.map(row => {
      const avatar = row.photoUrl ? `<img src="${escapeHTML(row.photoUrl)}" alt="">` : escapeHTML((row.name || 'И').slice(0,1).toUpperCase());
      const cards = row.cards?.length ? row.cards.map((c, cardIndex) => cardHTML(c, 'reveal-card') .replace('class="playing-card', `style="--reveal-delay:${cardIndex * 130}ms" class="playing-card`)).join('') : '<span class="no-cards">Карт не осталось</span>';
      const status = row.isWinner ? 'ЗАВЕРШИЛ РАУНД' : row.eliminatedNow ? 'ВЫБЫВАЕТ' : row.surrendered ? 'ПОКИНУЛ МАТЧ' : row.eliminated ? 'ВЫБЫЛ РАНЬШЕ' : 'ШТРАФ ЗА РУКУ';
      return `<article class="round-player-reveal ${row.eliminatedNow ? 'is-eliminated' : ''} ${row.isWinner ? 'is-round-winner' : ''}"><div class="reveal-player-head"><div class="reveal-avatar">${avatar}</div><div class="reveal-player-name"><b>${escapeHTML(row.name)}</b><small>${status}</small></div><strong class="reveal-penalty">${row.isWinner ? '0' : `+${row.penalty}`} <small>очков</small></strong></div><div class="reveal-cards">${cards}</div><div class="shield-attack ${row.shieldDamage > 0 ? (row.eliminatedNow ? 'shield-break' : 'shield-hit') : row.shieldBlocked > 0 ? 'shield-blocked' : ''}" style="--attack-color:${escapeHTML(state.roundColor || '#9be7ff')}">${row.shieldDamage > 0 ? `<b>−${row.shieldDamage} HP</b> · удар по щиту` : row.shieldBlocked > 0 ? `<b>АТАКА ОТБИТА</b> · ${row.shieldBlocked} урона не прошло` : ''}${row.shieldHealed ? '<strong class="shield-heal">✦ ЩИТ ВОССТАНОВЛЕН · 121 HP</strong>' : ''}${row.eliminatedNow ? `<strong class="avatar-break-text">ЩИТ РАЗРУШЕН · АВАТАР ПОЛУЧАЕТ ${row.shieldOverflow || 0} УРОНА</strong>` : ''}<div class="shield-meter"><i style="width:${Math.max(0,Math.min(100,(row.shieldHp ?? 121)/121*100))}%"></i></div></div><div class="reveal-total">Сумма карт: <b>${row.handPoints}</b> · Итоговый счёт: <b>${row.totalPoints}</b>${row.multiplier > 1 ? ` · множитель ×${row.multiplier}` : ''}</div></article>`;
    }).join('');
    let finalResults = '';
    if (state.phase === 'finished') {
      finalResults = `<div class="final-results">${[...state.players].sort((a,b) => (a.place || 99) - (b.place || 99)).map(p => `<div class="final-result-row"><span>${p.place || '—'}. ${escapeHTML(p.name)}</span><b class="${(p.ratingChange || 0) > 0 ? 'rating-plus' : (p.ratingChange || 0) < 0 ? 'rating-minus' : ''}">${p.ratingChange > 0 ? '+' : ''}${p.ratingChange ?? 0}</b></div>`).join('')}</div>`;
    }
    const awards = state.roundAwards;
    const winnerPlayer = state.players.find(p => p.id === state.roundWinner);
    const mvpPlayer = state.players.find(p => p.id === awards?.mvpId);
    const perf = state.performanceSummary || [];
    const labels = {worse:'Плохо', average:'Средне', better:'Хорошо', world:'Лучший в мире'};
    const gradeIcon = {worse:'🔻', average:'⚖️', better:'✨', world:'👑'};
    const perfMarkup = perf.map(r => {
      const playerName = state.players.find(p => p.id === r.playerId)?.name || 'Игрок';
      const roles = [];
      if (r.isWinner || r.playerId === state.roundWinner) roles.push('ПОБЕДИТЕЛЬ РАУНДА');
      if (r.isMvp || r.playerId === awards?.mvpId) roles.push('MVP РАУНДА');
      const roleMarkup = roles.map(role => `<em class="round-role">${role}</em>`).join('');
      return `<article class="performance-row"><b>${escapeHTML(playerName)}</b><span class="perf-metric perf-damage"><i>⚔️</i><strong>Урон другим</strong><em>${Number(r.damage)||0}</em></span><span class="perf-metric perf-${r.tactics}"><i>🎯</i><strong>Тактика</strong><em>${gradeIcon[r.tactics] || '⚖️'} ${labels[r.tactics] || 'Средне'}</em></span><span class="perf-metric perf-${r.strategy}"><i>🧠</i><strong>Стратегия</strong><em>${gradeIcon[r.strategy] || '⚖️'} ${labels[r.strategy] || 'Средне'}</em></span><span class="perf-metric perf-${r.overall}"><i>🏅</i><strong>Результат раунда</strong><em>${gradeIcon[r.overall] || '⚖️'} ${labels[r.overall] || 'Средне'}</em></span>${roleMarkup}</article>`;
    }).join('');
    const awardMarkup = `<div class="round-awards-banner"><div><small>ПЕРВЫМ СБРОСИЛ КАРТЫ</small><b>🏆 ${escapeHTML(winnerPlayer?.name || '—')}</b></div><div><small>MVP КРУГА</small><b>✦ ${escapeHTML(mvpPlayer?.name || '—')}</b></div></div><div class="performance-list">${perfMarkup}</div>`;
    $('roundEndText').innerHTML = `${awardMarkup}${reveal ? `<div class="round-reveal-list">${reveal}</div>` : ''}${finalResults}${state.phase === 'roundEnd' ? `<p class="auto-round-note">Новый раунд начнётся, когда все оставшиеся игроки нажмут «Готово».</p><p class="ready-counter">ГОТОВЫ: ${state.readyCount || 0} / ${state.readyTotal || 0}</p>` : ''}`;
    $('nextRoundBtn').classList.toggle('hidden', state.phase !== 'roundEnd' || state.readyTotal === 0 || (!state.canNextRound && !state.isReadyNextRound));
    $('nextRoundBtn').disabled = Boolean(state.isReadyNextRound);
    $('nextRoundBtn').innerHTML = state.isReadyNextRound ? 'ГОТОВО ✓ <span>ОЖИДАЕМ ОСТАЛЬНЫХ</span>' : 'ГОТОВО <span>→</span>' ;
    $('roundCountdown').classList.toggle('hidden', state.phase !== 'roundEnd');
    if (state.phase === 'roundEnd') $('roundCountdown').textContent = `${state.readyCount || 0} из ${state.readyTotal || 0} игроков готовы. ${state.isReadyNextRound ? 'Ожидаем остальных игроков.' : 'Нажми «Готово», когда будешь готов.'}`;
  }
  renderHand();
  document.querySelectorAll('.profile-click[data-profile-id]').forEach(btn => btn.onclick = () => openQuickProfile(btn.dataset.profileId));
}
function showEliminationEffects(before, after) {
  const newlyOut = (after.players || []).filter(p => !before.players?.find(old => old.id === p.id)?.eliminated && p.eliminated);
  if (!newlyOut.length) return;
  SFX.play('eliminate');
  const overlay = $('eliminationFlash');
  overlay.innerHTML = newlyOut.map(p => `<div class="elimination-banner"><div class="elimination-avatar">${p.photoUrl ? `<img src="${escapeHTML(p.photoUrl)}" alt="">` : escapeHTML((p.name || 'И').slice(0,1).toUpperCase())}</div><div><b>${escapeHTML(p.name)}</b><span>ВЫБЫВАЕТ ИЗ МАТЧА</span></div><strong>OUT</strong></div>`).join('');
  overlay.classList.remove('hidden'); overlay.classList.remove('elimination-in'); void overlay.offsetWidth; overlay.classList.add('elimination-in');
  setTimeout(() => { overlay.classList.add('hidden'); overlay.classList.remove('elimination-in'); }, 3600);
}

function animateDraws(before, after) {
  if (!before || !after) return;
  for (const p of after.players || []) {
    const old = before.players?.find(x => x.id === p.id);
    if (!old || p.handCount <= old.handCount) continue;
    const target = document.querySelector(`[data-player-id="${CSS.escape(p.id)}"] .seat-avatar`) || (p.id === after.meId ? $('handCards') : null);
    flyCard($('deckPile'), target, 'draw-flight');
    if (p.id !== after.meId) { const seat = document.querySelector(`[data-player-id="${CSS.escape(p.id)}"]`); if (seat) { seat.classList.remove('seat-hit'); void seat.offsetWidth; seat.classList.add('seat-hit'); } }
  }
}
function cardTrailClass(card) {
  if (!card) return 'play-flight trail-dark';
  return `play-flight trail-grade-${cardGrade(card)}`;
}
function animateCardPlay(playerId, card) {
  lightTableForCard(playerId, card);
  const from = document.querySelector(`[data-player-id="${CSS.escape(playerId)}"] .seat-avatar`) || $('handCards');
  flyCard(from, $('discardStack'), cardTrailClass(card));
}
// По очереди кладём каждую карту хода, чтобы все видели серию (три шестёрки и т.п.).
function animateCardSequence(playerId, cards) {
  if (!Array.isArray(cards) || !cards.length) return;
  const from = document.querySelector(`[data-player-id="${CSS.escape(playerId)}"] .seat-avatar`) || $('handCards');
  const to = $('discardStack');
  const stepMs = 900;
  cards.forEach((card, index) => {
    setTimeout(() => {
      lightTableForCard(playerId, card);
      flyCard(from, to, cardTrailClass(card), 900);
      showCardImpact(card);
      SFX.cardSound(card);
      if (index === cards.length - 1) setTimeout(() => SFX.stackSound(cards), 180);
    }, index * stepMs);
  });
}
function flyCard(from, to, className, duration = 640) {
  if (!from || !to) return;
  const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
  if (!a.width || !b.width) return;
  const el = document.createElement('span'); el.className = `flying-card ${className}`;
  el.style.left = `${a.left + a.width/2 - 18}px`; el.style.top = `${a.top + a.height/2 - 26}px`;
  document.body.appendChild(el);
  const dx = b.left + b.width/2 - (a.left + a.width/2), dy = b.top + b.height/2 - (a.top + a.height/2);
  const anim = el.animate(
    [
      { transform: 'translate(0,0) scale(.68) rotate(-18deg)', opacity: 0, filter: 'blur(3px) brightness(1.35)' },
      { transform: `translate(${dx * .28}px,${dy * .18 - 34}px) scale(1.12) rotate(9deg)`, opacity: 1, filter: 'blur(0) brightness(1.16)', offset: .34 },
      { transform: `translate(${dx * .72}px,${dy * .78 - 12}px) scale(1.04) rotate(-5deg)`, opacity: 1, filter: 'blur(0) brightness(1.08)', offset: .76 },
      { transform: `translate(${dx}px,${dy}px) scale(.94) rotate(2deg)`, opacity: .96, filter: 'blur(0) brightness(1)' }
    ],
    { duration: Math.max(420, duration), easing: 'cubic-bezier(.18,.72,.22,1)', fill: 'both' }
  );
  anim.onfinish = () => el.remove();
}
function renderHand() {
  if (!state) return;
  $('suitPicker').classList.toggle('hidden', !state.needsSuitChoice);
  const handKey = JSON.stringify([state.hand.map(c => [c.id, c.playable]), selected, [...newlyDrawnCardIds], state.isMyTurn, state.phase, state.hasDrawnThisTurn]);
  const handChanged = handKey !== lastHandRenderKey;
  const sortedHand = [...state.hand].sort((a, b) =>
    (handRankOrder[b.rank] || 0) - (handRankOrder[a.rank] || 0) ||
    (handSuitOrder[a.suit] ?? 9) - (handSuitOrder[b.suit] ?? 9)
  );
  if (handChanged) {
    $('handCards').innerHTML = sortedHand.map((c, index) => cardHTML(c, `${selected.some(id => String(id) === String(c.id)) ? 'selected' : ''} ${newlyDrawnCardIds.has(c.id) ? 'card-enter' : ''} ${c.playable ? 'playable-card' : ''}`).replace('class="playing-card', `style="--deal-index:${index}" class="playing-card`)).join('');
    lastHandRenderKey = handKey;
  }
  if (newlyDrawnCardIds.size) setTimeout(() => newlyDrawnCardIds.clear(), 650);
  $('handCount').textContent = `${state.hand.length} карт`; $('drawBtn').disabled = !canDrawFromDeck(state); $('drawBtn').classList.add('hidden'); $('passBtn').disabled = !state.isMyTurn || state.phase !== 'playing' || !state.hasDrawnThisTurn || state.mustCloseSeven;
  $('playBtn').disabled = !state.isMyTurn || state.phase !== 'playing' || !selected.length; $('clearBtn').disabled = !selected.length;
  $('handHint').textContent = state.needsSuitChoice ? 'Валет уже на столе — выбери масть.' : state.mustCloseSeven ? 'Семёрку нужно закрыть. Можно сначала взять минимум одну карту, даже если уже есть чем перекрыть; если подходящей карты нет — добирай, пока не найдёшь.' : (state.initialOpeningPending || state.roundFirstMovePending) ? (state.initialOpeningPending ? 'Первый ход: обязательно начни со старшей бубны. Её можно дополнить парными картами; добор недоступен.' : 'Первый ход раунда: сначала выложи карту, добор пока недоступен.') : state.isMyTurn ? (state.hasPlayableCard ? (state.hasDrawnThisTurn ? 'После добора можешь сыграть карту или пропустить ход.' : 'Есть чем ходить: сыграй карту или добери одну, а затем сможешь сыграть либо пропустить.') : (state.hasDrawnThisTurn ? 'После добора можешь пропустить ход.' : 'Ходить нечем — сначала обязательно возьми одну карту. После добора можно сыграть или пропустить.')) : 'Ожидай своей очереди';
}
function showStatsHome() {
  $('statsHome').classList.remove('hidden'); $('duelRankingView').classList.add('hidden'); $('elementRankingView').classList.add('hidden');
  $('statsTitle').textContent = 'Статистика';
}
function showStatsView(which) {
  $('statsHome').classList.add('hidden'); $('duelRankingView').classList.toggle('hidden', which !== 'duel'); $('elementRankingView').classList.toggle('hidden', which !== 'elements');
  $('statsTitle').textContent = which === 'duel' ? 'Мировой рейтинг 1×1' : 'Рейтинг стихий';
}
// Permanent profile performance is shown only in Statistics, never in the Profile settings panel.
function performanceMarkup(p) {
  const x = p?.performance;
  if (!x) return '';
  return `<div class="profile-stat"><b>${Number(x.damage)||0}</b><span>урон другим за все раунды (MVP)</span></div>`;
}
function renderStats() {
  if (!statsData) return; const m = statsData.me || {};
  $('myStats').innerHTML = `<div class="profile-stat featured"><b>${m.duelRating ?? m.rating ?? 0}</b><span>рейтинг 1×1</span></div><div class="profile-stat"><b>${m.duelGames || 0}</b><span>рейтинговых дуэлей</span></div><div class="profile-stat"><b>${m.duelWins || 0}</b><span>побед 1×1</span></div><div class="profile-stat"><b>${m.gamesPlayed || 0}</b><span>всего партий</span></div><div class="profile-stat"><b>${m.mvpRounds || 0}</b><span>MVP раундов</span></div>`;
  $('myStats').insertAdjacentHTML('beforeend', performanceMarkup(m));
  const board = statsData.duelLeaderboard || statsData.leaderboard || [];
  $('duelLeaderboard').innerHTML = board.length ? board.map((p,i) => `<div class="stats-row ranking-row ${p.profileId === m.profileId ? 'is-me' : ''}"><b class="rank-num">${i+1}</b><span class="ranking-avatar">${p.photoUrl ? `<img src="${escapeHTML(p.photoUrl)}" alt="">` : escapeHTML((p.name || 'И').slice(0,1).toUpperCase())}</span><span class="ranking-player"><b>${escapeHTML(p.name)}</b><small>${p.duelWins || 0} побед · ${p.duelGames || 0} дуэлей</small></span><strong>${Number(p.duelRating ?? p.rating ?? 0)}</strong></div>`).join('') : '<div class="empty-stats">Мировой рейтинг появится после первых завершённых дуэлей 1×1.</div>';
  const elements = statsData.elementLeaderboard || [];
  const maxRating = Math.max(1, ...elements.map(x => Number(x.rating || 0)));
  $('elementLeaderboard').innerHTML = elements.length ? elements.map((item,index) => `<div class="element-rank-card element-${item.id}" style="--element-color:${escapeHTML(item.color)};--element-progress:${Math.round(Number(item.rating || 0)/maxRating*100)}%"><div class="element-rank-top"><span class="element-rank-place">${index+1}</span><span class="element-rank-rune">${item.symbol}</span><span class="element-rank-name"><b>${escapeHTML(item.name)}</b><small>${Number(item.population || 0)} игроков</small></span><strong>${Number(item.rating || 0).toLocaleString('ru-RU')}</strong></div><div class="element-rank-track"><i></i></div></div>`).join('') : '<div class="empty-stats">Рейтинг стихий появится после выбора стихии игроками.</div>';
  $('friendsList').innerHTML = statsData.friends?.length ? statsData.friends.map(p => `<div class="stats-row"><span>${escapeHTML(p.name)}</span><button class="mini-action" data-remove-friend="${p.profileId}">Убрать</button></div>`).join('') : '<div class="empty-stats">Добавляй соперников в друзья после игры.</div>';
  $('recentPlayers').innerHTML = statsData.recentPlayers?.length ? `<div class="subhead">Недавние соперники</div>` + statsData.recentPlayers.map(p => `<div class="stats-row"><span>${escapeHTML(p.name)}</span><button class="mini-action" data-add-friend="${p.profileId}">＋ Друг</button></div>`).join('') : '';
  $('matchHistory').innerHTML = statsData.history?.length ? statsData.history.map(h => `<div class="history-row"><div><b>${escapeHTML(h.winner)}</b> <span>— победитель</span><small>${new Date(h.date).toLocaleDateString('ru-RU')} · стол ${escapeHTML(h.roomCode)}</small></div><span>${h.players.length} игроков</span></div>`).join('') : '<div class="empty-stats">История появится после первой завершённой игры.</div>';
  document.querySelectorAll('[data-add-friend]').forEach(btn => btn.onclick = () => socket.emit('addFriend', { profileId: btn.dataset.addFriend }));
  document.querySelectorAll('[data-remove-friend]').forEach(btn => btn.onclick = () => socket.emit('removeFriend', { profileId: btn.dataset.removeFriend }));
}

function escapeHTML(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }


