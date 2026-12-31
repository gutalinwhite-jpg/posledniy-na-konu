const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const crypto = require('crypto');
const fs = require('fs');
const { Pool } = require('pg');
const path = require('path');

const BOT_TOKEN = process.env.BOT_TOKEN || '';
const BOT_USERNAME = (process.env.BOT_USERNAME || '').replace(/^@/, '');
const WEBAPP_URL = (process.env.WEBAPP_URL || '').replace(/\/$/, '');
const PORT = process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const DATA_FILE = path.join(DATA_DIR, 'game-state.json');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' }, perMessageDeflate: false, pingInterval: 20000, pingTimeout: 20000 });
app.use(express.static(path.join(__dirname, 'public')));
const AVATAR_DIR = path.join(DATA_DIR, 'avatars');
fs.mkdirSync(AVATAR_DIR, { recursive: true });
app.use('/uploads', express.static(AVATAR_DIR, { maxAge: '7d' }));
app.get('/health', (_req, res) => res.json({ ok: true, service: 'posledniy-na-konu', version: '2.10.2' }));
app.get('/api/config', (_req, res) => res.json({ botUsername: BOT_USERNAME, webAppUrl: WEBAPP_URL, telegramEnabled: Boolean(BOT_TOKEN && WEBAPP_URL) }));

const SUITS = ['clubs', 'diamonds', 'hearts', 'spades'];
const RANKS = ['6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
const SUIT_SYMBOL = { clubs: '♣', diamonds: '♦', hearts: '♥', spades: '♠' };
const SUIT_NAME = { clubs: 'трефы', diamonds: 'бубны', hearts: 'червы', spades: 'пики' };
const PLAYER_COLORS = [
  { id: 'green', name: 'Зелёный', hex: '#42e58b', minRating: 0 },
  { id: 'blue', name: 'Синий', hex: '#398cff', minRating: 10 },
  { id: 'purple', name: 'Фиолетовый', hex: '#a66bff', minRating: 100 },
  { id: 'orange', name: 'Оранжевый', hex: '#ff9638', minRating: 200 },
  { id: 'cyan', name: 'Голубой', hex: '#43d9f5', minRating: 300 },
  { id: 'gold', name: 'Золотой', hex: '#ffd34f', minRating: 400 }
];
function ratingColor(rating) {
  const value = Math.max(0, Number(rating) || 0);
  return [...PLAYER_COLORS].reverse().find(color => value >= color.minRating) || PLAYER_COLORS[0];
}
const ELEMENTS = {
  fire: { id: 'fire', name: 'Огонь', symbol: 'ᚲ', color: '#ff7138' },
  water: { id: 'water', name: 'Вода', symbol: 'ᛚ', color: '#55baff' },
  earth: { id: 'earth', name: 'Земля', symbol: 'ᛟ', color: '#a8c46a' },
  air: { id: 'air', name: 'Воздух', symbol: 'ᚨ', color: '#d8eaff' }
};
function normalizeElement(value) { return ELEMENTS[value] ? value : 'fire'; }
function elementTotals() {
  const totals = Object.fromEntries(Object.keys(ELEMENTS).map(key => [key, { rating: 0, population: 0 }]));
  for (const profile of profiles.values()) {
    if (!profile.factionChosen) continue;
    const element = normalizeElement(profile.element);
    // Вклад стихии формируется только из рейтинговых дуэлей 1×1.
    const rating = Number(profile.duelRating ?? profile.rating ?? 0);
    totals[element].rating += Number.isFinite(rating) ? rating : 0;
    totals[element].population += 1;
  }
  return Object.entries(ELEMENTS).map(([id, meta]) => ({ ...meta, rating: Math.round(totals[id].rating), population: totals[id].population }))
    .sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name, 'ru'));
}
const ACHIEVEMENTS = [
  { id: 'first_login', title: 'Первый вход', description: 'Войди в игру', icon: 'first-login', rarity: 'common' },
  { id: 'first_ranked_win', title: 'Первая корона', description: 'Одержи первую победу в рейтинговом матче', icon: 'crown', rarity: 'legendary' },
  { id: 'win_streak_3', title: 'Триумфатор', description: 'Выиграй три рейтинговых матча подряд', icon: 'triple', rarity: 'mythic' },
  { id: 'second_place', title: 'Серебряный пьедестал', description: 'Займи второе место в матче', icon: 'silver', rarity: 'rare' },
  { id: 'third_place', title: 'Бронзовая хватка', description: 'Займи третье место в матче', icon: 'bronze', rarity: 'rare' },
  { id: 'fourth_place', title: 'Четвёртая грань', description: 'Займи четвёртое место в матче', icon: 'fourth', rarity: 'uncommon' },
  { id: 'duel_100', title: 'Дуэльная искра', description: 'Набери 100 рейтинга 1х1', icon: 'duel100', rarity: 'rare' },
  { id: 'duel_300', title: 'Мастер дуэли', description: 'Набери 300 рейтинга 1х1', icon: 'duel300', rarity: 'epic' },
  { id: 'ten_matches', title: 'Закалённый игрок', description: 'Сыграй 10 рейтинговых матчей', icon: 'ten', rarity: 'uncommon' },
  { id: 'streak_4', title: 'Неудержимый стрик', description: 'Собери стрик ×4 за один раунд', icon: 'streak', rarity: 'epic' },
  { id: 'group_five_wins', title: 'Групповой чемпион', description: 'Выиграй пять групповых матчей', icon: 'group', rarity: 'epic' }
];
function awardAchievement(profile, achievementId, room) {
  if (!profile) return false;
  profile.achievements = Array.isArray(profile.achievements) ? profile.achievements : [];
  if (profile.achievements.some(item => item.id === achievementId)) return false;
  const medal = ACHIEVEMENTS.find(item => item.id === achievementId);
  if (!medal) return false;
  const unlocked = { ...medal, unlockedAt: new Date().toISOString() };
  profile.achievements.push(unlocked);
  if (room) {
    const player = room.players.find(item => item.profileId === profile.profileId);
    if (player?.socketId) io.to(player.socketId).emit('achievementUnlocked', unlocked);
  }
  return true;
}
function evaluateAchievements(profile, room, place, mode) {
  if (!profile) return;
  const duel = Number(profile.duelRating ?? profile.rating ?? 0);
  if (mode === 'duel' && (profile.duelWins || 0) >= 1) awardAchievement(profile, 'first_ranked_win', room);
  if (mode === 'duel' && (profile.consecutiveWins || 0) >= 3) awardAchievement(profile, 'win_streak_3', room);
  if (place === 2) awardAchievement(profile, 'second_place', room);
  if (place === 3) awardAchievement(profile, 'third_place', room);
  if (place === 4) awardAchievement(profile, 'fourth_place', room);
  if (duel >= 100) awardAchievement(profile, 'duel_100', room);
  if (duel >= 300) awardAchievement(profile, 'duel_300', room);
  if ((profile.duelGames || 0) >= 10) awardAchievement(profile, 'ten_matches', room);
  if ((profile.maxStreak || 0) >= 4) awardAchievement(profile, 'streak_4', room);
  if ((profile.groupWins || 0) >= 5) awardAchievement(profile, 'group_five_wins', room);
}

const rooms = new Map();
const profiles = new Map();
const globalPerformance = {records: {damage: 0, strategy: 0, tactics: 0, overall: 0}};
const matchHistory = [];

