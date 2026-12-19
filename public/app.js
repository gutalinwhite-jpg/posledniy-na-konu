const tg = window.Telegram?.WebApp;
if (tg) { tg.ready(); tg.expand(); try { tg.setHeaderColor('#101510'); tg.setBackgroundColor('#101510'); } catch {} }
const tgUser = tg?.initDataUnsafe?.user;
function getPlayerToken() {
  let token = localStorage.getItem('posledniy_player_token');
  if (!token) { token = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`); localStorage.setItem('posledniy_player_token', token); }
  return token;
}
const socket = io({ auth: { initData: tg?.initData || '', playerToken: getPlayerToken() } });
let appConfig = { botUsername: '', webAppUrl: '' };
fetch('/api/config').then(r => r.json()).then(c => { appConfig = c; });
const $ = id => document.getElementById(id);
let state = null, previousState = null, playerId = null, selected = [], toastTimer, statsData = null, lastStreak = null, streakTimer = null, newlyDrawnCardIds = new Set(), myProfile = null, uploadedAvatar = '', introTimer = null, selectedProfileId = null, tableLedTimer = null, tableChatTimer = null;
const animatedMoves = new Set();
let dealGeneration = 0;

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

  function play(name) {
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
      case 'streak':
        bass(98, 0.6, 0.04);
        rune(392, 0.34, 0.026);
        rune(494, 0.36, 0.025, 0.09);
        rune(587, 0.4, 0.023, 0.18);
        rune(784, 0.48, 0.022, 0.29);
        break;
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
  if (card.rank === '6' || card.rank === 'J' || (card.rank === '9' && card.suit === 'spades') || (card.rank === 'K' && card.suit === 'spades')) return 'gold';
  if (card.rank === '8' || card.rank === '9') return 'purple';
  if (card.rank === '7') return 'blue';
  if (card.rank === 'A') return 'green';
  return 'gray';
}
function toast(msg) { const el = $('toast'); el.textContent = msg; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600); }
function cardHTML(card, extra = '') {
  const declaredSuit = card.rank === 'J' && Object.hasOwn(suitGlyph, card.declaredSuit) ? card.declaredSuit : null;
  const displaySuit = declaredSuit || card.suit;
  const red = displaySuit === 'hearts' || displaySuit === 'diamonds', rank = rankLabel[card.rank] || card.rank;
  const effect = card.rank === '6' ? 'effect-draw2' : card.rank === '7' ? 'effect-draw1' : card.rank === '8' ? 'effect-skip' : card.rank === '9' ? 'effect-conduit' : card.rank === 'J' ? 'effect-wild' : card.rank === 'A' ? 'effect-ace' : (card.rank === 'K' && card.suit === 'spades') ? 'effect-heavy' : '';
  const mark = card.rank === '9' && card.suit === 'spades' ? '9♠ · НА ЛЮБУЮ' : card.rank === '9' ? 'ПРОВОД · ЛЮБАЯ' : (({'6':'＋2 · ПРОПУСК','7':'＋1','8':'＋1 · ПРОПУСК','J':'МАСТЬ','A':'ТУЗ'})[card.rank] || (card.rank === 'K' && card.suit === 'spades' ? '＋5 · ПРОПУСК' : ''));
  const title = declaredSuit ? `Валет: исходная масть — ${suitLabel[card.suit]}; заказаны ${suitLabel[declaredSuit]}` : '';
  const badge = declaredSuit ? `<span class="jack-suit-badge" aria-label="Заказаны ${suitLabel[declaredSuit]}"><small>МАСТЬ</small>${suitGlyph[declaredSuit]}</span>` : '';
  return `<div class="playing-card grade-${cardGrade(card)} ${red ? 'red' : ''} ${effect} ${declaredSuit ? 'suit-declared' : ''} ${extra}" data-card-id="${escapeHTML(card.id)}" data-original-suit="${escapeHTML(card.suit)}"${title ? ` title="${escapeHTML(title)}"` : ''}><div>${rank}<br>${suitGlyph[displaySuit]}</div><div class="card-center">${suitGlyph[displaySuit]}</div><div class="corner-bottom">${rank}<br>${suitGlyph[displaySuit]}</div>${mark && !declaredSuit ? `<span class="card-effect-mark">${mark}</span>` : ''}${badge}</div>`;
}
function actionPermissions() {
  const meId = state?.meId || playerId;
  const coveringSeven = Boolean(state?.pendingSevenFinish && state.pendingSevenFinish.coverPlayerId === meId);
  const canPlay = Boolean(state && socket.connected !== false && state.phase === 'playing' && state.isMyTurn && !state.pendingSuit && (!state.pendingSevenFinish || coveringSeven));
  const staged = Array.isArray(state?.turnCards) ? state.turnCards : [];
  const canStage = canPlay && state.canStage !== false;
  const pending = state?.pendingSuit;
  const top = state?.discard?.[0];
  return {
    coveringSeven, canPlay, staged,
    canStage,
    canFinishTurn: Boolean(canPlay && state.canFinishTurn && staged.length),
    canReturnTurn: Boolean(canPlay && state.canReturnTurn && staged.length),
    canDraw: canPlay && !staged.length && !state.openingCardId && !state.freeOpeningTurn && (coveringSeven ? !state.hasPlayableCard : !state.hasDrawnThisTurn),
    canPass: canPlay && !staged.length && !state.pendingSevenFinish && Boolean(state.hasDrawnThisTurn),
    canChooseSuit: Boolean(pending && pending.playerId === meId && state.canChooseSuit && top?.rank === 'J' && top.id === pending.cardId)
  };
}
function stagedCardLabel(card) {
  if (!card) return '';
  return `${rankLabel[card.rank] || card.rank}${suitGlyph[card.suit] || ''}`;
}
function stagedMoveHTML(cards) {
  if (!cards.length) return '';
  const rows = [];
  const open = [];
  let groupRank = null;
  let groupConduit = null;
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    const isNine = card.rank === '9';
    if (isNine) { open.push(card); groupRank = null; groupConduit = null; continue; }
    if (open.length) {
      const conduit = open.shift();
      groupRank = card.rank; groupConduit = conduit;
      rows.push(`<span class="move-annotation"><b>${escapeHTML(stagedCardLabel(conduit))} → ${escapeHTML(stagedCardLabel(card))}</b></span>`);
    } else if (groupRank !== card.rank) { groupRank = null; groupConduit = null; }
    if (card.awaitingCover) rows.push(`<span class="move-annotation muted">${escapeHTML(stagedCardLabel(card))} · ожидает покрытия</span>`);
  }
  open.forEach(nine => rows.push(`<span class="move-annotation muted"><b>${escapeHTML(stagedCardLabel(nine))} → ожидает покрытия</b></span>`));
  const debtText = state?.turnDebt ? ` · ждёт покрытия девяток: ${state.turnDebt}` : ' · девятки закрыты';
  return `<div class="last-move-caption">ВРЕМЕННЫЙ ХОД · ${cards.length} карт${debtText}</div><div class="last-move-cards">${cards.map(c => cardHTML(c, 'move-card')).join('')}</div>${rows.length ? `<div class="move-annotations">${rows.join('')}</div>` : ''}`;
}
function pendingActionMessage() {
  if (state?.pendingSuit) {
    const owner = state.players.find(p => p.id === state.pendingSuit.playerId);
    return state.pendingSuit.playerId === (state.meId || playerId) ? 'ВАЛЕТ НА СТОЛЕ · ВЫБЕРИ МАСТЬ' : `${owner?.name || 'ИГРОК'} ВЫБИРАЕТ МАСТЬ`;
  }
  if (state?.pendingSevenFinish) {
    const cover = state.players.find(p => p.id === state.pendingSevenFinish.coverPlayerId);
    return state.pendingSevenFinish.coverPlayerId === (state.meId || playerId) ? 'ПОКРОЙ ЗАВЕРШАЮЩУЮ 7 · БЕЗ ПРОПУСКА' : `ЖДЁМ ПОКРЫТИЯ 7 · ${cover?.name || 'ИГРОК'}`;
  }
  return '';
}
socket.on('connect', () => { $('connection').textContent = 'НА СВЯЗИ'; $('connection').classList.add('online'); renderHand(); });
socket.on('disconnect', () => { $('connection').textContent = 'СВЯЗЬ ПОТЕРЯНА'; $('connection').classList.remove('online'); renderHand(); });
socket.on('joined', data => {
  playerId = data.playerId; localStorage.setItem('posledniy_last_room', data.code);
  $('lobbyScreen').classList.add('hidden'); $('roomScreen').classList.remove('hidden'); $('roomCodeLabel').textContent = data.code;
  SFX.play('join');
  if (data.reconnected) toast('Ты вернулся за свой стол.');
});
socket.on('identity', data => { myProfile = data.profile || null; if (myProfile?.name) $('playerName').value = myProfile.name; });
socket.on('profileUpdated', profile => { myProfile = profile; $('playerName').value = profile.name; toast('Профиль сохранён'); if (!$('profileModal').classList.contains('hidden')) openProfile(profile.profileId); });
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
socket.on('state', s => {
  const prev = lastStreak; previousState = state;
  SFX.setAmbient(s.phase === 'playing');
  const newDeal = !previousState || previousState.code !== s.code ||
    (s.roundNumber != null && previousState.roundNumber !== s.roundNumber) ||
    (s.phase === 'playing' && ['lobby', 'roundEnd', 'finished'].includes(previousState.phase));
  if (newDeal) {
    animatedMoves.clear(); dealGeneration++;
    selected = []; lastStreak = null;
  }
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
  if (newDeal) {
    $('feltTable').classList.remove('player-color-lit', 'card-led-flash');
    clearTimeout(tableLedTimer);
  }
  const oldIds = new Set((previousState?.hand || []).map(c => c.id));
  newlyDrawnCardIds = new Set((s.hand || []).filter(c => !oldIds.has(c.id)).map(c => c.id));
  const discardChanged = previousState?.discard?.[0]?.id !== s.discard?.[0]?.id && Boolean(s.discard?.[0]);
  const previousActor = previousState?.players?.find(p => p.id === previousState?.currentPlayer);
  const playedCards = Array.isArray(s.lastPlayedCards) && s.lastPlayedCards.length ? s.lastPlayedCards : null;
  const playedBy = s.lastPlayedBy || previousActor?.id;
  const wasMyTurn = previousState?.isMyTurn;
  if (discardChanged && !playedCards) showCardImpact(s.discard[0]);
  state = s; selected = selected.filter(id => (s.hand || []).some(c => c.id === id));
  if (myProfile?.profileId) { const mine = s.players.find(p => p.profileId === myProfile.profileId); if (mine) myProfile = { ...myProfile, ...mine }; } render();
  if (previousState?.phase === 'playing' && s.phase === 'roundEnd') SFX.play('roundWin');
  if (previousState?.phase !== 'finished' && s.phase === 'finished') SFX.play('matchWin');
  if (previousState?.phase === 'playing' && ['roundEnd','finished'].includes(s.phase)) showEliminationEffects(previousState, s);
  if (previousState?.phase === 'lobby' && s.phase === 'playing') { SFX.play('deal'); showMatchIntro(s); }
  // Последовательная анимация нескольких карт (шестёрки, девятки и т.д.)
  if (playedCards && playedBy) {
    const moveKey = JSON.stringify([playedBy, playedCards.map(card => card.id)]);
    if (!animatedMoves.has(moveKey)) {
      animatedMoves.add(moveKey);
      animateCardSequence(playedBy, playedCards);
    }
  } else if (discardChanged && previousActor && !newDeal) {
    animateCardPlay(previousActor.id, s.discard[0]);
    if (s.discard?.[0]) SFX.cardSound(s.discard[0]);
  }
  animateDraws(previousState, s);
  if (newlyDrawnCardIds.size) SFX.play('draw');
  const current = s.streak;
  if (current && current.count >= 2 && (!prev || prev.playerId !== current.playerId || current.count > prev.count)) {
    const player = s.players.find(p => p.id === current.playerId); const name = player?.name || 'Игрок';
    const text = current.count === 2 ? `${name} ДЕЛАЕТ ДАБЛСТРИК` : current.count === 3 ? `${name} ДЕЛАЕТ ТРИПЛСТРИК` : current.count === 4 ? `${name} ДЕЛАЕТ УЛЬТАСТРИК` : `${name} УЛЬТУЕТ ×${current.count}`;
    showStreak(text, current.count);
    SFX.play('streak');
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
socket.on('leftRoom', () => { state = null; previousState = null; playerId = null; selected = []; animatedMoves.clear(); dealGeneration++; $('suitPicker').classList.add('hidden'); $('roomScreen').classList.add('hidden'); $('lobbyScreen').classList.remove('hidden'); document.body.classList.remove('in-game'); toast('Ты покинул стол.'); });
socket.on('errorMessage', msg => { SFX.play('error'); toast(msg); });
socket.on('statsData', data => { statsData = data; myProfile = data.me || myProfile; renderStats(); });
if (tgUser) { $('playerName').value = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(' ').slice(0, 24) || 'Игрок'; $('telegramBadge').classList.remove('hidden'); }
$('sfxMuteBtn').onclick = () => { SFX.toggleMute(); SFX.play('click'); };
SFX.updateMuteBtn();
$('createBtn').onclick = () => { SFX.play('ui'); socket.emit('createRoom', { name: $('playerName').value.trim() || tgUser?.first_name || 'Игрок', mode: $('gameMode').value }); };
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
$('addBotBtn').onclick = () => { SFX.play('click'); socket.emit('addBot'); };
$('startBtn').onclick = () => { SFX.play('ui'); socket.emit('startGame'); };
$('playerColorOptions').addEventListener('click', event => {
  const button = event.target.closest('[data-color-id]');
  if (!button || button.disabled) return;
  SFX.play('select'); socket.emit('chooseColor', { colorId: button.dataset.colorId });
});
$('nextRoundBtn').onclick = () => { if (state?.phase !== 'roundEnd' || state.allReady) return; SFX.play('ui'); socket.emit('roundReady'); };
const leaveMatch = () => { if (confirm('Покинуть этот матч? Если партия уже началась, это будет считаться выбыванием.')) socket.emit('leaveRoom'); };
$('leaveRoomBtn').onclick = leaveMatch; $('leaveGameBtn').onclick = leaveMatch;
$('drawBtn').onclick = () => {
  if (!actionPermissions().canDraw) return;
  selected = []; SFX.play('click'); socket.emit('drawCards'); renderHand();
};
$('passBtn').onclick = () => {
  if (!actionPermissions().canPass) return;
  selected = []; SFX.play('skip'); socket.emit('passTurn'); renderHand();
};
$('clearBtn').onclick = () => { selected = []; SFX.play('click'); renderHand(); };
$('playBtn').onclick = () => {
  const permissions = actionPermissions();
  if (!permissions.canFinishTurn) return toast(permissions.staged.length ? 'Завершить ход пока нельзя.' : 'Сначала поставь карту двойным кликом.');
  SFX.play('play'); socket.emit('finishTurn'); selected = []; renderHand();
};
$('returnBtn').onclick = () => { if (!actionPermissions().canReturnTurn) return; SFX.play('click'); socket.emit('returnTurn'); selected = []; renderHand(); };
document.querySelectorAll('.suit-picker button').forEach(btn => btn.onclick = () => {
  if (!actionPermissions().canChooseSuit || socket.connected === false) return;
  const suit = btn.dataset.suit;
  if (!Object.hasOwn(suitGlyph, suit)) return;
  SFX.play('select');
  socket.emit('chooseSuit', { suit, cardId: state.pendingSuit.cardId });
  // Picker закрывается только новым серверным state, не локальным выбором.
});
$('statsBtn').onclick = () => { $('statsModal').classList.remove('hidden'); socket.emit('requestStats'); };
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
$('saveProfileBtn').onclick = () => {
  const bio = $('profileBioInput').value.trim();
  if (bio && bio.split(/\s+/).length > 20) return toast('Описание — максимум 20 слов.');
  socket.emit('updateProfile', { name: $('profileNameInput').value.trim(), bio, avatarUrl: uploadedAvatar || myProfile?.photoUrl || '' });
};
$('gameMode').addEventListener('change', () => { const duel = $('gameMode').value === 'duel'; $('modeNote').textContent = duel ? 'Дуэль · строго 1 на 1. В комнате могут быть только два участника.' : 'Общий кубрик · от 2 до 8 игроков. Пригласи друзей или добавь компьютерных соперников.'; });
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
function showStreak(text, count = 2) {
  const el = $('streakFlash'); el.textContent = text; el.className = `streak-flash streak-level-${Math.min(count,9)}`; void el.offsetWidth; el.classList.add('show');
  clearTimeout(streakTimer); streakTimer = setTimeout(() => el.classList.remove('show'), 2400);
}
function showTableFog(card) {
  const fog = $('tableFog'); if (!fog || !card) return;
  fog.className = `table-fog fog-grade-${cardGrade(card)}`; void fog.offsetWidth; fog.classList.add('active');
  clearTimeout(fog._timer); fog._timer = setTimeout(() => { fog.className = 'table-fog'; }, 1450);
}
function lightTableForCard(playerId, card) {
  const table = $('feltTable');
  if (!table || !card) return;
  const player = state?.players?.find(p => p.id === playerId);
  if (player?.color) {
    table.style.setProperty('--table-player-color', player.color);
    table.classList.add('player-color-lit');
  }
  const ledColor = ({ gold: '#ffd45b', purple: '#ad82ff', blue: '#4ca8ff', green: '#57dc91', gray: '#bec7c2' })[cardGrade(card)];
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
  function closeIntro() {
    overlay.classList.add('intro-out');
    introTimer = setTimeout(() => { overlay.classList.add('hidden'); overlay.classList.remove('intro-in', 'intro-out'); }, 650);
  }
  function introduceNext() {
    if (index >= players.length) return closeIntro();
    const player = players[index];
    const avatar = player.photoUrl
      ? `<img src="${escapeHTML(player.photoUrl)}" alt="">`
      : `<span>${player.isBot ? '◈' : escapeHTML((player.name || 'И').slice(0,1).toUpperCase())}</span>`;
    list.innerHTML = `<article class="intro-sequence-card avatar-phase"><div class="intro-avatar">${avatar}</div><div class="intro-sequence-copy" aria-live="polite"></div></article>`;
    const card = list.firstElementChild;
    const copy = card.querySelector('.intro-sequence-copy');
    card.style.setProperty('--player-color', player.color || '#d8c17c');
    SFX.play('introAvatar');
    introTimer = setTimeout(() => {
      card.classList.replace('avatar-phase', 'profile-phase');
      copy.innerHTML = `<div class="intro-profile-copy"><b>${escapeHTML(player.name || 'Игрок')}</b><p>${escapeHTML(player.bio || 'Без описания')}</p></div>`;
      copy.classList.remove('intro-copy-in'); void copy.offsetWidth; copy.classList.add('intro-copy-in');
      SFX.play('introProfile');
      introTimer = setTimeout(() => {
        card.classList.replace('profile-phase', 'stats-phase');
        copy.innerHTML = `<div class="intro-player-stats"><div><b>${Number(player.wins) || 0}</b><span>ПОБЕД</span></div><div><b>${Number(player.rating) || 0}</b><span>РЕЙТИНГ</span></div></div>`;
        copy.classList.remove('intro-copy-in'); void copy.offsetWidth; copy.classList.add('intro-copy-in');
        SFX.play('introStats');
        introTimer = setTimeout(() => { index++; introduceNext(); }, 900);
      }, 850);
    }, 350);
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
  $('quickProfileName').textContent = profile.name || 'Игрок';
  $('quickProfileBio').textContent = profile.bio || 'Пока ничего не рассказал о себе.';
  $('quickProfileAvatar').innerHTML = profile.photoUrl ? `<img src="${escapeHTML(profile.photoUrl)}" alt="">` : escapeHTML((profile.name || 'И').slice(0,1).toUpperCase());
  $('quickProfileStats').innerHTML = `<div class="profile-stat"><b>${profile.rating || 0}</b><span>рейтинг</span></div><div class="profile-stat"><b>${profile.gamesPlayed || 0}</b><span>матчей</span></div><div class="profile-stat"><b>${profile.wins || 0}</b><span>побед</span></div>`;
  $('quickProfileModal').classList.remove('hidden');
}
function openProfile(profileId) {
  let profile = profileId === myProfile?.profileId ? myProfile : (state?.players?.find(p => p.profileId === profileId) || statsData?.leaderboard?.find(p => p.profileId === profileId) || statsData?.friends?.find(p => p.profileId === profileId));
  if (!profile) { if (profileId === myProfile?.profileId) profile = myProfile; else return toast('Профиль пока недоступен.'); }
  const isMine = profile.profileId && profile.profileId === myProfile?.profileId;
  $('profileTitle').textContent = isMine ? 'Мой профиль' : 'Профиль игрока';
  $('profileName').textContent = profile.name || 'Игрок';
  $('profileTelegram').textContent = profile.username ? `@${profile.username}` : (profile.isBot ? 'Компьютерный соперник' : '');
  $('profileBio').textContent = profile.bio || 'Пока ничего не рассказал о себе.';
  $('profileAvatar').innerHTML = profile.photoUrl ? `<img src="${escapeHTML(profile.photoUrl)}" alt="">` : escapeHTML((profile.name || 'И').slice(0,1).toUpperCase());
  $('profileStats').innerHTML = `<div class="profile-stat"><b>${profile.rating || 0}</b><span>рейтинг</span></div><div class="profile-stat"><b>${profile.gamesPlayed || 0}</b><span>матчей</span></div><div class="profile-stat"><b>${profile.wins || 0}</b><span>побед</span></div><div class="profile-stat hot"><b>${profile.maxStreak || 0}</b><span>макс. стрик</span></div>`;
  $('profileEdit').classList.toggle('hidden', !isMine);
  if (isMine) { $('profileNameInput').value = profile.name || ''; $('profileBioInput').value = profile.bio || ''; uploadedAvatar = ''; $('profileAvatarFile').value = ''; }
  $('profileModal').classList.remove('hidden');
}
function render() {
  if (!state) return;
  $('roomCodeLabel').textContent = state.code; $('playerCount').textContent = `${state.players.length}/${state.mode === 'duel' ? 2 : 8}`; $('deckLabel').textContent = `В КОЛОДЕ ${state.deckCount}`;
  $('lobbyControls').classList.toggle('hidden', state.phase !== 'lobby'); $('startBtn').disabled = state.players.length < 2; $('addBotBtn').disabled = state.players.length >= (state.mode === 'duel' ? 2 : 8); $('modeNote').textContent = state.mode === 'duel' ? 'Дуэль · строго 1 на 1.' : 'Общий кубрик · от 2 до 8 игроков.'; $('gameMode').value = state.mode || 'kubrik'; $('gameMode').disabled = state.phase !== 'lobby';
  const me = state.players.find(p => p.id === state.meId);
  $('playerColorOptions').innerHTML = (state.colorOptions || []).map(color =>
    `<button type="button" class="player-color-swatch ${color.id === me?.colorId ? 'is-selected' : ''}" data-color-id="${escapeHTML(color.id)}" style="--swatch-color:${escapeHTML(color.hex)}" aria-label="${escapeHTML(color.name)}" title="${escapeHTML(color.name)}" ${!color.available ? 'disabled' : ''}><span></span></button>`
  ).join('');
  const playerMarkup = p => {
    const avatar = p.photoUrl ? `<img src="${escapeHTML(p.photoUrl)}" alt="">` : (p.isBot ? '◈' : escapeHTML(p.name.slice(0,1).toUpperCase()));
    const streak = p.currentStreak >= 2 ? `<span class="player-streak streak-level-${Math.min(p.currentStreak, 9)}">🔥 ×${p.currentStreak}</span>` : '';
    const previousCount = previousState?.players?.find(old => old.id === p.id)?.handCount;
    const gained = previousCount !== undefined && p.handCount > previousCount;
    const backs = state.phase === 'playing' && p.id !== state.meId && !p.eliminated ? `<div class="opponent-hand" aria-label="${p.handCount} карт на руке">${Array.from({length:Math.min(p.handCount,7)},(_,i)=>`<span class="mini-back" style="--back-index:${i}"><i>♠</i></span>`).join('')}<b>${p.handCount}</b></div>` : '';
    return { avatar, streak, gained, backs };
  };
  $('playersList').innerHTML = state.players.map(p => {
    const v = playerMarkup(p);
    return `<div class="player-row ${p.isCurrent ? 'current' : ''} ${p.eliminated ? 'out' : ''} ${v.gained ? 'cards-gained' : ''}" style="--player-color:${escapeHTML(p.color || '#87ffd0')}"><div class="shield-avatar-wrap shield-stage-${Math.min(6,Math.floor((121-Math.max(0,p.shieldHp ?? 121))/20))}" style="--shield-color:${escapeHTML(p.color || '#87ffd0')};--shield-hp:${Math.max(0, p.shieldHp ?? 121)}"><button class="player-avatar profile-click" data-profile-id="${p.profileId || ''}">${v.avatar}</button><span class="shield-ring"></span><small class="shield-hp-label">${Math.max(0,p.shieldHp ?? 121)} HP</small></div><div class="player-main"><div class="player-name">${escapeHTML(p.name)} ${p.id === state.meId ? '<small>(ты)</small>' : ''} ${v.streak}</div><div class="player-meta">${p.eliminated ? 'ВЫБЫЛ' : p.isBot ? 'КОМПЬЮТЕР' : p.isCurrent ? 'ХОДИТ СЕЙЧАС' : `${p.handCount} карт`} · макс. стрик ${p.maxStreak || 0}</div></div>${v.backs}<div class="player-score">${p.points} оч.</div></div>`;
  }).join('');
  const opponents = state.players.filter(p => p.id !== state.meId && !p.eliminated);
  const seatClasses = ['seat-top-left','seat-top','seat-top-right','seat-right','seat-bottom-right','seat-bottom-left','seat-left'];
  $('tableSeats').innerHTML = !['roundEnd','finished'].includes(state.phase) ? opponents.map((p,i) => {
    const v = playerMarkup(p);
    return `<div class="table-seat ${seatClasses[i % seatClasses.length]} ${p.isCurrent ? 'seat-active' : ''} ${v.gained ? 'seat-gained' : ''}" style="--player-color:${escapeHTML(p.color || '#87ffd0')}" data-player-id="${p.id}" data-profile-id="${p.profileId || ''}"><div class="shield-avatar-wrap seat-shield shield-stage-${Math.min(6,Math.floor((121-Math.max(0,p.shieldHp ?? 121))/20))}" style="--shield-color:${escapeHTML(p.color || '#87ffd0')};--shield-hp:${Math.max(0,p.shieldHp ?? 121)}"><button class="seat-avatar profile-click" data-profile-id="${p.profileId || ''}">${v.avatar}</button><span class="shield-ring"></span><small class="seat-shield-hp">${Math.max(0,p.shieldHp ?? 121)} HP</small></div><div class="seat-details"><b>${escapeHTML(p.name)}</b><small>${p.isBot ? 'БОТ' : 'ИГРОК'}${p.isCurrent ? ' · ХОДИТ' : ''}</small><strong class="seat-score">${p.points || 0} оч.</strong><div class="seat-cards" aria-label="${p.handCount} карт">${Array.from({length:Math.min(p.handCount,7)},(_,n)=>`<i style="--back-index:${n}">♠</i>`).join('')}<strong>${p.handCount}</strong></div></div></div>`;
  }).join('') : '';

  document.body.classList.toggle('in-game', state.phase === 'playing');
  const winnerAura = state.roundColor && ['roundEnd', 'finished'].includes(state.phase);
  $('feltTable').classList.toggle('round-winner-glow', Boolean(winnerAura));
  if (winnerAura) $('feltTable').style.setProperty('--round-winner-color', state.roundColor);
  else $('feltTable').style.removeProperty('--round-winner-color');
  $('deckCountOnTable').textContent = state.deckCount;
  if ($('deckCountRail')) $('deckCountRail').textContent = state.deckCount;
  $('deckPile').classList.toggle('deck-empty', state.deckCount <= 0);
  $('phaseLabel').textContent = state.phase === 'lobby' ? 'ОЖИДАНИЕ ИГРОКОВ' : state.phase === 'playing' ? 'ИДЁТ ПАРТИЯ' : state.phase === 'roundEnd' ? 'РАУНД ЗАВЕРШЁН' : 'МАТЧ ЗАВЕРШЁН';
  const top = state.discard[0];
  const renderedTop = $('discardStack').querySelector('.playing-card');
  const sameTop = top && renderedTop?.dataset.cardId === String(top.id);
  const topHTML = top ? cardHTML(top, sameTop ? 'no-card-impact' : '') : '<div class="empty-pile">Стол ждёт<br>первую карту</div>';
  if ($('discardStack').innerHTML !== topHTML) $('discardStack').innerHTML = topHTML;
  const lastMovePanel = $('lastMovePanel');
  if (lastMovePanel) {
    // Показываем именно предыдущий завершённый ход, а не временную стопку:
    // компактное окно не должно меняться во время выбора карт.
    const played = Array.isArray(state.lastPlayedCards) ? state.lastPlayedCards : [];
    const actor = state.players.find(p => p.id === state.lastPlayedBy);
    const moveHTML = played.length && actor
      ? `<div class="last-move-title">ПРЕДЫДУЩИЙ ХОД</div><div class="last-move-caption">${escapeHTML(actor.name)} · ${played.length} карт${played.length === 1 ? 'у' : ''}</div><div class="last-move-cards">${played.map(c => cardHTML(c, 'move-card')).join('')}</div>`
      : '<div class="last-move-empty">ПРЕДЫДУЩИЙ ХОД<br><span>Ожидаем первую выкладку</span></div>';
    if (lastMovePanel.innerHTML !== moveHTML) lastMovePanel.innerHTML = moveHTML;
  }
  const displayedSuit = top?.rank === 'J' && Object.hasOwn(suitGlyph, top.declaredSuit) ? top.declaredSuit : state.activeSuit;
  $('suitIndicator').textContent = state.pendingSuit ? '?' : (suitGlyph[displayedSuit] || '♣');
  $('suitIndicator').style.color = !state.pendingSuit && ['hearts','diamonds'].includes(displayedSuit) ? '#f08b83' : '#e1eee1';
  $('suitIndicator').title = state.pendingSuit ? 'Ожидаем выбор масти валета' : `Текущая масть: ${suitLabel[displayedSuit] || 'не выбрана'}`;
  const current = state.players.find(p => p.id === state.currentPlayer);
  const pendingMessage = pendingActionMessage();
  $('tableMessage').textContent = pendingMessage || (state.phase === 'playing' ? (state.isMyTurn ? 'ТВОЙ ХОД' : `ХОДИТ ${current?.name || 'ИГРОК'}`) : state.phase === 'lobby' ? 'Ожидаем начало игры' : 'Карты подсчитаны');
  $('turnBanner').classList.toggle('hidden', state.phase !== 'playing' && !pendingMessage);
  $('turnBanner').textContent = pendingMessage || (state.phase === 'playing' ? (state.isMyTurn ? 'ВАШ ХОД' : `ХОД: ${current?.name || ''}`) : '');
  $('turnBanner').classList.toggle('pending-action', Boolean(pendingMessage));
  // Журнал ходов появляется чуть медленнее — проще следить за партией.
  const logLines = state.log.slice().reverse();
  $('gameLog').innerHTML = logLines.map((line, i) =>
    `<div class="log-entry" style="animation-delay:${Math.min(i * 180, 1800)}ms">${escapeHTML(line)}</div>`
  ).join('');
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
    const ready = Array.isArray(state.readyPlayers) ? state.readyPlayers : [];
    const readyIds = new Set(ready.map(p => typeof p === 'string' ? p : p.id));
    const activePlayers = state.players.filter(p => !p.eliminated);
    const pendingNames = activePlayers.filter(p => !readyIds.has(p.id)).map(p => p.name);
    const readyText = `${ready.length}/${activePlayers.length} готовы${pendingNames.length ? ` · ждём: ${pendingNames.map(escapeHTML).join(', ')}` : ''}`;
    $('roundEndText').innerHTML = `${reveal ? `<div class="round-reveal-list">${reveal}</div>` : ''}${finalResults}${state.phase === 'roundEnd' ? `<p class="auto-round-note">${escapeHTML(readyText)}</p>` : ''}`;
    $('roundCountdown').textContent = readyText;
    $('roundCountdown').classList.toggle('hidden', state.phase !== 'roundEnd');
    $('nextRoundBtn').classList.toggle('hidden', state.phase !== 'roundEnd' || Boolean(state.allReady));
    $('nextRoundBtn').disabled = readyIds.has(state.meId) || Boolean(state.allReady);
    $('nextRoundBtn').innerHTML = readyIds.has(state.meId) ? 'Готовность отмечена <span>✓</span>' : 'Готово <span>✓</span>';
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
  const generation = dealGeneration;
  cards.forEach((card, index) => {
    setTimeout(() => {
      if (generation !== dealGeneration) return;
      lightTableForCard(playerId, card);
      flyCard(from, to, cardTrailClass(card), 900);
      showCardImpact(card);
      SFX.cardSound(card);
      if (index === cards.length - 1) setTimeout(() => { if (generation === dealGeneration) SFX.stackSound(cards); }, 180);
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
    [{ transform: 'translate(0,0) scale(.8) rotate(-12deg)', opacity: 0 },
     { opacity: 1, offset: .12 },
     { transform: `translate(${dx}px,${dy}px) scale(1) rotate(8deg)`, opacity: 1 }],
    { duration, easing: 'cubic-bezier(.2,.8,.2,1)' }
  );
  anim.onfinish = () => el.remove();
}
function renderHand() {
  if (!state) return;
  const sortedHand = [...state.hand].sort((a, b) =>
    (handRankOrder[b.rank] || 0) - (handRankOrder[a.rank] || 0) ||
    (handSuitOrder[a.suit] ?? 9) - (handSuitOrder[b.suit] ?? 9)
  );
  $('handCards').innerHTML = sortedHand.map(c => cardHTML(c, `${selected.includes(c.id) ? 'selected' : ''} ${newlyDrawnCardIds.has(c.id) ? 'card-enter' : ''} ${c.playable ? 'playable-card' : ''}`)).join('');
  if (newlyDrawnCardIds.size) setTimeout(() => newlyDrawnCardIds.clear(), 650);
  $('handCards').querySelectorAll('.playing-card').forEach(el => {
    el.onclick = () => {
      if (!actionPermissions().canPlay) return; const id = el.dataset.cardId;
      if (selected.includes(id)) selected = selected.filter(x => x !== id); else selected.push(id);
      SFX.play('select'); renderHand();
    };
    el.ondblclick = event => {
      event.preventDefault(); const permissions = actionPermissions();
      if (!permissions.canStage) return;
      if (!el.classList.contains('playable-card')) { toast('Эта карта сейчас недоступна для хода.'); return; }
      SFX.play('play'); socket.emit('stageCard', { cardId: el.dataset.cardId });
      selected = selected.filter(id => id !== el.dataset.cardId); renderHand();
    };
  });
  const permissions = actionPermissions();
  $('handCount').textContent = `${state.hand.length} карт`;
  $('drawBtn').disabled = !permissions.canDraw;
  $('passBtn').disabled = !permissions.canPass;
  $('playBtn').disabled = !permissions.canFinishTurn;
  $('clearBtn').disabled = !selected.length;
  const returnBtn = $('returnBtn'); if (returnBtn) returnBtn.disabled = !permissions.canReturnTurn;
  $('drawBtn').textContent = permissions.coveringSeven ? 'Добрать до покрытия 7' : 'Взять 1 карту';
  $('drawBtn').title = permissions.coveringSeven ? 'Бери по одной, пока не появится подходящая карта. Тогда обязательно сыграй.' : 'Взять одну карту из колоды';
  $('passBtn').title = state.pendingSuit ? 'Сначала нужно выбрать масть валета' : state.pendingSevenFinish ? 'Завершающую семёрку обязательно покрыть — пропуск запрещён' : 'После добора можно пропустить ход';
  $('playBtn').innerHTML = permissions.canFinishTurn ? 'Завершить ход <span>→</span>' : 'Поставь карты двойным кликом <span>→</span>';
  $('suitPicker').classList.toggle('hidden', !permissions.canChooseSuit);
  $('suitPicker').dataset.cardId = permissions.canChooseSuit ? state.pendingSuit.cardId : '';
  $('suitPicker').querySelectorAll('button').forEach(button => { button.disabled = !permissions.canChooseSuit || socket.connected === false; });
  if (socket.connected === false) {
    $('handHint').textContent = 'Связь потеряна — действия доступны после переподключения.';
  } else if (state.pendingSuit) {
    $('handHint').textContent = permissions.canChooseSuit ? 'Валет уже на столе. Выбери масть ниже — это обязательно и при завершении раунда.' : `${pendingActionMessage()}. Пока масть не выбрана, ходить, добирать и пропускать нельзя.`;
  } else if (state.pendingSevenFinish) {
    $('handHint').textContent = permissions.coveringSeven ? (state.hasPlayableCard ? 'Есть подходящая карта — обязательно покрой 7. Добор и пропуск запрещены.' : 'Обязательно покрой завершающую 7: бери по одной до подходящей карты, затем сыграй. Пропуск запрещён.') : `${pendingActionMessage()}. Раунд завершится после покрытия.`;
  } else if (permissions.staged.length) {
    $('handHint').textContent = permissions.canFinishTurn ? `Во временном ходе ${permissions.staged.length} карт. Проверь девятки и заверши ход.` : 'Карты уже выложены во временный ход.';
  } else {
    $('handHint').textContent = state.isMyTurn ? 'Один клик — выделить карту, двойной клик — положить во временный ход.' : 'Ожидай своей очереди';
  }
}
function renderStats() {
  if (!statsData) return; const m = statsData.me;
  $('myStats').innerHTML = `<div class="profile-stat"><b>${m.rating || 0}</b><span>рейтинг</span></div><div class="profile-stat"><b>${m.gamesPlayed}</b><span>матчей</span></div><div class="profile-stat"><b>${m.wins}</b><span>побед</span></div><div class="profile-stat"><b>${m.roundWins}</b><span>выигранных раундов</span></div><div class="profile-stat hot"><b>${m.maxStreak}</b><span>максимальный стрик</span></div>`;
  $('leaderboard').innerHTML = statsData.leaderboard.length ? statsData.leaderboard.map((p,i) => `<div class="stats-row"><b class="rank-num">${i+1}</b><span>${escapeHTML(p.name)}</span><strong>${p.rating || 0} рейтинга</strong></div>`).join('') : '<div class="empty-stats">Пока нет завершённых матчей.</div>';
  $('friendsList').innerHTML = statsData.friends.length ? statsData.friends.map(p => `<div class="stats-row"><span>${escapeHTML(p.name)}</span><button class="mini-action" data-remove-friend="${p.profileId}">Убрать</button></div>`).join('') : '<div class="empty-stats">Добавляй соперников в друзья после игры.</div>';
  $('recentPlayers').innerHTML = statsData.recentPlayers.length ? `<div class="subhead">Недавние соперники</div>` + statsData.recentPlayers.map(p => `<div class="stats-row"><span>${escapeHTML(p.name)}</span><button class="mini-action" data-add-friend="${p.profileId}">＋ Друг</button></div>`).join('') : '';
  $('matchHistory').innerHTML = statsData.history.length ? statsData.history.map(h => `<div class="history-row"><div><b>${escapeHTML(h.winner)}</b> <span>— победитель</span><small>${new Date(h.date).toLocaleDateString('ru-RU')} · стол ${escapeHTML(h.roomCode)}</small></div><span>${h.players.length} игроков</span></div>`).join('') : '<div class="empty-stats">История появится после первой завершённой игры.</div>';
  document.querySelectorAll('[data-add-friend]').forEach(btn => btn.onclick = () => socket.emit('addFriend', { profileId: btn.dataset.addFriend }));
  document.querySelectorAll('[data-remove-friend]').forEach(btn => btn.onclick = () => socket.emit('removeFriend', { profileId: btn.dataset.removeFriend }));
}
function escapeHTML(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
