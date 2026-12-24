(() => {
  const $ = id => document.getElementById(id);
  if (!$('tutorialScreen')) return;
  const SUITS = ['clubs','diamonds','hearts','spades'];
  const SYMBOL = {clubs:'♣',diamonds:'♦',hearts:'♥',spades:'♠'};
  const NAMES = {clubs:'трефы',diamonds:'бубны',hearts:'червы',spades:'пики'};
  const RANKS = ['6','7','8','9','10','J','Q','K','A'];
  const LABEL = {J:'В',Q:'Д',K:'К',A:'Т'};
  const rankText = r => LABEL[r] || r;
  const isRed = s => s === 'hearts' || s === 'diamonds';
  let game, selected = [], busy = false, hintTimer = null;

  function deckCreate(){
    const d=[]; for(const suit of SUITS) for(const rank of RANKS) d.push({id:`${suit}-${rank}`,suit,rank});
    for(let i=d.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[d[i],d[j]]=[d[j],d[i]];} return d;
  }
  function freshGame(){
    const deck=deckCreate(), player=deck.splice(0,5), bot=deck.splice(0,5), top=deck.pop();
    game={deck,player,bot,discard:[top],activeSuit:top.suit,turn:'player',drawn:false,over:false,move:0,botCards:5,notice:'',pendingNines:0};
    selected=[]; $('tutorialVictory').classList.add('hidden'); $('tutorialScreen').classList.remove('hidden');
    $('tutorialTableEffect').textContent='ТВОЙ ХОД'; $('tutorialTableEffect').dataset.persistent='';
    $('tutorialOpponentMove').classList.add('hidden');
    render(); coach('Партия началась! Ты играешь против Хранителя стола. Клади карту той же масти или того же достоинства, что и верхняя карта. Валет и 9♠ — особые исключения.');
  }
  const top=()=>game.discard[game.discard.length-1];
  function canPlay(c, hand=game.player, current=top(), suit=game.activeSuit){
    if(game.pendingNines>0) return true;
    if(c.rank==='J'||(c.rank==='9'&&c.suit==='spades')) return true;
    if(c.rank==='9'&&!hand.some(x=>x.id!==c.id&&x.rank!=='9')) return false;
    return c.suit===suit||c.rank===current.rank;
  }
  function coach(msg,kicker='ПОДСКАЗКА ПО ХОДУ'){$('tutorialCoachKicker').textContent=kicker;$('tutorialCoachText').textContent=msg;}
  function cardFace(c){return `<span>${rankText(c.rank)}</span><b>${SYMBOL[c.suit]}</b><i>${rankText(c.rank)}${SYMBOL[c.suit]}</i>`;}
  function cardHTML(c,chosen=false,playable=false){return `<button type="button" class="tutorial-card ${isRed(c.suit)?'red':''} ${chosen?'is-selected':''} ${playable?'is-target':''}" data-card="${c.id}" aria-label="${rankText(c.rank)} ${NAMES[c.suit]}">${cardFace(c)}</button>`;}
  function render(){
    const c=top(); $('tutorialTopCard').innerHTML=cardFace(c); $('tutorialTopCard').classList.remove('is-empty');
    $('tutorialHand').innerHTML=game.player.map(c=>cardHTML(c,selected.includes(c.id),canPlay(c))).join('');
    $('tutorialHandCount').textContent=`${game.player.length} КАРТ`;
    $('tutorialHandHint').textContent=game.turn==='player'?(game.player.some(c=>canPlay(c))?'Выбери карту для хода':'Подходящих карт нет — возьми из колоды'):'Ход соперника…';
    $('tutorialDeckCount').textContent=game.deck.length;
    $('tutorialOpponentStatus').textContent=game.over?'Партия завершена':game.turn==='bot'?'Соперник думает…':'Ждёт твоего хода';
    const backs=$('tutorialScreen').querySelector('.tutorial-opponent-cards'); backs.innerHTML=Array.from({length:Math.min(10,game.bot.length)},()=>'<i></i>').join('');
    $('tutorialPlayBtn').classList.remove('hidden'); $('tutorialPlayBtn').disabled=!selected.length||game.turn!=='player'||busy;
    $('tutorialPlayBtn').textContent=selected.length>1?'Сыграть комбинацию →':'Сыграть карту →';
    $('tutorialDrawBtn').classList.toggle('hidden',game.turn!=='player'||game.drawn||busy);
    $('tutorialNextBtn').classList.add('hidden'); $('tutorialSuitPicker').classList.toggle('hidden',!game.pendingJack);
    $('tutorialStepLabel').textContent=game.turn==='player'?'ТВОЙ ХОД':'ХОД БОТА';
    $('tutorialProgressText').textContent=`${game.move} ходов`;
    $('tutorialProgressBar').style.width=`${Math.min(100,game.move*7)}%`;
    $('tutorialTableEffect').textContent=game.notice|| (game.turn==='player'?'ТВОЙ ХОД':'БОТ ХОДИТ');
    $('tutorialTitle').textContent=game.over?'Партия завершена':'Тренировочная партия';
    $('tutorialLead').textContent='Играй свободно: бот отвечает на твои ходы, а подсказки объясняют механику прямо за столом.';
  }
  function setTurn(turn){game.turn=turn;game.drawn=false;selected=[];render();if(turn==='bot')setTimeout(botTurn,750);}
  function refill(){if(!game.deck.length&&game.discard.length>1){const keep=game.discard.pop();game.deck=game.discard.splice(0);game.discard=[keep];for(let i=game.deck.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[game.deck[i],game.deck[j]]=[game.deck[j],game.deck[i]];}}}
  function draw(hand,n=1){for(let i=0;i<n;i++){refill();if(game.deck.length)hand.push(game.deck.pop());}}
  function finish(winner){game.over=true;game.turn='done';render();$('tutorialVictory').classList.remove('hidden');const h=$('tutorialVictory').querySelector('h2'),p=$('tutorialVictory').querySelector('p');h.textContent=winner==='player'?'Победа!':'Хранитель выиграл';p.textContent=winner==='player'?'Отлично! Ты сыграл полноценную партию против бота и освоил основные механики Bridge Icon.':'Хорошая тренировка! Теперь ты знаешь, как работает партия. Сыграй ещё раз и попробуй другую тактику.';}
  function applyMove(who,cards,declared){
    const hand=who==='player'?game.player:game.bot;
    for(const c of cards){const i=hand.findIndex(x=>x.id===c.id);if(i>=0)hand.splice(i,1);game.discard.push(c);}
    game.activeSuit=declared||cards[cards.length-1].suit; game.move++;
    const played=cards.map(c=>rankText(c.rank)+SYMBOL[c.suit]).join(' + ');
    $('tutorialOpponentMove').classList.toggle('hidden',who==='player');
    if(who==='bot') $('tutorialOpponentMove').textContent=`БОТ: ${played}`;
    if(!hand.length){finish(who);return true;}
    const ranks=cards.map(c=>c.rank); let penalty=0,skip=false;
    for(const c of cards){if(c.rank==='6'){penalty+=2;skip=true;}else if(c.rank==='7')penalty+=1;else if(c.rank==='8'){penalty++;skip=true;}else if(c.rank==='K'&&c.suit==='spades'){penalty+=5;skip=true;}}
    if(who==='player'){
      if(penalty){draw(game.bot,penalty);coach(`Соперник берёт ${penalty} карт${penalty===1?'у':'ы'}${skip?' и пропускает ход':''}. Особые карты меняют темп партии.`);}
      else if(cards.some(c=>c.rank==='9')) coach('Девятка открывает провод: следующую карту можно провести любой мастью. 9♠ вдобавок можно положить на любую масть.');
      else if(cards.some(c=>c.rank==='J')) coach('Валет позволяет заказать масть. Выбери масть, которой у тебя больше — так будет проще продолжить.');
      else coach(`Хороший ход: ${played}. Совпадение по масти или достоинству — основа игры.`);
    } else {
      if(penalty){draw(game.player,penalty);coach(`Бот сыграл особую карту: ты берёшь ${penalty} карт${penalty===1?'у':'ы'}${skip?' и пропускаешь ход':''}. Запоминай эффекты 6, 7, 8 и K♠.`);}
      else coach(`Хранитель сыграл ${played}. Посмотри на новую верхнюю карту и подбери совпадение.`);
    }
    if(cards.some(c=>c.rank==='J')&&!declared){game.pendingJack=who;render();return true;}
    game.pendingJack=null;
    if(skip){setTurn(who);return true;}
    if(game.pendingNines>0){coach(`Провод ещё открыт (${game.pendingNines}). Сыграй следующую карту, чтобы закрыть его.`);setTurn(who);return true;}
    setTurn(who==='player'?'bot':'player');return true;
  }
  function playSelected(){if(game.turn!=='player'||busy||!selected.length)return;const cards=selected.map(id=>game.player.find(c=>c.id===id)).filter(Boolean);if(!cards.length)return;
    if(cards.length>1&&!cards.every(c=>c.rank===cards[0].rank)){coach('В одной комбинации можно выложить только карты одного достоинства.');return;}
    if(!cards.every(c=>canPlay(c))){coach('Эта карта сейчас не подходит. Нужна та же масть или то же достоинство; валет и 9♠ можно класть свободно.');return;}
    if(game.pendingNines>0){const closing=cards.find(c=>c.rank!=='9');if(!closing){coach('Сейчас нужно закрыть открытый провод картой любого достоинства, кроме девятки.');return;}game.pendingNines=Math.max(0,game.pendingNines-cards.filter(c=>c.rank!=='9').length);applyMove('player',cards,null);return;}
    if(cards.every(c=>c.rank==='9')){for(const c of cards){const i=game.player.findIndex(x=>x.id===c.id);if(i>=0)game.player.splice(i,1);game.discard.push(c);game.pendingNines++;}selected=[];game.move++;render();coach(`Ты открыл${game.pendingNines>1?'а':'а'} ${game.pendingNines} провод${game.pendingNines===1?'':'а'}. Теперь сыграй карту любого достоинства и масти, чтобы закрыть провод${game.pendingNines===1?'':'ы'}.`);return;}
    if(cards.some(c=>c.rank==='J')){game.pendingCards=cards;game.pendingJack='player';selected=[];render();coach('Валет на столе! Теперь выбери масть, которую должен будет продолжить соперник.');return;}
    applyMove('player',cards,null);
  }
  function botTurn(){if(game.over||game.turn!=='bot')return;busy=true;render();let legal=game.bot.filter(c=>canPlay(c,game.bot));if(!legal.length){draw(game.bot);legal=game.bot.filter(c=>canPlay(c,game.bot));}
    if(!legal.length){coach('Бот не нашёл подходящую карту и добрал из колоды. Теперь твой ход.');busy=false;setTurn('player');return;}
    legal.sort((a,b)=>({6:8,7:4,8:6,K:7,J:5,9:3}[b.rank]||0)-({6:8,7:4,8:6,K:7,J:5,9:3}[a.rank]||0));const c=legal[0];let cards=[c];if(c.rank!=='9'&&c.rank!=='J')cards=cards.concat(game.bot.filter(x=>x.id!==c.id&&x.rank===c.rank));
    busy=false;if(c.rank==='J'){game.pendingCards=cards;game.pendingJack='bot';const remaining=game.bot.filter(x=>!cards.some(y=>y.id===x.id));const counts=SUITS.map(s=>({s,n:remaining.filter(x=>x.suit===s).length})).sort((a,b)=>b.n-a.n);applyMove('bot',cards,counts[0]?.s||'hearts');}else applyMove('bot',cards,null);
  }
  $('tutorialHand').addEventListener('click',e=>{const b=e.target.closest('[data-card]');if(!b||game.turn!=='player'||busy)return;const id=b.dataset.card,c=game.player.find(x=>x.id===id);if(!c)return;if(!canPlay(c)){coach('Карта не совпадает с текущей мастью или достоинством. Подсветка показывает доступные ходы.');return;}selected=selected.includes(id)?selected.filter(x=>x!==id):[...selected.filter(x=>game.player.find(y=>y.id===x)?.rank===c.rank),id];if(game.drawn){$('tutorialPlayBtn').classList.remove('hidden');$('tutorialNextBtn').classList.add('hidden');}$('tutorialPlayBtn').disabled=!selected.length;render();});
  $('tutorialPlayBtn').addEventListener('click',playSelected);
  $('tutorialDrawBtn').addEventListener('click',()=>{if(game.turn!=='player'||game.drawn)return;draw(game.player);game.drawn=true;render();const fresh=game.player[game.player.length-1];coach(fresh?`Ты добрал ${rankText(fresh.rank)}${SYMBOL[fresh.suit]}. Если она подходит, можешь сразу сыграть её; иначе передай ход кнопкой «Пропустить».`:'Колода закончилась. Передай ход.');$('tutorialPlayBtn').disabled=true;$('tutorialPlayBtn').classList.add('hidden');$('tutorialNextBtn').classList.remove('hidden');$('tutorialNextBtn').textContent='Пропустить ход →';});
  $('tutorialNextBtn').addEventListener('click',()=>{if(game.drawn&&game.turn==='player'){if(game.player.length&&game.player.some(c=>canPlay(c))){coach('У тебя появилась подходящая карта — сыграй её, пропускать нельзя.');$('tutorialNextBtn').classList.add('hidden');$('tutorialPlayBtn').classList.remove('hidden');$('tutorialPlayBtn').disabled=false;return;}coach('Подходящей карты нет. Ход переходит сопернику.');setTurn('bot');}});
  $('tutorialSuitPicker').addEventListener('click',e=>{const b=e.target.closest('[data-tutorial-suit]');if(!b||!game.pendingJack)return;const suit=b.dataset.tutorialSuit,who=game.pendingJack,cards=game.pendingCards||[];game.pendingCards=null;game.pendingJack=null;if(who==='player'){coach(`Заказаны ${NAMES[suit]}. Теперь ход соперника.`);applyMove('player',cards,suit);}else applyMove('bot',cards,suit);});
  function close(){ $('tutorialScreen').classList.add('hidden');$('tutorialVictory').classList.add('hidden');$('lobbyScreen').classList.remove('hidden');}
  $('openTutorialBtn').addEventListener('click',()=>{$('lobbyScreen').classList.add('hidden');$('roomScreen').classList.add('hidden');$('tutorialScreen').classList.remove('hidden');document.body.classList.remove('in-game');freshGame();});
  $('tutorialExitBtn').addEventListener('click',close);$('tutorialSkipBtn').addEventListener('click',close);$('tutorialFinishBtn').addEventListener('click',close);
  $('openRulesBtn').addEventListener('click',()=>$('rulesModal').classList.remove('hidden'));$('closeRulesBtn').addEventListener('click',()=>$('rulesModal').classList.add('hidden'));$('rulesModal').addEventListener('click',e=>{if(e.target===$('rulesModal'))$('rulesModal').classList.add('hidden');});
  $('rulesStartTutorialBtn').addEventListener('click',()=>{$('rulesModal').classList.add('hidden');$('lobbyScreen').classList.add('hidden');$('roomScreen').classList.add('hidden');$('tutorialScreen').classList.remove('hidden');freshGame();});
  $('tutorialRestartBtn')?.addEventListener('click',freshGame);
  // Initial static render is intentionally deferred until the player opens the academy.
})();
