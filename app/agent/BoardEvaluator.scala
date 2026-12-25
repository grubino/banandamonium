package agent

import model._

/**
  * Strategic board evaluation from one player's perspective.
  *
  * Units are fractions of a player's own route to the summit, so a single
  * path step is roughly 1 / startDistance. Card values are retained fractions
  * of their maximum useful effect, which makes spending a card worthwhile when
  * it produces more progress/suppression than keeping it for later.
  */
object BoardEvaluator {

  val WinScore = 1000000.0
  val Baseline = 2000000.0

  case class ScoreBreakdown(win: Double,
                            advance: Double,
                            summit: Double,
                            suppression: Double,
                            stomp: Double,
                            cards: Double,
                            extraTurn: Double) {
    def total: Double = win + advance + summit + suppression + stomp + cards + extraTurn
  }

  private case class MonkeyPosition(playerId: Int,
                                    monkeyId: Int,
                                    location: Option[(Int, Int)],
                                    remaining: Int,
                                    inCamp: Boolean)

  private case class PlayerMetrics(progressSum: Double,
                                   lead: Double,
                                   summitCount: Int,
                                   nearSummitCount: Int,
                                   campCount: Int,
                                   onBoardCount: Int,
                                   stackUnits: Int)

  def summitIndex(board: Board): Int =
    LayerGenerator.pathLength(board.layers) - 1

  def entranceIndex(playerId: Int): Int =
    LayerGenerator.sideLength(0) * playerId

  def startRemaining(board: Board, playerId: Int): Int =
    math.max(1, summitIndex(board) - entranceIndex(playerId) + 1)

  private def positionsFor(board: Board): Map[Int, MonkeyPosition] = {
    val summit = summitIndex(board)
    val boardPositions = for {
      (layer, layerIndex) <- board.layers.zipWithIndex
      (place, placeIndex) <- layer.zipWithIndex
      monkey <- place.monkeys
    } yield {
      val remaining = summit - LayerGenerator.pathIndex(layerIndex, placeIndex, board.layers)
      monkey.monkeyId -> MonkeyPosition(monkey.playerId, monkey.monkeyId,
        Some((layerIndex, placeIndex)), remaining, inCamp = false)
    }
    val campPositions = for {
      (monkeys, playerId) <- board.monkeyStarts.zipWithIndex
      monkey <- monkeys
    } yield monkey.monkeyId -> MonkeyPosition(playerId, monkey.monkeyId,
      None, startRemaining(board, playerId), inCamp = true)
    (boardPositions ++ campPositions).toMap
  }

  private def metricsFor(board: Board, playerId: Int): PlayerMetrics = {
    val positions = positionsFor(board).values.filter(_.playerId == playerId).toList
    val start = startRemaining(board, playerId).toDouble
    val progress = positions.map(pos => (start - pos.remaining) / start)
    val lastLayer = board.layers.length - 1
    val nearLayer = lastLayer - 1
    val summitCount = positions.count(_.location.exists(_._1 == lastLayer))
    val nearCount = positions.count(_.location.exists(_._1 == nearLayer))
    val campCount = positions.count(_.inCamp)
    val onBoard = positions.count(!_.inCamp)
    val stackUnits = board.layers.map { layer =>
      layer.map(place => place.monkeys.count(_.playerId == playerId))
        .filter(_ >= 2).map(_ - 1).sum
    }.sum
    PlayerMetrics(
      progressSum = progress.sum,
      lead = progress.foldLeft(0.0)(math.max),
      summitCount = summitCount,
      nearSummitCount = nearCount,
      campCount = campCount,
      onBoardCount = onBoard,
      stackUnits = stackUnits)
  }

  private def ownVulnerability(board: Board, playerId: Int, weights: AgentWeights): Double =
    board.layers.flatMap { layer =>
      layer.map { place =>
        val own = place.monkeys.count(_.playerId == playerId)
        val opponents = place.monkeys.length - own
        if (own > 0 && opponents > own) weights.vulnerability * (opponents - own + 1)
        else 0.0
      }
    }.sum

