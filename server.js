const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const BOT_TOKEN = process.env.BOT_TOKEN || '';
const BOT_USERNAME = (process.env.BOT_USERNAME || '').replace(/^@/, '');
const WEBAPP_URL = (process.env.WEBAPP_URL || '').replace(/\/$/, '');
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'game-state.json');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });
app.use(express.static(path.join(__dirname, 'public')));
const AVATAR_DIR = path.join(DATA_DIR, 'avatars');
fs.mkdirSync(AVATAR_DIR, { recursive: true });
app.use('/uploads', express.static(AVATAR_DIR, { maxAge: '7d' }));
app.get('/health', (_req, res) => res.json({ ok: true, service: 'posledniy-na-konu', version: '3.4.1' }));
app.get('/api/config', (_req, res) => res.json({ botUsername: BOT_USERNAME, webAppUrl: WEBAPP_URL, telegramEnabled: Boolean(BOT_TOKEN && WEBAPP_URL) }));

const SUITS = ['clubs', 'diamonds', 'hearts', 'spades'];
const RANKS = ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUIT_SYMBOL = { clubs: '♣', diamonds: '♦', hearts: '♥', spades: '♠' };
const SUIT_NAME = { clubs: 'трефы', diamonds: 'бубны', hearts: 'червы', spades: 'пики' };
const PLAYER_COLORS = [
  { id: 'ruby', name: 'Рубин', hex: '#f29aaa' },
  { id: 'solar', name: 'Солнце', hex: '#f0d49a' },
  { id: 'arcane', name: 'Аркана', hex: '#c4a9ed' },
  { id: 'glacier', name: 'Лёд', hex: '#9bd8ed' },
  { id: 'emerald', name: 'Изумруд', hex: '#9ad9c4' },
  { id: 'rose', name: 'Роза', hex: '#e9b2d2' },
  { id: 'lumen', name: 'Люмен', hex: '#c8dfa0' },
  { id: 'sapphire', name: 'Сапфир', hex: '#aab9ed' }
];
const rooms = new Map();
const profiles = new Map();
const matchHistory = [];

