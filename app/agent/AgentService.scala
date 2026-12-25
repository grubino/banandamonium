package agent

import model._
import play.api.Logging
import repositories.BoardRepository

import java.util.concurrent.ConcurrentHashMap
import javax.inject.{Inject, Singleton}
import scala.collection.mutable
import scala.concurrent.{ExecutionContext, Future, Promise}
import scala.util.{Random, Try}

case class AgentRun(gameId: String,
                    played: Boolean,
                    turns: Int,
                    board: Option[Board],
                    message: String = "")

/**
  * Executes A* agent turns against the stored board. Work for a game is
  * serialized; every action is validated against the latest board and the
  * agent flag is re-checked before each turn.
  */
@Singleton
class AgentService @Inject() (boards: BoardRepository)(implicit ec: ExecutionContext) extends Logging {

  private val tails = mutable.HashMap.empty[String, Future[Unit]]
  private val maxAgentTurnsPerRun = 12

  /** Serialize runs for one game while allowing different games to proceed independently. */
  def runDue(gameId: String,
             forcedDice: Option[List[Int]] = None,
             config: AgentConfig = AgentConfig.default): Future[AgentRun] = {
    val promise = Promise[AgentRun]()
    val started: Future[AgentRun] = tails.synchronized {
      val previous = tails.getOrElse(gameId, Future.successful(()))
      val run = previous.recover { case _ => () }.flatMap { _ =>
        runDueSerialized(gameId, forcedDice, config)
      }
      tails(gameId) = run.map(_ => ()).recover { case _ => () }
      run
    }
    started.onComplete(promise.tryComplete)
    promise.future
  }

  /** Execute exactly one turn for an explicitly assisted human seat. */
  def runTurnForSeat(gameId: String,
                     seat: Int,
                     forcedDice: Option[List[Int]] = None,
                     config: AgentConfig = AgentConfig.default): Future[AgentRun] = {
    val promise = Promise[AgentRun]()
    val started: Future[AgentRun] = tails.synchronized {
      val previous = tails.getOrElse(gameId, Future.successful(()))
      val run = previous.recover { case _ => () }.flatMap { _ =>
        boards.currentBoard(gameId).flatMap {
          case Some(board) if !board.hasWinner &&
            board.currentPlayer == seat &&
            !board.isAgentSeat(seat) =>
            executeAgentTurn(board, forcedDice, config, requireAgentFlag = false).map { outcome =>
              AgentRun(gameId, played = true, turns = 1,
                outcome.board.orElse(Some(board)))
            }
          case Some(board) =>
            Future.successful(AgentRun(gameId, played = false, turns = 0, Some(board),
              "not an available human turn"))
          case None =>
            Future.successful(AgentRun(gameId, played = false, turns = 0, None, "board not found"))
        }.recover {
          case error =>
            logger.warn(s"agent assist failed for $gameId: ${error.getMessage}")
            AgentRun(gameId, played = false, turns = 0, None, error.getMessage)
        }
      }
      tails(gameId) = run.map(_ => ()).recover { case _ => () }
      run
    }
    started.onComplete(promise.tryComplete)
    promise.future
  }

  /** Fire-and-forget trigger used after actions and polling reads. */
  def kick(gameId: String): Unit = {
    runDue(gameId).failed.foreach { error =>
      logger.warn(s"agent kick failed for $gameId: ${error.getMessage}")
    }
  }

  private def runDueSerialized(gameId: String,
                               forcedDice: Option[List[Int]],
                               config: AgentConfig): Future[AgentRun] = {
    def loop(remaining: Int, turns: Int): Future[AgentRun] = {
      boards.currentBoard(gameId).flatMap {
        case Some(board) if !board.hasWinner &&
          board.isAgentSeat(board.currentPlayer) &&
          remaining > 0 =>
          executeAgentTurn(board, forcedDice, config, requireAgentFlag = true).flatMap { run =>
            val after = run.board.getOrElse(board)
            if (after.stateIndex == board.stateIndex &&
              after.turnIndex == board.turnIndex &&
              after.currentPlayer == board.currentPlayer) {
              Future.successful(AgentRun(gameId, turns > 0, turns, Some(after),
                "agent could not make progress"))
            } else {
              loop(remaining - 1, turns + 1)
            }
          }.recover {
            case error =>
              logger.warn(s"agent turn failed for $gameId: ${error.getMessage}")
              AgentRun(gameId, turns > 0, turns, Some(board), error.getMessage)
          }
        case Some(board) =>
          Future.successful(AgentRun(gameId, turns > 0, turns, Some(board)))
        case None =>
          Future.successful(AgentRun(gameId, turns > 0, turns, None, "board not found"))
      }
    }
    loop(maxAgentTurnsPerRun, 0)
  }

  private def newRoll(diceCount: Int): List[Int] =
    List.fill(diceCount)(Random.nextInt(6) + 1)

  private def diceForTurn(board: Board,
                          forcedDice: Option[List[Int]]): Future[List[Int]] = {
    if (board.awaitingEndTurn) Future.successful(Nil)
    else boards.currentRolls(board.gameId).flatMap {
      case Some(existing) if existing.turnIndex == board.turnIndex =>
        Future.successful(existing.diceRolls)
      case _ =>
        val dice = forcedDice.getOrElse(newRoll(board.diceCount))
        boards.insertRolls(DiceRolls(board.gameId, board.turnIndex, dice)).map(_ => dice)
    }
  }

