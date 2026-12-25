package agent

import model._

import java.util.{Comparator, PriorityQueue}
import scala.collection.mutable
import scala.util.Try

object PlayerAgent {

  private sealed trait Phase {
    def key: String
  }
  private case object NeedsMove extends Phase { val key = "move" }
  private case object CardWindow extends Phase { val key = "cards" }
  private case object Finished extends Phase { val key = "done" }

  private case class Node(board: Board,
                          phase: Phase,
                          reversedActions: List[AgentAction],
                          depth: Int,
                          score: Double,
                          f: Double,
                          order: Long)

  private case class SearchKey(board: Board, phase: String)

  private def normalized(board: Board): Board =
    board.copy(
      gameId = "",
      playerTokens = Nil,
      playerAccounts = Nil,
      stateIndex = 0,
      pieceMotions = Nil,
      createdAt = None,
      updatedAt = None)

  private def keyFor(board: Board, phase: Phase): SearchKey =
    SearchKey(normalized(board), phase.key)

  private def onBoardMonkeys(board: Board): List[(Monkey, Int, Int)] =
    (for {
      (layer, layerIndex) <- board.layers.zipWithIndex
      (place, placeIndex) <- layer.zipWithIndex
      monkey <- place.monkeys
    } yield (monkey, layerIndex, placeIndex)).toList

  private def candidateMonkeys(board: Board, playerId: Int, card: BananaCard): List[(Monkey, Int, Int)] = {
    val onBoard = onBoardMonkeys(board)
    card.targetFilter match {
      case BananaCardTargetFilter.Own | BananaCardTargetFilter.TwoOwn =>
        onBoard.filter(_._1.playerId == playerId)
      case BananaCardTargetFilter.Any | BananaCardTargetFilter.TwoAny =>
        onBoard
      case _ => Nil
    }
  }

  private def quickTargetRank(board: Board,
                              cands: List[(Monkey, Int, Int)]): Double = {
    val summit = BoardEvaluator.summitIndex(board)
    val progressById = cands.map { case (monkey, layer, place) =>
      val remaining = summit - LayerGenerator.pathIndex(layer, place, board.layers)
      val start = BoardEvaluator.startRemaining(board, monkey.playerId).toDouble
      monkey.monkeyId -> ((start - remaining) / start)
    }.toMap
    val owners = cands.map { case (monkey, _, _) => monkey.playerId }.distinct
    1.0 + owners.size * 0.25 + cands.map(c => progressById(c._1.monkeyId)).sum * 0.5
  }

  /** Enumerate legal target combinations, applying the UI's same-place rule. */
  private def targetCombinations(board: Board,
                                 playerId: Int,
                                 card: BananaCard,
                                 maxTargets: Int): List[List[Int]] = {
    val candidates = candidateMonkeys(board, playerId, card)
    val raw: List[List[Int]] = card.targets match {
      case 0 => List(Nil)
      case 1 => candidates.map { case (monkey, _, _) => List(monkey.monkeyId) }
      case 2 =>
        val pairs = for {
          i <- candidates.indices
          j <- (i + 1) until candidates.length
          (first, firstLayer, firstPlace) = candidates(i)
          (second, secondLayer, secondPlace) = candidates(j)
          if card.allowSamePlaceTargets ||
            firstLayer != secondLayer || firstPlace != secondPlace
        } yield List(first.monkeyId, second.monkeyId)
        pairs.toList
      case _ => Nil
    }
    if (raw.length <= maxTargets) raw
    else {
      raw.sortBy { ids =>
        val chosen = candidates.filter(c => ids.contains(c._1.monkeyId))
        (-quickTargetRank(board, chosen), ids.mkString(","))
      }.take(maxTargets)
    }
  }

