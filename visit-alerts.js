// The privacy box on every page, and a private visit alert on the pages that ask for one with data-report.
// visit.js decides whether a visit may be counted. Without it, nothing here reports anything.
(() => {
  const report = document.currentScript.hasAttribute('data-report');
  const visit = window.rlVisit;
  if (!visit) return;
  const endpoint='https://rl-visit-alerts.achuvijayan.workers.dev/visit';
  const tab='rl-visit-alerts-tab-v1';
  function setup() {
    const el=document.createElement('details');
    el.style.cssText='color:var(--text-muted,#adb6b1);font:12px/1.5 system-ui,sans-serif;padding:12px 20px;max-width:60em;margin:auto;';
    el.setAttribute('aria-label','Traffic privacy');
    const summary=document.createElement('summary');
    summary.style.cursor='pointer';
    summary.textContent='Traffic privacy';
    el.append(summary);
    const para=document.createElement('p');
    para.textContent='We use Google Analytics and Vercel to measure page views, site speed and interactions such as demo requests. Traffic reports exclude ticket text, names and email addresses. This tab may remember how you arrived, such as Google or LinkedIn, for up to 30 minutes. We save that word with a film brief or partnership enquiry, and a brief also keeps a campaign category. A link to Achu’s portfolio passes the word on, with how many minutes ago you arrived.' +
      (document.querySelector('img[src*="i.ytimg.com"]') ? ' The film pictures on this page load from YouTube’s image server. YouTube’s player loads only when you press play. The box below does not change that.' :
        document.querySelector('[data-watch],[data-trailer]') ? ' Films on this page play from YouTube. Nothing loads from YouTube until you press play.' : '') +
      (report ? ' For this page, a private Telegram alert may include the time, page, approximate location and device type estimated by Cloudflare.' : '') +
      ' We respect Do Not Track and Global Privacy Control. Turning reporting off works straight away, in every tab you have open here. Turning it back on starts with the next page.';
    el.append(para);
    const label=document.createElement('label'), checkbox=document.createElement('input');
    checkbox.type='checkbox';checkbox.dataset.privacy='';
    label.append(checkbox,' Disable traffic reporting on this browser');
    el.append(label);
    document.body.append(el);
    visit.current(); // Shows the present choice in the box.
  }
  function record() {
    if (!report || !visit.counts() || document.visibilityState!=='visible') return;
    let firstInTab;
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
