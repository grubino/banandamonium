import { createBoardView } from './board-view.js';

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`failed to load image ${url}`));
    image.src = url;
  });
}

async function start() {
  const session = window.BANANDAMONIUM;
  if (!session) {
    throw new Error('missing BANANDAMONIUM bootstrap configuration');
  }
  const spriteSheetImages = await Promise.all(session.spriteSheetUrls.map(loadImage));
  createBoardView({
    gameId: session.gameId,
    playerId: session.playerId,
    settings: session.settings,
    spriteSheetImages
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    start().catch(error => console.error(error));
  });
} else {
  start().catch(error => console.error(error));
}
