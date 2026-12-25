package model

/** One occupied seat in a dashboard game summary. */
case class GamePlayer(seat: Int, name: String, isYou: Boolean, isAgent: Boolean = false)

/**
  * Safe, token-free view of the latest state of a game for the dashboard.
  * `status` is one of `open`, `in_progress` or `finished`.
  */
case class GameSummary(
    gameId: String,
    status: String,
    playerCount: Int,
    joinedPlayers: Int,
    openSeats: Int,
    players: List[GamePlayer],
    yourSeat: Option[Int],
    yourTurn: Boolean,
    currentPlayer: Int,
    currentPlayerName: Option[String],
    winnerId: Option[Int],
    winnerName: Option[String],
    turnIndex: Int,
    createdAt: Option[Long],
    updatedAt: Option[Long])

object GameSummary {
  val Open = "open"
  val InProgress = "in_progress"
  val Finished = "finished"

  def fromBoard(board: Board,
                callerAccounts: Set[String],
                legacyTokenNames: Map[String, String] = Map.empty): GameSummary = {
    val winner = board.winningPlayer
    val finished = winner.isDefined
    val accounts = board.accountIds(legacyTokenNames)
    val joined = accounts.length
    val open = !finished && joined < board.playerCount
    val status =
      if (finished) Finished
      else if (open) Open
      else InProgress
    val players = accounts.zipWithIndex.map { case (account, seat) =>
      GamePlayer(seat, account, callerAccounts.contains(account), board.isAgentSeat(seat))
    }
    val yourSeat = players.find(_.isYou).map(_.seat)
    val currentName = players.find(_.seat == board.currentPlayer).map(_.name)
    val winnerName = winner.flatMap(id => players.find(_.seat == id).map(_.name))
    GameSummary(
      gameId = board.gameId,
      status = status,
      playerCount = board.playerCount,
      joinedPlayers = joined,
      openSeats = math.max(0, board.playerCount - joined),
      players = players,
      yourSeat = yourSeat,
      yourTurn = !finished && !open && yourSeat.contains(board.currentPlayer) &&
        !board.isAgentSeat(board.currentPlayer),
      currentPlayer = board.currentPlayer,
      currentPlayerName = currentName,
      winnerId = winner,
      winnerName = winnerName,
      turnIndex = board.turnIndex,
      createdAt = board.createdAt,
      updatedAt = board.updatedAt)
  }
}