  private def cardValue(card: BananaCard,
                        board: Board,
                        ownerId: Int,
                        weights: AgentWeights): Double = {
    val start = startRemaining(board, ownerId).toDouble
    val step = 1.0 / start
    val positions = positionsFor(board).values.toList
    val ownOnBoard = positions.count(p => p.playerId == ownerId && !p.inCamp)
    val allOnBoard = positions.count(!_.inCamp)
    val extraRoll = board.diceCount * 3.5 * step
    val hasTargets = card.targetFilter match {
      case BananaCardTargetFilter.None =>
        if (card.name == "Stampede" || card.name == "Trail Mix") ownOnBoard > 0
        else true
      case BananaCardTargetFilter.Own => ownOnBoard >= 1
      case BananaCardTargetFilter.Any => allOnBoard >= 1
      case BananaCardTargetFilter.TwoOwn => ownOnBoard >= 2
      case BananaCardTargetFilter.TwoAny => allOnBoard >= 2
      case _ => false
    }
    if (!hasTargets) 0.0
    else card.name match {
      case "Quick Step" => step
      case "Banana Boost" => step * 3.0
      case "Big Leap" => step * 5.0
      case "Updraft" => step * 4.0
      case "Banana Peel" => step * 5.0
      case "Switcheroo" => step * 6.0
      case "Monkey See" => step * 2.0
      case "Stampede" => step * math.max(1, ownOnBoard)
      case "Trail Mix" => step * math.max(1, ownOnBoard) * 2.0
      case "Second Wind" => step * 2.0 + extraRoll
      case "Lucky Banana" => extraRoll
      case "Bunch Up" => step * 4.0
      case _ =>
        val talk = card.monkeyTalk.toLowerCase
        if (talk.contains("roll again")) extraRoll
        else if (talk.startsWith("move")) step * math.max(2.0, if (talk.contains("*")) ownOnBoard.toDouble else 2.0)
        else if (talk.startsWith("slide")) step * 3.0
        else if (talk.startsWith("swap")) step * 3.0
        else step
    }
  }

  def evaluate(board: Board,
               perspective: Int,
               turnStartBoard: Board,
               weights: AgentWeights): ScoreBreakdown = {
    val win = board.winningPlayer match {
      case Some(winner) if winner == perspective => WinScore
      case Some(_) => -WinScore
      case None => 0.0
    }

    val own = metricsFor(board, perspective)
    val ownAdvance =
      weights.advance * own.progressSum +
        weights.leadAdvance * own.lead * own.lead +
        weights.stackBonus * own.stackUnits -
        weights.campPenalty * own.campCount -
        ownVulnerability(board, perspective, weights)
    val ownSummit =
      weights.summitControl * own.summitCount * own.summitCount +
        weights.nearSummit * own.nearSummitCount

    val opponents = (0 until board.playerCount).filterNot(_ == perspective)
    val opponentMetrics = opponents.map(p => p -> metricsFor(board, p))
    val suppression = opponentMetrics.map { case (_, m) =>
      -weights.opponentAdvance * m.progressSum -
        weights.opponentLeadThreat * m.lead * m.lead -
        weights.opponentSummitControl * m.summitCount * m.summitCount -
        weights.opponentNearSummit * m.nearSummitCount +
        weights.campPenalty * m.campCount -
        weights.stackBonus * 0.5 * m.stackUnits
    }.sum

    // Explicit displacement from the start of the turn: any opponent moved
    // backwards (stomped, slid, or swapped down) is worth more when they were
    // leading and when they fall into camp.
    val currentPositions = positionsFor(board)
    val initialPositions = positionsFor(turnStartBoard)
    val stomp = currentPositions.values.filter(_.playerId != perspective).map { now =>
      initialPositions.get(now.monkeyId) match {
        case Some(before) if now.remaining > before.remaining =>
          val start = startRemaining(board, now.playerId).toDouble
          val delta = (now.remaining - before.remaining) / start
          val beforeProgress = math.max(0.0, (start - before.remaining) / start)
          val threat = 1.0 + beforeProgress
          val campBonus = if (now.inCamp && !before.inCamp) weights.stomp * 0.10 else 0.0
          weights.stomp * delta * threat + campBonus
        case _ => 0.0
      }
    }.sum

    val ownHandValue = board.bananaCards.hand(perspective)
      .map(card => cardValue(card, board, perspective, weights)).sum
    val opponentHandValue = opponents.flatMap(p => board.bananaCards.hand(p))
      .map(card => cardValue(card, board, card.owner.getOrElse(perspective), weights)).sum
    val cards = weights.ownCard * ownHandValue - weights.opponentCard * opponentHandValue

    val extraTurnValue =
      if (!board.hasWinner &&
        board.turnIndex > turnStartBoard.turnIndex &&
        board.currentPlayer == perspective &&
        !board.awaitingEndTurn) {
        weights.extraTurn * (board.diceCount * 3.5 / startRemaining(board, perspective).toDouble)
      } else 0.0

    ScoreBreakdown(win, ownAdvance, ownSummit, suppression, stomp, cards, extraTurnValue)
  }

  def evaluate(board: Board, perspective: Int, turnStartBoard: Board): ScoreBreakdown =
    evaluate(board, perspective, turnStartBoard, AgentWeights())
}

