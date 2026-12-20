from pathlib import Path
import re, json, zipfile, subprocess, os
root=Path('/mnt/data/bridge_v37_work/Bridge_Icon_v36')
server=root/'server.js'; app=root/'public/app.js'; html=root/'public/index.html'; css=root/'public/style.css'
s=server.read_text(); a=app.read_text(); h=html.read_text(); c=css.read_text()

# Achievement catalog and award helpers.
marker='const rooms = new Map();'
insert=r'''const ACHIEVEMENTS = [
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
  if ((profile.wins || 0) >= 1) awardAchievement(profile, 'first_ranked_win', room);
  if ((profile.consecutiveWins || 0) >= 3) awardAchievement(profile, 'win_streak_3', room);
  if (place === 2) awardAchievement(profile, 'second_place', room);
  if (place === 3) awardAchievement(profile, 'third_place', room);
  if (place === 4) awardAchievement(profile, 'fourth_place', room);
  if (duel >= 100) awardAchievement(profile, 'duel_100', room);
  if (duel >= 300) awardAchievement(profile, 'duel_300', room);
  if ((profile.gamesPlayed || 0) >= 10) awardAchievement(profile, 'ten_matches', room);
  if ((profile.maxStreak || 0) >= 4) awardAchievement(profile, 'streak_4', room);
  if ((profile.groupWins || 0) >= 5) awardAchievement(profile, 'group_five_wins', room);
}
'''
if marker not in s: raise Exception('server insertion marker missing')
s=s.replace(marker, insert+'\n'+marker,1)
# public profile includes earned medals
s=s.replace("gamesPlayed: p.gamesPlayed || 0, wins: p.wins || 0, roundWins: p.roundWins || 0, maxStreak: p.maxStreak || 0, ratingColor:", "gamesPlayed: p.gamesPlayed || 0, wins: p.wins || 0, roundWins: p.roundWins || 0, maxStreak: p.maxStreak || 0, achievements: Array.isArray(p.achievements) ? p.achievements : [], ratingColor:",1)
# player public state includes achievements
old="maxStreak: profile?.maxStreak || 0, element: normalizeElement(profile?.element), elementSymbol:"
new="maxStreak: profile?.maxStreak || 0, achievements: Array.isArray(profile?.achievements) ? profile.achievements : [], element: normalizeElement(profile?.element), elementSymbol:"
if old not in s: raise Exception('room player data insertion missing')
s=s.replace(old,new,1)
# Match completion counters and evaluation, immediately after win stats updates
old="if (place === 1) { profile.wins = (profile.wins || 0) + 1; profile[winsField] = (profile[winsField] || 0) + 1; }"
new="""if (place === 1) {
      profile.wins = (profile.wins || 0) + 1;
      profile[winsField] = (profile[winsField] || 0) + 1;
      profile.consecutiveWins = (profile.consecutiveWins || 0) + 1;
    } else profile.consecutiveWins = 0;
    evaluateAchievements(profile, room, place, room.mode);"""
if old not in s: raise Exception('win stats insertion missing')
s=s.replace(old,new,1)
# Streak achievement unlock as soon as the player reaches x4
old="if (profile) profile.maxStreak = Math.max(profile.maxStreak || 0, room.streak.count);"
new="if (profile) { profile.maxStreak = Math.max(profile.maxStreak || 0, room.streak.count); if (room.streak.count >= 4) awardAchievement(profile, 'streak_4', room); }"
if old not in s: raise Exception('streak insertion missing')
s=s.replace(old,new,1)
# Profile data for intro is provided by public state. save achievement updates with match save.
server.write_text(s)