  private def cardSuccessors(board: Board,
                             playerId: Int,
                             turnStart: Board,
                             phase: Phase,
                             config: AgentConfig): List[(AgentAction, Board, Phase, Double)] = {
    board.bananaCards.hand(playerId).flatMap { card =>
      targetCombinations(board, playerId, card, config.maxCardTargetsPerCard).flatMap { targets =>
        val action = AgentPlayCard(card.id, targets)
        AgentTransitions.applyAction(board, playerId, None, action).map { next =>
          val nextPhase =
            if (AgentTransitions.isTerminal(turnStart, next)) Finished
            else if (next.awaitingEndTurn) CardWindow
            else phase
          (action, next, nextPhase,
            BoardEvaluator.evaluate(next, playerId, turnStart, config.weights).total)
        }
      }
    }
  }

  private def moveSuccessors(board: Board,
                             playerId: Int,
                             turnStart: Board,
                             dice: Option[List[Int]],
                             config: AgentConfig): List[(AgentAction, Board, Phase, Double)] = {
    dice match {
      case None => Nil
      case Some(rolls) =>
        val options = board.possibleTurnOptions(playerId, rolls)
        val actions: List[AgentAction] =
          options.options.map(option => AgentApplyMoves(option.moves)) ++
            (if (options.advanceAll) List(AgentApplyMoves(Nil)) else Nil) ++
            (if (options.stuck) List(AgentClaimStuck) else Nil)
        actions.distinctBy(_.key).flatMap { action =>
          AgentTransitions.applyAction(board, playerId, dice, action).map { next =>
            val nextPhase =
              if (AgentTransitions.isTerminal(turnStart, next)) Finished
              else CardWindow
            (action, next, nextPhase,
              BoardEvaluator.evaluate(next, playerId, turnStart, config.weights).total)
          }
        }
    }
  }

  private def successorsFor(node: Node,
                            playerId: Int,
                            turnStart: Board,
                            dice: Option[List[Int]],
                            config: AgentConfig): List[(AgentAction, Board, Phase, Double)] = {
    if (node.phase == Finished || node.board.hasWinner) Nil
    else {
      val cardPlays = cardSuccessors(node.board, playerId, turnStart, node.phase, config)
      val moves =
        if (node.phase == NeedsMove) moveSuccessors(node.board, playerId, turnStart, dice, config)
        else Nil
      val endTurn =
        if (node.phase == CardWindow && node.board.awaitingEndTurn) {
          AgentTransitions.applyAction(node.board, playerId, dice, AgentEndTurn).toList.map { next =>
            (AgentEndTurn, next, Finished,
              BoardEvaluator.evaluate(next, playerId, turnStart, config.weights).total)
          }
        } else Nil
      (cardPlays ++ moves ++ endTurn)
        .groupBy { case (action, next, nextPhase, _) =>
          (action.key, keyFor(next, nextPhase))
        }
        .values.map(_.head).toList
        .sortBy { case (action, _, _, score) => (-score, action.key) }
    }
  }

  def fallbackPlan(board: Board,
                   playerId: Int,
                   dice: Option[List[Int]],
                   turnStart: Board,
                   config: AgentConfig): AgentPlan = {
    var current = board
    val actions = mutable.ListBuffer[AgentAction]()

    def tryAction(action: AgentAction): Boolean =
      AgentTransitions.applyAction(current, playerId, dice, action) match {
        case Some(next) =>
          current = next
          actions += action
          true
        case None => false
      }

    if (!current.hasWinner) {
      if (current.awaitingEndTurn) {
        tryAction(AgentEndTurn)
      } else {
        dice.foreach { rolls =>
          val options = current.possibleTurnOptions(playerId, rolls)
          val choice =
            if (options.stuck) Some(AgentClaimStuck)
            else options.options.headOption.map(option => AgentApplyMoves(option.moves))
              .orElse(if (options.advanceAll) Some(AgentApplyMoves(Nil)) else None)
          choice.foreach { action =>
            if (tryAction(action) && current.awaitingEndTurn && !current.hasWinner) {
              tryAction(AgentEndTurn)
            }
          }
        }
      }
    }

    val score = BoardEvaluator.evaluate(current, playerId, turnStart, config.weights).total
    AgentPlan(actions.toList, score, 0, searchComplete = false)
  }