  private def persistAction(gameId: String,
                            seat: Int,
                            before: Board,
                            action: AgentAction,
                            next: Board): Future[Board] = {
    val stored = next.withNextState
    action match {
      case AgentApplyMoves(moves) =>
        val storedTurn = Turn(gameId, seat, moves.map(_.copy(playerId = seat)), Nil,
          Some(before.turnIndex))
        boards.insertBoard(stored).zip(boards.insertTurn(storedTurn)).map(_ => stored)
      case _ =>
        boards.insertBoard(stored).map(_ => stored)
    }
  }

  /**
    * Re-read the latest board immediately before an action. If another request
    * advanced the game or took the agent flag away, return None so the run
    * aborts instead of overwriting newer state.
    */
  private def currentForAction(gameId: String,
                               seat: Int,
                               expected: Board,
                               requireAgentFlag: Boolean): Future[Option[Board]] =
    boards.currentBoard(gameId).map {
      case Some(latest) if latest.stateIndex == expected.stateIndex &&
        latest.turnIndex == expected.turnIndex &&
        latest.currentPlayer == expected.currentPlayer &&
        (!requireAgentFlag || latest.isAgentSeat(seat)) =>
        Some(expected.copy(
          agentSeats = latest.agentSeats,
          playerAccounts = latest.playerAccounts))
      case _ => None
    }

  private def executeActions(gameId: String,
                             seat: Int,
                             turnStart: Board,
                             dice: List[Int],
                             current: Board,
                             actions: List[AgentAction],
                             requireAgentFlag: Boolean): Future[Board] = {
    actions match {
      case Nil => Future.successful(current)
      case action :: rest =>
        currentForAction(gameId, seat, current, requireAgentFlag).flatMap {
          case None =>
            logger.info(s"agent run for $gameId seat $seat stopped: board changed or AI disabled")
            boards.currentBoard(gameId).map(_.getOrElse(current))
          case Some(base) =>
            AgentTransitions.applyAction(base, seat, Some(dice), action) match {
              case None =>
                logger.warn(s"agent action ${action.key} failed for $gameId seat $seat")
                Future.successful(base)
              case Some(next) =>
                persistAction(gameId, seat, base, action, next).flatMap { saved =>
                  if (saved.hasWinner || AgentTransitions.isTerminal(turnStart, saved)) {
                    Future.successful(saved)
                  } else {
                    executeActions(gameId, seat, turnStart, dice, saved, rest, requireAgentFlag)
                  }
                }
            }
        }
    }
  }

  private def ensureTurnResolved(gameId: String,
                                 seat: Int,
                                 turnStart: Board,
                                 dice: List[Int],
                                 afterPlan: Board,
                                 config: AgentConfig,
                                 requireAgentFlag: Boolean): Future[Board] = {
    currentForAction(gameId, seat, afterPlan, requireAgentFlag).flatMap {
      case None =>
        boards.currentBoard(gameId).map(_.getOrElse(afterPlan))
      case Some(base) if base.hasWinner || AgentTransitions.isTerminal(turnStart, base) =>
        Future.successful(base)
      case Some(base) =>
        val fallback = PlayerAgent.fallbackPlan(
          base, seat,
          if (base.awaitingEndTurn) None else Some(dice),
          turnStart, config)
        val afterFallback =
          if (fallback.actions.isEmpty) Future.successful(base)
          else executeActions(gameId, seat, turnStart, dice, base, fallback.actions, requireAgentFlag)
        afterFallback.flatMap { state =>
          if (state.awaitingEndTurn && !state.hasWinner) {
            currentForAction(gameId, seat, state, requireAgentFlag).flatMap {
              case Some(currentBase) =>
                AgentTransitions.applyAction(currentBase, seat, Some(dice), AgentEndTurn) match {
                  case Some(next) =>
                    persistAction(gameId, seat, currentBase, AgentEndTurn, next)
                  case None => Future.successful(currentBase)
                }
              case None =>
                boards.currentBoard(gameId).map(_.getOrElse(state))
            }
          } else {
            Future.successful(state)
          }
        }
    }
  }

  private def executeAgentTurn(board: Board,
                               forcedDice: Option[List[Int]],
                               config: AgentConfig,
                               requireAgentFlag: Boolean): Future[AgentRun] = {
    val seat = board.currentPlayer
    val turnStart = board
    diceForTurn(board, forcedDice).flatMap { dice =>
      val plan = Try(PlayerAgent.planTurn(board, seat, dice, config)).getOrElse {
        logger.warn(s"agent planner failed for ${board.gameId}; using fallback")
        PlayerAgent.fallbackPlan(board, seat,
          if (board.awaitingEndTurn) None else Some(dice), turnStart, config)
      }
      executeActions(board.gameId, seat, turnStart, dice, board, plan.actions, requireAgentFlag)
        .flatMap(afterPlan => ensureTurnResolved(
          board.gameId, seat, turnStart, dice, afterPlan, config, requireAgentFlag))
        .flatMap { finished =>
          boards.currentBoard(board.gameId).map { latest =>
            AgentRun(board.gameId, played = true, turns = 1, latest.orElse(Some(finished)))
          }
        }
    }
  }
}

