(() => {
  const $ = id => document.getElementById(id);
  if (!$('tutorialScreen')) return;
  const suits = { clubs:'♣', diamonds:'♦', hearts:'♥', spades:'♠' };
  const labels = { clubs:'трефы', diamonds:'бубны', hearts:'червы', spades:'пики' };
  const cards = {
    tenH:{rank:'10',suit:'hearts'}, tenD:{rank:'10',suit:'diamonds'}, queenC:{rank:'Д',suit:'clubs'}, queenD:{rank:'Д',suit:'diamonds'},
    nineD:{rank:'9',suit:'diamonds'}, nineS:{rank:'9',suit:'spades'}, queenH:{rank:'Д',suit:'hearts'},
    eightH:{rank:'8',suit:'hearts'}, jackD:{rank:'В',suit:'diamonds'}, sixS:{rank:'6',suit:'spades'}, sevenC:{rank:'7',suit:'clubs'}
  };
  const steps = [
    {title:'Твой первый ход начинается здесь',lead:'Не нужно зубрить правила. Сыграй короткую постановочную партию — и всё поймёшь на практике.',kicker:'ПЕРВАЯ ПАРТИЯ',coach:'Добро пожаловать! В настоящей партии первым ходит игрок со старшей бубной. Я уже открыл тренировочный стол, чтобы мы сразу разобрали механику. Нажимай на подсвеченные карты — ошибки здесь не страшны.',hand:[],top:null,kind:'intro'},
    {title:'Совпадение — ключ к ходу',lead:'Посмотри на карту в центре стола. Чтобы походить, совпади по масти или по достоинству.',kicker:'ШАГ 1 · ОСНОВА',coach:'На столе десятка треф. У тебя две десятки другой масти. Выбери обе: одинаковые достоинства можно сбрасывать одной комбинацией.',hand:['tenH','tenD','queenC','sixS','sevenC'],top:{rank:'10',suit:'clubs'},kind:'pair',hint:'Выбери две десятки — это одна комбинация.'},
    {title:'Масть тоже открывает ход',lead:'После комбинации верхней стала десятка бубен. Теперь можно сыграть карту бубновой масти.',kicker:'ШАГ 2 · МАСТЬ',coach:'Совпадать можно не только по достоинству. Дама бубен подходит к десятке бубен, потому что масть одна и та же.',hand:['queenD','queenC','sixS','sevenC'],top:{rank:'10',suit:'diamonds'},kind:'single',target:'queenD',hint:'Выбери даму бубен.'},
    {title:'Две девятки — один длинный провод',lead:'Сейчас будет фирменная механика Bridge Icon. Девятки позволяют провести карту любой масти через цепочку.',kicker:'ШАГ 3 · ПРОВОДНИКИ',coach:'Сначала положи 9♦. Затем добавь 9♠ — пиковая девятка универсальна. После двух проводников выбери даму червей: она пройдёт через всю цепочку.',hand:['nineD','nineS','queenH','sixS'],top:{rank:'Д',suit:'diamonds'},kind:'chain',hint:'Порядок важен: 9♦ → 9♠ → Д♥ → 6♠.'},
    {title:'Нет подходящей карты? Добери',lead:'В настоящей партии иногда нечем ответить. Тогда возьми одну карту из колоды — возможно, она откроет ход.',kicker:'ШАГ 4 · ДОБОР',coach:'Добор — часть тактики. Если подходящей карты нет, нельзя просто пропустить ход: сначала возьми одну карту. После этого можешь сыграть её или пасовать.',hand:['sixS','sevenC'],top:{rank:'Д',suit:'hearts'},kind:'draw',hint:'Нажми «Взять карту».'},
    {title:'Особые карты меняют темп',lead:'Ты добрал восьмёрку червей. Она подходит по масти и заставит соперника взять карту.',kicker:'ШАГ 5 · ЭФФЕКТЫ',coach:'Восьмёрка даёт +1 карту следующему игроку и пропускает его ход. Шестёрка даёт +2 и пропуск. Семёрка — +1. Пиковый король — +5 и пропуск.',hand:['eightH','sixS','sevenC'],top:{rank:'Д',suit:'hearts'},kind:'special',hint:'Сыграй восьмёрку червей.'},
    {title:'Валет — твой выбор масти',lead:'Валет можно положить в любой момент. Но после его появления на столе нужно выбрать масть.',kicker:'ШАГ 6 · ВАЛЕТ',coach:'Сыграй валета, а затем выбери, какой мастью продолжится партия. Сопернику придётся подстраиваться под твой выбор.',hand:['jackD','sixS'],top:{rank:'8',suit:'hearts'},kind:'jack',hint:'Сыграй валета, затем закажи масть.'},
    {title:'Ты готов к настоящей партии',lead:'Остался финальный ход. Ты уже знаешь, как собирать комбинации, проводить карты и управлять темпом игры.',kicker:'ФИНАЛЬНЫЙ ХОД',coach:'Красиво сыграно! Сделай завершающий ход и забери свою первую тренировочную победу.',hand:['sixS','sevenC'],top:{rank:'В',suit:'hearts'},kind:'finish',hint:'Нажми «Завершить партию».'}
  ];
  let step = 0, selected = [], chainCount = 0, drawn = false, suitChosen = false, lastRenderedStep = -1;
  const suitColor = s => ['hearts','diamonds'].includes(s) ? 'red' : '';
  const cardFace = (c, small=false) => `<span>${c.rank}</span><b>${suits[c.suit]}</b>`;
  const cardMarkup = (id) => { const c=cards[id]; return `<button type="button" class="tutorial-card ${suitColor(c.suit)} ${selected.includes(id)?'is-selected':''} ${isTarget(id)?'is-target':''}" data-tutorial-card="${id}" aria-label="${c.rank} ${labels[c.suit]}">${cardFace(c)}</button>`; };
  function isTarget(id) {
    const s=steps[step];
    if (s.kind==='pair') return ['tenH','tenD'].includes(id);
    if (s.kind==='single') return id==='queenD';
    if (s.kind==='chain') return ['nineD','nineS','queenH','sixS'].includes(id);
    if (s.kind==='special') return id==='eightH';
    if (s.kind==='draw' && drawn) return id==='drawn';
    if (s.kind==='jack') return id==='jackD';
    if (s.kind==='finish') return id==='sixChosen';
    return false;
  }
  function render() {
    const s=steps[step];
    $('tutorialTitle').textContent=s.title; $('tutorialLead').textContent=s.lead;
    $('tutorialStepLabel').textContent=s.kicker; $('tutorialProgressText').textContent=`${Math.min(step,7)} / 7`;
    $('tutorialProgressBar').style.width=`${Math.min(step,7)/7*100}%`;
    $('tutorialCoachKicker').textContent='ХРАНИТЕЛЬ ОБЪЯСНЯЕТ'; if(lastRenderedStep!==step){$('tutorialCoachText').textContent=s.coach;lastRenderedStep=step;}
    $('tutorialHandHint').textContent=s.hint||'Смотри на подсветку';
    $('tutorialTopCard').innerHTML=s.top?cardFace(s.top):'<span>♠</span><b>—</b>';
    $('tutorialTopCard').classList.toggle('is-empty',!s.top);
    if(lastRenderedStep===step && !$('tutorialTableEffect').dataset.persistent){$('tutorialTableEffect').textContent=step===0?'ПАРТИЯ НАЧИНАЕТСЯ':step===7?'ПОСЛЕДНИЙ ХОД':'ТВОЙ ХОД';}
    $('tutorialHand').innerHTML=s.hand.map(cardMarkup).join('');
    $('tutorialHandCount').textContent=`${s.hand.length} КАРТ`;
    $('tutorialPlayBtn').classList.toggle('hidden',!(['pair','single','chain','special','jack','finish'].includes(s.kind)||(s.kind==='draw'&&drawn)));
    $('tutorialPlayBtn').disabled=selected.length===0;
    $('tutorialPlayBtn').textContent=s.kind==='chain'?'Провести цепочку →':s.kind==='finish'?'Завершить партию →':'Сыграть выбранные →';
    $('tutorialNextBtn').classList.toggle('hidden',s.kind!=='intro');
    $('tutorialDrawBtn').classList.toggle('hidden',s.kind!=='draw'||drawn);
    $('tutorialSuitPicker').classList.toggle('hidden',s.kind!=='jack'||!selected.includes('jackD'));
    $('tutorialOpponentStatus').textContent=step>=7?'Соперник уступил стол':'Твой соперник · ждёт твоего хода';
    $('tutorialDeckCount').textContent=drawn?'23':'24';
    $('tutorialHand').classList.toggle('tutorial-hand-intro',s.kind==='intro');
    $('tutorialHand').setAttribute('aria-label','Твои карты');
    $('tutorialPlayBtn').dataset.step=String(step);
  }
  function openTutorial(){step=0;selected=[];chainCount=0;drawn=false;suitChosen=false;lastRenderedStep=-1;$('tutorialTableEffect').dataset.persistent='';steps[4].hand=['sixS','sevenC'];delete cards.drawn;delete cards.sixChosen;$('lobbyScreen').classList.add('hidden');$('roomScreen').classList.add('hidden');$('tutorialScreen').classList.remove('hidden');$('tutorialVictory').classList.add('hidden');document.body.classList.remove('in-game');render();}
  function closeTutorial(){ $('tutorialScreen').classList.add('hidden');$('tutorialVictory').classList.add('hidden');$('lobbyScreen').classList.remove('hidden'); }
  function next(){step=Math.min(7,step+1);selected=[];chainCount=0;$('tutorialTableEffect').dataset.persistent='';render();}
  $('openTutorialBtn').addEventListener('click',openTutorial);
  $('tutorialExitBtn').addEventListener('click',closeTutorial);
  $('tutorialSkipBtn').addEventListener('click',()=>{closeTutorial();});
  $('tutorialHand').addEventListener('click',e=>{
    const btn=e.target.closest('[data-tutorial-card]'); if(!btn)return;
    const id=btn.dataset.tutorialCard, kind=steps[step].kind;
    if(!isTarget(id)){ $('tutorialCoachText').textContent='Попробуй подсвеченную карту. В этой тренировке я мягко направляю тебя к правильному ходу.'; return; }
    if(kind==='chain'){
      const expected=['nineD','nineS','queenH','sixS'][chainCount];
      if(id!==expected){$('tutorialCoachText').textContent=chainCount===0?'Начни с 9♦.':chainCount===1?'Теперь универсальная 9♠.':'Заверши провод картой любой масти.';return;}
      selected.push(id);chainCount++;
      if(chainCount===1){$('tutorialCoachText').textContent='Первая девятка открыла провод. Можно продолжить цепочку ещё одной девяткой.';$('tutorialTableEffect').textContent='ПРОВОД ОТКРЫТ';$('tutorialTableEffect').dataset.persistent='1';}
      else if(chainCount===2){$('tutorialCoachText').textContent='Две девятки подряд! Каждая откроет провод для одной карты любой масти.';$('tutorialTableEffect').textContent='ДВА ПРОВОДНИКА';$('tutorialTableEffect').dataset.persistent='1';}
      else if(chainCount===3){$('tutorialCoachText').textContent='Дама прошла через первый проводник. Осталась ещё одна карта — она закроет вторую девятку.';$('tutorialTableEffect').textContent='ЕЩЁ ОДИН ПРОВОД';$('tutorialTableEffect').dataset.persistent='1';}
      else {$('tutorialCoachText').textContent='Идеально! Две карты прошли через две девятки — цепочка закрыта.';$('tutorialPlayBtn').disabled=false;$('tutorialPlayBtn').textContent='Завершить провод →';}
      render(); if(chainCount===4){$('tutorialPlayBtn').disabled=false;$('tutorialPlayBtn').classList.remove('hidden');} return;
    }
    if(kind==='pair') selected=selected.includes(id)?selected.filter(x=>x!==id):[...selected,id];
    else selected=[id];
    render();
  });
  $('tutorialPlayBtn').addEventListener('click',()=>{
    const kind=steps[step].kind;
    if(kind==='pair'&&selected.length!==2){$('tutorialCoachText').textContent='Выбери обе десятки: карты одного достоинства можно выложить вместе.';return;}
    if(kind==='chain'&&chainCount!==4){$('tutorialCoachText').textContent='Цепочка должна быть полной: каждая девятка открывает провод для одной следующей карты.';return;}
    if(kind==='jack'){$('tutorialCoachText').textContent='Валет уже на столе. Теперь выбери масть в появившихся кнопках.';return;}
    if(kind==='finish'){$('tutorialScreen').classList.add('hidden');$('tutorialVictory').classList.remove('hidden');return;}
    if(kind==='draw'&&drawn){$('tutorialCoachText').textContent='Ты сыграл добранную восьмёрку. В настоящей партии она заставит соперника взять одну карту и пропустить ход.';setTimeout(next,650);return;}
    $('tutorialTableEffect').textContent=kind==='chain'?'ЦЕПОЧКА ЗАВЕРШЕНА':kind==='special'?'СОПЕРНИК БЕРЁТ +1':'ХОД ВЫПОЛНЕН';
    if(kind==='special')$('tutorialOpponentMove').classList.remove('hidden');
    if(kind==='chain')$('tutorialTableEffect').textContent='✦ ПРОВОД ×2';
    setTimeout(next,520);
  });
  $('tutorialDrawBtn').addEventListener('click',()=>{drawn=true;cards.drawn={rank:'8',suit:'hearts'};steps[4].hand=['drawn','sixS','sevenC'];render();$('tutorialCoachText').textContent='Ты взял восьмёрку червей. Она совпадает с верхней картой по масти — теперь её можно сыграть.';});
  $('tutorialSuitPicker').addEventListener('click',e=>{const btn=e.target.closest('[data-tutorial-suit]');if(!btn)return;suitChosen=true;const suit=btn.dataset.tutorialSuit;$('tutorialSuitPicker').classList.add('hidden');$('tutorialTopCard').innerHTML=`<span>В</span><b>${suits[suit]}</b>`;$('tutorialTableEffect').textContent=`ЗАКАЗАНЫ ${labels[suit].toUpperCase()}`;$('tutorialTableEffect').dataset.persistent='1';cards.sixChosen={rank:'6',suit};steps[7].hand=['sixChosen'];steps[7].top={rank:'В',suit};$('tutorialCoachText').textContent=`Масть выбрана: ${labels[suit]}. Теперь соперник должен подстраиваться под неё.`;setTimeout(next,900);});
  $('tutorialFinishBtn').addEventListener('click',closeTutorial);
  $('openRulesBtn').addEventListener('click',()=>$('rulesModal').classList.remove('hidden'));
  $('closeRulesBtn').addEventListener('click',()=>$('rulesModal').classList.add('hidden'));
  $('rulesModal').addEventListener('click',e=>{if(e.target===$('rulesModal'))$('rulesModal').classList.add('hidden');});
  $('rulesStartTutorialBtn').addEventListener('click',()=>{$('rulesModal').classList.add('hidden');openTutorial();});
  // Финальный ход завершает только постановочную партию — сервер и рейтинг не затрагиваются.
  $('tutorialNextBtn').addEventListener('click',()=>{if(step===0)next();});
  render();
})();
