// Где открыта игра: через сервер на компьютере или с сайта в интернете (GitHub Pages).
// С сайта игра работает без компьютера: ставится как приложение и помнит файлы для работы без сети.

export const onLocalServer = (async () => {
  try {
    const r = await fetch('/api/info', { cache: 'no-store' });
    if (!r.ok) return false;
    const info = await r.json();
    return Array.isArray(info.urls);
  } catch {
    return false;
  }
})();

onLocalServer.then(local => {
  if (local || !('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('sw.js').catch(e => console.warn('Работа без сети недоступна:', e));
});
