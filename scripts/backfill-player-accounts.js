// Idempotently backfills `playerAccounts` on legacy board states from the
// seat-ordered `playerTokens` list. Account ID = unique player name.
//
// Usage:
//   docker exec -i banandamonium-mongo-1 mongosh --quiet banandamonium \
//     < scripts/backfill-player-accounts.js
const tokenToName = {};
db.players.find({}, { name: 1, tokens: 1 }).forEach(player => {
  (player.tokens || []).forEach(token => {
    tokenToName[token] = player.name;
  });
});

let updated = 0;
let unresolved = 0;
db.boards.find({}).forEach(board => {
  const hasAccounts = Array.isArray(board.playerAccounts) && board.playerAccounts.length > 0;
  const tokens = Array.isArray(board.playerTokens) ? board.playerTokens : [];
  if (!hasAccounts && tokens.length > 0) {
    const accounts = tokens.map(token => tokenToName[token] || '');
    if (accounts.some(name => !name)) unresolved += 1;
    db.boards.updateOne({ _id: board._id }, { $set: { playerAccounts: accounts } });
    updated += 1;
  }
});

printjson({ updatedBoardStates: updated, statesWithUnresolvedSeats: unresolved });