  def planTurn(board: Board,
               playerId: Int,
               dice: List[Int],
               config: AgentConfig = AgentConfig.default): AgentPlan = {
    if (board.currentPlayer != playerId) {
      throw new IllegalArgumentException(s"player $playerId is not the current player")
    }
    val turnStart = board
    val startScore = BoardEvaluator.evaluate(board, playerId, turnStart, config.weights).total
    if (board.hasWinner) {
      AgentPlan(Nil, startScore, 0, searchComplete = true)
    } else {
      val diceOpt = if (board.awaitingEndTurn) None else Some(dice)
      val startPhase = if (board.awaitingEndTurn) CardWindow else NeedsMove
      val fallback = fallbackPlan(board, playerId, diceOpt, turnStart, config)
      val open = new PriorityQueue[Node](new Comparator[Node] {
        override def compare(left: Node, right: Node): Int = {
          val byF = java.lang.Double.compare(left.f, right.f)
          if (byF != 0) byF
          else {
            val byScore = java.lang.Double.compare(right.score, left.score)
            if (byScore != 0) byScore
            else if (left.depth != right.depth) Integer.compare(left.depth, right.depth)
            else java.lang.Long.compare(left.order, right.order)
          }
        }
      })
      var order = 1L
      def enqueue(node: Node): Unit = {
        open.add(node)
        order += 1L
      }
      def priority(depth: Int, score: Double): Double =
        depth * config.actionCost + math.max(0.0, BoardEvaluator.Baseline - score)
      enqueue(Node(board, startPhase, Nil, 0, startScore,
        priority(0, startScore), 0L))

      val seen = mutable.HashMap[SearchKey, Int](keyFor(board, startPhase) -> 0)
      var expanded = 0
      var bestActions = fallback.actions
      var bestDepth = fallback.actions.length
      var bestScore = fallback.projectedScore
      var bestKey = bestActions.map(_.key).mkString("|")
      var immediateWin: Option[AgentPlan] = None
      var exhausted = true
      val deadline =
        if (config.timeBudgetMs > 0) System.nanoTime() + config.timeBudgetMs * 1000000L
        else Long.MaxValue

      def consider(reversed: List[AgentAction], nextScore: Double, depth: Int): Unit = {
        val actions = reversed.reverse
        val key = actions.map(_.key).mkString("|")
        val better =
          nextScore > bestScore + 1e-9 ||
            ((nextScore - bestScore).abs <= 1e-9 &&
              (depth < bestDepth || (depth == bestDepth && key < bestKey)))
        if (better) {
          bestActions = actions
          bestDepth = depth
          bestScore = nextScore
          bestKey = key
        }
      }

      var timedOut = false
      while (!open.isEmpty && expanded < config.maxExpansions && immediateWin.isEmpty && !timedOut) {
        if (System.nanoTime() > deadline) {
          timedOut = true
        } else {
          val node = open.poll()
          expanded += 1
          if (node.depth < config.maxDepth && node.phase != Finished) {
            val successors = successorsFor(node, playerId, turnStart, diceOpt, config)
            var index = 0
            while (index < successors.length && immediateWin.isEmpty) {
              val (action, next, nextPhase, nextScore) = successors(index)
              val nextActions = action :: node.reversedActions
              val nextDepth = node.depth + 1
              if (nextPhase == Finished) {
                if (next.winningPlayer.contains(playerId)) {
                  immediateWin = Some(AgentPlan(nextActions.reverse, nextScore, expanded, searchComplete = true))
                } else {
                  consider(nextActions, nextScore, nextDepth)
                }
              } else if (nextDepth <= config.maxDepth) {
                val key = keyFor(next, nextPhase)
                if (seen.get(key).forall(_ > nextDepth)) {
                  seen(key) = nextDepth
                  enqueue(Node(next, nextPhase, nextActions, nextDepth, nextScore,
                    priority(nextDepth, nextScore), order))
                }
              }
              index += 1
            }
          }
        }
      }

      immediateWin.getOrElse {
        AgentPlan(
          actions = bestActions,
          projectedScore = bestScore,
          expandedNodes = expanded,
          searchComplete = immediateWin.isDefined || (!timedOut && open.isEmpty && expanded < config.maxExpansions))
      }
    }
  }
}

