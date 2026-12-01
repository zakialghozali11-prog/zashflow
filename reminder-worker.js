/* ZashFlow Background Reminder Worker — keeps cross-tab reminder timing unthrottled */
let wakeTimer = 0;

setInterval(() => {
  postMessage({ type: 'HEARTBEAT' });
}, 12000);

self.addEventListener('message', (e) => {
  const d = e.data;
  if (!d || typeof d !== 'object') return;
  if (d.type === 'STOP') {
    clearTimeout(wakeTimer);
    wakeTimer = 0;
  } else if (d.type === 'ARM') {
    clearTimeout(wakeTimer);
    const ms = Math.max(10, Math.min(Number(d.delayMs) || 15000, 30 * 60 * 1000));
    wakeTimer = setTimeout(() => {
      wakeTimer = 0;
      postMessage({ type: 'WAKE' });
    }, ms);
  }
});
