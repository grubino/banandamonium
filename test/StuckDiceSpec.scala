import model._
import org.specs2.mutable.Specification

class StuckDiceSpec extends Specification {

  private def card(id: Int, owner: Option[Int] = None): BananaCard =
    BananaCard(id = id, name = s"Card $id", text = "Test card.", monkeyTalk = "roll again", owner = owner)

  private def deckCards(count: Int, start: Int = 100): List[BananaCard] =
    (0 until count).map(index => card(start + index)).toList

  private def baseBoard: Board = Board(
    "stuckTest",
    List(),
    LayerGenerator.generateLayers(4),
    List(
      (for (i <- 0 to 6; monkey = Monkey(0, 10 + i)) yield monkey).toList,
      (for (i <- 0 to 6; monkey = Monkey(1, 20 + i)) yield monkey).toList,
      (for (i <- 0 to 6; monkey = Monkey(2, 30 + i)) yield monkey).toList,
      (for (i <- 0 to 6; monkey = Monkey(3, 40 + i)) yield monkey).toList),
    maxStack = 2,
    diceCount = 2,
    currentPlayer = 0,
    turnIndex = 0,
    playerCount = 4,
    bananaCards = BananaCards(deckCards(5), Nil, Nil))

  /** Place the given monkeys and clear the rest of player 0's camp. */
  private def boardWithOnly(placements: ((Int, Int, List[Monkey]))*): Board = {
    val board = baseBoard
    val layers = placements.foldLeft(board.layers) {
      case (acc, (layerIndex, placeIndex, monkeys)) =>
        acc.updated(layerIndex,
          acc(layerIndex).updated(placeIndex, acc(layerIndex)(placeIndex).addMonkeys(monkeys)))
    }
    val placedIds = placements.flatMap(_._3.map(_.monkeyId)).toSet
    val monkeyStarts = board.monkeyStarts.zipWithIndex.map {
      case (monkeys, playerId) if playerId == 0 => Nil
      case (monkeys, _) => monkeys.filterNot(m => placedIds.contains(m.monkeyId))
    }
    board.copy(layers = layers, monkeyStarts = monkeyStarts)
  }

  /**
   * Player 0 has one monkey at (0,14) and opponents block (1,5). On a [2,5]
   * roll the sum-7 move is blocked, but moving by 2 to (1,0) or by 5 to (1,3)
   * is legal: partial options only.
   */
  private def partialOnlyBoard: Board = boardWithOnly(
    (0, 14, List(Monkey(0, 10))),
    (1, 5, List(Monkey(1, 20), Monkey(1, 21)))
  )

  /**
   * Player 0 has one monkey at (0,14), and (1,1), (1,2), (1,5) are blocked.
   * On a [3,4] roll neither the sum nor either single die can move it.
   */
  private def stuckBoard: Board = boardWithOnly(
    (0, 14, List(Monkey(0, 10))),
    (1, 1, List(Monkey(1, 20), Monkey(1, 21))),
    (1, 2, List(Monkey(1, 22), Monkey(1, 23))),
    (1, 5, List(Monkey(1, 24), Monkey(1, 25)))
  )

  private def doubleOnesMovingBoard: Board = boardWithOnly(
    (0, 0, List(Monkey(0, 10)))
  )

  private def doubleOnesStuckBoard: Board = boardWithOnly(
    (5, 0, List(Monkey(0, 10)))
  )

  "Stuck dice options" should {

    "offer partial single-die moves when no full-dice play exists" in {
      val board = partialOnlyBoard
      val options = board.possibleTurnOptions(0, List(2, 5))
      val moves = options.options.map(_.moves)
      (options.partial must beTrue) and
        (options.stuck must beFalse) and
        (options.advanceAll must beFalse) and
        (moves must contain(List(Move(0, Some(0), Some(14), 1, List(2))))) and
        (moves must contain(List(Move(0, Some(0), Some(14), 1, List(5))))) and
        (moves must haveLength(2)) and
        (options.options.flatMap(_.steps).map(_.die).toSet must equalTo(Set(Some(2), Some(5)))) and
        (options.options.flatMap(_.steps).map(_.target).toSet must equalTo(
          Set(PlaceRef(1, 0), PlaceRef(1, 3))))
    }

    "offer partial single-die moves for a blocked double as well" in {
      val board = boardWithOnly((0, 14, List(Monkey(0, 10))))
      val options = board.possibleTurnOptions(0, List(2, 2))
      (options.partial must beTrue) and
        (options.kind must equalTo("double")) and
        (options.stuck must beFalse) and
        (options.options.map(_.moves) must equalTo(
          List(List(Move(0, Some(0), Some(14), 1, List(2))))))
    }

    "mark the roll stuck when neither a full nor a partial move exists" in {
      val options = stuckBoard.possibleTurnOptions(0, List(3, 4))
      (options.partial must beFalse) and
        (options.stuck must beTrue) and
        (options.options must beEmpty) and
        (options.advanceAll must beFalse)
    }

    "keep full-dice options first and do not offer partial moves when a full play exists" in {
      val options = baseBoard.possibleTurnOptions(0, List(3, 4))
      (options.partial must beFalse) and
        (options.stuck must beFalse) and
        (options.options must haveLength(3))
    }

    "treat double 1s Advance All as full use when it moves something" in {
      val options = doubleOnesMovingBoard.possibleTurnOptions(0, List(1, 1))
      (options.advanceAll must beTrue) and
        (options.stuck must beFalse) and
        (options.partial must beFalse)
    }

    "mark double 1s stuck when Advance All would move nothing" in {
      val options = doubleOnesStuckBoard.possibleTurnOptions(0, List(1, 1))
      (options.advanceAll must beFalse) and
        (options.stuck must beTrue) and
        (options.options must beEmpty)
    }
  }

