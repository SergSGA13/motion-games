// QR-код со ссылкой: библиотека грузится только когда он нужен.
let lib = null;

function loadLib() {
  if (!lib) {
    lib = new Promise((ok, fail) => {
      if (window.qrcode) { ok(); return; }
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.js';
      s.onload = ok;
      s.onerror = () => { lib = null; fail(new Error('QR-код не загрузился')); };
      document.head.appendChild(s);
    });
  }
  return lib;
}

export async function qrSvg(text, cell = 5) {
  await loadLib();
  const qr = window.qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag(cell, 0);
}

// Адрес, который нужно открыть на телефоне. На компьютере страница открыта по 127.0.0.1,
// а телефону нужен адрес компьютера в домашней сети: его знает сервер.
export async function phoneBase() {
  if (location.protocol === 'https:' && !['localhost', '127.0.0.1'].includes(location.hostname)) return location.origin;
  try {
    const info = await (await fetch('/api/info')).json();
    if (info.urls && info.urls[0]) return info.urls[0];
  } catch { /* сервер старый или недоступен */ }
  return location.origin;
}
