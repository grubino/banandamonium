package model

import play.api.libs.json.Json

import scala.annotation.tailrec
import scala.util.{Random, Try}

/**
  * Created by greg.rubino on 10/2/15.
  */
case class Board(gameId: String,
                 playerTokens: List[String],
                 layers: Vector[Vector[Place]],
                 monkeyStarts: List[List[Monkey]],
                 maxStack: Int,
                 diceCount: Int,
                 currentPlayer: Int,
                 turnIndex: Int,
                 playerCount: Int,
                 bananaCards: BananaCards) {

  private def entranceIndex(playerId: Int): Int = {
    LayerGenerator.sideLength(0) * playerId
  }

  /**
    * The board is a single spiral line: layer 0 places, then layer 1 places,
    * ... up to the summit. Every player enters at their own place on the
    * outermost layer and everyone climbs layers at the same seam (the end of
    * each layer's places).
    */
  private def nextIndex(playerId: Int, positionTuple: Option[(Int, Int)]): (Int, Int) = {
    positionTuple match {
      case None => (0, entranceIndex(playerId))
      case Some((layerIndex, placeIndex)) =>
        if (layerIndex >= 5) {
          throw new IllegalArgumentException("there is nothing beyond the fig tree")
        } else if (placeIndex + 1 < layers(layerIndex).length) {
          (layerIndex, placeIndex + 1)
        } else if (layerIndex + 1 < layers.length) {
          (layerIndex + 1, 0)
        } else {
          throw new IllegalArgumentException("inaccessible layer")
        }
    }
  }

  private def checkWinCondition(playerId: Int): Boolean = {
    layers.takeRight(2).flatten.map(_.monkeys.count(_.playerId == playerId)).sum >= 5
  }

  @tailrec
  private def targetIndex(playerId: Int, positionTuple: Option[(Int, Int)], distance: Int): (Int, Int) = {
    if (distance == 1) {
      nextIndex(playerId, positionTuple)
    } else {
      targetIndex(playerId, Some(nextIndex(playerId, positionTuple)), distance - 1)
    }
  }

  private def canBump(playerId: Int, monkeyCount: Int, place: Place): Boolean = {
    if (place.monkeys.length + monkeyCount <= maxStack) {
      true
    } else if (place.monkeys.forall(_.playerId == playerId)) {
      false
    } else if (place.monkeys.length + monkeyCount == maxStack + 1) {
      val playerCounts = for (i: Int <- place.monkeys.map(m => m.playerId).toSet;
                              n = place.monkeys.count(_.playerId == i); if i != playerId) yield n
      playerCounts.sum < (monkeyCount + place.monkeys.count(_.playerId == playerId))
    } else {
      false
    }
  }

  private def canBump(monkeys: List[Monkey], place: Place): Boolean = {
    val playerId = monkeys.head.playerId
    val monkeyCount = monkeys.length
    canBump(playerId, monkeyCount, place)
  }

  private def findLayerOverflows(index: Int): List[(Int, Int)] = {
    val layer = layers(index)
    val layerOverflows = for (
      placeIndex <- layer.indices;
      overflow = (index, placeIndex)
      if layer(placeIndex).monkeys.length > maxStack) yield overflow
    layerOverflows.toList
  }

  private def findOverflows(): List[(Int, Int)] = {
    val overflows = for (layerIndex <- layers.indices;
                         layerOverflows = findLayerOverflows(layerIndex)) yield layerOverflows
    overflows.reduce((l, m) => l ++ m)
  }

  @tailrec
  private def findMovableForward(monkeys: List[Monkey], location: (Int, Int)): (Int, Int) = {
    val layerIndex = location._1
    val tryLocation = (layerIndex, (location._2 + 1) % layers(layerIndex).length)
    if (isMovable(monkeys, layers(tryLocation._1)(tryLocation._2))) tryLocation
    else findMovableForward(monkeys, tryLocation)
  }

  @tailrec
  private def findMovableBackward(monkeys: List[Monkey], location: (Int, Int)): (Int, Int) = {
    val layerIndex = location._1
    val tryLocation = (layerIndex, (location._2 - 1 + layers(layerIndex).length) % layers(layerIndex).length)
    if (isMovable(monkeys, layers(tryLocation._1)(tryLocation._2))) tryLocation
    else findMovableBackward(monkeys, tryLocation)
  }

  private def bump(monkey: Monkey, location: (Int, Int)): Board = {
    val endLayer = location._1 - 1
    val endPlace: Option[(Int, Int)] =
      if (endLayer >= 0) {
        // Keep the relative position on the next level down so a stomped
        // monkey lands where the lower layer corresponds to the place above.
        val firstTry =
          (location._2 * layers(endLayer).length) / layers(location._1).length +
            (if (location._1 < 5 && layers(location._1).length % layers(endLayer).length != 0) 1
            else 0)
        if (location._1 < 4 && !isMovable(List(monkey), layers(endLayer)(firstTry))) {
          Some(findMovableForward(List(monkey), (endLayer, firstTry)))
        } else if (location._2 >= 4 && !isMovable(List(monkey), layers(endLayer)(firstTry))) {
          Some(findMovableBackward(List(monkey), (endLayer, firstTry)))
        } else {
          Some((endLayer, firstTry))
        }
      } else None
    moveMonkeys(List(monkey), Some(location), endPlace)
  }

  private def resolveBump(overflow: (Int, Int)): Board = {
    val place = layers(overflow._1)(overflow._2)
    val monkeySet = place.monkeys.toSet
    val bumped = monkeySet.find(monkey => place.monkeys.minBy(m => place.monkeys.count(_.playerId == m.playerId)) == monkey)
    bumped match {
      case Some(monkey) => bump(monkey, overflow)
      case None => this
    }

  }

  @tailrec
  private def resolveBumps(): Board = {
    val overflows = findOverflows()
    if (overflows.isEmpty) {
      this
    } else {
      resolveBump(overflows.head).resolveBumps()
    }
  }

  private def isMovable(monkeys: List[Monkey], place: Place): Boolean = {
    isMovable(monkeys.head.playerId, monkeys.length, place)
  }

  private def isMovable(playerId: Int, monkeyCount: Int, place: Place): Boolean = {
    !(place.monkeys.length == maxStack && !canBump(playerId, monkeyCount, place))
  }

  private def updatedTargetLayer(monkeys: List[Monkey], end: (Int, Int)): Vector[Vector[Place]] = {
    val targetPlace = layers(end._1)(end._2)
    if (!isMovable(monkeys, targetPlace)) {
      throw new IllegalStateException("too many monkeys to one spot")
    }
    val updatedTargetPlace = targetPlace.addMonkeys(monkeys)
    layers.updated(end._1, updatedLayer(layers(end._1), updatedTargetPlace, end._2))
  }

  private def updatedStartLayer(monkeys: List[Monkey], start: (Int, Int)): Vector[Vector[Place]] = {
    val startPlace = layers(start._1)(start._2)
    val playerId = monkeys.head.playerId
    if (startPlace.monkeys.count(_.playerId == playerId) == 0) {
      throw new IllegalStateException("no monkeys to move")
    }
    val updatedStartPlace = startPlace.removeMonkeys(monkeys)
    layers.updated(start._1, updatedLayer(layers(start._1), updatedStartPlace, start._2))
  }

  private def awardBananaCard(landingPlace: Place): BananaCards = {
    if (bananaCards.deck.nonEmpty) {
      BananaCards(bananaCards.deck.tail, bananaCards.deck.head :: bananaCards.active, bananaCards.discard)
    } else if (bananaCards.discard.nonEmpty) {
      val r = new Random
      val shuffled = r.shuffle(bananaCards.discard)
      BananaCards(shuffled.tail, shuffled.head :: bananaCards.active, List())
    } else {
      bananaCards
    }
  }

  private def withUpdatedStartLayer(monkeys: List[Monkey], start: (Int, Int), newMonkeyStarts: List[List[Monkey]]): Board = {
    Board(
      gameId,
      playerTokens,
      updatedStartLayer(monkeys, start),
      newMonkeyStarts,
      maxStack,
      diceCount,
      currentPlayer,
      turnIndex,
      playerCount,
      bananaCards)
  }

  private def withUpdatedTargetLayer(monkeys: List[Monkey],
                                     end: (Int, Int),
                                     newMonkeyStarts: List[List[Monkey]]): Board = {
    Board(
      gameId,
      playerTokens,
      updatedTargetLayer(monkeys, end),
      newMonkeyStarts,
      maxStack,
      diceCount,
      currentPlayer,
      turnIndex,
      playerCount,
      awardBananaCard(layers(end._1)(end._2)))
  }

  def slideMonkeysUp(mCoord: (Int, Int, Int, Int)): Board = {
    val monkeys = layers(mCoord._2)(mCoord._3).monkeys.filter(_.playerId == mCoord._1)
    val targetCoord = slideUpCoord((mCoord._2, mCoord._3))
    if (monkeys.length < mCoord._4) {
      throw new IllegalArgumentException("not enough monkeys to slide")
    } else if (!isMovable(monkeys, layers(targetCoord._1)(targetCoord._2))) {
      throw new IllegalArgumentException("illegal slide")
    }
    this.withUpdatedStartLayer(monkeys, (mCoord._2, mCoord._3), monkeyStarts).
      withUpdatedTargetLayer(monkeys, targetCoord, monkeyStarts).resolveBumps()
  }

  def slideMonkeysDown(mCoord: (Int, Int, Int, Int)): Board = {
    val monkeys = layers(mCoord._2)(mCoord._3).monkeys.filter(_.playerId == mCoord._1)
    if (monkeys.length < mCoord._4) {
      throw new IllegalArgumentException("not enough monkeys to slide")
    }

    slideDownCoord(mCoord._2, mCoord._3) match {
      case Some(coord) =>
        if (!isMovable(monkeys, layers(coord._1)(coord._2))) {
          throw new IllegalArgumentException("illegal slide")
        }
        this.withUpdatedStartLayer(monkeys, (mCoord._2, mCoord._3), monkeyStarts).
          withUpdatedTargetLayer(monkeys, coord, monkeyStarts).resolveBumps()
      case None =>
        this.withUpdatedStartLayer(monkeys, (mCoord._2, mCoord._3),
          monkeyStarts.updated(mCoord._1, monkeyStarts(mCoord._1) ++
            layers(mCoord._2)(mCoord._3).monkeys.filter(_.playerId == mCoord._1).take(mCoord._4)))
    }

  }

  def slideDownCoord(coord: (Int, Int)): Option[(Int, Int)] = {
    if (coord._1 > 0) {
      Some((coord._1 - 1, (coord._2 * layers(coord._1 - 1).length) / layers(coord._1).length))
    } else {
      None
    }
  }

  def slideUpCoord(coord: (Int, Int)): (Int, Int) = {
    if (coord._1 < layers.length - 1) {
      (coord._1 + 1, (coord._2 * layers(coord._1 + 1).length) / layers(coord._1).length)
    } else {
      throw new IllegalArgumentException("cannot slide up")
    }
  }


  def swapMonkeys(first: (Int, Int, Int), second: (Int, Int, Int)): Board = {
    val startMonkey = layers(first._2)(first._3).monkeys.find(_.playerId == first._1).
      getOrElse(throw new IllegalArgumentException("cannot swap without source monkey"))
    val endMonkey = layers(second._2)(second._3).monkeys.find(_.playerId == second._1).
      getOrElse(throw new IllegalArgumentException("cannot swap without target monkey"))
    this.withUpdatedStartLayer(
      List(startMonkey),
      (first._2, first._3),
      monkeyStarts
    ).withUpdatedTargetLayer(
      List(startMonkey),
      (second._2, second._3),
      monkeyStarts
    ).withUpdatedStartLayer(
      List(endMonkey),
      (second._2, second._3),
      monkeyStarts
    ).withUpdatedTargetLayer(
      List(endMonkey),
      (first._2, first._3),
      monkeyStarts)
  }

  private def moveMonkeys(monkeys: List[Monkey], start: Option[(Int, Int)], end: Option[(Int, Int)]): Board = {

    if (monkeys.isEmpty) {
      throw new IllegalArgumentException("tried to move no monkeys")
    }
    val playerId = monkeys.head.playerId

    if (!monkeys.forall(_.playerId == playerId)) {
      throw new IllegalArgumentException("tried to move multicolored monkeys")
    }

    start.map {
      s =>
        end.map {
          e =>
            this.withUpdatedStartLayer(monkeys, s, monkeyStarts).
              withUpdatedTargetLayer(monkeys, e, monkeyStarts)
        }.getOrElse {
          val newMonkeyStarts = monkeyStarts.updated(playerId, monkeyStarts(playerId) ++
            layers(s._1)(s._2).monkeys.filter(m => monkeys.contains(m)))
          this.withUpdatedStartLayer(monkeys, s, newMonkeyStarts)
        }
    }.getOrElse {
      end.map {
        e =>
          val newMonkeyStarts = monkeyStarts.updated(playerId, monkeyStarts(playerId).filter(m => !monkeys.contains(m)))
          this.withUpdatedTargetLayer(monkeys, e, newMonkeyStarts)
      }.getOrElse(this)
    }

  }

  /** Pick the monkeys the UI selected, in that order, then fill from the stack. */
  private def monkeysForMove(own: List[Monkey], move: Move): List[Monkey] = {
    val requested = move.monkeyIds.getOrElse(Nil).flatMap { id =>
      own.find(_.monkeyId == id)
    }.foldLeft(List.empty[Monkey]) { (acc, monkey) =>
      if (acc.exists(_.monkeyId == monkey.monkeyId)) acc else acc :+ monkey
    }
    val remaining = own.filterNot(monkey =>
      requested.exists(_.monkeyId == monkey.monkeyId))
    (requested ++ remaining).take(move.monkeyCount)
  }

  private def advance(move: Move): Board = {
    val playerId = move.playerId
    val distance = move.distance.sum
    (move.layerIndex, move.placeIndex) match {
      case (None, None) =>
        val targetPosition = targetIndex(playerId, None, distance)
        moveMonkeys(
          monkeysForMove(monkeyStarts(playerId), move),
          None, Some(targetPosition))
      case (Some(l), Some(p)) =>
        val targetPosition = targetIndex(playerId, Some((l, p)), distance)
        val own = layers(l)(p).monkeys.filter(m => m.playerId == playerId)
        moveMonkeys(
          monkeysForMove(own, move),
          Some((l, p)), Some(targetPosition))
      case _ =>
        throw new IllegalArgumentException("invalid move")
    }
  }

  private def makeMove(move: Move): Board = {
    if (move.monkeyCount > 1 &&
      (move.distance.length != move.monkeyCount ||
      !move.distance.forall(_ == move.distance.head))) {
      throw new IllegalStateException("illegal move")
    }
    advance(move)
  }

  private def incrementTurn(): Board = {
    val newCurrentPlayer =
      if (bananaCards.active.nonEmpty) {
        currentPlayer
      } else {
        (currentPlayer + 1) % playerCount
      }
    Board(gameId, playerTokens, layers, monkeyStarts, maxStack, diceCount, newCurrentPlayer, turnIndex + 1, playerCount, bananaCards)
  }

  private def extractDice(move: Move, dice: List[Int]): List[Int] = {
    dice.diff(move.distance)
  }

  private def monkeysAt(board: Board, playerId: Int, source: Option[(Int, Int)]): List[Monkey] =
    source match {
      case None => board.monkeyStarts(playerId)
      case Some((layerIndex, placeIndex)) =>
        board.layers(layerIndex)(placeIndex).monkeys.filter(_.playerId == playerId)
    }

  private def sourcesFor(board: Board, playerId: Int): List[Option[(Int, Int)]] = {
    val camp = if (board.monkeyStarts(playerId).nonEmpty) List(None) else List.empty
    val onBoard = for {
      (layer, layerIndex) <- board.layers.zipWithIndex
      (place, placeIndex) <- layer.zipWithIndex
      if place.monkeys.exists(_.playerId == playerId)
    } yield Some((layerIndex, placeIndex))
    camp ++ onBoard.toList
  }

  private def moveFrom(playerId: Int, source: Option[(Int, Int)], monkeyCount: Int, distance: List[Int]): Move =
    Move(playerId, source.map(_._1), source.map(_._2), monkeyCount, distance)

  private def stepFor(playerId: Int, move: Move): MoveStep = {
    val source = for {
      layerIndex <- move.layerIndex
      placeIndex <- move.placeIndex
    } yield (layerIndex, placeIndex)
    val target = targetIndex(playerId, source, move.distance.sum)
    MoveStep(
      source = source.map { case (layerIndex, placeIndex) => PlaceRef(layerIndex, placeIndex) },
      target = PlaceRef(target._1, target._2),
      monkeyCount = move.monkeyCount,
      distance = move.distance.sum,
      die = if (move.distance.length == 1) move.distance.headOption else None)
  }

  private def validatedMoveOption(playerId: Int, moves: List[Move], dice: List[Int]): Option[MoveOption] =
    Try(consumeDice(moves, dice)).toOption.map(_ => MoveOption(moves, moves.map(move => stepFor(playerId, move))))

  /**
   * Every legal way for `playerId` to play `dice`, derived from the same rules
   * as `consumeDice`. Used by the move-selection interface.
   */
  def possibleTurnOptions(playerId: Int, dice: List[Int]): TurnOptions = {
    val isDouble = dice.length == 2 && dice.head == dice.last
    val allOnes = dice.nonEmpty && dice.forall(_ == 1)
    val startingSources = sourcesFor(this, playerId)

    // Non-doubles allow moving one piece by the sum; 1,1 adds "one piece 2".
    val onePieceSum =
      if (!isDouble || allOnes)
        startingSources.filter(source => monkeysAt(this, playerId, source).nonEmpty)
          .map(source => moveFrom(playerId, source, 1, dice))
      else Nil

    // Doubles allow moving a stack of two pieces by the sum of the dice.
    val twoPieceSum =
      if (isDouble)
        startingSources.filter(source => monkeysAt(this, playerId, source).length >= 2)
          .map(source => moveFrom(playerId, source, 2, dice))
      else Nil

    // Two separate one-piece moves using the individual die values, in either order.
    val twoDecisionCandidates: List[List[Move]] =
      if (dice.length != 2) Nil
      else {
        val diceOrders = List(dice, dice.reverse).distinct
        diceOrders.flatMap {
          case List(firstDie, secondDie) =>
            startingSources.flatMap { firstSource =>
              val firstMonkeys = monkeysAt(this, playerId, firstSource)
              if (firstMonkeys.isEmpty) Nil
              else {
                val firstMove = moveFrom(playerId, firstSource, 1, List(firstDie))
                val firstMonkey = firstMonkeys.head
                Try(makeMove(firstMove)).toOption.toList.flatMap { intermediate =>
                  sourcesFor(intermediate, playerId).flatMap { secondSource =>
                    monkeysAt(intermediate, playerId, secondSource).headOption match {
                      case Some(secondMonkey) if secondMonkey != firstMonkey =>
                        List(List(firstMove, moveFrom(playerId, secondSource, 1, List(secondDie))))
                      case _ => Nil
                    }
                  }
                }
              }
            }
          case _ => Nil
        }
      }

    val candidateMoveLists = (onePieceSum ++ twoPieceSum).map(move => List(move)) ++ twoDecisionCandidates
    val options = candidateMoveLists.distinct.flatMap(moves => validatedMoveOption(playerId, moves, dice))
    TurnOptions(
      dice = dice,
      kind = if (allOnes) "doubleOnes" else if (isDouble) "double" else "normal",
      advanceAll = allOnes,
      options = options)
  }

  def winner(): Int = {
    val winners: IndexedSeq[Boolean] =
      for {
        i <- 0 until playerCount
        won = checkWinCondition(i)
      } yield won
    winners.indexWhere(_ == true)
  }

  def allMove(playerId: Int, distance: Int): List[Move] = {
    layers.zipWithIndex.reverse.flatMap(layerTuple =>
      layerTuple._1.zipWithIndex.
        filter(_._1.monkeys.count(_.playerId == playerId) > 0).reverse.
        flatMap {
          placeTuple =>
            for {
              monkey <- placeTuple._1.monkeys if monkey.playerId == playerId
              move = Move(playerId, Some(layerTuple._2), Some(placeTuple._2), 1, List(1))
            } yield move
        }).toList
  }

  private def advanceAll(playerId: Int): Board = {
    val moveOneOn: List[Move] =
      if (monkeyStarts(playerId).nonEmpty &&
        isMovable(List(monkeyStarts(playerId).head), layers(0)(entranceIndex(playerId)))) {
        List(Move(playerId, None, None, 1, List(1)))
      } else Nil
    val moveAllOne: List[Move] = allMove(playerId, 1)
    val moves: List[Move] = moveOneOn ++ moveAllOne
    makePossibleMoves(moves)
  }

  private def sourceOf(move: Move): Option[(Int, Int)] =
    for {
      layerIndex <- move.layerIndex
      placeIndex <- move.placeIndex
    } yield (layerIndex, placeIndex)

  private def moveSourceHasMonkeys(move: Move): Boolean =
    sourceOf(move) match {
      case None => monkeyStarts(move.playerId).nonEmpty
      case Some((layerIndex, placeIndex)) =>
        layers(layerIndex)(placeIndex).monkeys.exists(_.playerId == move.playerId)
    }

  /**
    * Applies each move in order, skipping any that would be illegal by the
    * time it is reached (blocked destination, nothing left at the source, or
    * a monkey that cannot advance any further).
    */
  @tailrec
  final def makePossibleMoves(moves: List[Move]): Board = {
    moves match {
      case Nil => this
      case move :: rest =>
        val legal = moveSourceHasMonkeys(move) && Try {
          val target = targetIndex(move.playerId, sourceOf(move), move.distance.sum)
          isMovable(move.playerId, move.monkeyCount, layers(target._1)(target._2))
        }.getOrElse(false)
        if (legal) {
          makeMove(move).makePossibleMoves(rest)
        } else {
          makePossibleMoves(rest)
        }
    }
  }

  def slideMonkeysUp(descriptorList: List[(Int, Int, Int, Int)]): Board = {
    if(descriptorList.isEmpty) this
    else slideMonkeysUp(descriptorList.head).slideMonkeysUp(descriptorList.tail)
  }

  def slideMonkeysDown(descriptorList: List[(Int, Int, Int, Int)]): Board = {
    if(descriptorList.isEmpty) this
    else slideMonkeysDown(descriptorList.head).slideMonkeysDown(descriptorList.tail)
  }

  @tailrec
  final def consumeDice(diceDecisions: List[Move], diceRolls: List[Int]): Board = {
    val winners: IndexedSeq[Boolean] =
      for {
        i <- 0 until playerCount
        won = checkWinCondition(i)
      } yield won
    if (winners.count(_ == true) == 1) {
      this
    } else if (winners.count(_ == true) > 1) {
      throw new IllegalStateException("there can be only one!")
    } else {
      if (diceDecisions.isEmpty) {
        if (diceRolls.forall(_ == 1)) {
          advanceAll(currentPlayer).resolveBumps().incrementTurn()
        } else {
          this
        }
      } else {
        val decision = diceDecisions.head
        if (decision.playerId != currentPlayer) {
          throw new IllegalArgumentException("it is not player " + decision.playerId + "'s turn")
        }
        val remainingDecisions = diceDecisions.tail
        val remainingDice = extractDice(decision, diceRolls)
        if (diceRolls.length > diceCount && !diceRolls.forall(_ == 1)) {
          throw new IllegalStateException("cannot move more monkeys than the number of dice")
        } else if (remainingDice.nonEmpty && remainingDice.length == diceRolls.length) {
          throw new IllegalStateException("dice have not been consumed")
        } else if (remainingDecisions.isEmpty) {
          makeMove(decision).resolveBumps().incrementTurn()
        } else {
          makeMove(decision).consumeDice(remainingDecisions, remainingDice)
        }
      }
    }
  }

  private def updatedLayer(layer: Vector[Place], newPlace: Place, placeIndex: Int): Vector[Place] = {
    layer.updated(placeIndex, newPlace)
  }

}

object MonkeyStartGenerator {
  def generateMonkeyStarts(playerCount: Int, monkeyCount: Int): List[List[Monkey]] = {
    (for {
      i <- 0 until playerCount
      monkeys = (for {
        j <- 1 to monkeyCount
        monkey = Monkey(i, i * 100 + j)
      } yield monkey).toList
    } yield monkeys).toList
  }
}

object LayerGenerator {
  val layerCount = 6

  def generateLayers(playerCount: Int): Vector[Vector[Place]] = {
    (for {
      i <- 0 until layerCount
      layer = if (i < 5) generateLayer(playerCount, i) else Vector(Place(List(), None, None))
    } yield layer).toVector
  }

  private def generateLayer(playerCount: Int, layerIndex: Int): Vector[Place] = {
    Vector.fill(playerCount * sideLength(layerIndex))(Place(List(), None, None))
  }

  def sideLength(layerIndex: Int): Int = {
    layerIndex match {
      case 0 => 4
      case 1 => 4
      case 2 => 3
      case 3 => 2
      case 4 => 1
      case 5 => 0
      case _ => throw new IllegalStateException("layer index out of range")
    }
  }
}
