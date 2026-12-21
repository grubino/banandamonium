import Backbone from 'backbone';

export function createBoardCollection(gameId) {
  const Board = Backbone.Model.extend({
    url: `/boards/${gameId}`,
    idAttribute: 'turnIndex'
  });
  const Boards = Backbone.Collection.extend({
    url: `/boards/${gameId}`,
    model: Board
  });
  return new Boards();
}
