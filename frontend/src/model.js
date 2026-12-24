import Backbone from 'backbone';

export function createBoardCollection(gameId) {
  const Board = Backbone.Model.extend({
    url: `/boards/${gameId}`,
    // Every persisted board state gets a monotonically increasing stateIndex
    // (card plays and the post-move card window keep the same turnIndex), so
    // Backbone treats each new state as a fresh model and fires `add`.
    idAttribute: 'stateIndex'
  });
  const Boards = Backbone.Collection.extend({
    url: `/boards/${gameId}`,
    model: Board
  });
  return new Boards();
}
