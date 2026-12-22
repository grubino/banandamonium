import { createBoardView } from './board-view.js';

async function start() {
  const session = window.BANANDAMONIUM;
  if (!session) {
    throw new Error('missing BANANDAMONIUM bootstrap configuration');
  }
  createBoardView({
    gameId: session.gameId,
    playerId: session.playerId,
    settings: session.settings,
    modelUrls: session.modelUrls
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    start().catch(error => console.error(error));
  });
} else {
  start().catch(error => console.error(error));
}