# Profile medal shelf under name; intro medal row; achievement notification listener.
# Profile modal and quick profile share class names for shelf insertion.
a=a.replace("$('profileBio').textContent = profile.bio || 'Пока ничего не рассказал о себе.';", "$('profileBio').textContent = profile.bio || 'Пока ничего не рассказал о себе.';\n  renderMedalShelf($('profileMedals'), profile.achievements || []);")
a=a.replace("$('quickProfileBio').textContent = profile.bio || 'Пока ничего не рассказал о себе.';", "$('quickProfileBio').textContent = profile.bio || 'Пока ничего не рассказал о себе.';\n  renderMedalShelf($('quickProfileMedals'), profile.achievements || []);")
# add medal render helper before openProfile
marker='function openProfile(profileId) {'
helper=r'''function renderMedalShelf(target, medals = []) {
  if (!target) return;
  const earned = Array.isArray(medals) ? medals : [];
  target.innerHTML = earned.length
    ? earned.map(m => `<div class="medal-mini" title="${escapeHTML(m.title)} — ${escapeHTML(m.description || '')}"><img src="/medals/${encodeURIComponent(m.icon || m.id)}.svg" alt=""><span>${escapeHTML(m.title)}</span></div>`).join('')
    : '<span class="medal-empty">Пока нет медалей · первые достижения уже ждут</span>';
}
function showAchievementUnlock(medal) {
  const host = $('achievementToast'); if (!host || !medal) return;
  $('achievementToastTitle').textContent = medal.title || 'Новое достижение';
  $('achievementToastDescription').textContent = medal.description || 'Медаль добавлена в профиль';
  $('achievementToastIcon').src = `/medals/${encodeURIComponent(medal.icon || medal.id)}.svg`;
  host.classList.remove('hidden', 'achievement-out');
  void host.offsetWidth; host.classList.add('achievement-in');
  SFX.play('achievement');
  clearTimeout(window.achievementToastTimer);
  window.achievementToastTimer = setTimeout(() => { host.classList.remove('achievement-in'); host.classList.add('achievement-out'); setTimeout(() => host.classList.add('hidden'), 500); }, 4400);
  if (myProfile) { myProfile.achievements = [...(myProfile.achievements || []).filter(x => x.id !== medal.id), medal]; }
}
socket.on('achievementUnlocked', medal => showAchievementUnlock(medal));
'''
if marker not in a: raise Exception('app insertion marker missing')
a=a.replace(marker,helper+marker,1)
# Intro includes medals before stats phase, display top 3 plus count.
old="copy.innerHTML = `<div class=\"intro-profile-copy\"><b>${escapeHTML(player.name || 'Игрок')}</b><p>${escapeHTML(player.bio || 'Без описания')}</p></div>`;"
new="""const medals = Array.isArray(player.achievements) ? player.achievements : [];
      const medalStrip = medals.length ? `<div class="intro-medal-strip">${medals.slice(0, 4).map(m => `<img src="/medals/${encodeURIComponent(m.icon || m.id)}.svg" alt="${escapeHTML(m.title)}" title="${escapeHTML(m.title)}">`).join('')}${medals.length > 4 ? `<span>+${medals.length - 4}</span>` : ''}</div>` : '<div class="intro-no-medals">Медали пока не получены</div>';
      copy.innerHTML = `<div class="intro-profile-copy"><b>${escapeHTML(player.name || 'Игрок')}</b><p>${escapeHTML(player.bio || 'Без описания')}</p>${medalStrip}</div>`;"""
if old not in a: raise Exception('intro copy insertion missing')
a=a.replace(old,new,1)
app.write_text(a)

# HTML shelves and toast
h=h.replace('<div id="quickProfileBio" class="profile-bio"></div></div></div>', '<div id="quickProfileBio" class="profile-bio"></div><div id="quickProfileMedals" class="profile-medal-shelf"></div></div></div>')
h=h.replace('<p id="profileBio" class="profile-bio">Пока ничего не рассказал о себе.</p></div></div>', '<p id="profileBio" class="profile-bio">Пока ничего не рассказал о себе.</p><div id="profileMedals" class="profile-medal-shelf"></div></div></div>')
h=h.replace('<div id="toast" class="toast"></div>', '<div id="toast" class="toast"></div><aside id="achievementToast" class="achievement-toast hidden" role="status" aria-live="polite"><img id="achievementToastIcon" src="" alt="Медаль"><div><span class="achievement-toast-kicker">НОВОЕ ДОСТИЖЕНИЕ</span><b id="achievementToastTitle">Первая корона</b><small id="achievementToastDescription"></small></div><i>✦</i></aside>')
html.write_text(h)

