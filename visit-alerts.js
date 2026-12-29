(() => {
  const report = document.currentScript.hasAttribute('data-report');
  const endpoint='https://rl-visit-alerts.achuvijayan.workers.dev/visit';
  const opt='rl-visit-alerts-opt-out';
  const tab='rl-visit-alerts-tab-v1';
  let firstInTab=false;
  const privateVisit=new URLSearchParams(location.search).getAll('counts').includes('off');
  function disabled() {
    if(privateVisit) return true;
    if(navigator.globalPrivacyControl===true || ['1','yes'].includes(String(navigator.doNotTrack || window.doNotTrack).toLowerCase())) return true;
    try{return localStorage.getItem(opt)==='1';}catch{return true;}
  }
  function setup() {
    const el=document.createElement('details');
    el.style.cssText='color:var(--text-muted,#adb6b1);font:12px/1.5 system-ui,sans-serif;padding:12px 20px;max-width:60em;margin:auto;';
    el.setAttribute('aria-label','Traffic privacy');
    const summary=document.createElement('summary');
    summary.style.cursor='pointer';
    summary.textContent='Traffic privacy';
    el.append(summary);
    const para=document.createElement('p');
    para.textContent='We use Google Analytics and Vercel to measure page views, site speed and interactions such as demo requests. Traffic reports exclude ticket text, names and email addresses. For film and finishing briefs we may keep a referral category in this tab for up to 30 minutes and save it with the brief alongside its campaign category.' +
      (report ? ' For this page, a private Telegram alert may include the time, page, approximate location and device type estimated by Cloudflare.' : '') +
      ' We respect Do Not Track and Global Privacy Control. This setting takes effect on reload.';
    el.append(para);
    const label=document.createElement('label'), checkbox=document.createElement('input');
    checkbox.type='checkbox';checkbox.checked=disabled();
    if(privateVisit || navigator.globalPrivacyControl===true || ['1','yes'].includes(String(navigator.doNotTrack || window.doNotTrack).toLowerCase())) checkbox.disabled=true;
    label.append(checkbox,' Disable traffic reporting on this browser');
    el.append(label);
    checkbox.addEventListener('change',()=>{try{if(checkbox.checked){localStorage.setItem(opt,'1');sessionStorage.removeItem('rl-entry-v1');}else localStorage.removeItem(opt);window['ga-disable-G-XNH281S53R']=checkbox.checked;}catch{}});
    document.body.append(el);
  }
  function record() {
    if (!report || location.hostname !== 'www.renderlogic.in' || disabled() || document.visibilityState!=='visible') return;
    try{
      firstInTab=sessionStorage.getItem(tab)!=='1';
      sessionStorage.setItem(tab,'1');
    }catch{return;}
    fetch(endpoint,{
      method:'POST',credentials:'omit',referrerPolicy:'no-referrer',keepalive:true,
      headers:{'content-type':'text/plain;charset=UTF-8'},
      body:JSON.stringify({path:location.pathname,firstInTab})
    }).catch(()=>{});
  }
  function ready() {
    setup();
    if(document.visibilityState==='visible') return record();
    function visible(){if(document.visibilityState==='visible'){document.removeEventListener('visibilitychange',visible);record();}}
    document.addEventListener('visibilitychange',visible);
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',ready,{once:true});else ready();
})();
