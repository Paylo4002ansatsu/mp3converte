(() => {
  'use strict';

  const KEY = 'vmp3_consent_v1';
  const PUBLISHER_ID = document.querySelector('meta[name="adsense-publisher-id"]')?.content.trim() || '';
  const SLOT_ID = document.querySelector('meta[name="adsense-slot-id"]')?.content.trim() || '';
  const VALID_PUBLISHER_ID = /^ca-pub-\d+$/.test(PUBLISHER_ID);
  const VALID_SLOT_ID = /^\d+$/.test(SLOT_ID);
  let popup = null;

  function readConsent() {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  }

  function writeConsent(value) {
    try {
      localStorage.setItem(KEY, value);
    } catch {
      // O site continua funcionando sem persistência.
    }
  }

  function loadAds() {
    if (!VALID_PUBLISHER_ID || !VALID_SLOT_ID) return;
    if (document.querySelector('script[data-adsense-loader]')) return;

    const mount = document.getElementById('adMount');
    if (!mount) return;

    const ad = document.createElement('ins');
    ad.className = 'adsbygoogle';
    ad.style.display = 'block';
    ad.dataset.adClient = PUBLISHER_ID;
    ad.dataset.adSlot = SLOT_ID;
    ad.dataset.adFormat = 'auto';
    ad.dataset.fullWidthResponsive = 'true';
    mount.replaceChildren(ad);

    const script = document.createElement('script');
    script.async = true;
    script.crossOrigin = 'anonymous';
    script.dataset.adsenseLoader = 'true';
    script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(PUBLISHER_ID)}`;
    script.onload = () => {
      try {
        (window.adsbygoogle = window.adsbygoogle || []).push({});
      } catch {
        // O AdSense controla a exibição do anúncio.
      }
    };
    document.head.append(script);
  }

  function hidePopup() {
    if (!popup) return;
    popup.remove();
    popup = null;
  }

  function showPopup() {
    if (popup) {
      popup.querySelector('button')?.focus();
      return;
    }

    popup = document.createElement('section');
    popup.className = 'cookie-box';
    popup.setAttribute('role', 'dialog');
    popup.setAttribute('aria-modal', 'false');
    popup.setAttribute('aria-labelledby', 'cookieTitle');

    const icon = document.createElement('span');
    icon.className = 'cookie-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = '🍪';

    const text = document.createElement('div');
    text.className = 'cookie-text';

    const title = document.createElement('h2');
    title.id = 'cookieTitle';
    title.textContent = 'Anúncios ajudam a manter o site gratuito';

    const message = document.createElement('p');
    message.append('Quer permitir anúncios personalizados do Google? ');
    const learn = document.createElement('a');
    learn.href = 'privacidade.html';
    learn.textContent = 'Saiba mais';
    message.append(learn);

    text.append(title, message);

    const actions = document.createElement('div');
    actions.className = 'cookie-actions';

    const reject = document.createElement('button');
    reject.type = 'button';
    reject.dataset.choice = 'rejected';
    reject.textContent = 'Recusar';

    const accept = document.createElement('button');
    accept.type = 'button';
    accept.dataset.choice = 'accepted';
    accept.textContent = 'Aceitar';

    actions.append(reject, accept);
    popup.append(icon, text, actions);
    document.body.append(popup);

    popup.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-choice]');
      if (!button) return;
      const choice = button.dataset.choice;
      writeConsent(choice);
      hidePopup();
      if (choice === 'accepted') loadAds();
      else if (readConsent() === 'rejected') {
        document.getElementById('adMount')?.replaceChildren();
      }
    });

    popup.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hidePopup();
    });

    reject.focus();
  }

  document.querySelectorAll('[data-cookie-settings]').forEach((button) => {
    button.addEventListener('click', showPopup);
  });

  const saved = readConsent();
  if (!saved) showPopup();
  else if (saved === 'accepted') loadAds();
})();