  "Stuck dice resolution" should {

    "award one card and pause after a partial move" in {
      val board = partialOnlyBoard
      val resolved = board.consumeDiceOrPause(
        List(Move(0, Some(0), Some(14), 1, List(2))),
        List(2, 5))
      (resolved.layers(1)(0).monkeys.map(_.monkeyId) must equalTo(List(10))) and
        (resolved.layers(0)(14).monkeys must beEmpty) and
        (resolved.bananaCards.hand(0).map(_.id) must equalTo(List(100))) and
        (resolved.awaitingEndTurn must beTrue) and
        (resolved.currentPlayer must equalTo(0)) and
        (resolved.turnIndex must equalTo(0))
    }

    "award the stuck card in addition to landing on a banana space" in {
      val board = boardWithOnly(
        (0, 11, List(Monkey(0, 10))),
        (1, 2, List(Monkey(1, 20), Monkey(1, 21)))
      )
      val resolved = board.consumeDiceOrPause(
        List(Move(0, Some(0), Some(11), 1, List(2))),
        List(2, 5))
      (resolved.layers(0)(13).monkeys.map(_.monkeyId) must equalTo(List(10))) and
        (resolved.bananaCards.hand(0).map(_.id) must equalTo(List(100, 101))) and
        (resolved.awaitingEndTurn must beTrue)
    }

    "reject a partial move when a full-dice play exists" in {
      baseBoard.consumeDiceOrPause(
        List(Move(0, None, None, 1, List(3))),
        List(3, 4)) must throwAn[IllegalStateException]
    }

    "reject moves whose die values were not rolled" in {
      (baseBoard.consumeDiceOrPause(
        List(Move(0, None, None, 1, List(5))), List(2, 3)) must throwAn[IllegalStateException]) and
        (baseBoard.consumeDiceOrPause(
          List(Move(0, None, None, 1, List(2)), Move(0, None, None, 1, List(5))),
          List(2, 3)) must throwAn[IllegalStateException]) and
        (baseBoard.bananaCards.hand(0) must beEmpty)
    }

    "not award a card when the full dice are consumed" in {
      val resolved = baseBoard.consumeDiceOrPause(
        List(Move(0, None, None, 1, List(2, 3))),
        List(2, 3))
      (resolved.bananaCards.hand(0) must beEmpty) and
        (resolved.awaitingEndTurn must beFalse) and
        (resolved.currentPlayer must equalTo(1)) and
        (resolved.turnIndex must equalTo(1))
    }

    "award a card and pause for a zero-move stuck claim" in {
      val claimed = stuckBoard.claimStuckRoll(List(3, 4))
      (claimed.bananaCards.hand(0).map(_.id) must equalTo(List(100))) and
        (claimed.awaitingEndTurn must beTrue) and
        (claimed.currentPlayer must equalTo(0)) and
        (claimed.turnIndex must equalTo(0)) and
        (claimed.playBananaCard(0, 100, Nil).extraRoll must beTrue)
    }

    "reject a stuck claim when a legal move exists" in {
      (partialOnlyBoard.claimStuckRoll(List(2, 5)) must throwAn[IllegalStateException]) and
        (baseBoard.claimStuckRoll(List(3, 4)) must throwAn[IllegalStateException])
    }

    "respect the seven-card hand limit on a stuck award" in {
      val held = (0 until 7).map(index => card(200 + index, Some(0))).toList
      val board = stuckBoard.copy(
        bananaCards = BananaCards(List(card(100)), held, Nil))
      val claimed = board.claimStuckRoll(List(3, 4))
      (claimed.bananaCards.hand(0) must haveLength(7)) and
        (claimed.bananaCards.deck must beEmpty) and
        (claimed.bananaCards.discard.map(_.id) must equalTo(List(100))) and
        (claimed.awaitingEndTurn must beTrue)
    }

    "not award a stuck card for double 1s when Advance All moves a monkey" in {
      val resolved = doubleOnesMovingBoard.consumeDiceOrPause(Nil, List(1, 1))
      (resolved.layers(0)(1).monkeys.map(_.monkeyId) must equalTo(List(10))) and
        (resolved.bananaCards.hand(0) must beEmpty) and
        (resolved.currentPlayer must equalTo(1)) and
        (resolved.turnIndex must equalTo(1))
    }

    "award a stuck card for double 1s when Advance All moves nothing" in {
      val board = doubleOnesStuckBoard
      val claimed = board.claimStuckRoll(List(1, 1))
      val resolved = board.consumeDiceOrPause(Nil, List(1, 1))
      (claimed.bananaCards.hand(0).map(_.id) must equalTo(List(100))) and
        (claimed.awaitingEndTurn must beTrue) and
        (resolved.bananaCards.hand(0).map(_.id) must equalTo(List(100))) and
        (resolved.awaitingEndTurn must beTrue) and
        (resolved.currentPlayer must equalTo(0))
    }
  }
}
