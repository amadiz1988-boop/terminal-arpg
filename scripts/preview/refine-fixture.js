// Loaded exclusively by the isolated preview server. Never a production adapter.
const session = await fetch('/__fixture/session', {method:'POST'}).then(r=>r.json());
const params = new URLSearchParams(location.search);
const scenario = params.get('result') ?? 'success';
const badge = document.createElement('p');
badge.style.cssText='position:fixed;top:0;right:0;z-index:9999;background:#fff;color:#000;padding:4px';
badge.textContent='隔離精煉 fixture · 尚未送出';
document.body.append(badge);
window.GhostIslandRefineFixture = {
  available: scenario !== 'blocked',
  async read() {
    const value=await fetch('/__fixture/state?session='+session.id).then(r=>r.json());
    badge.textContent=`隔離 fixture · 請求 ${value.requestCount} · Zeny ${value.zeny} · 材料 ${value.materialAmount}`;
    return value;
  },
  async execute(identity) {
    return fetch('/__fixture/execute?session='+session.id, { method:'POST',
      headers:{'content-type':'application/json'},
      body:JSON.stringify({...identity,commandId:crypto.randomUUID(),scenario}) }).then(r=>r.json());
  },
};
await import('/town-service-ui.js?v=refine-authority-v1');
