/* Small motion helpers for the table. They only move what the page already shows: nothing here waits for an
   animation before showing server state, and nothing here is ever sent to the server. */
const Motion=(()=>{
 const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
 const finePointer=()=>matchMedia('(hover: hover) and (pointer: fine)').matches;
 const ease='cubic-bezier(.2,.8,.2,1)';
 const rendered=el=>el.getClientRects().length>0;

 /* ---- Pure list rules ---- */
 function moveItem(list,from,to){
  if(from<0||from>=list.length)return [...list];
  const next=[...list],[item]=next.splice(from,1);next.splice(Math.max(0,Math.min(to,next.length)),0,item);return next;
 }
 // Keeps the player's own card order when the server sends a new hand: kept roles stay put, new ones go last.
 function arrangeHand(shown,hand){
  const left=[...hand],kept=[];
  for(const role of shown){const i=left.indexOf(role);if(i>=0){kept.push(role);left.splice(i,1)}}
  return [...kept,...left];
 }
 function sortPlayers(players,mode){
  const list=[...players];
  if(mode==='coins')list.sort((a,b)=>b.coins-a.coins);
  if(mode==='cards')list.sort((a,b)=>b.remaining-a.remaining);
  return list;
 }

 /* ---- Press: keyboard activation looks like the :active pointer state ---- */
 function keyboardPress(){
  let pressed=null;const release=()=>{pressed?.classList.remove('is-pressed');pressed=null};
  document.addEventListener('keydown',ev=>{
   if(ev.repeat||(ev.key!=='Enter'&&ev.key!==' '))return;
   release();pressed=ev.target.closest('button:not(:disabled)');pressed?.classList.add('is-pressed');
  });
  document.addEventListener('keyup',release);document.addEventListener('focusout',release);
 }

 /* ---- Counters: count from the figure on screen to the new one; screen readers only find the final value ---- */
 const counters=new Map();
 function count(key,el,target){
  let c=counters.get(key);if(!c)counters.set(key,c={value:target,target,frame:0});
  const same=c.target===target&&c.el===el;c.el=el;c.target=target;
  if(same&&c.frame)return;
  cancelAnimationFrame(c.frame);c.frame=0;
  if(c.value===target||reduced()||document.hidden||!rendered(el)){c.value=target;el.textContent=target;return}
  const final=document.createElement('span'),visual=document.createElement('span');
  final.className='sr-only';final.textContent=target;visual.setAttribute('aria-hidden','true');visual.textContent=Math.round(c.value);
  el.replaceChildren(final,visual);
  const from=c.value,start=performance.now();
  const step=now=>{
   const p=Math.max(0,Math.min(1,(now-start)/350));c.value=from+(target-from)*(1-(1-p)**3);
   if(p===1){c.value=target;c.frame=0;c.el.textContent=target;return}
   visual.textContent=Math.round(c.value);c.frame=requestAnimationFrame(step);
  };
  c.frame=requestAnimationFrame(step);
 }

 /* ---- FLIP: whatever `mutate` moves glides from its current position; new items fade in ---- */
 const flights=new WeakMap();
 function flip(items,key,mutate){
  if(reduced())return mutate();
  const before=new Map();for(const el of items()){const box=el.getBoundingClientRect();if(box.height)before.set(key(el),box)}
  mutate();
  const after=items();after.forEach(el=>flights.get(el)?.cancel());
  for(const [el,box] of after.map(el=>[el,el.getBoundingClientRect()])){
   const old=before.get(key(el));if(!box.height)continue;
   if(!old&&!before.size)continue;
   const x=old?old.left-box.left:0,y=old?old.top-box.top:0;if(old&&Math.abs(x)<.5&&Math.abs(y)<.5)continue;
   const from=old?{transform:`translate(${x}px,${y}px)`}:{transform:'scale(.94)',opacity:0};
   flights.set(el,el.animate([from,old?{transform:'none'}:{transform:'none',opacity:1}],{duration:300,easing:ease}));
  }
 }

 /* ---- Steps: forwards enters from the right, back from the left; a reversal picks up the matching offset ---- */
 let running=null;
 function slide(el,forward){
  const progress=running?.animation.playState==='running'?running.animation.effect.getComputedTiming().progress??1:1;
  const residual=running?running.from*(1-progress):0;running?.animation.cancel();running=null;
  if(reduced()||!rendered(el))return;
  const from=Math.max(-32,Math.min(32,residual+(forward?32:-32)));
  running={from,animation:el.animate([{transform:`translateX(${from}px)`,opacity:1-Math.abs(from)/32},{transform:'none',opacity:1}],{duration:240,easing:ease})};
 }

 /* ---- One marker that travels between items; CSS transitions retarget it by themselves ---- */
 function marker(mark,target,instant){
  if(!target||!rendered(target)){mark.classList.remove('visible');return}
  const snap=instant||!mark.classList.contains('visible');if(snap)mark.classList.add('instant');
  mark.style.transform=`translate(${target.offsetLeft}px,${target.offsetTop}px)`;mark.style.width=target.offsetWidth+'px';mark.style.height=target.offsetHeight+'px';
  if(snap){mark.getBoundingClientRect();mark.classList.remove('instant')}
  mark.classList.add('visible');
 }

 /* ---- Native <details> cards that grow and shrink ---- */
 const growing=new WeakMap();
 function details(selector){
  document.addEventListener('click',ev=>{
   const card=ev.target.closest('summary')?.parentElement;if(!card?.matches(selector)||reduced())return;
   ev.preventDefault();
   const now=growing.get(card),opening=now?!now.opening:!card.open,start=card.getBoundingClientRect().height;
   now?.animation.cancel();card.open=opening;const end=card.getBoundingClientRect().height;card.open=true;card.classList.add('is-resizing');
   const animation=card.animate([{height:start+'px'},{height:end+'px'}],{duration:260,easing:ease});growing.set(card,{animation,opening});
   animation.onfinish=()=>{card.open=opening;card.classList.remove('is-resizing');growing.delete(card)};
  });
 }

 /* ---- Mouse only: buttons that lean towards the pointer, and a soft light over the table ---- */
 function pointerEffects(){
  let button=null,centre=null,table=null;
  const drop=()=>{if(button)button.style.translate='';button=centre=null};
  const dark=()=>{table?.classList.remove('is-lit');table=null};
  document.addEventListener('pointermove',ev=>{
   if(ev.pointerType!=='mouse'||!finePointer()||reduced())return;
   const over=ev.target.closest('.magnetic:not(:disabled)');if(over!==button)drop();
   if(over){
    if(!centre){
     const box=over.getBoundingClientRect(),[x=0,y=0]=getComputedStyle(over).translate.split(' ').map(v=>parseFloat(v)||0);
     button=over;centre={x:box.left-x+box.width/2,y:box.top-y+box.height/2};
    }
    const pull=(v,half)=>Math.max(-1,Math.min(1,v/half))*6;
    over.style.translate=`${pull(ev.clientX-centre.x,over.offsetWidth/2)}px ${pull(ev.clientY-centre.y,over.offsetHeight/2)}px`;
   }
   const lit=ev.target.closest('.spotlight');if(lit!==table)dark();
   if(lit){
    const box=lit.getBoundingClientRect(),entering=table!==lit;table=lit;if(entering)lit.classList.add('is-placing');
    lit.style.setProperty('--light-x',ev.clientX-box.left-lit.clientLeft+'px');lit.style.setProperty('--light-y',ev.clientY-box.top-lit.clientTop+'px');
    if(entering){lit.getBoundingClientRect();lit.classList.remove('is-placing');lit.classList.add('is-lit')}
   }
  });
  document.documentElement.addEventListener('pointerleave',()=>{drop();dark()});
 }

 /* ---- Drag to reorder: neighbours make room, and the card settles from where it was let go ---- */
 function sortable(list,selector,commit){
  let drag=null;
  const key=el=>el.dataset.key,items=()=>[...list.querySelectorAll(selector)];
  function finish(done){
   if(!drag)return;const {cards,el,from,to,pointer}=drag;drag=null;
   if(list.hasPointerCapture(pointer))list.releasePointerCapture(pointer);
   if(!el.isConnected)return;
   flip(items,key,()=>{for(const card of cards){card.style.translate='';card.classList.remove('is-dragging','is-shifting')}if(done&&to!==from)commit(from,to)});
  }
  list.addEventListener('pointerdown',ev=>{
   const el=ev.target.closest(selector),cards=items();if(!el||drag||ev.button!==0||cards.length<2)return;
   const seen=cards.map(card=>card.getBoundingClientRect());cards.forEach(card=>flights.get(card)?.cancel());
   const slots=cards.map(card=>card.getBoundingClientRect()),from=cards.indexOf(el);
   const shift=cards.map((_,i)=>({x:seen[i].left-slots[i].left,y:seen[i].top-slots[i].top}));
   cards.forEach((card,i)=>{card.style.translate=`${shift[i].x}px ${shift[i].y}px`});el.getBoundingClientRect();el.classList.add('is-dragging');
   cards.forEach((card,i)=>{if(i!==from){card.classList.add('is-shifting');card.style.translate='0px 0px'}});
   drag={pointer:ev.pointerId,cards,el,from,to:from,slots,base:shift[from],x:ev.clientX,y:ev.clientY,scroll:scrollY};list.setPointerCapture(ev.pointerId);
  });
  list.addEventListener('pointermove',ev=>{
   if(!drag||ev.pointerId!==drag.pointer)return;const {cards,el,from,slots,base}=drag;if(!el.isConnected){drag=null;return}
   const x=base.x+ev.clientX-drag.x,y=base.y+ev.clientY-drag.y+scrollY-drag.scroll;el.style.translate=`${x}px ${y}px`;
   const distance=slot=>Math.hypot(slot.left-slots[from].left-x,slot.top-slots[from].top-y);
   drag.to=slots.reduce((best,slot,i)=>distance(slot)<distance(slots[best])?i:best,from);
   moveItem(cards.map((_,i)=>i),from,drag.to).forEach((card,slot)=>{if(card!==from)cards[card].style.translate=`${slots[slot].left-slots[card].left}px ${slots[slot].top-slots[card].top}px`});
  });
  list.addEventListener('pointerup',ev=>{if(ev.pointerId===drag?.pointer)finish(true)});
  list.addEventListener('pointercancel',ev=>{if(ev.pointerId===drag?.pointer)finish(false)});
  document.addEventListener('keydown',ev=>{if(drag&&ev.key==='Escape')finish(false)});
 }
 return {reduced,moveItem,arrangeHand,sortPlayers,keyboardPress,count,flip,slide,marker,details,pointerEffects,sortable};
})();