# Premium medal styles
c += r'''

/* v37 — achievement medals and unlock presentation */
.profile-medal-shelf{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px;max-width:560px;align-items:center}
.medal-mini{display:flex;align-items:center;gap:6px;padding:5px 8px 5px 5px;border:1px solid #d5b66b55;border-radius:999px;background:linear-gradient(135deg,#26313bdf,#101821e8);box-shadow:inset 0 1px #fff2,0 5px 16px #0005;max-width:170px}
.medal-mini img{width:32px;height:32px;object-fit:contain;filter:drop-shadow(0 2px 5px #0008)}
.medal-mini span{font-size:9px;font-weight:800;letter-spacing:.2px;color:#f5e5bd;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.medal-empty{font-size:9px;color:#82918d;letter-spacing:.25px}
.intro-medal-strip{display:flex;justify-content:center;align-items:center;gap:8px;margin:12px auto 0;min-height:44px}
.intro-medal-strip img{width:48px;height:48px;object-fit:contain;filter:drop-shadow(0 0 10px color-mix(in srgb,var(--player-color,#d8c17c) 42%,transparent));animation:medalReveal .55s cubic-bezier(.16,1,.3,1) both}
.intro-medal-strip img:nth-child(2){animation-delay:.08s}.intro-medal-strip img:nth-child(3){animation-delay:.16s}.intro-medal-strip img:nth-child(4){animation-delay:.24s}
.intro-medal-strip span{font:800 11px 'DM Mono';color:#f3dfaa}
.intro-no-medals{margin-top:12px;color:#9aa8ad;font:9px 'DM Mono';letter-spacing:1px}
.achievement-toast{position:fixed;z-index:5000;left:50%;top:24px;transform:translate(-50%,-24px) scale(.92);width:min(430px,calc(100vw - 28px));display:flex;align-items:center;gap:14px;padding:12px 16px;border:1px solid #e8c879a8;border-radius:16px;background:linear-gradient(130deg,#172631f5,#252039f5 55%,#33251af5);box-shadow:0 18px 65px #000b,inset 0 1px #fff3,0 0 35px #dcb75a22;backdrop-filter:blur(18px);opacity:0;pointer-events:none}
.achievement-toast.hidden{display:none}.achievement-toast img{width:66px;height:66px;object-fit:contain;filter:drop-shadow(0 0 14px #f4cf77aa)}
.achievement-toast>div{display:flex;flex:1;min-width:0;flex-direction:column;gap:4px;text-align:left}.achievement-toast-kicker{font:800 8px 'DM Mono';letter-spacing:1.8px;color:#e8c879}.achievement-toast b{font:700 19px Georgia;color:#fff0ce}.achievement-toast small{font-size:10px;line-height:1.35;color:#b9c7ce}.achievement-toast>i{font-style:normal;color:#f5d477;font-size:23px;text-shadow:0 0 18px #f5d477}
.achievement-toast.achievement-in{animation:achievementDrop .65s cubic-bezier(.16,1,.3,1) forwards}.achievement-toast.achievement-out{animation:achievementLift .45s ease-in forwards}
@keyframes achievementDrop{0%{opacity:0;transform:translate(-50%,-35px) scale(.88);filter:blur(7px)}65%{opacity:1;transform:translate(-50%,5px) scale(1.025);filter:blur(0)}100%{opacity:1;transform:translate(-50%,0) scale(1)}}
@keyframes achievementLift{to{opacity:0;transform:translate(-50%,-20px) scale(.96);filter:blur(4px)}}
@keyframes medalReveal{from{opacity:0;transform:translateY(12px) scale(.55) rotate(-18deg)}to{opacity:1;transform:translateY(0) scale(1) rotate(0)}}
@media(max-width:600px){.achievement-toast{top:12px;padding:9px 12px}.achievement-toast img{width:54px;height:54px}.achievement-toast b{font-size:16px}.medal-mini img{width:28px;height:28px}}
@media(prefers-reduced-motion:reduce){.achievement-toast.achievement-in,.achievement-toast.achievement-out,.intro-medal-strip img{animation:none!important;opacity:1;transform:translateX(-50%)}}
'''
css.write_text(c)

# Unique detailed SVG medal textures: custom ornate layered relief, filigree, enamel and central insignia.
medals=root/'public'/'medals'; medals.mkdir(exist_ok=True)
items={
'crown':('#f6d477','#8a4c18','♛','FIRST VICTORY'),
'triple':('#e9b9ff','#56318e','Ⅲ','THREE IN A ROW'),
'silver':('#e6f0ff','#526b91','Ⅱ','SECOND PLACE'),
'bronze':('#f2ad78','#783e22','Ⅲ','THIRD PLACE'),
'fourth':('#b8d5c9','#345b54','Ⅳ','FOURTH PLACE'),
'duel100':('#77d8ff','#17527c','100','DUEL RATING'),
'duel300':('#d7a5ff','#572c87','300','DUEL MASTER'),
'ten':('#e8d8a0','#67512b','10','VETERAN'),
'streak':('#ff8c63','#7c241d','×4','STREAK'),
'group':('#9ee7c0','#1b6650','V','GROUP CHAMPION')}
for name,(gold,dark,symbol,caption) in items.items():
    svg=f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160">
<defs>
 <linearGradient id="metal" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#fff8d8"/><stop offset=".18" stop-color="{gold}"/><stop offset=".42" stop-color="{dark}"/><stop offset=".68" stop-color="{gold}"/><stop offset="1" stop-color="#38251b"/></linearGradient>
 <radialGradient id="enamel"><stop stop-color="{gold}" stop-opacity=".36"/><stop offset=".62" stop-color="{dark}"/><stop offset="1" stop-color="#080d16"/></radialGradient>
 <linearGradient id="ribbon" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#fff4c9"/><stop offset=".35" stop-color="{gold}"/><stop offset="1" stop-color="{dark}"/></linearGradient>
 <filter id="shadow" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="3"/></filter>
 <filter id="glow"><feGaussianBlur stdDeviation="2.4" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
