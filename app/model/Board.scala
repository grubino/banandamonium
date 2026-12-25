package model

import play.api.libs.json.Json

import scala.annotation.tailrec
import scala.util.Try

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
                 bananaCards: BananaCards,
                 stateIndex: Int = 0,
                 pendingBananaAwards: List[Int] = Nil,
                 awaitingEndTurn: Boolean = false,
                 extraRoll: Boolean = false,
                 pieceMotions: List[PieceMotion] = Nil,
                 winnerId: Option[Int] = None,
                 createdAt: Option[Long] = None,
                 updatedAt: Option[Long] = None,
                 playerAccounts: List[String] = Nil,
                 agentSeats: List[Int] = Nil) {

  private lazy val bananaSpaceSet: Set[(Int, Int)] =
    LayerGenerator.bananaCardSpaces(layers)

  /** Resolve the seat index for an account name (new-style account mapping). */
  def seatForAccount(accountId: String): Option[Int] = {
    val index = playerAccounts.indexOf(accountId)
    if (index >= 0) Some(index) else None
  }

  /**
    * Seat-ordered account identifiers. New boards store them directly in
    * `playerAccounts`; legacy boards fall back to resolving their seat tokens.
    */
  def resolvedAccounts(tokenNames: Map[String, String] = Map.empty): List[String] =
    if (playerAccounts.nonEmpty) playerAccounts
    else playerTokens.map(token => tokenNames.getOrElse(token, ""))

  /** Resolved accounts with a display-safe fallback for unknown legacy seats. */
  def accountIds(tokenNames: Map[String, String] = Map.empty): List[String] =
    resolvedAccounts(tokenNames).map { name =>
      if (name.isEmpty) "Unknown player"
      else if (Board.isAgentAccount(name)) Board.AgentDisplayName
      else name
    }

  def joinedPlayerCount: Int = resolvedAccounts().length

  def isAgentSeat(seat: Int): Boolean = agentSeats.contains(seat)

  def agentSeatList: List[Int] = agentSeats.distinct.sorted

  def isBananaCardSpace(layer: Int, place: Int): Boolean =
    bananaSpaceSet.contains((layer, place))

  def bananaCardSpaces: Set[(Int, Int)] = bananaSpaceSet

  def withNextState: Board =
    copy(stateIndex = stateIndex + 1, updatedAt = Some(System.currentTimeMillis()))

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

  /**
    * A player wins by filling the single summit space with their own pieces
    * until the space is at capacity, leaving no legal landing spot for any
    * other player.
    */
  private def summitWinnerIn(boardLayers: Vector[Vector[Place]]): Option[Int] =
    boardLayers.lastOption.flatMap(_.headOption).flatMap { summit =>
      val owners = summit.monkeys.map(_.playerId).distinct
      if (summit.monkeys.length >= maxStack && owners.length == 1) owners.headOption
      else None
    }

  def winningPlayer: Option[Int] = winnerId.orElse(summitWinnerIn(layers))

  def winner(): Int = winningPlayer.getOrElse(-1)

  def hasWinner: Boolean = winningPlayer.isDefined

  /** Mark the winner once and freeze turn-scoped flags when the game ends. */
  private def withSummitWinner: Board =
    winningPlayer match {
      case Some(id) =>
        if (winnerId.contains(id) && !awaitingEndTurn && !extraRoll) this
        else copy(winnerId = Some(id), awaitingEndTurn = false, extraRoll = false)
      case None => this
    }

  @tailrec
  private def targetIndex(playerId: Int, positionTuple: Option[(Int, Int)], distance: Int): (Int, Int) = {
    if (distance == 1) {
      nextIndex(playerId, positionTuple)
    } else {
      targetIndex(playerId, Some(nextIndex(playerId, positionTuple)), distance - 1)
    }
  }

  /**
    * True when a single monkey owned by `playerId` could legally land on
    * `place`: either there is room, or the place is full with opponents and
    * the mover would hold a strict majority after one opponent is bumped.
    */
  private def singleMonkeyCanFit(playerId: Int, place: Place): Boolean = {
    val occupants = place.monkeys.length
    if (occupants + 1 <= maxStack) {
      true
    } else if (occupants == maxStack) {
      val own = place.monkeys.count(_.playerId == playerId)
      val opponents = occupants - own
      opponents > 0 && opponents < 1 + own
    } else {
      false
    }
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
      withSummitWinner
    } else {
      resolveBump(overflows.head).resolveBumps()
    }
  }

  private def isMovable(monkeys: List[Monkey], place: Place): Boolean = {
    isMovable(monkeys.head.playerId, monkeys.length, place)
  }

  /**
    * A move of `monkeyCount` monkeys is legal when the whole group fits, or
    * when the target has an opponent to stomp and at least one of the moving
    * monkeys could fit (using the single-monkey capacity/bump rule above).
    * This generalises across maxStack values and stack sizes without tying
    * legality to a single overflow.
    */
  private def isMovable(playerId: Int, monkeyCount: Int, place: Place): Boolean = {
    if (monkeyCount <= 0) {
      false
    } else {
      val occupants = place.monkeys.length
      if (occupants + monkeyCount <= maxStack) {
        true
      } else {
        val hasOpponent = place.monkeys.exists(_.playerId != playerId)
        hasOpponent && singleMonkeyCanFit(playerId, place)
      }
    }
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

  private def withUpdatedStartLayer(monkeys: List[Monkey], start: (Int, Int), newMonkeyStarts: List[List[Monkey]]): Board =
    copy(
      layers = updatedStartLayer(monkeys, start),
      monkeyStarts = newMonkeyStarts,
      pieceMotions = Nil)

  private def withUpdatedTargetLayer(monkeys: List[Monkey],
                                     end: (Int, Int),
                                     newMonkeyStarts: List[List[Monkey]]): Board = {
    val updatedLayers = updatedTargetLayer(monkeys, end)
    val updatedCards =
      if (isBananaCardSpace(end._1, end._2)) bananaCards.awardAll(monkeys.map(_.playerId))
      else bananaCards
    copy(
      layers = updatedLayers,
      monkeyStarts = newMonkeyStarts,
      bananaCards = updatedCards,
      pieceMotions = Nil).withSummitWinner
  }

  def slideMonkeysUp(mCoord: (Int, Int, Int, Int)): Board = {
    if (mCoord._4 <= 0) throw new IllegalArgumentException("slide count must be positive")
    val monkeys = layers(mCoord._2)(mCoord._3).monkeys.filter(_.playerId == mCoord._1).take(mCoord._4)
    val targetCoord = slideUpCoord((mCoord._2, mCoord._3))
    if (monkeys.length < mCoord._4) {
      throw new IllegalArgumentException("not enough monkeys to slide")
    } else if (!isMovable(monkeys, layers(targetCoord._1)(targetCoord._2))) {
      throw new IllegalArgumentException("illegal slide")
    }
    val resolved = this.withUpdatedStartLayer(monkeys, (mCoord._2, mCoord._3), monkeyStarts).
      withUpdatedTargetLayer(monkeys, targetCoord, monkeyStarts).resolveBumps()
    resolved.copy(pieceMotions =
      monkeys.map(monkey => PieceMotion(monkey, PieceMotion.SlideUp)))
  }

  def slideMonkeysDown(mCoord: (Int, Int, Int, Int)): Board = {
    if (mCoord._4 <= 0) throw new IllegalArgumentException("slide count must be positive")
    val monkeys = layers(mCoord._2)(mCoord._3).monkeys.filter(_.playerId == mCoord._1).take(mCoord._4)
    if (monkeys.length < mCoord._4) {
      throw new IllegalArgumentException("not enough monkeys to slide")
    }

    slideDownCoord(mCoord._2, mCoord._3) match {
      case Some(coord) =>
        if (!isMovable(monkeys, layers(coord._1)(coord._2))) {
          throw new IllegalArgumentException("illegal slide")
        }
        val resolved = this.withUpdatedStartLayer(monkeys, (mCoord._2, mCoord._3), monkeyStarts).
          withUpdatedTargetLayer(monkeys, coord, monkeyStarts).resolveBumps()
        resolved.copy(pieceMotions =
          monkeys.map(monkey => PieceMotion(monkey, PieceMotion.SlideDown)))
      case None =>
        this.withUpdatedStartLayer(monkeys, (mCoord._2, mCoord._3),
          monkeyStarts.updated(mCoord._1, monkeyStarts(mCoord._1) ++ monkeys))
          .copy(pieceMotions =
            monkeys.map(monkey => PieceMotion(monkey, PieceMotion.SlideDown)))
          .withSummitWinner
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
    if ((first._2, first._3) == (second._2, second._3)) {
      throw new IllegalArgumentException("cannot swap two monkeys on the same space")
    }
    if (first._2 < 0 || first._2 >= layers.length ||
      first._3 < 0 || first._3 >= layers(first._2).length ||
      second._2 < 0 || second._2 >= layers.length ||
      second._3 < 0 || second._3 >= layers(second._2).length) {
      throw new IllegalArgumentException("cannot swap outside the board")
    }
    val startMonkey = layers(first._2)(first._3).monkeys.find(_.playerId == first._1).
      getOrElse(throw new IllegalArgumentException("cannot swap without source monkey"))
    val endMonkey = layers(second._2)(second._3).monkeys.find(_.playerId == second._1).
      getOrElse(throw new IllegalArgumentException("cannot swap without target monkey"))
    // Swap atomically: adding before removing would transiently overflow a
    // full stack and reject a legal swap between two full places.
    val firstPlaceUpdated = layers(first._2)(first._3)
      .removeMonkeys(List(startMonkey))
      .addMonkeys(List(endMonkey))
    val layersAfterFirst = layers.updated(first._2, layers(first._2).updated(first._3, firstPlaceUpdated))
    val secondPlaceUpdated = layersAfterFirst(second._2)(second._3)
      .removeMonkeys(List(endMonkey))
      .addMonkeys(List(startMonkey))
    val updatedLayers = layersAfterFirst.updated(second._2,
      layersAfterFirst(second._2).updated(second._3, secondPlaceUpdated))
    val awards =
      (if (isBananaCardSpace(second._2, second._3)) List(startMonkey.playerId) else Nil) ++
        (if (isBananaCardSpace(first._2, first._3)) List(endMonkey.playerId) else Nil)
    val updatedCards =
      if (awards.nonEmpty) bananaCards.awardAll(awards) else bananaCards
    copy(
      layers = updatedLayers,
      bananaCards = updatedCards,
      pieceMotions = List(startMonkey, endMonkey).map(monkey =>
        PieceMotion(monkey, PieceMotion.Swap))).withSummitWinner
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

  def settleBumps(): Board = resolveBumps()

  def withExtraRoll: Board = copy(extraRoll = true)

  /**
    * End the current turn: clear turn-scoped flags and pass play to the next
    * player unless an extra-roll card was played. Newly earned banana cards
    * have already been drawn into hands immediately.
    */
  def finishTurn(): Board = {
    if (hasWinner) {
      withSummitWinner
    } else {
      // New arrivals are awarded immediately; resolving any leftover pending
      // awards here keeps older in-flight board states backwards compatible.
      val awarded =
        if (pendingBananaAwards.nonEmpty) bananaCards.awardAll(pendingBananaAwards)
        else bananaCards
      val newCurrentPlayer =
        if (extraRoll) currentPlayer else (currentPlayer + 1) % playerCount
      copy(
        bananaCards = awarded,
        currentPlayer = newCurrentPlayer,
        turnIndex = turnIndex + 1,
        pendingBananaAwards = Nil,
        awaitingEndTurn = false,
        extraRoll = false)
    }
  }

  /** Keep the turn open after moves when the player still holds cards. */
  def pauseForCards(): Board =
    if (hasWinner) withSummitWinner else copy(awaitingEndTurn = true)

  private def findMonkeyOnBoard(monkeyId: Int): Option[(Monkey, Int, Int)] = {
    for {
      (layer, layerIndex) <- layers.zipWithIndex
      (place, placeIndex) <- layer.zipWithIndex
      monkey <- place.monkeys.find(_.monkeyId == monkeyId)
    } yield (monkey, layerIndex, placeIndex)
  }.headOption

  private def validateCardTargets(playerId: Int,
                                  card: BananaCard,
                                  targetMonkeyIds: List[Int]): List[(Int, Int, Int)] = {
    if (targetMonkeyIds.distinct.length != targetMonkeyIds.length) {
      throw new IllegalArgumentException("card targets must be different monkeys")
    }
    if (targetMonkeyIds.length != card.targets) {
      throw new IllegalArgumentException(s"${card.name} expects ${card.targets} target(s)")
    }
    val resolved = targetMonkeyIds.map { monkeyId =>
      findMonkeyOnBoard(monkeyId) match {
        case Some((monkey, layerIndex, placeIndex)) =>
          (monkey.playerId, layerIndex, placeIndex)
        case None =>
          throw new IllegalArgumentException(s"target monkey $monkeyId is not on the board")
      }
    }
    card.targetFilter match {
      case BananaCardTargetFilter.None =>
        if (resolved.nonEmpty) throw new IllegalArgumentException(s"${card.name} needs no targets")
      case BananaCardTargetFilter.Own =>
        if (resolved.length != 1 || resolved.head._1 != playerId) {
          throw new IllegalArgumentException(s"${card.name} needs one of your monkeys on the board")
        }
      case BananaCardTargetFilter.Any =>
        if (resolved.length != 1) throw new IllegalArgumentException(s"${card.name} needs one monkey on the board")
      case BananaCardTargetFilter.TwoOwn =>
        if (resolved.length != 2 || !resolved.forall(_._1 == playerId)) {
          throw new IllegalArgumentException(s"${card.name} needs two of your monkeys on the board")
        }
      case BananaCardTargetFilter.TwoAny =>
        if (resolved.length != 2) throw new IllegalArgumentException(s"${card.name} needs two monkeys on the board")
      case other =>
        throw new IllegalArgumentException(s"unknown target filter '$other'")
    }
    resolved
  }

  /**
    * Play a card from `playerId`'s hand as a free action during their turn.
    * The card effect runs in MonkeyTalk with target symbols resolved from the
    * selected board pieces. If anything fails, the original board is left
    * untouched and the card stays in hand.
    */
  def playBananaCard(playerId: Int, cardId: Int, targetMonkeyIds: List[Int]): Board = {
    if (hasWinner) {
      throw new IllegalStateException("game is already won")
    }
    if (currentPlayer != playerId) {
      throw new IllegalArgumentException("it is not player " + playerId + "'s turn")
    }
    val card = bananaCards.hand(playerId).find(_.id == cardId)
      .getOrElse(throw new IllegalArgumentException(s"card $cardId is not in player $playerId's hand"))
    val resolvedTargets = validateCardTargets(playerId, card, targetMonkeyIds)
    val targetSymbols = resolvedTargets.zipWithIndex.flatMap {
      case ((targetPlayer, targetLayer, targetPlace), index) =>
        val prefix = if (index == 0) "target" else "other"
        Map(
          s"${prefix}Player" -> targetPlayer,
          s"${prefix}Layer" -> targetLayer,
          s"${prefix}Place" -> targetPlace)
    }.toMap
    // Remove the card from hand before its effect runs so any cards earned
    // by the effect see the freed hand slot and respect the 7-card limit.
    // Keep it out of the discard pile while the effect resolves so an empty
    // deck cannot reshuffle and redraw the very card being played. It joins
    // the discard pile once the effect has finished.
    val (playedCard, cardsAfterPlay) = bananaCards.removeFromHand(playerId, cardId).get
    val boardForEffect = copy(bananaCards = cardsAfterPlay)
    val afterEffect =
      new MonkeyTalk(boardForEffect, targetSymbols).execute(card.monkeyTalk).settleBumps()
    afterEffect.copy(bananaCards = afterEffect.bananaCards.discardCard(playedCard))
      .withSummitWinner
  }

  def applyMovesStrict(moves: List[Move]): Board =
    moves.foldLeft(this) { (board, move) => board.applyMoveStrict(move).resolveBumps() }

  /**
    * Move `monkeyCount` individual monkeys from `source` by `distance` each as
    * one group. Unlike a stacked dice `Move` (whose distance values sum), all
    * movers here land on the same destination and their combined occupancy is
    * checked together so a multi-monkey stomp is legal when the single-monkey
    * rule says one of them could fit and an opponent is present.
    */
  def applyGroupMoveStrict(playerId: Int,
                           source: Option[(Int, Int)],
                           monkeyCount: Int,
                           distance: Int): Board = {
    if (monkeyCount <= 0) throw new IllegalArgumentException("move count must be positive")
    if (distance <= 0) throw new IllegalArgumentException("move distance must be positive")
    val monkeys = source match {
      case None =>
        if (monkeyStarts(playerId).length < monkeyCount) {
          throw new IllegalArgumentException("not enough monkeys in camp")
        }
        monkeyStarts(playerId).take(monkeyCount)
      case Some((layerIndex, placeIndex)) =>
        if (layerIndex < 0 || layerIndex >= layers.length ||
          placeIndex < 0 || placeIndex >= layers(layerIndex).length) {
          throw new IllegalArgumentException("move source is outside the board")
        }
        val own = layers(layerIndex)(placeIndex).monkeys.filter(_.playerId == playerId)
        if (own.length < monkeyCount) {
          throw new IllegalArgumentException("not enough monkeys at the move source")
        }
        own.take(monkeyCount)
    }
    val target = targetIndex(playerId, source, distance)
    if (!isMovable(playerId, monkeyCount, layers(target._1)(target._2))) {
      throw new IllegalArgumentException("move destination is blocked")
    }
    moveMonkeys(monkeys, source, Some(target)).resolveBumps()
  }

  private def applyMoveStrict(move: Move): Board = {
    if (move.monkeyCount <= 0) throw new IllegalArgumentException("move count must be positive")
    if (move.distance.isEmpty || move.distance.exists(_ <= 0)) {
      throw new IllegalArgumentException("move distance must be positive")
    }
    if (move.monkeyCount > 1 &&
      (move.distance.length != move.monkeyCount || !move.distance.forall(_ == move.distance.head))) {
      throw new IllegalArgumentException("illegal stacked move")
    }
    sourceOf(move) match {
      case None =>
        if (monkeyStarts(move.playerId).length < move.monkeyCount) {
          throw new IllegalArgumentException("not enough monkeys in camp")
        }
      case Some((layerIndex, placeIndex)) =>
        if (layerIndex < 0 || layerIndex >= layers.length ||
          placeIndex < 0 || placeIndex >= layers(layerIndex).length) {
          throw new IllegalArgumentException("move source is outside the board")
        }
        val own = layers(layerIndex)(placeIndex).monkeys.count(_.playerId == move.playerId)
        if (own < move.monkeyCount) {
          throw new IllegalArgumentException("not enough monkeys at the move source")
        }
    }
    val target = targetIndex(move.playerId, sourceOf(move), move.distance.sum)
    if (!isMovable(move.playerId, move.monkeyCount, layers(target._1)(target._2))) {
      throw new IllegalArgumentException("move destination is blocked")
    }
    makeMove(move)
  }

  /** Remove one matching rolled die for each used value, or None if a value was not rolled. */
  private def consumeDiceValues(dice: List[Int], used: List[Int]): Option[List[Int]] = {
    def removeOne(remaining: List[Int], value: Int): Option[List[Int]] = {
      val index = remaining.indexOf(value)
      if (index < 0) None
      else Some(remaining.patch(index, Nil, 1))
    }
    used.foldLeft(Option(dice)) { (remaining, value) =>
      remaining.flatMap(removeOne(_, value))
    }
  }

  private def extractDice(move: Move, dice: List[Int]): List[Int] =
    consumeDiceValues(dice, move.distance).getOrElse(
      throw new IllegalStateException("dice have not been consumed"))

  /** Rolled dice left after all moves, or None when a move uses a value that was not rolled. */
  private def remainingDiceAfter(moves: List[Move], dice: List[Int]): Option[List[Int]] =
    moves.foldLeft(Option(dice)) { (remaining, move) =>
      remaining.flatMap(consumeDiceValues(_, move.distance))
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
    Try(applyDiceMoves(moves, dice)).toOption.map(_ =>
      MoveOption(moves, moves.map(move => stepFor(playerId, move))))

  /** Complete legal plays that consume every rolled die. */
  private def fullTurnOptions(playerId: Int, dice: List[Int]): List[MoveOption] = {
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
    candidateMoveLists.distinct.flatMap(moves => validatedMoveOption(playerId, moves, dice))
  }

  /** Legal single-die moves offered only when no full-dice play exists. */
  private def partialTurnOptions(playerId: Int, dice: List[Int]): List[MoveOption] = {
    val startingSources = sourcesFor(this, playerId)
    val candidates = for {
      die <- dice.distinct
      source <- startingSources
      if monkeysAt(this, playerId, source).nonEmpty
    } yield List(moveFrom(playerId, source, 1, List(die)))
    candidates.distinct.flatMap(moves => validatedMoveOption(playerId, moves, dice))
  }

  /**
    * Every legal way for `playerId` to play `dice`, derived from the same rules
    * as `consumeDice`. Used by the move-selection interface.
    */
  def possibleTurnOptions(playerId: Int, dice: List[Int]): TurnOptions = {
    val isDouble = dice.length == 2 && dice.head == dice.last
    val allOnes = dice.nonEmpty && dice.forall(_ == 1)
    val kind = if (allOnes) "doubleOnes" else if (isDouble) "double" else "normal"
    val canAdvanceAll = allOnes && advanceAllHasMoves(playerId)
    val full = fullTurnOptions(playerId, dice)
    if (full.nonEmpty) {
      TurnOptions(dice, kind, advanceAll = canAdvanceAll, options = full)
    } else if (canAdvanceAll) {
      // Double 1s always have Advance All as their complete play.
      TurnOptions(dice, kind, advanceAll = true, options = Nil)
    } else if (allOnes) {
      // Advance All would move nothing, so there is no legal play at all.
      TurnOptions(dice, kind, advanceAll = false, options = Nil, stuck = true)
    } else {
      val partial = partialTurnOptions(playerId, dice)
      if (partial.nonEmpty) {
        TurnOptions(dice, kind, advanceAll = false, options = partial, partial = true)
      } else {
        TurnOptions(dice, kind, advanceAll = false, options = Nil, stuck = true)
      }
    }
  }

  def allMove(playerId: Int, distance: Int): List[Move] =
    allMovesMatching(playerId, None, None, distance)

  /**
    * One single-monkey move per monkey of `playerId` matching optional layer
    * and place filters. `distance` is honoured (the old implementation
    * hard-coded `List(1)`).
    */
  def allMovesMatching(playerId: Int,
                       layerFilter: Option[Int],
                       placeFilter: Option[Int],
                       distance: Int): List[Move] = {
    layers.zipWithIndex.reverse.flatMap {
      case (layer, layerIndex) =>
        if (layerFilter.exists(_ != layerIndex)) Nil
        else layer.zipWithIndex.reverse.flatMap {
          case (place, placeIndex) =>
            if (placeFilter.exists(_ != placeIndex)) Nil
            else for {
              monkey <- place.monkeys if monkey.playerId == playerId
              move = Move(playerId, Some(layerIndex), Some(placeIndex), 1, List(distance))
            } yield move
        }
    }.toList
  }

  private def advanceAllMoves(playerId: Int): List[Move] = {
    val moveOneOn: List[Move] =
      if (monkeyStarts(playerId).nonEmpty &&
        isMovable(List(monkeyStarts(playerId).head), layers(0)(entranceIndex(playerId)))) {
        List(Move(playerId, None, None, 1, List(1)))
      } else Nil
    val moveAllOne: List[Move] = allMove(playerId, 1)
    moveOneOn ++ moveAllOne
  }

  private def advanceAll(playerId: Int): Board =
    makePossibleMoves(advanceAllMoves(playerId))

  /** True when the double-1s Advance All action would actually move a piece. */
  private def advanceAllHasMoves(playerId: Int): Boolean = {
    val advanced = advanceAll(playerId)
    advanced.layers != layers || advanced.monkeyStarts != monkeyStarts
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

  private def checkWinners(): Unit = {
    if (hasWinner) {
      throw new IllegalStateException("game is already won")
    }
  }

  private def applyDecisions(diceDecisions: List[Move], diceRolls: List[Int]): Board = {
    if (diceDecisions.isEmpty) {
      if (diceRolls.nonEmpty && diceRolls.forall(_ == 1)) advanceAll(currentPlayer)
      else this
    } else {
      val decision = diceDecisions.head
      if (decision.playerId != currentPlayer) {
        throw new IllegalArgumentException("it is not player " + decision.playerId + "'s turn")
      }
      val remainingDecisions = diceDecisions.tail
      val remainingDice = extractDice(decision, diceRolls)
      if (diceRolls.length > diceCount && !diceRolls.forall(_ == 1)) {
        throw new IllegalStateException("cannot move more monkeys than the number of dice")
      } else if (remainingDecisions.isEmpty) {
        makeMove(decision)
      } else {
        makeMove(decision).applyDecisions(remainingDecisions, remainingDice)
      }
    }
  }

  /**
    * Apply moves and resolve the turn's dice policy. When the submitted moves
    * leave dice unused and no full-dice play existed, one banana card is
    * awarded immediately. Returns the resolved board and whether the card was
    * awarded for unused dice.
    */
  private def resolveDiceMoves(diceDecisions: List[Move], diceRolls: List[Int]): (Board, Boolean) = {
    val allOnes = diceRolls.nonEmpty && diceRolls.forall(_ == 1)
    if (diceDecisions.isEmpty) {
      if (allOnes) {
        val applied = applyDiceMoves(Nil, diceRolls)
        val moved = applied.layers != layers || applied.monkeyStarts != monkeyStarts
        if (moved) (applied, false)
        else if (possibleTurnOptions(currentPlayer, diceRolls).stuck) {
          (copy(bananaCards = bananaCards.award(currentPlayer)), true)
        } else {
          throw new IllegalArgumentException("moves are required while a legal play exists")
        }
      } else if (possibleTurnOptions(currentPlayer, diceRolls).stuck) {
        (copy(bananaCards = bananaCards.award(currentPlayer)), true)
      } else {
        throw new IllegalArgumentException("moves are required while a legal play exists")
      }
    } else {
      val fullPlayAvailable = fullTurnOptions(currentPlayer, diceRolls).nonEmpty ||
        (allOnes && advanceAllHasMoves(currentPlayer))
      val leftover = remainingDiceAfter(diceDecisions, diceRolls).getOrElse(
        throw new IllegalStateException("dice have not been consumed"))
      if (leftover.nonEmpty && fullPlayAvailable) {
        throw new IllegalStateException("you must use all rolled dice when a legal play exists")
      }
      val applied = applyDiceMoves(diceDecisions, diceRolls)
      if (leftover.nonEmpty) {
        val awarded = applied.copy(
          bananaCards = applied.bananaCards.award(applied.currentPlayer))
        (awarded, true)
      } else {
        (applied, false)
      }
    }
  }

  /**
    * Apply the moves for a dice roll and resolve bumps, but leave the turn
    * open so a player holding cards can play them after moving.
    */
  def applyDiceMoves(diceDecisions: List[Move], diceRolls: List[Int]): Board = {
    applyDecisions(diceDecisions, diceRolls).resolveBumps()
  }

  /**
    * Resolve a roll for which no legal move exists (including no legal
    * Advance All on double 1s): award one banana card and pause for card play
    * / End Turn, or finish immediately if there is no card to hold.
    */
  def claimStuckRoll(dice: List[Int]): Board = {
    checkWinners()
    val options = possibleTurnOptions(currentPlayer, dice)
    if (!options.stuck || options.options.nonEmpty || options.partial) {
      throw new IllegalStateException("a legal move exists for this roll")
    }
    val awarded = copy(bananaCards = bananaCards.award(currentPlayer))
    if (awarded.bananaCards.hand(currentPlayer).nonEmpty) awarded.pauseForCards()
    else awarded.finishTurn()
  }

  /**
    * Normal end-of-turn resolution, used by tests and any caller that wants
    * the turn to finish immediately (e.g. dice moves with an empty hand).
    */
  def consumeDice(diceDecisions: List[Move], diceRolls: List[Int]): Board = {
    if (hasWinner) {
      withSummitWinner
    } else if (diceDecisions.isEmpty && !diceRolls.forall(_ == 1)) {
      this
    } else {
      val (resolved, _) = resolveDiceMoves(diceDecisions, diceRolls)
      if (resolved.hasWinner) resolved else resolved.finishTurn()
    }
  }

  /**
    * Controller move resolution: if the current player still holds banana
    * cards after the moves resolve (including a card awarded for unused dice),
    * pause in the post-move card window; otherwise end the turn normally.
    * Filling the summit ends the game immediately without pausing or passing
    * the turn.
    */
  def consumeDiceOrPause(diceDecisions: List[Move], diceRolls: List[Int]): Board = {
    checkWinners()
    val (resolved, _) = resolveDiceMoves(diceDecisions, diceRolls)
    if (resolved.hasWinner) resolved
    else if (resolved.bananaCards.hand(resolved.currentPlayer).nonEmpty) resolved.pauseForCards()
    else resolved.finishTurn()
  }

  private def updatedLayer(layer: Vector[Place], newPlace: Place, placeIndex: Int): Vector[Place] = {
    layer.updated(placeIndex, newPlace)
  }

}

object Board {
  val AgentAccountPrefix = "__agent__:"
  val AgentDisplayName = "Banana Bot"

  def isAgentAccount(name: String): Boolean = name.startsWith(AgentAccountPrefix)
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
  val bananaSpaceSpacing = 6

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

  def pathLength(layers: Vector[Vector[Place]]): Int = layers.map(_.length).sum

  def pathIndex(layer: Int, place: Int, layers: Vector[Vector[Place]]): Int =
    layers.take(layer).map(_.length).sum + place

  def placeAtPathIndex(index: Int, layers: Vector[Vector[Place]]): Option[(Int, Int)] = {
    if (index < 0) None
    else {
      def locate(remaining: Int, layerIndex: Int): Option[(Int, Int)] = {
        if (layerIndex >= layers.length) None
        else if (remaining < layers(layerIndex).length) Some((layerIndex, remaining))
        else locate(remaining - layers(layerIndex).length, layerIndex + 1)
      }
      locate(index, 0)
    }
  }

  /**
    * Banana spaces: the first is one path step after the furthest-ahead
    * starting entrance (playerCount - 1's outer-layer entrance), then one
    * every [[bananaSpaceSpacing]] path spaces, stopping before the summit.
    */
  def bananaCardSpaces(layers: Vector[Vector[Place]]): Set[(Int, Int)] = {
    val playerCount = layers.headOption.map(_.length / sideLength(0)).getOrElse(0)
    val total = pathLength(layers)
    if (playerCount <= 0 || total <= 1) Set.empty
    else {
      val first = sideLength(0) * (playerCount - 1) + 1
      Iterator.iterate(first)(_ + bananaSpaceSpacing)
        .takeWhile(_ < total - 1)
        .flatMap(index => placeAtPathIndex(index, layers))
        .toSet
    }
  }

  def bananaCardSpaces(playerCount: Int): Set[(Int, Int)] =
    bananaCardSpaces(generateLayers(playerCount))
}
