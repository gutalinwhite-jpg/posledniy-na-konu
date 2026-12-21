
(() => {
const factions=[
 ['earth','Земля','ᛟ','#a8c46a','Каменные твердыни'],
 ['water','Вода','ᛚ','#55baff','Текучие глубины'],
 ['air','Воздух','ᚨ','#d8eaff','Небесные потоки'],
 ['fire','Огонь','ᚲ','#ff7138','Пылающая воля']
];
let idx=0, stats=[], profile=null, pending=false;
const overlay=document.createElement('div'); overlay.className='faction-overlay hidden';
overlay.setAttribute('role','dialog'); overlay.setAttribute('aria-modal','true');
document.body.appendChild(overlay);
function draw(){
 const [id,name,rune,color,desc]=factions[idx];
 const st=stats.find(x=>x.id===id)||{};
 const rank=stats.findIndex(x=>x.id===id);
 overlay.dataset.faction=id; overlay.style.setProperty('--faction',color);
 overlay.innerHTML=`<div class="faction-particles" aria-hidden="true">${Array.from({length:18},(_,i)=>`<i style="--i:${i}"></i>`).join('')}</div>
 <section class="faction-panel"><small>ВЫБОР СТИХИИ</small><h2>${name}</h2><p>${desc}</p>
 <div class="faction-emblem" aria-hidden="true"><span>${rune}</span></div>
 <div class="faction-stats"><div>Население<strong>${Number(st.population||0)}</strong></div><div>Рейтинг стихии<strong>${Number(st.rating||0)}</strong></div><div>Место<strong>${rank<0?'—':rank+1}</strong></div></div>
 <div class="faction-nav"><button data-prev aria-label="Предыдущая стихия">‹</button><span>${idx+1} / 4</span><button data-next aria-label="Следующая стихия">›</button></div>
 <button class="faction-confirm" data-choose ${pending?'disabled':''}>Выбрать стихию</button><p class="faction-note">Выбор навсегда. Сменить стихию нельзя.</p></section>`;
 overlay.querySelector('[data-prev]').onclick=()=>{idx=(idx+3)%4;draw()};
 overlay.querySelector('[data-next]').onclick=()=>{idx=(idx+1)%4;draw()};
 overlay.querySelector('[data-choose]').onclick=()=>{if(pending)return; pending=true; draw(); socket.emit('chooseFaction',id);};
}
socket.on('identity',data=>{profile=data.profile; pending=false;if(profile&&!profile.factionChosen){overlay.classList.remove('hidden');draw();socket.emit('requestFactionStats');}else overlay.classList.add('hidden');});
socket.on('factionStats',data=>{stats=Array.isArray(data)?data:[];if(!overlay.classList.contains('hidden'))draw();});
socket.on('profileUpdated',p=>{profile=p;if(p.factionChosen){pending=false;overlay.classList.add('hidden');}});
document.addEventListener('keydown',e=>{if(overlay.classList.contains('hidden')||pending)return;if(e.key==='ArrowLeft'||e.key==='ArrowRight'){idx=(idx+(e.key==='ArrowLeft'?3:1))%4;draw();}});
})();

document.addEventListener('click',e=>{
 const img=e.target.closest('.intro-medal-strip img'); if(!img)return;
 const d=document.createElement('dialog'); d.className='medal-detail';
 const m=(typeof state!=='undefined'&&state?.players||[]).flatMap(p=>p.achievements||[]).find(m=>m.title===img.alt);
 const pic=document.createElement('img');pic.src=img.src;d.appendChild(pic);
 const title=document.createElement('h3');title.textContent=img.alt;d.appendChild(title);
 const desc=document.createElement('p');desc.textContent=m?.description||img.title||'';d.appendChild(desc);
 const close=document.createElement('button');close.textContent='Закрыть';close.onclick=()=>d.close();d.appendChild(close);d.onclose=()=>d.remove();document.body.appendChild(d);d.showModal();
});