</defs>
<ellipse cx="80" cy="145" rx="48" ry="8" fill="#000" opacity=".55" filter="url(#shadow)"/>
<path d="M51 18 L109 18 L122 53 L112 132 L80 150 L48 132 L38 53Z" fill="#080d16" stroke="{dark}" stroke-width="3"/>
<path d="M55 8 L105 8 L116 47 L108 124 L80 142 L52 124 L44 47Z" fill="url(#metal)" stroke="#fff0b7" stroke-opacity=".7" stroke-width="2"/>
<path d="M61 17 L99 17 L108 49 L101 116 L80 131 L59 116 L52 49Z" fill="url(#enamel)" stroke="{dark}" stroke-width="3"/>
<path d="M80 20 L89 36 L107 39 L94 53 L97 72 L80 63 L63 72 L66 53 L53 39 L71 36Z" fill="none" stroke="{gold}" stroke-width="2" opacity=".9"/>
<circle cx="80" cy="79" r="31" fill="none" stroke="url(#ribbon)" stroke-width="5"/>
<circle cx="80" cy="79" r="25" fill="none" stroke="#fff4d0" stroke-opacity=".7" stroke-width="1.3" stroke-dasharray="2 4"/>
<path d="M34 57 L43 64 L38 76 L29 69Z M126 57 L117 64 L122 76 L131 69Z M43 104 L53 105 L54 118 L43 117Z M117 104 L107 105 L106 118 L117 117Z" fill="url(#metal)" stroke="{dark}" stroke-width="2"/>
<text x="80" y="91" text-anchor="middle" font-family="Georgia,serif" font-size="{27 if len(symbol)>2 else 38}" font-weight="bold" fill="#fff4d0" stroke="{dark}" stroke-width="1" paint-order="stroke" filter="url(#glow)">{symbol}</text>
<path d="M62 111 Q80 119 98 111 L94 126 Q80 135 66 126Z" fill="url(#ribbon)" stroke="#fff0c1" stroke-width="1"/>
<path d="M69 118 L91 118" stroke="{dark}" stroke-width="1.5"/>
<g fill="#fff2bd" filter="url(#glow)"><circle cx="42" cy="42" r="2"/><circle cx="118" cy="42" r="2"/><circle cx="38" cy="91" r="1.6"/><circle cx="122" cy="91" r="1.6"/></g>
<path d="M80 3 L84 12 L80 17 L76 12Z" fill="#fff6d4"/><path d="M22 80 L31 76 L36 80 L31 84Z M138 80 L129 76 L124 80 L129 84Z" fill="{gold}"/>
</svg>'''
    (medals/f'{name}.svg').write_text(svg)

# package metadata and changelog
pkg=json.loads((root/'package.json').read_text()); pkg['version']='3.7.0'; pkg['description']='Bridge Icon — achievements, collectible medals and animated unlock notifications'; (root/'package.json').write_text(json.dumps(pkg,ensure_ascii=False,indent=2)+'\n')
with (root/'CHANGELOG-3.0.md').open('a') as f:
    f.write('\n\n## v37 — Achievements & Medals\n- Added 10 persistent achievements with individual ornate SVG medal textures.\n- Achievement unlocks trigger a live animated notification.\n- Earned medals appear under player names in profiles and during match introductions.\n- Criteria include first ranked win, three consecutive wins, placements 2–4, duel rating milestones, 10 matches, x4 streak, and five group wins.\n')

# Syntax checks and archive
for file in [root/'server.js', root/'public/app.js']:
    r=subprocess.run(['node','--check',str(file)],capture_output=True,text=True)
    if r.returncode: raise RuntimeError(f'{file}: {r.stderr}')
out=Path('/mnt/data/Bridge_Icon_v37_achievements.zip')
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED,compresslevel=9) as z:
    for file in root.rglob('*'):
        if file.is_file() and not any(part in {'.git','node_modules'} for part in file.parts):
            z.write(file, file.relative_to(root.parent))
with zipfile.ZipFile(out) as z:
    bad=z.testzip()
    if bad: raise RuntimeError(f'Corrupt member: {bad}')
print('Created',out,'size',out.stat().st_size,'files',len(zipfile.ZipFile(out).namelist()))
print('JS syntax: OK; ZIP integrity: OK')
