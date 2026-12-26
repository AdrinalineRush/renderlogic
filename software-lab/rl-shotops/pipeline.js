(()=> {
  const root=document.getElementById('pipeline'); if(!root)return;
  const track=root.querySelector('.sp-track'), sticky=root.querySelector('.sp-sticky'), copy=root.querySelector('.sp-copy'),stage=root.querySelector('.sp-stage'),monitor=root.querySelector('.sp-monitor');
  const chapters=[...root.querySelectorAll('[data-step]')], screens=[...root.querySelectorAll('[data-screen]')],buttons=[...root.querySelectorAll('[data-jump]')];
  const progress=root.querySelector('.sp-progress span'), caption=root.querySelector('[data-caption]');
  const media=matchMedia('(min-width: 901px) and (prefers-reduced-motion: no-preference)');
  let active=-1,queued=false,enabled=false;
  const cue=document.createElement('span');cue.className='sp-action-cue';cue.setAttribute('aria-hidden','true');monitor.append(cue);
  const points={0:[93.4,11.2],1:[50,65.7],2:[64,70.5]};
  const n=chapters.length, clamp=(x,a=0,b=1)=>Math.max(a,Math.min(b,x));
  function update(){
    queued=false;if(!enabled)return;
    const r=track.getBoundingClientRect(), top=parseFloat(getComputedStyle(sticky).top)||0, range=Math.max(1,track.offsetHeight-sticky.offsetHeight);
    const p=clamp((top-r.top)/range), value=p*(n-1), i=Math.floor(value), f=value-i;
    const blend=clamp((f-.62)/.38), ease=blend*blend*(3-2*blend), next=Math.min(n-1,i+1), current=blend>.5?next:i;
    screens.forEach((el,k)=>{const a=k===i?1-ease:(k===next?ease:0);el.classList.toggle('is-visible',a>.001);el.style.opacity=a;el.style.zIndex=k===next?2:1});
    if(i===next){screens[i].classList.add('is-visible');screens[i].style.opacity=1}
    // Real native processing states, not a simulated progress bar.
    const scan=clamp((value-3)/.62), frames=[...screens[3].querySelectorAll('[data-frame]')];
    frames.forEach((el,j)=>el.style.opacity=scan>=(j+1)*.2?1:0);
    const wave=Math.sin(blend*Math.PI);
    const point=points[i], strength=point?clamp((f-.12)/.25)*(1-clamp((f-.65)/.26)):0;
    cue.style.opacity=strength; if(point){cue.style.left=point[0]+'%';cue.style.top=point[1]+'%';cue.style.transform='translate(-50%,-50%) scale('+ (1+Math.sin(f*Math.PI)*.3)+')'}
    monitor.style.setProperty('--sp-x',(`-${wave*1.6}deg`));monitor.style.setProperty('--sp-y',(`${wave*2.2}deg`));monitor.style.setProperty('--sp-ty',(`${wave*3}px`));monitor.style.setProperty('--sp-scale',1-wave*.022);
    progress.style.transform=`scaleX(${p})`;
    if(active!==current){active=current;chapters.forEach((el,k)=>{el.classList.toggle('is-active',k===current);el.inert=k!==current});buttons.forEach((el,k)=>k===current?el.setAttribute('aria-current','step'):el.removeAttribute('aria-current'));caption.textContent=screens[current].querySelector('img').alt}
  }
  function tick(){if(!queued){queued=true;requestAnimationFrame(update)}}
  function setup(){
    enabled=media.matches;
    root.classList.toggle('sp-motion',enabled);root.classList.add('sp-ready');
    if(enabled){
      chapters.forEach(el=>copy.append(el));screens.forEach(el=>monitor.append(el));
      screens.forEach(el=>el.querySelectorAll('img').forEach(img=>img.loading='eager'));
      active=-1;tick();
    } else {
      // Interleave the real chapter with its corresponding screenshot on mobile/reduced motion.
      chapters.forEach((el,k)=>{el.inert=false;el.classList.remove('is-active');copy.append(el,screens[k]);screens[k].style.cssText='';screens[k].classList.remove('is-visible')});
      screens[3].querySelectorAll('[data-frame]').forEach(el=>el.style.opacity='0');
      const last=screens[3].querySelector('[data-frame="3"]');if(last)last.style.opacity='1';
    }
  }
  buttons.forEach((el,k)=>el.addEventListener('click',()=>{if(!enabled)return;const top=parseFloat(getComputedStyle(sticky).top)||0;const range=track.offsetHeight-sticky.offsetHeight;const y=window.scrollY+track.getBoundingClientRect().top-top+range*k/(n-1);window.scrollTo({top:y,behavior:'smooth'})}));
  addEventListener('scroll',tick,{passive:true});addEventListener('resize',tick,{passive:true});media.addEventListener('change',setup);setup();
})();