function id() { return crypto.randomBytes(8).toString('hex'); }
function roomCode() { return crypto.randomBytes(3).toString('hex').toUpperCase(); }
function defaultProfile(identityKey, user = {}, fallbackName = 'Игрок') {
  return {
    profileId: id(), identityKey,
    name: String([user.first_name, user.last_name].filter(Boolean).join(' ') || fallbackName).slice(0, 24),
    username: user.username || '', photoUrl: user.photo_url || '',
    gamesPlayed: 0, wins: 0, roundWins: 0, maxStreak: 0, element: 'fire', factionChosen: false, streakStyle: 'blue', duelRating: 0, groupRating: 0, duelGames: 0, groupGames: 0, duelWins: 0, groupWins: 0,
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
  return { profileId: p.profileId, name: p.name, username: p.username, factionChosen: Boolean(p.factionChosen), element: normalizeElement(p.element), elementName: ELEMENTS[normalizeElement(p.element)].name, elementSymbol: ELEMENTS[normalizeElement(p.element)].symbol, elementColor: ELEMENTS[normalizeElement(p.element)].color, photoUrl: p.avatarUrl || p.photoUrl || '', bio: p.bio || '', rating: Number(p.duelRating ?? p.rating ?? 0), duelRating: Number(p.duelRating ?? p.rating ?? 0), groupRating: 0, duelGames: Number(p.duelGames || 0), groupGames: Number(p.groupGames || 0), duelWins: Number(p.duelWins || 0), groupWins: Number(p.groupWins || 0),
    performance: p.performance || null, gamesPlayed: p.gamesPlayed || 0, wins: p.wins || 0, roundWins: p.roundWins || 0, mvpRounds: p.mvpRounds || 0, maxStreak: p.maxStreak || 0, achievements: Array.isArray(p.achievements) ? p.achievements : [], ratingColor: ratingColor(Number(p.duelRating ?? p.rating ?? 0)).id, ratingColorName: ratingColor(Number(p.duelRating ?? p.rating ?? 0)).name, ratingColorHex: ratingColor(Number(p.duelRating ?? p.rating ?? 0)).hex };
}
let saveTimer = null;
let dbPool = null;
let persistenceReady = false;
let persistenceQueue = Promise.resolve();
function stateSnapshot() {
  const safeRooms = [...rooms.values()].map(r => ({ ...r, botTimer: undefined, roundTimer: undefined, players: r.players.map(p => ({ ...p, socketId: null })) }));
  return { version: 3, savedAt: new Date().toISOString(), rooms: safeRooms,
    performanceRecords: globalPerformance.records, profiles: [...profiles.entries()], matchHistory: matchHistory.slice(-250) };
}
function applyState(payload) {
  if (!payload || typeof payload !== 'object') return;
  if (payload.performanceRecords) globalPerformance.records = payload.performanceRecords;
  for (const [key, profile] of payload.profiles || []) {
    if (!profile || typeof profile !== 'object') continue;
    // Старый общий рейтинг хранил сумму дуэлей и групповых партий.
    if (!Number.isFinite(profile.duelRating)) profile.duelRating = Math.max(0, Number(profile.rating || 0) - Number(profile.groupRating || 0));
    profile.rating = Number(profile.duelRating || 0);
    profiles.set(key, profile);
  }
  for (const item of payload.rooms || []) {
    if (!item || item.phase === 'finished') continue;
    item.botTimer = null;
    item.eliminationCounter = item.eliminationCounter || 0;
    item.players = (item.players || []).map(p => ({ ...p, socketId: null, streak: p.streak || 0, shieldHp: Number.isFinite(p.shieldHp) ? p.shieldHp : Math.max(1, 121 - (p.points || 0)) }));
    rooms.set(item.code, item);
  }
  matchHistory.push(...(payload.matchHistory || []).slice(-250));
  console.log(`Восстановлено комнат: ${rooms.size}; профилей: ${profiles.size}`);
}
async function persistSnapshot(payload = stateSnapshot()) {
  if (dbPool) {
    await dbPool.query(`INSERT INTO bridge_game_state (state_key, payload, updated_at)
      VALUES ('main', $1::jsonb, NOW())
      ON CONFLICT (state_key) DO UPDATE SET payload = EXCLUDED.payload, updated_at = NOW()`, [JSON.stringify(payload)]);
    return;
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DATA_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload));
  fs.renameSync(tmp, DATA_FILE);
}
function saveData() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!persistenceReady) return;
    const payload = stateSnapshot();
    persistenceQueue = persistenceQueue.then(() => persistSnapshot(payload)).catch(e => {
      console.error('Не удалось сохранить игровые данные:', e.message);
    });
  }, 250);
  saveTimer.unref?.();
}
async function initPersistence() {
  if (process.env.DATABASE_URL) {
    dbPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false' } : undefined,
      max: Number(process.env.DB_POOL_MAX || 10),
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000
    });
    dbPool.on('error', error => console.error('PostgreSQL pool error:', error.message));
    await dbPool.query(`CREATE TABLE IF NOT EXISTS bridge_game_state (
      state_key TEXT PRIMARY KEY,
      payload JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    const result = await dbPool.query("SELECT payload FROM bridge_game_state WHERE state_key = 'main'");
    if (result.rows.length) {
      applyState(result.rows[0].payload);
      console.log('Хранилище PostgreSQL подключено; состояние загружено из базы.');
    } else {
      // Однократный импорт существующего JSON-сохранения при первом запуске с пустой БД.
      if (fs.existsSync(DATA_FILE)) {
        const legacy = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
        applyState(legacy);
        await persistSnapshot(stateSnapshot());
        console.log('Старое JSON-сохранение импортировано в PostgreSQL.');
      } else {
        await persistSnapshot(stateSnapshot());
        console.log('Создано новое хранилище PostgreSQL.');
      }
    }
  } else {
    if (fs.existsSync(DATA_FILE)) applyState(JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')));
    console.log(`Файловое хранилище активно: ${DATA_FILE}`);
  }
  persistenceReady = true;
}
async function flushPersistence() {
  clearTimeout(saveTimer);
  if (!persistenceReady) return;
  const payload = stateSnapshot();
  persistenceQueue = persistenceQueue.then(() => persistSnapshot(payload));
  await persistenceQueue;
}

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
function scoreCard(c) { return ({ '10': 10, J: 5, Q: 10, K: 10, A: 15 })[c.rank] || 0; }
function nameFor(p) { return p.name || 'Игрок'; }
function publicCard(c) { return { id: c.id, suit: c.suit, rank: c.rank }; }
function roomOf(socket) { return socket.data.roomCode && rooms.get(socket.data.roomCode); }
function log(room, message) { room.log.push(message); room.log = room.log.slice(-45); }
function ensurePlayerColors(room) {
  for (const player of room.players) {
    const profile = player.profileId ? [...profiles.values()].find(x => x.profileId === player.profileId) : null;
    const rating = Number(profile?.duelRating ?? profile?.rating ?? 0);
    player.colorId = ratingColor(rating).id;
  }
}
function playerColor(player) { return PLAYER_COLORS.find(color => color.id === player?.colorId) || PLAYER_COLORS[0]; }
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
function recycle(room) {
  if (room.deck.length || room.discard.length <= 1) return false;
  const top = room.discard.pop(); room.deck = shuffle(room.discard); for (const c of room.deck) delete room.attackOwners?.[c.id]; room.discard = [top];
  room.acesPlayed = 0;
  log(room, '♻ КОЛОДА ПЕРЕВЕРНУТА: сброс перемешан и возвращён в колоду. Счётчик тузов обнулён.');
  return true;
}
function drawOne(room, p) {
  recycle(room);
  if (!room.deck.length) return null;
  const c = room.deck.pop();
  p.hand.push(c);
  // Flip the discard pile immediately when the last stock card is taken.
  // recycle() keeps the current top card on the table.
  if (!room.deck.length) recycle(room);
  return c;
}
function canPlaySingle(card, top, activeSuit) {
  // Валет ходит всегда. 9♠ — обычная девятка-проводник, но её можно положить на любую масть.
  if (card.rank === 'J') return true;
  if (card.rank === '9' && card.suit === 'spades') return true;
  if (!top) return true;
  return card.suit === activeSuit || card.rank === top.rank;
}
function canPlayForPlayer(player, card, top, activeSuit) {
  // 9♠ нельзя блокировать проверкой наличия карты для закрытия цепочки:
  // если рука состоит из девяток/не хватает закрывающих карт, срабатывает авто-добор из колоды.
  if (card.rank === '9' && card.suit === 'spades') return true;
  // Для остальных девяток сохраняется проверка возможности продолжить провод.
  return canPlaySingle(card, top, activeSuit) && (card.rank !== '9' || player.hand.some(other => other.id !== card.id && other.rank !== '9'));
}
function validateSequence(room, player, ids, declaredSuit) {
  if (!Array.isArray(ids) || !ids.length || ids.length > player.hand.length) return { error: 'Выберите карты для хода.' };
  if (new Set(ids).size !== ids.length) return { error: 'Одна карта выбрана несколько раз.' };
  let cards = ids.map(cid => player.hand.find(c => String(c.id) === String(cid)));
  if (cards.some(c => !c)) return { error: 'Одна из карт не найдена в вашей руке.' };
  let virtualTop = topCard(room), activeSuit = room.activeSuit || virtualTop?.suit || null;
  const freeOpening = Boolean(room.freeOpeningTurn && room.players[room.currentIndex]?.id === player.id);
  const firstOpening = Boolean(room.initialOpeningPending && room.openingPlayerId === player.id);
  // Порядок кликов не должен мешать обязательной стартовой карте: сервер сам ставит
  // старшую бубну первой, если она выбрана в составе группы.
  if (firstOpening && room.openingCardId) {
    const openingIndex = cards.findIndex(c => String(c.id) === String(room.openingCardId));
    if (openingIndex < 0) return { error: 'Первой картой необходимо выбрать старшую бубну.' };
    if (openingIndex > 0) cards = [cards[openingIndex], ...cards.slice(0, openingIndex), ...cards.slice(openingIndex + 1)];
  }
  // pendingNines — сколько девяток-проводников ещё ждут проведённую карту.
  // Через любую девятку можно провести карту любой масти.
  // 9♠ дополнительно кладётся на любую масть.
  let pendingNines = 0; let jacks = 0; let groupRank = null;
  const isNinePlayable = (card, suit, top) =>
    (card.rank === '9' && card.suit === 'spades') || !top || card.suit === suit || card.rank === top.rank;
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    if (pendingNines > 0) {
      // Можно сначала выложить ещё девятки-проводники, затем провести карту любой масти.
      if (c.rank === '9') {
        if (!isNinePlayable(c, activeSuit, virtualTop)) {
          return { error: c.suit === 'spades' ? 'Нельзя положить эту карту.' : 'Девятка (кроме пик) кладётся только на соответствующую масть или номинал.' };
        }
        pendingNines += 1; virtualTop = c; activeSuit = c.suit; continue;
      }
      // Проводим карту любой масти через девятку.
      pendingNines -= 1;
      if (c.rank === 'J') { jacks++; if (declaredSuit && SUITS.includes(declaredSuit)) activeSuit = declaredSuit; }
      groupRank = c.rank; virtualTop = c; if (c.rank !== 'J') activeSuit = c.suit;
      // Все следующие карты того же номинала могут быть положены группой.
      while (i + 1 < cards.length && cards[i + 1].rank === groupRank) {
        const grouped = cards[++i]; if (grouped.rank === 'J') jacks++; virtualTop = grouped; if (grouped.rank !== 'J') activeSuit = grouped.suit;
      }
      groupRank = null;
      continue;
    }
    if (i > 0) {
      if (groupRank && c.rank === groupRank) { virtualTop = c; activeSuit = c.suit; continue; }
      return { error: 'Группой можно выкладывать только карты одного номинала. Для проведения через девятку сначала положите девятку.' };
    }
    const isNine = c.rank === '9';
    // Валет — всегда. 9♠ — на любую масть. Остальные — по масти/номиналу.
    const playable = firstOpening && i === 0 ? (!room.openingCardId || String(c.id) === String(room.openingCardId)) : (freeOpening && i === 0 ? true : (c.rank === 'J' || isNinePlayable(c, activeSuit, virtualTop)));
    if (firstOpening && i === 0 && room.openingCardId && String(c.id) !== String(room.openingCardId)) return { error: 'Первой картой необходимо положить старшую бубну.' };
    if (!playable) return { error: 'Карты должны совпадать по масти или номиналу с верхней картой.' };
    if (c.rank === 'J') {
      jacks++;
      groupRank = 'J';
      if (declaredSuit && SUITS.includes(declaredSuit)) activeSuit = declaredSuit;
      while (i + 1 < cards.length && cards[i + 1].rank === 'J') { i++; jacks++; virtualTop = cards[i]; }
    } else if (isNine) {
      pendingNines += 1;
      // Несколько девяток подряд можно выложить группой-проводником.
      while (i + 1 < cards.length && cards[i + 1].rank === '9') {
        const nextNine = cards[i + 1];
        if (!isNinePlayable(nextNine, activeSuit, virtualTop) && nextNine.suit !== c.suit) break;
        i++; pendingNines += 1; virtualTop = nextNine; activeSuit = nextNine.suit;
      }
    }
    virtualTop = c; if (c.rank !== 'J') activeSuit = c.suit;
    if (!isNine && !groupRank) groupRank = c.rank;
  }
  // Если игрок выложил всю руку, но цепочка девяток осталась незакрытой,
  // сервер автоматически доберёт карты из колоды и проведёт их через цепочку.
  if (pendingNines > 0 && cards.length === player.hand.length) {
    return { cards, declaredSuit: null, jacks: 0, forcedNineClose: true };
  }
  if (pendingNines > 0) return { error: 'Проведите карту через девятку (любой масти).' };
  // Вальты внутри цепочки девяток — обычные карты. Эффект заказа масти
  // срабатывает только тогда, когда последней картой всего хода является валет.
  const finishingWithJacks = cards.length === player.hand.length && cards.every(c => c.rank === 'J');
  const effectJack = cards[cards.length - 1].rank === 'J' && !finishingWithJacks;
  if (effectJack && declaredSuit && !SUITS.includes(declaredSuit)) return { error: 'Выберите корректную масть.' };
  if (!effectJack && declaredSuit) return { error: 'Заказать масть можно только завершающим вальтом.' };
  return { cards, declaredSuit: effectJack ? (declaredSuit || null) : null, jacks: effectJack ? 1 : 0 };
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
  const ratingChanges = new Map();
  for (const p of room.players) {
    const place = placements.get(p.id) || room.players.length;
    // Рейтинг начисляется исключительно в формате 1×1. Групповые партии остаются обычным режимом.
    const delta = room.mode === 'duel' ? (place === 1 ? 10 : -3) : 0;
    ratingChanges.set(p.id, delta);
    if (p.isBot || !p.profileId) continue;
    const profile = [...profiles.values()].find(x => x.profileId === p.profileId);
    if (!profile) continue;
    profile.gamesPlayed = (profile.gamesPlayed || 0) + 1;
    // Legacy profiles had one combined rating; preserve it as their 1v1 baseline.
    if (!Number.isFinite(profile.duelRating)) profile.duelRating = Number(profile.rating || 0);
    if (!Number.isFinite(profile.groupRating)) profile.groupRating = 0;
    const ratingField = 'duelRating';
    const gamesField = room.mode === 'duel' ? 'duelGames' : 'groupGames';
    const winsField = room.mode === 'duel' ? 'duelWins' : 'groupWins';
    if (room.mode === 'duel') profile[ratingField] = Number(profile[ratingField] ?? profile.rating ?? 0) + delta;
    profile[gamesField] = (profile[gamesField] || 0) + 1;
    profile.rating = Number(profile.duelRating || 0);
    profile.ratingChange = delta;
    if (place === 1) {
      profile.wins = (profile.wins || 0) + 1;
      profile[winsField] = (profile[winsField] || 0) + 1;
      if (room.mode === 'duel') profile.consecutiveWins = (profile.consecutiveWins || 0) + 1;
    } else if (room.mode === 'duel') profile.consecutiveWins = 0;
    evaluateAchievements(profile, room, place, room.mode);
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
function roundMetrics(room, player) {
  room.roundMetrics ||= {};
  return room.roundMetrics[player.id] ||= { draws: 0, skips: 0, plays: 0, maxStreak: 0, combo: 0, pairs: 0, triples: 0, shed: 0, retainedJacks: 0, activeLeft: 0, damage: 0 };
}
function applyAttackDraw(room, player, target, count) {
  let actual = 0;
  if (target && target.id !== player.id) {
    for (let i = 0; i < count; i++) { const c = drawOne(room, target); if (!c) break; room.attackOwners ||= {}; room.attackOwners[c.id] = player.id; actual++; }
    roundMetrics(room, player).draws += actual;
  }
  return actual;
}
function recordSkips(room, player, count) {
  roundMetrics(room, player).skips += Math.max(0, Math.min(count, aliveCount(room) - 1));
}
function makeRoundAwards(room, winner) {
  const rows = room.players.filter(p => p.activeThisRound).map(p => {
    const m = roundMetrics(room, p);
    // Draws and skipped turns reward pressure; streaks reward tempo. Winner gets a modest bonus.
    return { playerId: p.id, name: nameFor(p), photoUrl: p.photoUrl || '', isBot: !!p.isBot,
      draws: m.draws, skips: m.skips, plays: m.plays, maxStreak: m.maxStreak,
      score: m.draws * 2 + m.skips * 3 + Math.max(0, m.maxStreak - 1) * 2 + (p.id === winner.id ? 3 : 0),
      winner: p.id === winner.id };
  });
  // Deterministic tie break: pressure, skips, round winner, then seat order.
  const best = [...rows].sort((a,b) => b.score-a.score || b.draws-a.draws || b.skips-a.skips || Number(b.winner)-Number(a.winner))[0];
  room.roundAwards = { rows, mvpId: best?.playerId || null };
  const mp = room.players.find(p => p.id === best?.playerId);
  if (mp && !mp.isBot && mp.profileId) {
    const profile = [...profiles.values()].find(x => x.profileId === mp.profileId);
    if (profile) profile.mvpRounds = (profile.mvpRounds || 0) + 1;
  }
}

// Hidden performance scores are compared only within this table. World records
// are persisted across rounds and can only be set by a winner or the MVP.
function finalizePerformance(room, winner) {
  const rows = room.players.filter(p => p.activeThisRound).map(p => {
    const m = roundMetrics(room, p);
    // Hidden category scores: damage, strategic pressure/tempo, tactical card economy.
    return {p, m, damage: m.damage,
      strategy: m.damage + Math.max(0, m.maxStreak - 1) * 3 + Math.max(0, m.combo - 1) * 2,
      tactics: m.pairs * 3 + m.triples * 3 + m.shed + m.retainedJacks * 3 + m.activeLeft * 2};
  });
  const mvp = room.roundAwards?.mvpId;
  const records = (globalPerformance.records ||= {});
  for (const key of ['damage', 'strategy', 'tactics', 'overall']) records[key] = Number(records[key]) || 0;
  const eligible = r => r.p.id === winner.id || r.p.id === mvp;
  const summary = [];
  const maxFor = key => Math.max(0, ...rows.map(x => x[key]));
  const grade = (r, key) => {
    const value = Number(r[key]) || 0;
    const historicalBest = records[key];
    // World class means an all-time record, not merely the best result at this table.
    // Only the round winner or MVP may claim a world-record badge.
    if (eligible(r) && value > 0 && value >= historicalBest) {
      records[key] = Math.max(historicalBest, value);
      return 'world';
    }
    const others = rows.filter(x => x !== r).map(x => Number(x[key]) || 0);
    if (!others.length) return 'average';
    const avg = others.reduce((a,b) => a+b,0) / others.length;
    return value > avg ? 'better' : value < avg ? 'worse' : 'average';
  };
  // Match result combines all three disciplines and explicitly rewards winning
  // and MVP, so a player who won and became MVP cannot be ranked below a rival
  // solely because that rival accumulated more raw category points.
  for (const r of rows) {
    r.overallScore = r.strategy + r.tactics + r.damage
      + (r.p.id === winner.id ? 25 : 0)
      + (r.p.id === mvp ? 25 : 0);
  }
  const overallAverageFor = r => {
    const others = rows.filter(x => x !== r).map(x => x.overallScore);
    return others.length ? others.reduce((a,b) => a+b,0) / others.length : r.overallScore;
  };
  for (const r of rows) {
    const overallHistoricalBest = records.overall;
    let overall;
    if (eligible(r) && r.overallScore > 0 && r.overallScore >= overallHistoricalBest) {
      records.overall = Math.max(overallHistoricalBest, r.overallScore);
      overall = 'world';
    } else {
      const avg = overallAverageFor(r);
      overall = r.overallScore > avg ? 'better' : r.overallScore < avg ? 'worse' : 'average';
    }
    const result = {damage: r.m.damage, strategy: grade(r,'strategy'), tactics: grade(r,'tactics'),
      overall, isMvp: r.p.id === mvp, isWinner: r.p.id === winner.id};
    summary.push({playerId:r.p.id, ...result});
    r.p.lastPerformance = result;
    const profile = r.p.profileId && [...profiles.values()].find(x => x.profileId === r.p.profileId);
    if (!profile || r.p.isBot) continue;
    profile.performance ||= {damage: 0, rounds: 0};
    if (r.p.id === mvp) profile.performance.damage += r.m.damage;
    profile.performance.rounds++;
    profile.performance.last = result;
  }
  room.performanceSummary = summary;
}
function finishRound(room, winner, finalJacks) {
  makeRoundAwards(room, winner);
  clearTimeout(room.roundTimer);
  const multiplier = finalJacks > 0 ? 2 * Math.min(4, finalJacks) : 1;
  const eliminatedNow = [];
  const penalties = new Map(), shieldEvents = new Map();
  room.players.forEach(p => {
    if (p.activeThisRound) {
      const m = roundMetrics(room, p);
      m.retainedJacks = p.hand.filter(c => c.rank === 'J').length;
      m.activeLeft = p.hand.filter(c => ['6','7','8','A','K'].includes(c.rank)).length;
    }
    if (p.id === winner.id || p.eliminated) {
      penalties.set(p.id, 0);
      shieldEvents.set(p.id, { damage: 0, blocked: 0, healed: false, hp: p.shieldHp ?? 121 });
      return;
    }
    const raw = p.hand.reduce((sum, c) => sum + scoreCard(c), 0);
    const pm = roundMetrics(room, p);
    pm.retainedJacks = p.hand.filter(c => c.rank === 'J').length;
    pm.activeLeft = p.hand.filter(c => ['6','7','8','A','K'].includes(c.rank)).length;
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
    // Attribute only damage actually applied to the cards forced into this hand.
    if (gained > 0) for (const c of p.hand) {
      const owner = room.attackOwners?.[c.id];
      if (owner && owner !== p.id) {
        const attacker = room.players.find(x => x.id === owner);
        if (attacker) roundMetrics(room, attacker).damage += scoreCard(c) * multiplier;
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
  finalizePerformance(room, winner);
  const wp = winner.profileId && [...profiles.values()].find(x => x.profileId === winner.profileId);
  if (wp) wp.roundWins++;
  log(room, `${nameFor(winner)} закончил(а) раунд!${multiplier > 1 ? ` Множитель за вальты: ×${multiplier}.` : ''}`);
  room.roundWinner = winner.id; room.phase = aliveCount(room) <= 1 ? 'finished' : 'roundEnd';
  room.roundColorPlayerId = winner.id;
  if (room.phase === 'finished') {
    const champ = room.players.find(p => !p.eliminated); room.champion = champ ? champ.id : winner.id;
    room.roundColorPlayerId = room.champion;
    log(room, `${nameFor(room.players.find(p => p.id === room.champion))} победил(а) в матче!`);
    recordMatch(room);
  } else {
    // The next deal is gated by explicit readiness from every player still in the match.
    room.roundEndsAt = null;
    room.players.forEach(p => { p.readyNextRound = Boolean(p.eliminated || p.isBot); });
    if (!room.players.some(p => !p.eliminated && !p.isBot)) startRound(room);
  }
}
function totalSafe(before, gained) { return before + gained; }

function recordCombination(room, player, cards) {
  const m = roundMetrics(room, player);
  m.combo = Math.max(m.combo, cards.length);
  m.shed += cards.length;
  const counts = {};
  for (const c of cards) { counts[c.rank] = (counts[c.rank] || 0) + 1; delete room.attackOwners?.[c.id]; }
  for (const n of Object.values(counts)) { if (n === 2) m.pairs++; if (n >= 3) m.triples += n - 2; }
}
function resolvePlacedPlay(room, player, cards, previousStreak) {
  recordCombination(room, player, cards);
  const last = cards[cards.length - 1];
  if (room.pendingSevenFinisherId) {
    const finisher = room.players.find(p => p.id === room.pendingSevenFinisherId);
    room.pendingSevenFinisherId = null;
    if (finisher) { finishRound(room, finisher, 0); return { ok: true }; }
  }
  if (!player.hand.length) {
    const finishingJacks = cards.filter(c => c.rank === 'J').length;
    if (last.rank === '7') {
      room.pendingSevenFinisherId = player.id;
      room.currentIndex = nextAliveIndex(room, room.currentIndex, 1);
      room.hasDrawnThisTurn = false;
      log(room, `${nameFor(player)} завершил(а) карты семёркой. ${nameFor(room.players[room.currentIndex])} должен(на) закрыть семёрку картой из руки.`);
      return { ok: true };
    }
    // Resolve the entire sequence before scoring, including a conducted card
    // in the middle of a nine chain, even when the hand has just emptied.
  }
  const finishingPlay = !player.hand.length;
  let drawCount = 0;
  for (const c of cards) { if (c.rank === '6') drawCount += 2; if (c.rank === '7') drawCount += 1; if (c.rank === '8') drawCount += 1; if (c.rank === 'K' && c.suit === 'spades') drawCount += 5; }
  // Эффекты добора накапливаются от ВСЕХ карт группы, но эффект конца хода
  // определяется исключительно верхней (последней выложенной) картой.
  const hasSingleSkip = last.rank === '6' || last.rank === '8' || (last.rank === 'K' && last.suit === 'spades');
  const newAces = cards.filter(c => c.rank === 'A').length;
  const acesBeforePlay = room.acesPlayed || 0;
  // Первый туз после раздачи или переворота колоды не пропускает ход.
  // Если в одной группе выложено несколько тузов, эффект дают все, кроме первого.
  const activeAcesInPlay = Math.max(0, newAces - (acesBeforePlay === 0 ? 1 : 0));
  room.acesPlayed = acesBeforePlay + newAces;
  // Как и остальные эффекты конца хода, эффект туза зависит от верхней карты.
  const aceSkipActive = last.rank === 'A' && activeAcesInPlay > 0;
  const skipCount = (hasSingleSkip ? 1 : 0) + (aceSkipActive ? Math.max(0, aliveCount(room) - 1) : 0);
  const targetIdx = nextAliveIndex(room, room.currentIndex, 1), target = room.players[targetIdx];
  const actualDraw = applyAttackDraw(room, player, target, drawCount);
  if (actualDraw) log(room, `${nameFor(target)} берёт ${actualDraw} карт${actualDraw === 1 ? 'у' : ''} из колоды. В колоде осталось ${room.deck.length}.`);
  recordSkips(room, player, skipCount);
  if (finishingPlay) { finishRound(room, player, cards.filter(c => c.rank === 'J').length); return { ok: true }; }
  room.currentIndex = aceSkipActive ? room.currentIndex : nextAliveIndex(room, room.currentIndex, 1 + skipCount);
  room.hasDrawnThisTurn = false;
  if (aceSkipActive) log(room, `Тузы пропускают всех остальных игроков по кругу. Ход возвращается к ${nameFor(player)}.`);
  else if (skipCount) log(room, `${skipCount} пропуск${skipCount === 1 ? ' хода' : 'а ходов'} применено.`);
  if (room.players[room.currentIndex]?.id === player.id) {
    room.streak = { playerId: player.id, count: previousStreak + 1 };
    player.streak = room.streak.count;
    roundMetrics(room, player).maxStreak = Math.max(roundMetrics(room, player).maxStreak, room.streak.count);
    if (player.profileId) {
      const profile = [...profiles.values()].find(x => x.profileId === player.profileId);
      if (profile) { profile.maxStreak = Math.max(profile.maxStreak || 0, room.streak.count); if (room.streak.count >= 4) awardAchievement(profile, 'streak_4', room); }
    }
    if (room.streak.count === 2) log(room, `🔥 ${nameFor(player)} делает ДАБЛСТРИК!`);
    else if (room.streak.count === 3) log(room, `⚡ ${nameFor(player)} делает ТРИПЛСТРИК!`);
    else if (room.streak.count === 4) log(room, `💥 ${nameFor(player)} делает УЛЬТАСТРИК!`);
    else if (room.streak.count > 4) log(room, `🌌 ${nameFor(player)} УЛЬТУЕТ! ×${room.streak.count}`);
  } else { room.streak = null; player.streak = 0; }
  return { ok: true };
}

function resolveForcedNineClose(room, player, playedCards, previousStreak) {
  const autoCards = [];
  // Каждая взятая карта сразу выкладывается на стол. Девятки продолжают цепочку.
  while (true) {
    const card = drawOne(room, player);
    if (!card) break;
    autoCards.push(card);
    room.discard.push(card);
    if (card.rank !== '9') break;
  }
  if (!autoCards.length || autoCards[autoCards.length - 1].rank === '9') {
    log(room, 'Колода закончилась до закрытия девятки.');
  }
  const allCards = [...playedCards, ...autoCards];
  recordCombination(room, player, allCards);
  room.lastPlayedCards = allCards.map(publicCard);
  room.lastPlayedBy = player.id;
  log(room, `${nameFor(player)} автоматически проводит карты через девятку: ${autoCards.map(c => `${c.rank}${SUIT_SYMBOL[c.suit]}`).join(' ') || 'карт в колоде больше нет'}.`);

  // Дебафы всех автоматически выложенных карт (и карт хода) применяются
  // до подсчёта итогов раунда.
  let drawCount = 0;
  for (const c of allCards) {
    if (c.rank === '6') drawCount += 2;
    if (c.rank === '7' || c.rank === '8') drawCount += 1;
    if (c.rank === 'K' && c.suit === 'spades') drawCount += 5;
  }
  // Автоматически выложенные карты тоже накапливают эффекты добора,
  // однако пропуск хода даёт только самая верхняя карта всей цепочки.
  const endCard = allCards[allCards.length - 1];
  const hasSingleSkip = endCard.rank === '6' || endCard.rank === '8' || (endCard.rank === 'K' && endCard.suit === 'spades');
  const newAces = allCards.filter(c => c.rank === 'A').length;
  const acesBeforePlay = room.acesPlayed || 0;
  // Первый туз цепочки после начала раунда/переворота колоды без пропуска;
  // последующие тузы в этой же цепочке уже сохраняют обычный эффект.
  const activeAcesInPlay = Math.max(0, newAces - (acesBeforePlay === 0 ? 1 : 0));
  room.acesPlayed = acesBeforePlay + newAces;
  const aceSkipActive = endCard.rank === 'A' && activeAcesInPlay > 0;
  const target = room.players[nextAliveIndex(room, room.currentIndex, 1)];
  const actualDraw = applyAttackDraw(room, player, target, drawCount);
  if (actualDraw) log(room, `${nameFor(target)} получает ${actualDraw} карт из-за дебафов автоматических карт.`);
  recordSkips(room, player, (hasSingleSkip ? 1 : 0) + (aceSkipActive ? Math.max(0, aliveCount(room) - 1) : 0));
  if (hasSingleSkip || aceSkipActive) log(room, 'Эффекты пропуска хода от автоматически выложенных карт сработали.');

  const finalJacks = allCards.filter(c => c.rank === 'J').length;
  finishRound(room, player, finalJacks);
  return { ok: true };
}

function applyPlay(room, player, ids, declaredSuit) {
  // Бот обязан завершать ход валетом с уже выбранной мастью: окно выбора
  // масти предназначено только для человека и не должно блокировать стол.
  if (player?.isBot && Array.isArray(ids) && ids.length) {
    const selected = ids.map(id => player.hand.find(c => String(c.id) === String(id))).filter(Boolean);
    const lastSelected = selected[selected.length - 1];
    const allJacksFinish = selected.length === player.hand.length && selected.every(c => c.rank === 'J');
    if (lastSelected?.rank === 'J' && !allJacksFinish && !SUITS.includes(declaredSuit)) {
      const remaining = player.hand.filter(c => !ids.some(id => String(id) === String(c.id)));
      declaredSuit = SUITS.slice().sort((a, b) =>
        remaining.filter(c => c.suit === b).length - remaining.filter(c => c.suit === a).length
      )[0] || room.activeSuit || 'hearts';
    }
  }
  const result = validateSequence(room, player, ids, declaredSuit); if (result.error) return result;
  if (room.pendingJackChoice) return { error: 'Сначала выберите масть для предыдущего валета.' };
  const previousStreak = room.streak?.playerId === player.id ? room.streak.count : 0;
  const cards = result.cards; roundMetrics(room, player).plays++; roundMetrics(room, player).maxStreak = Math.max(1, roundMetrics(room, player).maxStreak); room.roundFirstMovePending = false; removePlayed(player, cards); for (const c of cards) room.discard.push(c);
  room.lastPlayedCards = cards.map(publicCard); room.freeOpeningTurn = false;
  if (room.initialOpeningPending && room.openingPlayerId === player.id) { room.initialOpeningPending = false; room.openingCardId = null; room.openingPlayerId = null; }
  room.lastPlayedBy = player.id;
  const last = cards[cards.length - 1]; room.activeSuit = result.declaredSuit || last.suit;
  log(room, `${nameFor(player)} сыграл(а): ${cards.map(c => `${c.rank}${SUIT_SYMBOL[c.suit]}`).join(' ')}`);
  if (result.forcedNineClose) {
    const outcome = resolveForcedNineClose(room, player, cards, previousStreak);
    if (!room.deck.length) recycle(room);
    return outcome;
  }
  if (result.jacks > 0 && !result.declaredSuit && player.hand.length) {
    room.pendingJackChoice = { playerId: player.id, cards, previousStreak };
    return { ok: true, needsSuitChoice: true };
  }
  const outcome = resolvePlacedPlay(room, player, cards, previousStreak);
  if (!room.deck.length) recycle(room);
  return outcome;
}

function startRound(room) {
  clearTimeout(room.roundTimer); room.roundTimer = null; room.roundEndsAt = null; room.roundSummary = null;
  room.roundColorPlayerId = null; room.roundMetrics = {}; room.roundAwards = null; room.attackOwners = {};
  room.lastPlayedCards = null; room.lastPlayedBy = null;
  const previousWinnerId = (room.roundNumber || 0) > 0 ? room.roundWinner : null;
  room.deck = makeDeck(); room.discard = []; room.activeSuit = null; room.direction = 1; room.streak = null;
  room.acesPlayed = 0; room.roundFirstMovePending = true; room.hasDrawnThisTurn = false; room.initialOpeningPending = false; room.openingCardId = null; room.openingPlayerId = null; room.pendingSevenFinisherId = null; room.pendingJackChoice = null;
  room.players.forEach(p => { p.activeThisRound = !p.eliminated; p.readyNextRound = false; if (!p.eliminated) { p.hand = []; p.streak = 0; } });
  const activePlayers = room.players.filter(p => !p.eliminated);
  const cardsPerPlayer = Math.min(5, Math.floor(room.deck.length / Math.max(1, activePlayers.length)));
  for (let n = 0; n < cardsPerPlayer; n++) for (const p of activePlayers) p.hand.push(room.deck.pop());
  log(room, `Раздача: по ${cardsPerPlayer} карт каждому. В колоде осталось ${room.deck.length}.`);
  const rankValue = { A: 9, K: 8, Q: 7, J: 6, '10': 5, '9': 4, '8': 3, '7': 2, '6': 1 };
  let starterIndex = -1, openingCard = null;
  if (previousWinnerId) {
    starterIndex = room.players.findIndex(p => p.id === previousWinnerId && !p.eliminated);
    if (starterIndex < 0) starterIndex = room.players.findIndex(p => !p.eliminated);
    room.currentIndex = starterIndex;
    room.freeOpeningTurn = true;
    room.initialOpeningPending = false;
    room.openingPlayerId = null; room.openingCardId = null;
    log(room, `${nameFor(room.players[starterIndex])} выиграл(а) прошлый раунд и начинает новый раунд любой картой.`);
  } else {
    // В самом начале партии первый ход получает владелец старшей бубны.
    const candidates = [];
    room.players.forEach((p, index) => {
      if (!p.eliminated) for (const c of p.hand) if (c.suit === 'diamonds') candidates.push({ p, index, card: c });
    });
    candidates.sort((a, b) => rankValue[b.card.rank] - rankValue[a.card.rank]);
    if (candidates.length) {
      const chosen = candidates[0]; starterIndex = chosen.index; openingCard = chosen.card;
      room.openingPlayerId = chosen.p.id; room.openingCardId = chosen.card.id;
      room.initialOpeningPending = true;
      log(room, `${nameFor(chosen.p)} начинает партию: первым ходом необходимо положить старшую бубну ${chosen.card.rank}${SUIT_SYMBOL[chosen.card.suit]}. Её можно дополнить парными картами.`);
    } else {
      const active = room.players.map((p, i) => ({p, i})).filter(x => !x.p.eliminated);
      starterIndex = active[Math.floor(Math.random() * active.length)]?.i ?? 0;
      room.openingPlayerId = room.players[starterIndex]?.id || null; room.openingCardId = null;
      room.initialOpeningPending = true;
      log(room, `${nameFor(room.players[starterIndex])} случайно начинает партию: старшей бубны ни у кого нет, можно ходить любой картой.`);
    }
    room.currentIndex = starterIndex;
  }
  room.phase = 'playing'; room.freeOpeningTurn = Boolean(previousWinnerId); room.roundWinner = null; room.roundNumber = (room.roundNumber || 0) + 1;
}
function viewFor(room, playerId) {
  ensurePlayerColors(room);
  const me = room.players.find(p => p.id === playerId);
  const isMyTurn = room.phase === 'playing' && room.players[room.currentIndex]?.id === playerId;
  const currentTop = topCard(room);
  const hasPlayableCard = Boolean(me && (room.initialOpeningPending && room.openingPlayerId === playerId ? (room.openingCardId ? me.hand.some(c => String(c.id) === String(room.openingCardId)) : me.hand.length > 0) : ((room.freeOpeningTurn && isMyTurn) || (currentTop && me.hand.some(c => canPlayForPlayer(me, c, currentTop, room.activeSuit))))));
  return {
    code: room.code, phase: room.phase, hostId: room.hostId, meId: playerId, mode: room.mode || 'kubrik',
    players: room.players.map((p, index) => { const profile = p.profileId ? [...profiles.values()].find(x => x.profileId === p.profileId) : null; return { id: p.id, profileId: p.profileId || null, name: nameFor(p), username: p.username || '', photoUrl: profile ? (profile.avatarUrl || profile.photoUrl || '') : (p.photoUrl || ''), bio: profile?.bio || '', rating: profile?.rating || 0, duelRating: profile?.duelRating ?? profile?.rating ?? 0, groupRating: profile?.groupRating || 0, duelGames: profile?.duelGames || 0, groupGames: profile?.groupGames || 0, gamesPlayed: profile?.gamesPlayed || 0, wins: profile?.wins || 0, roundWins: profile?.roundWins || 0, mvpRounds: profile?.mvpRounds || 0, performance: profile?.performance || null, rankPosition: profile && profile.duelGames > 0 ? [...profiles.values()].filter(x => x.duelGames > 0).sort((a,b) => (b.duelRating ?? b.rating ?? 0)-(a.duelRating ?? a.rating ?? 0) || (b.duelWins || 0)-(a.duelWins || 0)).findIndex(x => x.profileId === profile.profileId) + 1 : null, maxStreak: profile?.maxStreak || 0, achievements: Array.isArray(profile?.achievements) ? profile.achievements : [], element: normalizeElement(profile?.element), elementSymbol: ELEMENTS[normalizeElement(profile?.element)].symbol, streakStyle: ratingColor(Number(profile?.duelRating ?? profile?.rating ?? 0)).id, ratingColorName: ratingColor(Number(profile?.duelRating ?? profile?.rating ?? 0)).name, place: room.finalResults?.find(x => x.playerId === p.id)?.place || null, ratingChange: room.finalResults?.find(x => x.playerId === p.id)?.ratingChange ?? null, colorId: p.colorId, color: playerColor(p)?.hex || null, isBot: p.isBot, points: p.points, shieldHp: Number.isFinite(p.shieldHp) ? p.shieldHp : Math.max(1, 121 - (p.points || 0)), handCount: p.hand.length, eliminated: p.eliminated, readyNextRound: Boolean(p.readyNextRound), isCurrent: room.phase === 'playing' && index === room.currentIndex, currentStreak: room.streak?.playerId === p.id && room.players[room.currentIndex]?.id === p.id ? room.streak.count : 0 }; }),
    hand: me ? me.hand.map(card => ({ ...publicCard(card), playable: Boolean(isMyTurn && (room.initialOpeningPending && room.openingPlayerId === playerId ? (!room.openingCardId || card.id === room.openingCardId || (me.hand.find(x => x.id === room.openingCardId)?.rank === card.rank) || (me.hand.find(x => x.id === room.openingCardId)?.rank === '9' && card.rank !== '9')) : (room.freeOpeningTurn || (currentTop && canPlayForPlayer(me, card, currentTop, room.activeSuit))))) })) : [], discard: room.discard.slice(-1).map(publicCard), activeSuit: room.activeSuit,
    deckCount: room.deck.length, log: room.log.slice(-24), roundWinner: room.roundWinner, champion: room.champion, roundSummary: room.roundSummary || null, roundAwards: room.roundAwards || null, performanceSummary: room.performanceSummary || null, roundEndsAt: room.roundEndsAt || null,
    colorOptions: [],
    roundColor: playerColor(room.players.find(p => p.id === room.roundColorPlayerId))?.hex || null,
    currentPlayer: room.players[room.currentIndex]?.id || null, streak: room.streak || null,
    lastPlayedCards: room.lastPlayedCards || null, lastPlayedBy: room.lastPlayedBy || null, chat: room.chat || [],
    canStart: room.phase === 'lobby' && room.hostId === playerId,
    canNextRound: room.phase === 'roundEnd' && !me?.eliminated && !me?.isBot && !me?.readyNextRound,
    readyCount: room.players.filter(p => !p.eliminated && !p.isBot && p.readyNextRound).length,
    readyTotal: room.players.filter(p => !p.eliminated && !p.isBot).length,
    isReadyNextRound: Boolean(me?.readyNextRound),
    isMyTurn, hasPlayableCard: isMyTurn && hasPlayableCard, mustCloseSeven: Boolean(room.pendingSevenFinisherId && isMyTurn), needsSuitChoice: Boolean(room.pendingJackChoice?.playerId === playerId), openingCardId: room.openingCardId || null, initialOpeningPending: Boolean(room.initialOpeningPending), roundFirstMovePending: Boolean(room.roundFirstMovePending), hasDrawnThisTurn: Boolean(room.hasDrawnThisTurn && isMyTurn), acesPlayed: room.acesPlayed || 0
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
  const allProfiles = [...profiles.values()];
  const duelLeaderboard = allProfiles.filter(x => (x.duelGames || 0) > 0).sort((a,b) => (b.duelRating ?? b.rating ?? 0) - (a.duelRating ?? a.rating ?? 0) || (b.duelWins || 0) - (a.duelWins || 0)).slice(0,100).map(publicProfile);
  const friends = (p.friends || []).map(fid => [...profiles.values()].find(x => x.profileId === fid)).filter(Boolean).map(publicProfile);
  const history = matchHistory.filter(m => m.players.some(x => x.profileId === p.profileId)).slice(0, 20);
  socket.emit('statsData', { me: publicProfile(p), leaderboard: duelLeaderboard, duelLeaderboard, groupLeaderboard: [], elementLeaderboard: elementTotals(), friends, recentPlayers: p.recentPlayers || [], history });
}

function botDifficultyValue(value) { return ['easy','normal','hard'].includes(value) ? value : 'normal'; }
function chooseBotCard(room, player, top) {
  const difficulty = botDifficultyValue(player.botDifficulty);
  const legal = player.hand.filter(c => canPlayForPlayer(player, c, top, room.activeSuit));
  if (!legal.length) return null;
  if (difficulty === 'easy') return legal[Math.floor(Math.random() * legal.length)];
  const rankCost = { '6': 1, '7': 5, '8': 2, '9': 4, '10': 3, J: 7, Q: 3, K: 6, A: 7 };
  const effectValue = { '7': 4, '8': 3, '9': 2, J: 4, Q: 3, K: 4, A: 4 };
  const opponents = room.players.filter(x => !x.eliminated && x.id !== player.id);
  const urgent = opponents.some(x => x.hand.length <= 2);
  const suitCounts = Object.fromEntries(SUITS.map(s => [s, player.hand.filter(c => c.suit === s).length]));
  const scored = legal.map(card => {
    let score = (effectValue[card.rank] || 0) * (urgent ? 1.8 : 1) - (rankCost[card.rank] || 0) * (difficulty === 'hard' ? 0.9 : 0.45);
    score += suitCounts[card.suit] * (difficulty === 'hard' ? 1.15 : 0.45);
    if (card.rank === '9' && card.suit === 'spades') score += 1.8;
    if (card.rank === 'J') score += difficulty === 'hard' ? 1.2 : 0.4;
    if (card.rank === 'A' && opponents.length) score += opponents.some(x => x.hand.length <= 3) ? 2 : 0.5;
    if (difficulty === 'hard') {
      const remaining = player.hand.filter(c => c.id !== card.id);
      const bestFollowUp = remaining.reduce((best, c) => {
        const compatible = c.rank === 'J' || (c.rank === '9' && c.suit === 'spades') || c.suit === card.suit || c.rank === card.rank;
        if (!compatible) return best;
        return Math.max(best, (effectValue[c.rank] || 0) - (rankCost[c.rank] || 0) * 0.35 + (suitCounts[c.suit] || 0) * 0.2);
      }, 0);
      score += bestFollowUp * 0.65;
      // Сильный бот старается не оставлять в руке одиночные масти.
      if (suitCounts[card.suit] === 1 && remaining.length > 1) score -= 1.1;
    }
    return { card, score };
  });
  scored.sort((a,b) => b.score - a.score);
  if (difficulty === 'normal' && scored.length > 1 && Math.random() < 0.28) return scored[1].card;
  if (difficulty === 'hard' && scored.length > 1 && Math.random() < 0.08) return scored[1].card;
  return scored[0].card;
}

function botTurn(room) {
  if (room.phase !== 'playing') return;
  const p = room.players[room.currentIndex]; if (!p || !p.isBot) return;
  // Восстановление от старого/частично сохранённого состояния: бот не должен
  // оставлять стол в ожидании выбора масти со стороны другого игрока.
  if (room.pendingJackChoice?.playerId === p.id) {
    const pending = room.pendingJackChoice;
    const remaining = p.hand;
    const suit = SUITS.slice().sort((a, b) =>
      remaining.filter(c => c.suit === b).length - remaining.filter(c => c.suit === a).length
    )[0] || room.activeSuit || 'hearts';
    room.pendingJackChoice = null;
    room.activeSuit = suit;
    log(room, `${nameFor(p)} выбрал(а) масть ${SUIT_NAME[suit]}.`);
    resolvePlacedPlay(room, p, pending.cards, pending.previousStreak);
    broadcast(room);
    room.lastPlayedCards = null; room.lastPlayedBy = null;
    scheduleBot(room);
    return;
  }
  let top = topCard(room);
  // Абсолютный приоритет стартового правила: бот сразу выкладывает старшую бубну,
  // не проходя через обычную стратегию, добор или случайный выбор валета.
  if (room.initialOpeningPending && room.openingPlayerId === p.id && room.openingCardId) {
    const opening = p.hand.find(c => String(c.id) === String(room.openingCardId));
    if (opening) {
      let declared = null;
      if (opening.rank === 'J') {
        declared = SUITS.slice().sort((a,b) => p.hand.filter(c => c.id !== opening.id && c.suit === b).length - p.hand.filter(c => c.id !== opening.id && c.suit === a).length)[0] || 'hearts';
      }
      const openingResult = applyPlay(room, p, [opening.id], declared);
      if (!openingResult.ok) log(room, `${nameFor(p)} не смог положить обязательную стартовую бубну: ${openingResult.error}`);
      broadcast(room);
      room.lastPlayedCards = null; room.lastPlayedBy = null;
      scheduleBot(room);
      return;
    }
  }
  // Обычная стратегия используется только после обязательной стартовой карты.
  let chosen = chooseBotCard(room, p, top);
  if (room.initialOpeningPending && room.openingPlayerId === p.id && room.openingCardId && !chosen) {
    const candidates = room.players.flatMap((player, index) => !player.eliminated ? player.hand.filter(c => c.suit === 'diamonds').map(card => ({ player, index, card })) : []);
    const value = { '6':1, '7':2, '8':3, '9':4, '10':5, J:6, Q:7, K:8, A:9 };
    candidates.sort((a,b) => value[b.card.rank]-value[a.card.rank]);
    const best = candidates[0];
    if (best) { room.currentIndex = best.index; room.openingPlayerId = best.player.id; room.openingCardId = best.card.id; broadcast(room); if (!best.player.isBot) return; if (best.player.id !== p.id) return scheduleBot(room); chosen = best.card; }
  }
  if (room.pendingSevenFinisherId) {
    // Standard seven rule: the next player may draw at least one card before
    // covering the seven, even when a legal cover is already in their hand.
    // If they still cannot cover it after that draw, keep drawing until they can.
    let drew = false;
    do {
      const extra = drawOne(room, p);
      if (!extra) break;
      drew = true;
      top = topCard(room);
      chosen = p.hand.find(c => canPlayForPlayer(p, c, top, room.activeSuit));
    } while (!chosen);
    if (chosen) {
      room.hasDrawnThisTurn = false;
      if (drew) log(room, `${nameFor(p)} добирает карту перед закрытием семёрки и затем перекрывает её.`);
    } else {
      const finisher = room.players.find(x => x.id === room.pendingSevenFinisherId);
      room.pendingSevenFinisherId = null;
      if (finisher) finishRound(room, finisher, 0);
      broadcast(room);
      return;
    }
  }

  // Если подходящей карты нет, добор обязателен. Бот не имеет права сразу передать ход.
  const mustDraw = !chosen && !room.pendingSevenFinisherId;
  const voluntarilyDraw = Boolean(chosen && !room.hasDrawnThisTurn && !room.roundFirstMovePending && !room.initialOpeningPending && !room.pendingSevenFinisherId && Math.random() < 0.22);
  if ((mustDraw || voluntarilyDraw) && !room.hasDrawnThisTurn) {
    const card = drawOne(room, p);
    if (card) {
      room.hasDrawnThisTurn = true;
      log(room, `${nameFor(p)} добирает одну карту из колоды${mustDraw ? ' — обязательный добор' : ''}.`);
      top = topCard(room);
      chosen = p.hand.find(c => canPlayForPlayer(p, c, top, room.activeSuit));
    } else if (mustDraw) {
      // Редкий крайний случай: в колоде и сбросе физически не осталось карты для добора.
      log(room, `У ${nameFor(p)} нет подходящей карты, но колода полностью исчерпана.`);
      room.streak = null; p.streak = 0;
      room.currentIndex = nextAliveIndex(room, room.currentIndex, 1);
      room.hasDrawnThisTurn = false;
      broadcast(room); scheduleBot(room); return;
    }
  }

  // После любого добора бот может сыграть подходящую карту или пропустить ход.
  if (room.hasDrawnThisTurn && Math.random() < 0.12) {
    log(room, `${nameFor(p)} решает пропустить ход после добора карты.`);
    room.streak = null; p.streak = 0;
    room.currentIndex = nextAliveIndex(room, room.currentIndex, 1);
    room.hasDrawnThisTurn = false;
    broadcast(room); scheduleBot(room); return;
  }
  if (!chosen) {
    // Если добор был успешен, но карта не подошла, ход переходит дальше.
    room.streak = null; p.streak = 0;
    room.currentIndex = nextAliveIndex(room, room.currentIndex, 1);
    room.hasDrawnThisTurn = false;
    log(room, `${nameFor(p)} взял карту, но походить не смог — ход переходит дальше.`);
    broadcast(room); scheduleBot(room); return;
  }
  let ids = [chosen.id];
  // На самом первом ходе бот обязан положить именно выбранную сервером
  // старшую бубну. Не подменяем её валетом другой масти из-за логики бота.
  const botOpeningMove = Boolean(room.initialOpeningPending && room.openingPlayerId === p.id && room.openingCardId);
  if (botOpeningMove) {
    ids = [room.openingCardId];
    chosen = p.hand.find(c => String(c.id) === String(room.openingCardId));
  }
  // Через любую девятку можно провести карту любой масти.
  if (chosen.rank === '9') {
    const conducted = p.hand.filter(c => c.id !== chosen.id && c.rank !== '9').sort((a,b) => (a.rank === chosen.rank ? -1 : 0) - (b.rank === chosen.rank ? -1 : 0))[0];
    if (conducted) ids.push(conducted.id);
  }
  if (!['9', 'J'].includes(chosen.rank)) ids = ids.concat(p.hand.filter(c => c.id !== chosen.id && c.rank === chosen.rank).map(c => c.id));
  const declared = chosen.rank === 'J' ? (SUITS.slice().sort((a,b) => (p.hand.filter(c => c.id !== chosen.id && c.suit === b).length - p.hand.filter(c => c.id !== chosen.id && c.suit === a).length))[0] || 'hearts') : null;
  const result = applyPlay(room, p, ids, declared);
  if (!result.ok) {
    // Не теряем добор и не создаём скрытый пропуск: фиксируем причину и передаём ход.
    log(room, `${nameFor(p)} не смог выполнить ход: ${result.error}`);
    room.streak = null; room.currentIndex = nextAliveIndex(room, room.currentIndex, 1); room.hasDrawnThisTurn = false;
  }
  broadcast(room);
  // Анимация одноразовая — очищаем после отправки состояния.
  room.lastPlayedCards = null; room.lastPlayedBy = null;
  scheduleBot(room);
}
function scheduleBot(room) {
  clearTimeout(room.botTimer);
  if (room.phase === 'playing' && room.players[room.currentIndex]?.isBot) {
    // Чуть дольше пауза, чтобы игроки успевали следить за анимацией и журналом.
    room.botTimer = setTimeout(() => botTurn(room), 1400);
  }
}

io.on('connection', socket => {
  const profile = profileForSocket(socket);
  if (awardAchievement(profile, 'first_login')) {
    saveData();
    socket.emit('achievementUnlocked', profile.achievements.find(m => m.id === 'first_login'));
  }
  socket.emit('identity', { profile: publicProfile(profile) });
  // Автоматическое восстановление последней активной партии на том же Telegram-аккаунте/устройстве.
  const resumable = [...rooms.values()].find(r => r.phase !== 'finished' && r.players.some(p => !p.isBot && p.identityKey === socket.data.identityKey));
  if (resumable) {
    const existing = resumable.players.find(p => !p.isBot && p.identityKey === socket.data.identityKey);
    if (existing) attachPlayer(socket, resumable, existing, true);
  }
  socket.on('chooseFaction', value => {
    const profile = profileForSocket(socket);
    if (!profile || profile.factionChosen || !Object.hasOwn(ELEMENTS, value)) return;
    profile.element = value;
    profile.factionChosen = true;
    saveData();
    socket.emit('profileUpdated', publicProfile(profile));
  });
  socket.on('requestFactionStats', () => socket.emit('factionStats', elementTotals()));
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
  socket.on('voice:join', () => {
    const room = roomOf(socket); if (!room) return;
    const player = room.players.find(p => p.id === socket.data.playerId);
    if (!player || player.isBot || player.eliminated) return;
    room.voicePeers ||= new Set();
    const peers = [...room.voicePeers].filter(id => id !== socket.id && io.sockets.sockets.has(id));
    room.voicePeers.add(socket.id);
    socket.emit('voice:peers', peers);
    for (const peerId of peers) io.to(peerId).emit('voice:peer-joined', { peerId: socket.id, name: nameFor(player) });
  });
  socket.on('voice:signal', ({ to, signal } = {}) => {
    const room = roomOf(socket); if (!room || !to || !signal || !room.voicePeers?.has(socket.id) || !room.voicePeers.has(to)) return;
    const target = io.sockets.sockets.get(to);
    if (!target || target.data.roomCode !== room.code) return;
    target.emit('voice:signal', { from: socket.id, signal });
  });
  socket.on('voice:leave', () => {
    const room = roomOf(socket); if (!room?.voicePeers) return;
    room.voicePeers.delete(socket.id);
    for (const peerId of room.voicePeers) io.to(peerId).emit('voice:peer-left', { peerId: socket.id });
  });
  socket.on('createRoom', ({ name, mode }) => {
    const prof = profileForSocket(socket); if (socket.data.roomCode) { const old = roomOf(socket); const op = old?.players.find(x => x.id === socket.data.playerId); if (op) op.socketId = null; }
    const code = roomCode();
    const playerName = String(prof.customName ? prof.name : (name || prof.name || 'Игрок')).slice(0, 24); if (!socket.data.telegramUser) prof.name = playerName;
    const player = { id: id(), profileId: prof.profileId, identityKey: socket.data.identityKey, socketId: socket.id, name: playerName, username: prof.username, photoUrl: prof.photoUrl, hand: [], points: 0, shieldHp: 121, eliminated: false, isBot: false, streak: 0 };
    const room = { code, hostId: player.id, players: [player], mode: mode === 'duel' ? 'duel' : 'kubrik', phase: 'lobby', deck: [], discard: [], activeSuit: null, direction: 1, currentIndex: 0, log: [], chat: [], voicePeers: new Set(), botTimer: null, streak: null, acesPlayed: 0, hasDrawnThisTurn: false, roundNumber: 0, eliminationCounter: 0, createdAt: new Date().toISOString() };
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
    const difficulty = botDifficultyValue(arguments[0]?.difficulty);
    room.players.push({ id: id(), socketId: null, name: names[Math.floor(Math.random() * names.length)], hand: [], points: 0, shieldHp: 121, eliminated: false, isBot: true, botDifficulty: difficulty, streak: 0 }); broadcast(room);
  });
  socket.on('chooseColor', () => socket.emit('errorMessage', 'Цвет игрока определяется автоматически по рейтингу.'));
  socket.on('startGame', () => { const room = roomOf(socket); if (!room || room.hostId !== socket.data.playerId || room.phase !== 'lobby') return; if (room.players.length < 2) return socket.emit('errorMessage', 'Нужно минимум два участника. Добавьте бота или пригласите друга.'); startRound(room); broadcast(room); scheduleBot(room); });
  socket.on('playCards', ({ cardIds, declaredSuit }) => {
    const room = roomOf(socket); if (!room || room.phase !== 'playing') return;
    const p = room.players.find(x => x.id === socket.data.playerId);
    if (!p || room.players[room.currentIndex]?.id !== p.id) return socket.emit('errorMessage', 'Сейчас не ваш ход.');
    const result = applyPlay(room, p, cardIds, declaredSuit);
    if (!result.ok) return socket.emit('errorMessage', result.error);
    broadcast(room);
    room.lastPlayedCards = null; room.lastPlayedBy = null;
    scheduleBot(room);
  });
  socket.on('chooseSuit', ({ suit } = {}) => {
    const room = roomOf(socket); if (!room || room.phase !== 'playing' || !SUITS.includes(suit)) return;
    const pending = room.pendingJackChoice;
    const player = room.players.find(p => p.id === socket.data.playerId);
    if (!pending || !player || pending.playerId !== player.id || room.players[room.currentIndex]?.id !== player.id) return socket.emit('errorMessage', 'Сейчас нельзя заказать масть.');
    room.pendingJackChoice = null; room.activeSuit = suit;
    log(room, `${nameFor(player)} выбрал(а) масть ${SUIT_NAME[suit]}.`);
    resolvePlacedPlay(room, player, pending.cards, pending.previousStreak);
    if (!room.deck.length) recycle(room);
    broadcast(room); room.lastPlayedCards = null; room.lastPlayedBy = null; scheduleBot(room);
  });
  socket.on('drawCards', () => {
    const room = roomOf(socket); if (!room || room.phase !== 'playing') return;
    const p = room.players.find(x => x.id === socket.data.playerId); if (!p || room.players[room.currentIndex]?.id !== p.id) return socket.emit('errorMessage', 'Сейчас не ваш ход.');
    if (room.pendingJackChoice) return socket.emit('errorMessage', 'Сначала выберите масть для валета.');
    if (room.roundFirstMovePending || (room.initialOpeningPending && room.openingPlayerId === p.id)) return socket.emit('errorMessage', 'В первом ходу раунда сначала нужно выложить карту. Добор откроется после первого хода.');
    if (room.hasDrawnThisTurn) return socket.emit('errorMessage', 'В этот ход вы уже брали карту.');
    let drawn = 0, card = null;
    if (room.pendingSevenFinisherId) {
      // Разрешён минимум один добор даже при наличии карты для перекрытия.
      // Если после добора закрывающей карты всё ещё нет — добираем дальше.
      do {
        card = drawOne(room, p);
        if (!card) break;
        drawn++;
      } while (!p.hand.some(c => canPlayForPlayer(p, c, topCard(room), room.activeSuit)));
      const canCloseSeven = p.hand.some(c => canPlayForPlayer(p, c, topCard(room), room.activeSuit));
      if (!canCloseSeven) { const finisher = room.players.find(x => x.id === room.pendingSevenFinisherId); room.pendingSevenFinisherId = null; if (finisher) finishRound(room, finisher, 0); broadcast(room); return; }
      room.hasDrawnThisTurn = false;
      log(room, `${nameFor(p)} добирает ${drawn} карт${drawn === 1 ? 'у' : 'ы'} перед закрытием семёрки.`);
    } else {
      card = drawOne(room, p); if (!card) return socket.emit('errorMessage', 'В колоде пока нет карт для добора.');
      room.hasDrawnThisTurn = true; drawn = 1; log(room, `${nameFor(p)} берёт 1 карту из колоды. В колоде осталось ${room.deck.length}.`);
    }
    broadcast(room);
  });
  socket.on('passTurn', () => {
    const room = roomOf(socket); if (!room || room.phase !== 'playing') return;
    const p = room.players.find(x => x.id === socket.data.playerId); if (!p || room.players[room.currentIndex]?.id !== p.id) return socket.emit('errorMessage', 'Сейчас не ваш ход.');
    if (room.pendingJackChoice) return socket.emit('errorMessage', 'Сначала выберите масть для валета.');
    if (room.pendingSevenFinisherId) return socket.emit('errorMessage', 'Нельзя пропустить ход: сначала закройте семёрку.');
    if (!room.hasDrawnThisTurn) return socket.emit('errorMessage', 'Сначала возьмите одну карту из колоды — после добора можно сыграть или пропустить ход.');
    log(room, `${nameFor(p)} пропускает ход после добора карты.`);
    room.streak = null; p.streak = 0; room.currentIndex = nextAliveIndex(room, room.currentIndex, 1); room.hasDrawnThisTurn = false;
    broadcast(room); scheduleBot(room);
  });
  const markReadyForNextRound = () => {
    const room = roomOf(socket); if (!room || room.phase !== 'roundEnd') return;
    const player = room.players.find(p => p.id === socket.data.playerId);
    if (!player || player.eliminated || player.isBot || player.readyNextRound) return;
    player.readyNextRound = true;
    const required = room.players.filter(p => !p.eliminated && !p.isBot);
    if (required.length && required.every(p => p.readyNextRound)) {
      startRound(room);
      broadcast(room);
      scheduleBot(room);
      return;
    }
    broadcast(room);
  };
  socket.on('readyNextRound', markReadyForNextRound);
  // Backward-compatible event name: it now means "I'm ready", not "force start".
  socket.on('nextRound', markReadyForNextRound);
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
          p.eliminated = true; p.surrendered = true; p.hand = []; room.eliminationCounter = (room.eliminationCounter || 0) + 1;
          p.eliminationOrder = room.eliminationCounter; p.eliminatedRound = room.roundNumber || 0;
          log(room, `${nameFor(p)} покидает матч и выбывает.`);
          if (room.phase === 'playing' && room.players[room.currentIndex]?.id === p.id) {
            room.currentIndex = nextAliveIndex(room, room.currentIndex, 1); room.hasDrawnThisTurn = false;
          }
          if (aliveCount(room) <= 1) {
            const champ = room.players.find(x => !x.eliminated); room.champion = champ?.id || room.roundWinner || null;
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
    if (rooms.has(room.code)) broadcast(room);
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
    if (room.voicePeers?.delete(socket.id)) for (const peerId of room.voicePeers) io.to(peerId).emit('voice:peer-left', { peerId: socket.id });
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

async function startServer() {
  try {
    await initPersistence();
    server.listen(PORT, '0.0.0.0', () => {
      console.log(`Последний на кону запущен на порту ${PORT}`);
      for (const room of rooms.values()) scheduleBot(room);
    });
  } catch (error) {
    console.error('Не удалось инициализировать постоянное хранилище. Сервер не запущен:', error);
    process.exit(1);
  }
}
async function shutdown(signal) {
  console.log(`${signal}: сохраняем данные перед остановкой...`);
  try { await flushPersistence(); } catch (error) { console.error('Ошибка финального сохранения:', error.message); }
  if (dbPool) await dbPool.end().catch(() => {});
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 10000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
startServer();
runTelegramBot();
