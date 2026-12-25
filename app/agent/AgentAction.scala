package agent

import model._

/** One executable decision the agent can make during its turn. */
sealed trait AgentAction {
  def key: String
}

case class AgentPlayCard(cardId: Int, targetMonkeyIds: List[Int]) extends AgentAction {
  override def key: String = s"card:$cardId:${targetMonkeyIds.mkString(",")}"
}

/** `moves == Nil` means Advance All (double ones). */
case class AgentApplyMoves(moves: List[Move]) extends AgentAction {
  override def key: String =
    "move:" + moves.map(m => s"${m.playerId}:${m.layerIndex.getOrElse("-")}:${m.placeIndex.getOrElse("-")}:${m.monkeyCount}:${m.distance.mkString("+")}").mkString("|")
}

case object AgentClaimStuck extends AgentAction {
  override def key: String = "stuck"
}

case object AgentEndTurn extends AgentAction {
  override def key: String = "end"
}

case class AgentPlan(actions: List[AgentAction],
                     projectedScore: Double,
                     expandedNodes: Int,
                     searchComplete: Boolean = true)

object AgentTransitions {
  def applyAction(board: Board,
                  playerId: Int,
                  dice: Option[List[Int]],
                  action: AgentAction): Option[Board] = {
    import scala.util.Try
    action match {
      case AgentPlayCard(cardId, targetIds) =>
        Try {
          val played = board.playBananaCard(playerId, cardId, targetIds)
          if (played.awaitingEndTurn && played.bananaCards.hand(playerId).isEmpty) played.finishTurn()
          else played
        }.toOption
      case AgentApplyMoves(moves) =>
        dice.flatMap { rolls =>
          Try {
            if (moves.isEmpty) board.consumeDiceOrPause(Nil, rolls)
            else board.consumeDiceOrPause(moves, rolls)
          }.toOption
        }
      case AgentClaimStuck =>
        dice.flatMap(rolls => Try(board.claimStuckRoll(rolls)).toOption)
      case AgentEndTurn =>
        if (board.awaitingEndTurn && !board.hasWinner) Some(board.finishTurn()) else None
    }
  }

  def turnFinished(start: Board, next: Board): Boolean =
    next.currentPlayer != start.currentPlayer || next.turnIndex != start.turnIndex

  def isTerminal(start: Board, next: Board): Boolean =
    next.hasWinner || turnFinished(start, next)
}