function id() { return crypto.randomBytes(8).toString('hex'); }
function roomCode() { return crypto.randomBytes(3).toString('hex').toUpperCase(); }
function defaultProfile(identityKey, user = {}, fallbackName = 'Игрок') {
  return {
    profileId: id(), identityKey,
    name: String([user.first_name, user.last_name].filter(Boolean).join(' ') || fallbackName).slice(0, 24),
    username: user.username || '', photoUrl: user.photo_url || '',
    gamesPlayed: 0, wins: 0, roundWins: 0, maxStreak: 0,
    friends: [], recentPlayers: []
  };
}
function getProfile(identityKey, user = {}, fallbackName = 'Игрок') {
  if (!identityKey) return null;
  let p = profiles.get(identityKey);
  if (!p) { p = defaultProfile(identityKey, user, fallbackName); profiles.set(identityKey, p); }
  if (!p.customName && (user.first_name || user.last_name)) p.name = String([user.first_name, user.last_name].filter(Boolean).join(' ')).slice(0, 24);
  if (user.username) p.username = user.username;
  if (user.photo_url) p.photoUrl = user.photo_url;
  return p;
}
function publicProfile(p) {
  return { profileId: p.profileId, name: p.name, username: p.username, photoUrl: p.avatarUrl || p.photoUrl || '', bio: p.bio || '', rating: Number(p.rating || 0),
    gamesPlayed: p.gamesPlayed || 0, wins: p.wins || 0, roundWins: p.roundWins || 0, maxStreak: p.maxStreak || 0 };
}
function saveData() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const safeRooms = [...rooms.values()].map(r => ({ ...r, botTimer: undefined, roundTimer: undefined, players: r.players.map(p => ({ ...p, socketId: null })) }));
    const payload = { version: 2, savedAt: new Date().toISOString(), rooms: safeRooms,
      profiles: [...profiles.entries()], matchHistory: matchHistory.slice(-250) };
    const tmp = `${DATA_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload));
    fs.renameSync(tmp, DATA_FILE);
  } catch (e) { console.error('Не удалось сохранить игровые данные:', e.message); }
}
function loadData() {
  try {
    if (!fs.existsSync(DATA_FILE)) return;
    const payload = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    for (const [key, profile] of payload.profiles || []) profiles.set(key, profile);
    for (const item of payload.rooms || []) {
      if (item.phase === 'finished') continue;
      item.botTimer = null;
      item.eliminationCounter = item.eliminationCounter || 0;
      item.players = (item.players || []).map(p => ({ ...p, socketId: null, streak: p.streak || 0, shieldHp: Number.isFinite(p.shieldHp) ? p.shieldHp : Math.max(1, 121 - (p.points || 0)) }));
      rooms.set(item.code, item);
    }
    matchHistory.push(...(payload.matchHistory || []).slice(-250));
    console.log(`Восстановлено комнат: ${rooms.size}; профилей: ${profiles.size}`);
  } catch (e) { console.error('Не удалось загрузить сохранение:', e.message); }
}
loadData();

function validateTelegramInitData(initData) {
  if (!BOT_TOKEN) return { ok: true, user: null };
  if (!initData) return { ok: true, user: null }; // обычный браузер тоже разрешён
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash'); if (!hash) return { ok: false };
    params.delete('hash');
    const check = [...params.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('\n');
    const secret = crypto.createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest();
    const calculated = crypto.createHmac('sha256', secret).update(check).digest('hex');
    const a = Buffer.from(calculated, 'hex'), b = Buffer.from(hash, 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false };
    const authDate = Number(params.get('auth_date') || 0);
    if (!authDate || Date.now() / 1000 - authDate > 86400) return { ok: false };
    return { ok: true, user: JSON.parse(params.get('user') || 'null') };
  } catch { return { ok: false }; }
}
io.use((socket, next) => {
  const result = validateTelegramInitData(socket.handshake.auth?.initData || '');
  if (!result.ok) return next(new Error('Не удалось проверить аккаунт Telegram. Перезапустите игру.'));
  socket.data.telegramUser = result.user;
  const token = String(socket.handshake.auth?.playerToken || '').slice(0, 100);
  socket.data.identityKey = result.user?.id ? `tg:${result.user.id}` : (token ? `web:${token}` : `web:${id()}`);
  next();
});

function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
function makeDeck() { const cards = []; for (const suit of SUITS) for (const rank of RANKS) cards.push({ id: id(), suit, rank }); return shuffle(cards); }
function scoreCard(c) { return ({ '10': 10, J: 5, Q: 10, K: 10, A: 11 })[c.rank] || 0; }
function nameFor(p) { return p.name || 'Игрок'; }
function publicCard(c) { return { id: c.id, suit: c.suit, rank: c.rank, ...(c.rank === 'J' && c.declaredSuit ? { declaredSuit: c.declaredSuit } : {}) }; }
function roomOf(socket) { return socket.data.roomCode && rooms.get(socket.data.roomCode); }
function log(room, message) { room.log.push(message); room.log = room.log.slice(-45); }
function ensurePlayerColors(room) {
  const used = new Set();
  for (const player of room.players) {
    if (!PLAYER_COLORS.some(color => color.id === player.colorId) || used.has(player.colorId)) {
      player.colorId = PLAYER_COLORS.find(color => !used.has(color.id))?.id || null;
    }
    if (player.colorId) used.add(player.colorId);
  }
}
function playerColor(player) { return PLAYER_COLORS.find(color => color.id === player?.colorId) || null; }
function nextAliveIndex(room, from, steps = 1) {
  let idx = from;
  for (let n = 0; n < steps; n++) {
    let tries = 0;
    do { idx = (idx + room.direction + room.players.length) % room.players.length; tries++; }
    while (room.players[idx].eliminated && tries <= room.players.length);
  }
  return idx;
}
function aliveCount(room) { return room.players.filter(p => !p.eliminated).length; }
function topCard(room) { return room.discard[room.discard.length - 1]; }
function normalizeOpeningState(room) {
  // Совместимость со старыми сохранёнными комнатами: если обязательная
  // стартовая карта уже лежит сверху сброса, первый ход завершён.
  const openingCardIsStaged = (room.turnCards || []).some(card => card.id === room.openingCardId);
  if (room.openingCardId && !openingCardIsStaged && topCard(room)?.id === room.openingCardId) {
    room.openingCardId = null;
    room.freeOpeningTurn = false;
  }
}
function recycle(room) {
  if (room.deck.length || room.discard.length <= 1) return false;
  const top = room.discard.pop(); room.deck = shuffle(room.discard.map(c => ({ id: c.id, suit: c.suit, rank: c.rank }))); room.discard = [top];
  room.acesPlayed = 0;
  log(room, '♻ КОЛОДА ПЕРЕВЕРНУТА: сброс перемешан и возвращён в колоду. Счётчик тузов обнулён.');
  return true;
}
function drawOne(room, p) { recycle(room); if (!room.deck.length) return null; const c = room.deck.pop(); p.hand.push(c); return c; }
function canPlaySingle(card, top, activeSuit) {
  // Валет и 9♠ свободны; остальные карты совпадают по масти или номиналу.
  if (card.rank === 'J' || (card.rank === '9' && card.suit === 'spades')) return true;
  return card.suit === activeSuit || card.rank === top?.rank;
}
function canPlayForPlayer(player, card, top, activeSuit) {
  const onlyNines = player.hand.length > 0 && player.hand.every(c => c.rank === '9');
  return canPlaySingle(card, top, activeSuit) && (card.rank !== '9' || onlyNines || player.hand.some(other => other.rank !== '9'));
}
function validateSequence(room, player, ids, options = {}) {
  if (!Array.isArray(ids) || !ids.length || ids.length > player.hand.length) return { error: 'Выберите карты для хода.' };
  if (new Set(ids).size !== ids.length) return { error: 'Одна карта выбрана несколько раз.' };
  const cards = ids.map(cid => player.hand.find(c => c.id === cid));
  if (cards.some(c => !c)) return { error: 'Одна из карт не найдена в вашей руке.' };
  let virtualTop = topCard(room), activeSuit = room.activeSuit || virtualTop?.suit || null;
  const freeOpening = Boolean(room.freeOpeningTurn && room.players[room.currentIndex]?.id === player.id);
  let pendingNines = 0;
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    // Каждая девятка открывает проводник, каждая проведённая не-девятка закрывает один.
    // Группы одинакового номинала также допустимы (совпадают с виртуальной верхней картой).
    const conducted = pendingNines > 0 && c.rank !== '9';
    if (!conducted && !(freeOpening && i === 0) && !(room.openingCardId && i === 0 && c.id === room.openingCardId) && !canPlaySingle(c, virtualTop, activeSuit)) {
      return { error: 'Карты должны совпадать по масти или номиналу с верхней картой.' };
    }
    if (c.rank === '9') pendingNines++;
    else if (conducted) pendingNines--;
    virtualTop = c;
    // Промежуточный валет не требует заказа масти. Заказ делается только для верхнего,
    // уже выложенного валета отдельным действием chooseSuit.
    activeSuit = c.suit;
  }
  const autoNines = pendingNines > 0 && cards.length === player.hand.length && cards.every(c => c.rank === '9');
  if (pendingNines > 0 && !autoNines && !options.allowOpenNine) return { error: 'Проведите карту через каждую девятку (любой масти).' };
  return { cards, pendingNines, autoNines };
}
// Добор для финиша девятками рассчитывается на копии: при физически исчерпанной
// колоде не теряем карты игрока и не оставляем незакрытую стопку на настоящем столе.
function prepareNineFinish(room, cards, debt) {
  const preview = { ...room, deck: room.deck.slice(), discard: room.discard.concat(cards), log: [] };
  const drawn = [], receiver = { hand: [] };
  while (debt > 0) {
    const available = preview.deck.concat(preview.discard.slice(0, -1));
    if (!available.some(c => c.rank !== '9') || drawn.length >= 1024) {
      return { error: 'В колоде и сбросе недостаточно карт, чтобы закрыть все девятки. Ход не выполнен.' };
    }
    const c = drawOne(preview, receiver);
    if (!c) return { error: 'В колоде нет карт для закрытия девяток. Ход не выполнен.' };
    receiver.hand.pop(); drawn.push(c); preview.discard.push(c);
    // Автоматически вытянутая девятка сама требует дополнительного покрытия.
    debt += c.rank === '9' ? 1 : -1;
  }
  return { preview, drawn };
}
function hasPlayableForTurn(room, player) {
  return Boolean(room.freeOpeningTurn || player.hand.some(c => canPlayForPlayer(player, c, topCard(room), room.activeSuit)));
}
function turnError(room, player) {
  normalizeOpeningState(room);
  if (room.phase !== 'playing' || !player || player.eliminated || room.players[room.currentIndex]?.id !== player.id) return 'Сейчас не ваш ход.';
  if (room.pendingSuit) return 'Сначала выберите масть уже выложенного валета.';
  return null;
}
function drawForTurn(room, player) {
  const error = turnError(room, player); if (error) return { error };
  if ((room.firstTurnPending || room.openingCardId || room.freeOpeningTurn) && !room.turnCards?.length) return { error: 'На первом ходу нельзя добирать карты — положите разрешённую стартовую карту.' };
  if (room.pendingSevenFinish) {
    if (hasPlayableForTurn(room, player)) return { error: 'Нужно покрыть последнюю семёрку подходящей картой — добор не требуется.' };
  } else if (room.hasDrawnThisTurn) return { error: 'В этот ход вы уже брали карту.' };
  const card = drawOne(room, player);
  if (!card) return { error: 'В колоде пока нет карт для добора.' };
  room.hasDrawnThisTurn = true;
  log(room, `${nameFor(player)} берёт 1 карту из колоды. В колоде осталось ${room.deck.length}.`);
  return { ok: true, card };
}
function passForTurn(room, player) {
  const error = turnError(room, player); if (error) return { error };
  if (room.pendingSevenFinish) return { error: 'Нельзя пропустить ход: сначала покройте последнюю семёрку.' };
  if (!room.hasDrawnThisTurn) return { error: 'Сначала возьмите одну карту из колоды — после добора можно сыграть или пропустить ход.' };
  log(room, `${nameFor(player)} пропускает ход после добора карты.`);
  room.streak = null; player.streak = 0;
  room.currentIndex = nextAliveIndex(room, room.currentIndex, 1); room.hasDrawnThisTurn = false;
  return { ok: true };
}
function removePlayed(player, cards) { const ids = new Set(cards.map(c => c.id)); player.hand = player.hand.filter(c => !ids.has(c.id)); }
function addRecent(profile, otherProfile) {
  if (!profile || !otherProfile || profile.profileId === otherProfile.profileId) return;
  profile.recentPlayers = profile.recentPlayers || [];
  profile.recentPlayers = [{ profileId: otherProfile.profileId, name: otherProfile.name, username: otherProfile.username }, ...profile.recentPlayers.filter(x => x.profileId !== otherProfile.profileId)].slice(0, 20);
}
function recordMatch(room) {
  if (room.matchRecorded) return;
  room.matchRecorded = true;
  const ordered = [...room.players].sort((a, b) => {
    if (a.id === room.champion) return -1;
    if (b.id === room.champion) return 1;
    const roundDiff = (b.eliminatedRound || 0) - (a.eliminatedRound || 0);
    if (roundDiff) return roundDiff;
    const pointDiff = (a.points || 0) - (b.points || 0);
    if (pointDiff) return pointDiff;
    return (b.eliminationOrder || 0) - (a.eliminationOrder || 0);
  });
  const placements = new Map(ordered.map((p, i) => [p.id, i + 1]));
  const multi = room.players.length > 2;
  const ratingChanges = new Map();
  for (const p of room.players) {
    const place = placements.get(p.id) || room.players.length;
    const delta = place === 1 ? 10 : (place === 2 && multi ? 0 : -3);
    ratingChanges.set(p.id, delta);
    if (p.isBot || !p.profileId) continue;
    const profile = [...profiles.values()].find(x => x.profileId === p.profileId);
    if (!profile) continue;
    profile.gamesPlayed = (profile.gamesPlayed || 0) + 1;
    profile.rating = (profile.rating || 0) + delta;
    profile.ratingChange = delta;
    if (place === 1) profile.wins = (profile.wins || 0) + 1;
    for (const other of room.players.filter(x => !x.isBot && x.profileId)) {
      const op = [...profiles.values()].find(x => x.profileId === other.profileId);
      addRecent(profile, op);
    }
  }
  const winner = room.players.find(p => p.id === room.champion);
  room.finalResults = room.players.map(p => ({ playerId: p.id, place: placements.get(p.id), ratingChange: ratingChanges.get(p.id) || 0 }));
  const entry = { id: id(), date: new Date().toISOString(), roomCode: room.code, mode: room.mode || 'kubrik',
    winner: winner ? winner.name : 'Не определён', winnerProfileId: winner?.profileId || null,
    players: room.players.map(p => ({ name: p.name, profileId: p.profileId || null, isBot: p.isBot, points: p.points, eliminated: p.eliminated, place: placements.get(p.id), ratingChange: ratingChanges.get(p.id) || 0 })) };
  matchHistory.unshift(entry); if (matchHistory.length > 250) matchHistory.length = 250;
  saveData();
}
function finishRound(room, winner, finalJacks) {
  room.pendingSuit = null; room.pendingSevenFinish = null;
  clearTimeout(room.roundTimer);
  const multiplier = finalJacks > 0 ? Math.pow(2, Math.min(4, finalJacks)) : 1;
  const eliminatedNow = [];
  const penalties = new Map(), shieldEvents = new Map();
  room.players.forEach(p => {
    if (p.id === winner.id || p.eliminated) {
      penalties.set(p.id, 0);
      shieldEvents.set(p.id, { damage: 0, blocked: 0, healed: false, hp: p.shieldHp ?? 121 });
      return;
    }
    const raw = p.hand.reduce((sum, c) => sum + scoreCard(c), 0);
    let gained = raw * multiplier, damage = 0, blocked = 0, healed = false;
    const before = Number.isFinite(p.points) ? p.points : 0;
    if (gained <= 25) {
      blocked = gained;
      log(room, `${nameFor(p)}: ${raw} × ${multiplier} = ${gained} — атака не пробила щит (≤25).`);
      gained = 0;
    } else {
      const total = before + gained;
      damage = gained;
      if (total === 120) {
        p.points = 0; p.shieldHp = 121; healed = true;
        log(room, `${nameFor(p)} получает ${damage} урона по щиту, остаётся 1 HP — щит перезаряжается!`);
      } else {
        p.points = total;
        p.shieldHp = 121 - total;
        if (total > 121) {
          p.eliminated = true;
          room.eliminationCounter = (room.eliminationCounter || 0) + 1;
          p.eliminationOrder = room.eliminationCounter;
          p.eliminatedRound = room.roundNumber || 0;
          eliminatedNow.push(p.id);
          log(room, `${nameFor(p)}: щит разрушен! Остаточный урон достигает аватара — игрок выбывает.`);
        } else {
          log(room, `${nameFor(p)} получает ${damage} урона по щиту. Остаток прочности: ${p.shieldHp}/121.`);
        }
      }
    }
    penalties.set(p.id, gained);
    shieldEvents.set(p.id, { damage, blocked, healed, hp: p.shieldHp ?? 121, overflow: Math.max(0, totalSafe(before, gained) - 121) });
  });
  room.roundSummary = room.players.map(p => {
    const ev = shieldEvents.get(p.id) || { damage: 0, blocked: 0, healed: false, hp: p.shieldHp ?? 121, overflow: 0 };
    return { playerId: p.id, name: nameFor(p), profileId: p.profileId || null,
      photoUrl: p.photoUrl || '', isBot: Boolean(p.isBot), cards: p.activeThisRound ? (p.hand || []).map(publicCard) : [],
      handPoints: p.activeThisRound ? (p.hand || []).reduce((sum, c) => sum + scoreCard(c), 0) : 0,
      multiplier: p.id === winner.id ? 1 : multiplier,
      penalty: penalties.get(p.id) ?? 0, shieldDamage: ev.damage, shieldBlocked: ev.blocked,
      shieldHealed: ev.healed, shieldHp: ev.hp, shieldOverflow: ev.overflow,
      totalPoints: p.points, eliminatedNow: eliminatedNow.includes(p.id), eliminated: Boolean(p.eliminated), surrendered: Boolean(p.surrendered), isWinner: p.id === winner.id };
  });
  const wp = winner.profileId && [...profiles.values()].find(x => x.profileId === winner.profileId);
  if (wp) wp.roundWins++;
  log(room, `${nameFor(winner)} закончил(а) раунд!${multiplier > 1 ? ` Множитель за вальты: ×${multiplier}.` : ''}`);
  room.roundWinner = winner.id; room.phase = aliveCount(room) <= 1 ? 'finished' : 'roundEnd';
  room.roundReady = {};
  for (const p of room.players) if (p.isBot || p.eliminated) room.roundReady[p.id] = true;
  room.roundColorPlayerId = winner.id;
  if (room.phase === 'finished') {
    const champ = room.players.find(p => !p.eliminated); room.champion = champ ? champ.id : winner.id;
    room.roundColorPlayerId = room.champion;
    log(room, `${nameFor(room.players.find(p => p.id === room.champion))} победил(а) в матче!`);
    recordMatch(room);
  } else {
    room.roundEndsAt = null;
    const humans = room.players.filter(p => !p.isBot && !p.eliminated).length;
    log(room, `Раунд завершён. Нажмите «Готово», чтобы начать следующую раздачу (${humans} игрок${humans === 1 ? '' : 'а'}).`);
  }
}
function totalSafe(before, gained) { return before + gained; }

function completePlay(room, player, cards, previousStreak) {
  const firstTurnWasPending = Boolean(room.firstTurnPending);
  room.firstTurnPending = false;
  const last = cards[cards.length - 1];
  // Покрытие последней семёрки завершает исходный раунд, даже если покрывающий
  // тоже освободил руку или сверху оказалась ещё одна семёрка.
  if (room.pendingSevenFinish) {
    const pending = room.pendingSevenFinish;
    const winner = room.players.find(p => p.id === pending.winnerId);
    room.pendingSevenFinish = null;
    if (winner && !winner.eliminated) {
      log(room, `${nameFor(player)} покрыл(а) последнюю семёрку.`);
      finishRound(room, winner, pending.finalJacks || 0);
      return { ok: true };
    }
  }
  const finishing = player.hand.length === 0;
  const finalJacks = cards.filter(c => c.rank === 'J').length;
  if (finishing && last.rank !== '7') {
    finishRound(room, player, finalJacks); return { ok: true };
  }
  let drawCount = 0;
  for (const c of cards) { if (c.rank === '6') drawCount += 2; if (c.rank === '7' || c.rank === '8') drawCount += 1; if (c.rank === 'K' && c.suit === 'spades') drawCount += 5; }
  const oldAces = room.acesPlayed || 0;
  room.acesPlayed = oldAces + cards.filter(c => c.rank === 'A').length;
  // Первый туз после старта или переворота колоды не пропускает ход.
  // Все следующие тузы до следующего переворота работают как обычные
  // пропускающие карты. Это правило действует и для группы/цепочки тузов.
  const aceCount = cards.filter(c => c.rank === 'A').length;
  const aceSkips = last.rank === 'A' ? Math.max(0, aceCount - ((oldAces === 0 || firstTurnWasPending) ? 1 : 0)) : 0;
  const skipCount = aceSkips || ((last.rank === '6' || last.rank === '8' || (last.rank === 'K' && last.suit === 'spades')) ? 1 : 0);
  const targetIdx = nextAliveIndex(room, room.currentIndex, 1), target = room.players[targetIdx];
  let drawn = 0;
  for (let i = 0; i < drawCount; i++) { if (!drawOne(room, target)) break; drawn++; }
  if (drawCount) log(room, `${nameFor(target)} берёт ${drawn} карт${drawn === 1 ? 'у' : ''} из колоды. В колоде осталось ${room.deck.length}.`);
  room.hasDrawnThisTurn = false;
  if (finishing && last.rank === '7') {
    room.pendingSevenFinish = { winnerId: player.id, coverPlayerId: target.id, finalJacks };
    room.currentIndex = targetIdx; room.streak = null; player.streak = 0;
    log(room, `${nameFor(player)} закончил(а) семёркой. ${nameFor(target)} обязан(а) покрыть её; при необходимости добирает до подходящей карты.`);
    return { ok: true };
  }
  room.currentIndex = nextAliveIndex(room, room.currentIndex, 1 + skipCount);
  if (skipCount) log(room, `${skipCount} пропуск${skipCount === 1 ? ' хода' : 'а ходов'} применено.`);
  if (room.players[room.currentIndex]?.id === player.id) {
    room.streak = { playerId: player.id, count: previousStreak + 1 };
    player.streak = room.streak.count;
    if (player.profileId) {
      const profile = [...profiles.values()].find(x => x.profileId === player.profileId);
      if (profile) profile.maxStreak = Math.max(profile.maxStreak || 0, room.streak.count);
    }
    if (room.streak.count === 2) log(room, `🔥 ${nameFor(player)} делает ДАБЛСТРИК!`);
    else if (room.streak.count === 3) log(room, `⚡ ${nameFor(player)} делает ТРИПЛСТРИК!`);
    else if (room.streak.count === 4) log(room, `💥 ${nameFor(player)} делает УЛЬТАСТРИК!`);
    else if (room.streak.count > 4) log(room, `🌌 ${nameFor(player)} УЛЬТУЕТ! ×${room.streak.count}`);
  } else { room.streak = null; player.streak = 0; }
  return { ok: true };
}
function stagedBaseRoom(room) {
  const count = Array.isArray(room.turnCards) ? room.turnCards.length : 0;
  return { ...room, discard: room.discard.slice(0, Math.max(0, room.discard.length - count)), activeSuit: room.turnBaseSuit || room.activeSuit };
}
function stageCard(room, player, cardId) {
  const error = turnError(room, player); if (error) return { error };
  if (room.pendingSevenFinish || room.pendingSuit) return { error: 'Сначала завершите обязательное действие текущего хода.' };
  if (room.turnPlayerId && room.turnPlayerId !== player.id) return { error: 'У другого игрока уже есть незавершённая выкладка.' };
  const existingCards = room.turnCards || [];
  const stagedIds = existingCards.map(c => c.id);
  const allIds = stagedIds.concat(cardId);
  if (room.openingCardId && existingCards.length === 0 && cardId !== room.openingCardId) return { error: 'Первый ход можно начать только со старшей бубной.' };
  const validationRoom = { ...room, turnCards: existingCards, turnBaseSuit: room.turnBaseSuit || room.activeSuit };
  const virtualPlayer = { ...player, hand: player.hand.concat(existingCards) };
  // Во временной стопке можно сначала открыть девятку, а затем добавить
  // карту-проведение. При подтверждении finishStaged строгая проверка
  // остаётся включённой и незакрытая девятка не завершится.
  const result = validateSequence(stagedBaseRoom(validationRoom), virtualPlayer, allIds, { allowOpenNine: true });
  if (result.error) return result;
  const card = player.hand.find(c => c.id === cardId);
  if (!card) return { error: 'Эта карта уже выложена или отсутствует в руке.' };
  if (!room.turnPlayerId) { room.turnPlayerId = player.id; room.turnCards = []; room.turnBaseSuit = room.activeSuit; }
  player.hand = player.hand.filter(c => c.id !== cardId);
  room.turnCards.push(card);
  room.discard.push(card);
  room.lastPlayedCards = room.turnCards.map(publicCard); room.lastPlayedBy = player.id;
  return { ok: true, cards: room.turnCards.map(publicCard), debt: result.pendingNines || 0 };
}
function returnStaged(room, player) {
  const error = turnError(room, player); if (error) return { error };
  if (!room.turnPlayerId || room.turnPlayerId !== player.id) return { error: 'Нет карт для возврата.' };
  const cards = room.turnCards || [];
  const ids = new Set(cards.map(c => c.id));
  player.hand = player.hand.concat(cards);
  room.discard = room.discard.filter(c => !ids.has(c.id));
  room.turnCards = []; room.turnPlayerId = null; room.turnBaseSuit = room.activeSuit; room.lastPlayedCards = null; room.lastPlayedBy = null;
  return { ok: true };
}
function finishStaged(room, player) {
  const error = turnError(room, player); if (error) return { error };
  if (!room.turnCards?.length || room.turnPlayerId !== player.id) return { error: 'Сначала положите хотя бы одну карту двойным нажатием.' };
  const ids = room.turnCards.map(c => c.id);
  const cards = room.turnCards.slice();
  const baseDiscard = room.discard.slice(0, room.discard.length - cards.length);
  const base = { ...room, discard: baseDiscard, activeSuit: room.turnBaseSuit || room.activeSuit };
  const virtualPlayer = { ...player, hand: player.hand.concat(cards) };
  const result = validateSequence(base, virtualPlayer, ids);
  if (result.error) return result;
  const previousStreak = room.streak?.playerId === player.id ? room.streak.count : 0;
  const automatic = result.autoNines ? prepareNineFinish(base, cards, result.pendingNines) : null;
  if (automatic?.error) return automatic;
  if (automatic) {
    room.deck = automatic.preview.deck; room.discard = baseDiscard.concat(cards, automatic.drawn); room.acesPlayed = automatic.preview.acesPlayed;
    log(room, `${nameFor(player)} автоматически добрал(а) и выложил(а) ${automatic.drawn.length} карт для закрытия девяток.`);
  }
  room.turnCards = []; room.turnPlayerId = null; room.turnBaseSuit = null;
  room.lastPlayedCards = (automatic ? cards.concat(automatic.drawn) : cards).map(publicCard); room.lastPlayedBy = player.id;
  room.freeOpeningTurn = false; room.openingCardId = null;
  const played = automatic ? cards.concat(automatic.drawn) : cards;
  const last = played[played.length - 1]; room.activeSuit = last.suit;
  log(room, `${nameFor(player)} завершил(а) ход: ${played.map(c => `${c.rank}${SUIT_SYMBOL[c.suit]}`).join(' ')}`);
  if (last.rank === 'J') { room.pendingSuit = { playerId: player.id, cardId: last.id, cards: played.map(publicCard), previousStreak }; return { ok: true, needsSuit: true }; }
  return completePlay(room, player, played, previousStreak);
}

function applyPlay(room, player, ids) {
  const error = turnError(room, player); if (error) return { error };
  const result = validateSequence(room, player, ids); if (result.error) return result;
  const previousStreak = room.streak?.playerId === player.id ? room.streak.count : 0;
  let cards = result.cards;
  let automatic = null;
  if (result.autoNines) {
    automatic = prepareNineFinish(room, cards, result.pendingNines);
    if (automatic.error) return automatic;
  }
  removePlayed(player, cards);
  if (automatic) {
    cards = cards.concat(automatic.drawn);
    room.deck = automatic.preview.deck; room.discard = automatic.preview.discard;
    room.acesPlayed = automatic.preview.acesPlayed;
    for (const entry of automatic.preview.log) log(room, entry);
    log(room, `${nameFor(player)} автоматически добрал(а) и выложил(а) ${automatic.drawn.length} карт для закрытия девяток.`);
  } else for (const c of cards) room.discard.push(c);
  room.lastPlayedCards = cards.map(publicCard); room.lastPlayedBy = player.id;
  room.freeOpeningTurn = false; room.openingCardId = null;
  const last = cards[cards.length - 1]; room.activeSuit = last.suit;
  log(room, `${nameFor(player)} сыграл(а): ${cards.map(c => `${c.rank}${SUIT_SYMBOL[c.suit]}`).join(' ')}`);
  if (last.rank === 'J') {
    room.pendingSuit = { playerId: player.id, cardId: last.id, cards: cards.map(publicCard), previousStreak };
    log(room, `${nameFor(player)} выбирает масть выложенного валета.`);
    return { ok: true, needsSuit: true };
  }
  return completePlay(room, player, cards, previousStreak);
}
function chooseJackSuit(room, player, suit, cardId) {
  const pending = room.pendingSuit;
  if (room.phase !== 'playing' || !pending || !player || player.eliminated || pending.playerId !== player.id) return { error: 'Сейчас вы не выбираете масть валета.' };
  if (!SUITS.includes(suit)) return { error: 'Выберите допустимую масть.' };
  const top = topCard(room);
  if (!cardId || cardId !== pending.cardId || top?.id !== pending.cardId || top.rank !== 'J') return { error: 'Этот валет больше не ожидает выбора масти.' };
  top.declaredSuit = suit; room.activeSuit = suit;
  if (room.lastPlayedCards) room.lastPlayedCards = room.lastPlayedCards.map(c => c.id === top.id ? publicCard(top) : c);
  const cards = pending.cards.map(c => c.id === top.id ? publicCard(top) : c);
  room.pendingSuit = null;
  log(room, `${nameFor(player)} заказал(а) ${SUIT_NAME[suit]} для валета на столе.`);
  return completePlay(room, player, cards, pending.previousStreak || 0);
}
function startRound(room) {
  const firstRound = !room.roundNumber;
  const previousWinnerId = room.roundWinner;
  clearTimeout(room.roundTimer); room.roundTimer = null; room.roundEndsAt = null; room.roundSummary = null;
  room.roundColorPlayerId = null;
  room.lastPlayedCards = null; room.lastPlayedBy = null;
  room.pendingSuit = null; room.pendingSevenFinish = null;
  room.deck = makeDeck(); room.discard = []; room.activeSuit = null; room.direction = 1; room.streak = null;
  room.acesPlayed = 0; room.hasDrawnThisTurn = false; room.turnCards = []; room.turnPlayerId = null; room.openingCardId = null; room.firstTurnPending = true;
  room.players.forEach(p => { p.activeThisRound = !p.eliminated; if (!p.eliminated) { p.hand = []; p.streak = 0; } });
  const activePlayers = room.players.filter(p => !p.eliminated);
  const cardsPerPlayer = Math.min(5, Math.floor(room.deck.length / Math.max(1, activePlayers.length)));
  for (let n = 0; n < cardsPerPlayer; n++) for (const p of activePlayers) p.hand.push(room.deck.pop());
  log(room, `Раздача: по ${cardsPerPlayer} карт каждому. В колоде осталось ${room.deck.length}.`);
  if (!firstRound) {
    const winner = activePlayers.find(p => p.id === previousWinnerId) || activePlayers[0];
    room.currentIndex = room.players.findIndex(p => p.id === winner?.id);
    room.freeOpeningTurn = true;
    log(room, `${nameFor(winner)} начинает новый раунд как победитель предыдущего — можно сыграть любую карту.`);
  } else {
    // Только самый первый раунд начинается со старшей бубны.
    const diamonds = [];
    const rankValue = { A: 9, K: 8, Q: 7, J: 6, '10': 5, '9': 4, '8': 3, '7': 2, '6': 1 };
    for (const p of activePlayers) for (const c of p.hand) if (c.suit === 'diamonds') diamonds.push({ p, c });
    if (diamonds.length) {
      diamonds.sort((a,b) => rankValue[b.c.rank] - rankValue[a.c.rank]);
      const chosen = diamonds[0];
      room.currentIndex = room.players.findIndex(p => p.id === chosen.p.id);
      room.openingCardId = chosen.c.id;
      log(room, `${nameFor(chosen.p)} получает первый ход со старшей бубной ${chosen.c.rank}${SUIT_SYMBOL[chosen.c.suit]}.`);
    } else {
      const index = activePlayers.length ? Math.floor(Math.random() * activePlayers.length) : 0;
      room.currentIndex = room.players.findIndex(p => p.id === activePlayers[index]?.id);
      room.freeOpeningTurn = true;
      log(room, `${nameFor(room.players[room.currentIndex])} получает случайный первый ход — бубен нет.`);
    }
  }
  room.phase = 'playing'; room.freeOpeningTurn = !room.openingCardId; room.roundWinner = null; room.roundNumber = (room.roundNumber || 0) + 1; room.roundReady = {};
}
function viewFor(room, playerId) {
  normalizeOpeningState(room);
  ensurePlayerColors(room);
  const me = room.players.find(p => p.id === playerId);
  const isMyTurn = room.phase === 'playing' && !room.pendingSuit && room.players[room.currentIndex]?.id === playerId;
  const currentTop = topCard(room);
  const hasPlayableCard = Boolean(me && ((room.freeOpeningTurn && isMyTurn) || (room.openingCardId && isMyTurn && me.hand.some(c => c.id === room.openingCardId)) || (currentTop && me.hand.some(c => canPlayForPlayer(me, c, currentTop, room.activeSuit)))));
  return {
    code: room.code, phase: room.phase, hostId: room.hostId, meId: playerId, mode: room.mode || 'kubrik', openingCardId: room.openingCardId || null, freeOpeningTurn: Boolean(room.freeOpeningTurn),
    roundNumber: room.roundNumber || 0,
    players: room.players.map((p, index) => { const profile = p.profileId ? [...profiles.values()].find(x => x.profileId === p.profileId) : null; return { id: p.id, profileId: p.profileId || null, name: nameFor(p), username: p.username || '', photoUrl: profile ? (profile.avatarUrl || profile.photoUrl || '') : (p.photoUrl || ''), bio: profile?.bio || '', rating: profile?.rating || 0, gamesPlayed: profile?.gamesPlayed || 0, wins: profile?.wins || 0, roundWins: profile?.roundWins || 0, maxStreak: profile?.maxStreak || 0, place: room.finalResults?.find(x => x.playerId === p.id)?.place || null, ratingChange: room.finalResults?.find(x => x.playerId === p.id)?.ratingChange ?? null, colorId: p.colorId, color: playerColor(p)?.hex || null, isBot: p.isBot, points: p.points, shieldHp: Number.isFinite(p.shieldHp) ? p.shieldHp : Math.max(1, 121 - (p.points || 0)), handCount: p.hand.length, eliminated: p.eliminated, isCurrent: room.phase === 'playing' && index === room.currentIndex, currentStreak: room.streak?.playerId === p.id && room.players[room.currentIndex]?.id === p.id ? room.streak.count : 0 }; }),
    hand: me ? me.hand.map(card => ({ ...publicCard(card), playable: Boolean(isMyTurn && (room.freeOpeningTurn || (room.openingCardId && card.id === room.openingCardId) || (currentTop && canPlayForPlayer(me, card, currentTop, room.activeSuit)))) })) : [], discard: room.discard.slice(-1).map(publicCard), activeSuit: room.activeSuit,
    deckCount: room.deck.length, log: room.log.slice(-24), roundWinner: room.roundWinner, champion: room.champion, roundSummary: room.roundSummary || null, roundEndsAt: room.roundEndsAt || null,
    colorOptions: PLAYER_COLORS.map(color => ({ ...color, available: !room.players.some(p => p.id !== playerId && p.colorId === color.id) })),
    roundColor: playerColor(room.players.find(p => p.id === room.roundColorPlayerId))?.hex || null,
    currentPlayer: room.players[room.currentIndex]?.id || null, turnCards: (room.turnCards || []).map(publicCard), turnDebt: (() => { let debt = 0; for (const c of room.turnCards || []) c.rank === '9' ? debt++ : debt = Math.max(0, debt - 1); return debt; })(), canStage: Boolean(isMyTurn && !room.pendingSuit && !room.pendingSevenFinish && (!room.turnPlayerId || room.turnPlayerId === playerId)), canFinishTurn: Boolean(isMyTurn && room.turnPlayerId === playerId && room.turnCards?.length), canReturnTurn: Boolean(isMyTurn && room.turnPlayerId === playerId && room.turnCards?.length), readyPlayers: Object.keys(room.roundReady || {}), allReady: room.phase === 'roundEnd' && room.players.filter(p => !p.isBot && !p.eliminated).every(p => room.roundReady?.[p.id]), isReady: Boolean(room.roundReady?.[playerId]), streak: room.streak || null,
    lastPlayedCards: room.lastPlayedCards || null, lastPlayedBy: room.lastPlayedBy || null, chat: room.chat || [],
    canStart: room.phase === 'lobby' && room.hostId === playerId,
    canNextRound: false,
    pendingSuit: room.pendingSuit ? { playerId: room.pendingSuit.playerId, cardId: room.pendingSuit.cardId } : null,
    canChooseSuit: Boolean(room.phase === 'playing' && room.pendingSuit?.playerId === playerId),
    pendingSevenFinish: room.pendingSevenFinish ? { winnerId: room.pendingSevenFinish.winnerId, coverPlayerId: room.pendingSevenFinish.coverPlayerId } : null,
    isMyTurn, hasPlayableCard: isMyTurn && hasPlayableCard, hasDrawnThisTurn: Boolean(room.hasDrawnThisTurn && isMyTurn), acesPlayed: room.acesPlayed || 0
  };
}
function emitRoom(room) { for (const p of room.players) if (p.socketId) io.to(p.socketId).emit('state', viewFor(room, p.id)); }
function broadcast(room) { emitRoom(room); saveData(); }
function profileForSocket(socket) { return getProfile(socket.data.identityKey, socket.data.telegramUser || {}, 'Игрок'); }
function attachPlayer(socket, room, player, reconnected = false) {
  if (player.socketId && player.socketId !== socket.id) io.sockets.sockets.get(player.socketId)?.disconnect(true);
  player.socketId = socket.id; socket.data.roomCode = room.code; socket.data.playerId = player.id;
  socket.emit('joined', { playerId: player.id, code: room.code, reconnected });
  broadcast(room);
}
function statsFor(socket) {
  const p = profileForSocket(socket);
  const leaderboard = [...profiles.values()].sort((a, b) => (b.rating || 0) - (a.rating || 0) || b.wins - a.wins || b.gamesPlayed - a.gamesPlayed).slice(0, 20).map(publicProfile);
  const friends = (p.friends || []).map(fid => [...profiles.values()].find(x => x.profileId === fid)).filter(Boolean).map(publicProfile);
  const history = matchHistory.filter(m => m.players.some(x => x.profileId === p.profileId)).slice(0, 20);
  socket.emit('statsData', { me: publicProfile(p), leaderboard, friends, recentPlayers: p.recentPlayers || [], history });
}
function botSuit(player, fallback) {
  return [...SUITS].sort((a, b) => player.hand.filter(c => c.suit === b).length - player.hand.filter(c => c.suit === a).length)[0] || fallback || 'hearts';
}
function botTurn(room) {
  if (room.phase !== 'playing') return;
  const p = room.players[room.currentIndex]; if (!p || !p.isBot) return;
  if (room.pendingSuit) {
    if (room.pendingSuit.playerId === p.id) chooseJackSuit(room, p, botSuit(p, room.activeSuit), room.pendingSuit.cardId);
    broadcast(room); room.lastPlayedCards = null; room.lastPlayedBy = null; scheduleBot(room); return;
  }
  const findCard = () => room.openingCardId ? p.hand.find(c => c.id === room.openingCardId) : (room.freeOpeningTurn ? p.hand[0] : p.hand.find(c => canPlayForPlayer(p, c, topCard(room), room.activeSuit)));
  let chosen = findCard();
  if (room.pendingSevenFinish) {
    // Покрывающий бот не может пропускать: добирает до первой подходящей карты.
    while (!chosen) {
      const result = drawForTurn(room, p);
      if (!result.ok) { log(room, `${nameFor(p)} не может добрать карту: ${result.error}`); broadcast(room); return; }
      chosen = findCard();
    }
  } else {
    const mustDraw = !chosen;
    const voluntarilyDraw = Boolean(chosen && !room.hasDrawnThisTurn && Math.random() < 0.22);
    if ((mustDraw || voluntarilyDraw) && !room.hasDrawnThisTurn) {
      const result = drawForTurn(room, p);
      if (result.ok) chosen = findCard();
      else if (mustDraw) {
        log(room, `У ${nameFor(p)} нет подходящей карты, но колода полностью исчерпана.`);
        room.streak = null; p.streak = 0; room.currentIndex = nextAliveIndex(room, room.currentIndex, 1); room.hasDrawnThisTurn = false;
        broadcast(room); scheduleBot(room); return;
      }
    }
    if (!chosen || (room.hasDrawnThisTurn && Math.random() < 0.12)) {
      const result = passForTurn(room, p);
      if (!result.ok) log(room, result.error);
      broadcast(room); scheduleBot(room); return;
    }
  }
  let ids = [chosen.id];
  if (chosen.rank === '9') {
    const conducted = p.hand.find(c => c.rank !== '9');
    if (conducted) ids.push(conducted.id);
    else ids = [chosen.id, ...p.hand.filter(c => c.id !== chosen.id).map(c => c.id)];
  } else ids = ids.concat(p.hand.filter(c => c.id !== chosen.id && c.rank === chosen.rank).map(c => c.id));
  const result = applyPlay(room, p, ids);
  if (!result.ok) {
    log(room, `${nameFor(p)} не смог выполнить ход: ${result.error}`);
    if (room.pendingSevenFinish) { broadcast(room); return; }
    if (!room.hasDrawnThisTurn) drawForTurn(room, p);
    passForTurn(room, p);
  }
  broadcast(room); room.lastPlayedCards = null; room.lastPlayedBy = null; scheduleBot(room);
}
function scheduleBot(room) {
  clearTimeout(room.botTimer);
  if (room.phase === 'playing' && room.players[room.currentIndex]?.isBot && (!room.pendingSuit || room.pendingSuit.playerId === room.players[room.currentIndex].id)) {
    room.botTimer = setTimeout(() => botTurn(room), 1400);
  }
}

io.on('connection', socket => {
  const profile = profileForSocket(socket);
  socket.emit('identity', { profile: publicProfile(profile) });
  // Автоматическое восстановление последней активной партии на том же Telegram-аккаунте/устройстве.
  const resumable = [...rooms.values()].find(r => r.phase !== 'finished' && r.players.some(p => !p.isBot && p.identityKey === socket.data.identityKey));
  if (resumable) {
    const existing = resumable.players.find(p => !p.isBot && p.identityKey === socket.data.identityKey);
    if (existing) attachPlayer(socket, resumable, existing, true);
  }
  socket.on('chatMessage', raw => {
    const room = roomOf(socket); if (!room) return;
    const player = room.players.find(p => p.id === socket.data.playerId);
    if (!player || player.eliminated) return;
    const message = String(raw || '').replace(/[<>]/g, '').trim().slice(0, 240);
    if (!message) return;
    room.chat = room.chat || [];
    room.chat.push({ id: id(), playerId: player.id, name: nameFor(player), text: message, at: Date.now() });
    room.chat = room.chat.slice(-60);
    for (const p of room.players) if (p.socketId) io.to(p.socketId).emit('chatUpdate', room.chat);
  });
  socket.on('createRoom', ({ name, mode }) => {
    const prof = profileForSocket(socket); if (socket.data.roomCode) { const old = roomOf(socket); const op = old?.players.find(x => x.id === socket.data.playerId); if (op) op.socketId = null; }
    const code = roomCode();
    const playerName = String(prof.customName ? prof.name : (name || prof.name || 'Игрок')).slice(0, 24); if (!socket.data.telegramUser) prof.name = playerName;
    const player = { id: id(), profileId: prof.profileId, identityKey: socket.data.identityKey, socketId: socket.id, name: playerName, username: prof.username, photoUrl: prof.photoUrl, hand: [], points: 0, shieldHp: 121, eliminated: false, isBot: false, streak: 0 };
    const room = { code, hostId: player.id, players: [player], mode: mode === 'duel' ? 'duel' : 'kubrik', phase: 'lobby', deck: [], discard: [], activeSuit: null, direction: 1, currentIndex: 0, log: [], chat: [], botTimer: null, streak: null, acesPlayed: 0, hasDrawnThisTurn: false, roundNumber: 0, turnCards: [], turnPlayerId: null, roundReady: {}, eliminationCounter: 0, createdAt: new Date().toISOString() };
    rooms.set(code, room); socket.data.roomCode = code; socket.data.playerId = player.id;
    socket.emit('joined', { playerId: player.id, code }); broadcast(room);
  });
  socket.on('joinRoom', ({ code, name }) => {
    const room = rooms.get(String(code || '').toUpperCase());
    if (!room) return socket.emit('errorMessage', 'Комната не найдена. Проверьте код.');
    const same = room.players.find(p => !p.isBot && p.identityKey === socket.data.identityKey);
    if (same) return attachPlayer(socket, room, same, true);
    if (socket.data.roomCode) { const previous = roomOf(socket); const oldPlayer = previous?.players.find(x => x.id === socket.data.playerId); if (oldPlayer && oldPlayer.socketId === socket.id) oldPlayer.socketId = null; }
    if (room.phase !== 'lobby') return socket.emit('errorMessage', 'Игра уже началась. Новые игроки могут войти только до начала партии.');
    if (room.players.filter(p => !p.eliminated).length >= (room.mode === 'duel' ? 2 : 8)) return socket.emit('errorMessage', room.mode === 'duel' ? 'В дуэли участвуют только два игрока.' : 'В комнате уже 8 игроков.');
    const prof = profileForSocket(socket);
    const playerName = String(prof.customName ? prof.name : (name || prof.name || 'Игрок')).slice(0, 24); if (!socket.data.telegramUser) prof.name = playerName;
    const player = { id: id(), profileId: prof.profileId, identityKey: socket.data.identityKey, socketId: socket.id, name: playerName, username: prof.username, photoUrl: prof.photoUrl, hand: [], points: 0, shieldHp: 121, eliminated: false, isBot: false, streak: 0 };
    room.players.push(player); socket.data.roomCode = room.code; socket.data.playerId = player.id;
    socket.emit('joined', { playerId: player.id, code: room.code }); broadcast(room);
  });
  socket.on('addBot', () => {
    const room = roomOf(socket); if (!room || room.phase !== 'lobby' || room.hostId !== socket.data.playerId) return;
    if (room.players.length >= (room.mode === 'duel' ? 2 : 8)) return socket.emit('errorMessage', room.mode === 'duel' ? 'В дуэли максимум два участника.' : 'Максимум 8 участников.');
    const names = ['Бот Алекс', 'Бот Мира', 'Бот Макс', 'Бот Луна', 'Бот Ник', 'Бот Ева'];
    room.players.push({ id: id(), socketId: null, name: names[Math.floor(Math.random() * names.length)], hand: [], points: 0, shieldHp: 121, eliminated: false, isBot: true, streak: 0 }); broadcast(room);
  });
  socket.on('chooseColor', ({ colorId } = {}) => {
    const room = roomOf(socket); if (!room || room.phase !== 'lobby') return;
    const player = room.players.find(p => p.id === socket.data.playerId);
    if (!player || player.isBot) return;
    if (!PLAYER_COLORS.some(color => color.id === colorId)) return socket.emit('errorMessage', 'Выберите цвет из палитры.');
    if (room.players.some(p => p.id !== player.id && p.colorId === colorId)) return socket.emit('errorMessage', 'Этот цвет уже выбрал другой игрок.');
    player.colorId = colorId; broadcast(room);
  });
  socket.on('startGame', () => { const room = roomOf(socket); if (!room || room.hostId !== socket.data.playerId || room.phase !== 'lobby') return; if (room.players.length < 2) return socket.emit('errorMessage', 'Нужно минимум два участника. Добавьте бота или пригласите друга.'); startRound(room); broadcast(room); scheduleBot(room); });
  socket.on('stageCard', ({ cardId } = {}) => {
    const room = roomOf(socket); if (!room || room.phase !== 'playing') return;
    const p = room.players.find(x => x.id === socket.data.playerId); const result = stageCard(room, p, cardId);
    if (!result.ok) return socket.emit('errorMessage', result.error);
    broadcast(room);
  });
  socket.on('finishTurn', () => {
    const room = roomOf(socket); if (!room || room.phase !== 'playing') return;
    const p = room.players.find(x => x.id === socket.data.playerId); const result = finishStaged(room, p);
    if (!result.ok) return socket.emit('errorMessage', result.error);
    broadcast(room); room.lastPlayedCards = null; room.lastPlayedBy = null; scheduleBot(room);
  });
  socket.on('returnTurn', () => {
    const room = roomOf(socket); if (!room || room.phase !== 'playing') return;
    const p = room.players.find(x => x.id === socket.data.playerId); const result = returnStaged(room, p);
    if (!result.ok) return socket.emit('errorMessage', result.error);
    broadcast(room);
  });
  // Compatibility for saved clients: a complete cardIds payload is treated as a staged card sequence.
  socket.on('playCards', ({ cardIds } = {}) => {
    const room = roomOf(socket); if (!room || room.phase !== 'playing') return;
    const p = room.players.find(x => x.id === socket.data.playerId);
    let result; for (const cardId of cardIds || []) result = stageCard(room, p, cardId);
    if (!result?.ok) return socket.emit('errorMessage', result?.error || 'Выберите карту.');
    result = finishStaged(room, p); if (!result.ok) return socket.emit('errorMessage', result.error);
    broadcast(room); room.lastPlayedCards = null; room.lastPlayedBy = null; scheduleBot(room);
  });
  socket.on('chooseSuit', ({ suit, cardId } = {}) => {
    const room = roomOf(socket); if (!room || room.phase !== 'playing') return;
    const p = room.players.find(x => x.id === socket.data.playerId); const result = chooseJackSuit(room, p, suit, cardId);
    if (!result.ok) return socket.emit('errorMessage', result.error);
    broadcast(room); room.lastPlayedCards = null; room.lastPlayedBy = null; scheduleBot(room);
  });
  socket.on('drawCards', () => {
    const room = roomOf(socket); if (!room || room.phase !== 'playing') return;
    const p = room.players.find(x => x.id === socket.data.playerId); const result = drawForTurn(room, p);
    if (!result.ok) return socket.emit('errorMessage', result.error); broadcast(room);
  });
  socket.on('passTurn', () => {
    const room = roomOf(socket); if (!room || room.phase !== 'playing') return;
    const p = room.players.find(x => x.id === socket.data.playerId); const result = passForTurn(room, p);
    if (!result.ok) return socket.emit('errorMessage', result.error); broadcast(room); scheduleBot(room);
  });
  socket.on('roundReady', () => {
    const room = roomOf(socket); if (!room || room.phase !== 'roundEnd') return;
    const p = room.players.find(x => x.id === socket.data.playerId); if (!p || p.eliminated || p.isBot) return;
    room.roundReady = room.roundReady || {}; room.roundReady[p.id] = true;
    const humans = room.players.filter(x => !x.isBot && !x.eliminated);
    if (humans.every(x => room.roundReady[x.id])) { startRound(room); broadcast(room); scheduleBot(room); return; }
    broadcast(room);
  });
  socket.on('nextRound', () => { const room = roomOf(socket); if (!room || room.phase !== 'roundEnd') return; socket.emit('errorMessage', 'Все игроки должны нажать «Готово».'); });
  socket.on('leaveRoom', () => {
    const room = roomOf(socket); if (!room) { socket.emit('leftRoom'); return; }
    const p = room.players.find(x => x.id === socket.data.playerId);
    if (p && !p.isBot) {
      if (room.phase === 'lobby') {
        room.players = room.players.filter(x => x.id !== p.id);
        if (room.hostId === p.id) room.hostId = room.players.find(x => !x.isBot)?.id || room.players[0]?.id || null;
        if (!room.players.some(x => !x.isBot)) { clearTimeout(room.botTimer); clearTimeout(room.roundTimer); rooms.delete(room.code); }
      } else if (room.phase === 'playing' || room.phase === 'roundEnd') {
        if (!p.eliminated) {
          if (room.pendingSuit?.playerId === p.id) {
            const jack = topCard(room);
            if (jack?.rank === 'J') { jack.declaredSuit = jack.suit; room.activeSuit = jack.suit; }
            room.pendingSuit = null;
            log(room, 'Выбор масти отменён из-за выхода игрока; действует масть карты.');
          }
          if (room.pendingSevenFinish?.winnerId === p.id) room.pendingSevenFinish = null;
          p.eliminated = true; p.surrendered = true; p.hand = []; room.eliminationCounter = (room.eliminationCounter || 0) + 1;
          p.eliminationOrder = room.eliminationCounter; p.eliminatedRound = room.roundNumber || 0;
          log(room, `${nameFor(p)} покидает матч и выбывает.`);
          if (room.phase === 'playing' && room.players[room.currentIndex]?.id === p.id) {
            room.currentIndex = nextAliveIndex(room, room.currentIndex, 1); room.hasDrawnThisTurn = false;
          }
          if (room.pendingSevenFinish?.coverPlayerId === p.id) {
            room.pendingSevenFinish.coverPlayerId = room.players[room.currentIndex]?.id;
          }
          if (aliveCount(room) <= 1) {
            const champ = room.players.find(x => !x.eliminated); room.champion = champ?.id || room.roundWinner || null;
            room.pendingSuit = null; room.pendingSevenFinish = null;
            room.phase = 'finished'; clearTimeout(room.roundTimer);
            if (room.champion) log(room, `${nameFor(champ)} победил(а) в матче!`);
            recordMatch(room);
          }
        }
      }
      if (room.players.length && room.hostId === p.id) room.hostId = room.players.find(x => !x.isBot && x.id !== p.id)?.id || room.players.find(x => x.id !== p.id)?.id || null;
    }
    if (p) p.socketId = null;
    socket.data.roomCode = null; socket.data.playerId = null;
    socket.emit('leftRoom');
    if (rooms.has(room.code)) { broadcast(room); scheduleBot(room); }
  });
  socket.on('updateProfile', data => {
    const profile = profileForSocket(socket);
    const name = String(data?.name || '').trim().replace(/\s+/g, ' ').slice(0, 24);
    const bio = String(data?.bio || '').trim().replace(/\s+/g, ' ');
    const words = bio ? bio.split(' ') : [];
    if (!name) return socket.emit('errorMessage', 'Имя профиля не может быть пустым.');
    if (words.length > 20) return socket.emit('errorMessage', 'Описание должно содержать не больше 20 слов.');
    let avatar = String(data?.avatarUrl || '').trim();
    if (avatar && /^data:image\/(png|jpeg|webp|gif);base64,/i.test(avatar)) {
      const match = avatar.match(/^data:image\/(png|jpeg|webp|gif);base64,(.+)$/i);
      if (!match) return socket.emit('errorMessage', 'Не удалось прочитать изображение.');
      const bytes = Buffer.from(match[2], 'base64');
      if (!bytes.length || bytes.length > 700 * 1024) return socket.emit('errorMessage', 'Изображение должно быть меньше 700 КБ.');
      const ext = ({ png: 'png', jpeg: 'jpg', webp: 'webp', gif: 'gif' })[match[1].toLowerCase()];
      const filename = `${profile.profileId}-${Date.now()}.${ext}`;
      fs.writeFileSync(path.join(AVATAR_DIR, filename), bytes);
      avatar = `/uploads/${filename}`;
    } else if (avatar && !/^https:\/\//i.test(avatar) && !/^\/uploads\/[a-zA-Z0-9._-]+$/.test(avatar)) {
      return socket.emit('errorMessage', 'Аватар должен быть изображением.');
    }
    profile.name = name; profile.customName = true; profile.bio = bio; profile.avatarUrl = avatar;
    for (const room of rooms.values()) {
      const player = room.players.find(x => x.profileId === profile.profileId);
      if (player) { player.name = name; player.photoUrl = avatar || profile.photoUrl || ''; }
    }
    saveData();
    socket.emit('profileUpdated', publicProfile(profile));
    for (const room of rooms.values()) if (room.players.some(x => x.profileId === profile.profileId)) broadcast(room);
    statsFor(socket);
  });
  socket.on('requestStats', () => statsFor(socket));
  socket.on('addFriend', ({ profileId }) => {
    const me = profileForSocket(socket), target = [...profiles.values()].find(p => p.profileId === profileId);
    if (!target || target.profileId === me.profileId) return socket.emit('errorMessage', 'Игрок не найден.');
    me.friends = [...new Set([...(me.friends || []), target.profileId])].slice(0, 100); saveData(); statsFor(socket);
  });
  socket.on('removeFriend', ({ profileId }) => { const me = profileForSocket(socket); me.friends = (me.friends || []).filter(x => x !== profileId); saveData(); statsFor(socket); });
  socket.on('disconnect', () => {
    const room = roomOf(socket); if (!room) return;
    const p = room.players.find(x => x.id === socket.data.playerId); if (p && p.socketId === socket.id) p.socketId = null;
    if (room.phase === 'lobby' && p && p.id === room.hostId) { const next = room.players.find(x => !x.isBot); if (next) room.hostId = next.id; }
    broadcast(room);
  });
});

async function telegramApi(method, body) {
  const response = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json(); if (!data.ok) throw new Error(data.description || `Telegram API ${method} failed`); return data.result;
}
async function runTelegramBot() {
  if (!BOT_TOKEN) { console.log('Telegram bot disabled: set BOT_TOKEN to enable it.'); return; }
  try {
    await telegramApi('deleteWebhook', { drop_pending_updates: false });
    if (WEBAPP_URL) {
      await telegramApi('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Играть', web_app: { url: WEBAPP_URL } } });
    }
    await telegramApi('setMyCommands', { commands: [{ command: 'start', description: 'Открыть игру' }, { command: 'play', description: 'Начать играть' }] });
    console.log('Telegram bot menu and commands configured.');
  } catch (error) { console.error('Telegram bot setup warning:', error.message); }
  let offset = 0; console.log('Telegram bot polling started.');
  while (true) {
    try {
      const updates = await telegramApi('getUpdates', { offset, timeout: 25, allowed_updates: ['message'] });
      for (const update of updates) {
        offset = update.update_id + 1; const msg = update.message; if (!msg?.text || !msg.chat?.id) continue;
        if (/^\/(start|play)(\s|$)/.test(msg.text)) {
          const payload = msg.text.split(/\s+/)[1] || '', room = payload.startsWith('join_') ? payload.slice(5).toUpperCase() : '';
          const target = WEBAPP_URL ? `${WEBAPP_URL}${room ? `?room=${encodeURIComponent(room)}` : ''}` : '';
          const text = room ? `Тебя пригласили за стол «Последний на кону». Нажми, чтобы присоединиться к комнате ${room}.` : 'Добро пожаловать в «Последний на кону»! Создай игровой стол или присоединяйся к друзьям.';
          const reply_markup = target ? { inline_keyboard: [[{ text: room ? '♠ Присоединиться к столу' : '♠ Открыть игру', web_app: { url: target } }]] } : undefined;
          await telegramApi('sendMessage', { chat_id: msg.chat.id, text, ...(reply_markup ? { reply_markup } : {}) });
        }
      }
    } catch (error) { console.error('Telegram bot polling error:', error.message); await new Promise(resolve => setTimeout(resolve, 3000)); }
  }
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Последний на кону запущен на порту ${PORT}`);
  for (const room of rooms.values()) scheduleBot(room);
});
runTelegramBot();
