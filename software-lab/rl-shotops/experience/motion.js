(() => {
const motion = matchMedia('(min-width: 801px) and (prefers-reduced-motion: no-preference)');
function start() {
 if (!motion.matches || !window.SHOTS?.length) return;
 motion.removeEventListener('change', start);
 document.documentElement.classList.add('motion-ready');
 const $=id=>document.getElementById(id),track=$('experience'),world=$('world'),tiles=$('tiles');const shots=window.SHOTS||[];const esc=x=>String(x).replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[m]);
const cards=shots.map((s,i)=>{const el=document.createElement('div');el.className='tile';el.innerHTML='<img src="'+esc(s.image)+'" alt="Aaram shot '+esc(s.code)+'"><div class="tile-card-text"><span>'+esc(s.code)+'</span><span>'+s.frames+' fr</span></div>';tiles.append(el);return el});const rows=shots.map(s=>{const el=document.createElement('div');el.className='row-text';el.innerHTML='<b>'+esc(s.code)+'<small>'+s.frames+' frames</small></b><span>'+esc(s.time)+'<small>'+s.start+'–'+s.end+'</small></span><span class="scope">'+esc(s.scope)+'<small>'+esc(s.category)+'</small></span><span>Unassigned</span><span class="status">Not Started</span>';tiles.append(el);return el});
const clip=(x,a=0,b=1)=>Math.max(a,Math.min(b,x)),smooth=x=>{x=clip(x);return x*x*(3-2*x)},seg=(p,a,b)=>smooth((p-a)/(b-a)),lerp=(a,b,f)=>a+(b-a)*f,fade=(p,a,b,c,d)=>seg(p,a,b)*(1-seg(p,c,d));
const invoke=(el,x,y,s=1,op=1,r=0)=>{el.style.transform='translate3d('+x+'px,'+y+'px,0) scale('+s+') rotate('+r+'deg)';el.style.opacity=op;el.style.visibility=op<=.001?'hidden':'visible'};
const rect=(el,x,y,w,h,op=1,r=0)=>{invoke(el,x,y,1,op,r);el.style.width=w+'px';el.style.height=h+'px'};
let raf=0,last=-1,actual=0,requested=0,scale=1,chapter=-1;const copy=[
['01 / 06 — PROJECT MANAGER','From edit to delivery.','Start a local Aaram production.'],
['02 / 06 — ADD THE EDITOR’S REEL','Your reel stays on your Mac.','Add a reference movie, notes or an edit list.'],
['03 / 06 — LOCAL ANALYSIS','Every frame becomes evidence.','Real Aaram scan · 24 frames per second.'],
['04 / 06 — BREAKDOWN','Find the work inside the cut.','Actual reference frames separate into editable VFX shot ranges.'],
['05 / 06 — ASSIGN & REVIEW','Every shot. Every decision.','Frame-accurate scope, direct assignments, evidence and reports.'],
['06 / 06 — COMPLETED PRODUCTION','','']
];
function measure(){scale=Math.min(innerWidth/1440,innerHeight/900);world.style.transform='translate(-50%,-50%) scale('+scale+')';scroll()}
function render(p){
 const intro=seg(p,0,.13), importing=fade(p,.10,.17,.25,.33), scan=fade(p,.27,.35,.46,.54), div=seg(p,.42,.59), organize=seg(p,.59,.73), review=fade(p,.76,.84,.88,.95), finish=seg(p,.9,.985);
 const scene=Math.min(5,p<.12?0:p<.28?1:p<.46?2:p<.67?3:p<.91?4:5);
 if(scene!==chapter){chapter=scene;const [e,h,s]=copy[scene];$('eyebrow').textContent=e;$('headline').textContent=h;$('subtitle').textContent=s}
 const breaks=[0,.12,.28,.46,.67,.91,1],scPos=(p-breaks[scene])/(breaks[scene+1]-breaks[scene]);const textAlpha=scene===5?0:clip(Math.min((scPos+.12)*7,(1-scPos+.16)*7));invoke($('chapter'),0,lerp(0,-17,organize),lerp(1,.80,organize),textAlpha*(1-finish)); 
 // Application moves in from a pitched-away project view, expands into the workspace.
 const aX=lerp(252,100,intro),aY=lerp(345,285,intro),aW=lerp(936,1240,intro),aH=lerp(430,470,intro);
 const mainX=lerp(aX,64,organize),mainY=lerp(aY,220,organize),mainW=lerp(aW,1312,organize),mainH=lerp(aH,540,organize);
 const plane=$('app');rect(plane,mainX,mainY,mainW,mainH,(1-.88*scan)*(1-.85*div+ .85*organize)*(1-finish));plane.style.transform='translate3d('+mainX+'px,'+mainY+'px,0) perspective(1300px) rotateX('+lerp(10,0,intro)+'deg) rotateY('+lerp(-8,0,intro)+'deg) scale('+lerp(1,.82,finish)+')';
 $('app-body').style.opacity=(1-seg(p,.24,.32))*(1-organize);$('app-footer').style.opacity=1; $('app-title').style.opacity=1;
 $('scan-ui').style.opacity=scan;$('scanfill').style.transform='scaleX('+clip((p-.28)/.18)+')';$('scanpct').textContent=Math.round(clip((p-.28)/.18)*100)+'%';
 $('review-header').style.opacity=organize;$('table-header').style.opacity=organize;
 // File travels in a shared space into the import sheet, then dissolves into analysis.
 const f=seg(p,.11,.23),fileOp=fade(p,.07,.12,.23,.27);invoke($('reel'),lerp(940,680,f),lerp(260,365,f),lerp(.86,.75,f),fileOp,lerp(-4,0,f));
 invoke($('sheet'),415,lerp(350,278,seg(p,.12,.18)),lerp(.85,1,seg(p,.12,.18)),importing);
 invoke($('readout'),0,lerp(72,0,seg(p,.28,.38)),lerp(.92,1,seg(p,.28,.38)),scan);
 const frame= Math.round(15150*clip((p-.28)/.18));$('frames').textContent=frame.toLocaleString('en-US');invoke($('filmline'),0,0,1,fade(p,.29,.34,.47,.56));
 // Identical real frames move continuously from a filmstrip into separated cards, then into the actual data list.
 const cardRise=seg(p,.29,.38),stripOp=seg(p,.28,.35);
 cards.forEach((el,i)=>{const local=seg(p,.43+i*.004,.58+i*.004),o=seg(p,.59+i*.006,.72+i*.006);const stripX=90+i*126-90*(1-cardRise),stripY=556+20*Math.sin(i*.5)*(1-cardRise);const gridX=108+(i%5)*246,gridY=331+Math.floor(i/5)*148;const rowX=94,rowY=355+i*36;let x=lerp(lerp(stripX,gridX,local),rowX,o),y=lerp(lerp(stripY,gridY,local),rowY,o),w=lerp(lerp(126,224,local),70,o),h=lerp(lerp(75,125,local),31,o);let op=stripOp*(1-finish);if(i>=10)op=0;rect(el,x,y,w,h,op,lerp((i-4.5)*.7,0,local));el.querySelector('.tile-card-text').style.opacity=local*(1-o);el.style.borderRadius=lerp(4,6,local)+'px';
 const row=rows[i];rect(row,176,rowY-3,1170,36,seg(o,.78,1)*(1-finish)*(1-.3*review));});
 invoke($('count'),0,lerp(15,-15,div),1,fade(p,.46,.55,.63,.72)); 
 invoke($('review-panel'),lerp(1390,995,seg(p,.76,.84)),280,lerp(.92,1,review),review);
 invoke($('final'),0,lerp(48,0,finish),lerp(.94,1,finish),finish);
 $('final').inert=finish<.8;$('progress').style.transform='scaleX('+p+')';$('hint').style.opacity=1-finish; $('app').style.pointerEvents='none'; 
}
function scroll(){if(!motion.matches)return;const r=track.getBoundingClientRect();requested=clip(-r.top/(track.offsetHeight-innerHeight));if(!raf)raf=requestAnimationFrame(loop)}
function loop(){raf=0;actual+= (requested-actual)*.18;if(Math.abs(requested-actual)<.0002)actual=requested;if(Math.abs(actual-last)>.00001){render(actual);last=actual}if(actual!==requested)raf=requestAnimationFrame(loop)}
addEventListener('scroll',scroll,{passive:true});addEventListener('resize',measure,{passive:true});
motion.addEventListener('change',measure);
measure();actual=requested;render(actual);
}
motion.addEventListener('change', start);
start();
})();
