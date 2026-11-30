// Plays one segment of a YouTube video in a modal, closing itself when the segment ends.

let apiReady;
function loadApi() {
  apiReady ??= new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(window.YT);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => {
      apiReady = null;
      reject(new Error('YouTubeen ei saatu yhteyttä'));
    };
    document.head.append(s);
  });
  return apiReady;
}

export function playYouTubeSegment({ id, start = 0, end }, { title = 'Video' } = {}) {
  return new Promise((done) => {
    const modal = document.createElement('div');
    modal.className = 'yt-modal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', title);
    modal.innerHTML = `<div class="yt-frame"><div class="yt-slot"></div></div>
      <button type="button" class="yt-close" aria-label="Sulje video">✕</button>`;
    document.body.append(modal);
    let player;
    let fallback;
    const close = () => {
      clearTimeout(fallback);
      document.removeEventListener('keydown', onKey);
      try {
        player?.destroy();
      } catch {}
      modal.classList.add('closing');
      setTimeout(() => modal.remove(), 400);
      done();
    };
    const onKey = (e) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onKey);
    modal.querySelector('.yt-close').addEventListener('click', close);
    modal.addEventListener('click', (e) => e.target === modal && close());
    modal.querySelector('.yt-close').focus();

    loadApi()
      .then((YT) => {
        player = new YT.Player(modal.querySelector('.yt-slot'), {
          host: 'https://www.youtube-nocookie.com',
          videoId: id,
          playerVars: { start, end, autoplay: 1, rel: 0, playsinline: 1, modestbranding: 1 },
          events: {
            onReady: (e) => e.target.playVideo(),
            onStateChange: (e) => {
              if (e.data === YT.PlayerState.PLAYING && end) {
                // in case the ENDED event never arrives
                clearTimeout(fallback);
                const left = end - e.target.getCurrentTime();
                fallback = setTimeout(close, (left + 1.5) * 1000);
              }
              if (e.data === YT.PlayerState.PAUSED || e.data === YT.PlayerState.BUFFERING) clearTimeout(fallback);
              if (e.data === YT.PlayerState.ENDED) setTimeout(close, 800);
            },
          },
        });
      })
      .catch((err) => {
        modal.querySelector('.yt-slot').textContent = `${err.message}. Sulje ikkuna jatkaaksesi.`;
      });
  });
}
