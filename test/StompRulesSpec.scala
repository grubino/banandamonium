import model._
import org.specs2.mutable.Specification

class StompRulesSpec extends Specification {

  private val bunchUp = BananaDeck.cards.find(_.name == "Bunch Up").get

  private def baseBoard(maxStack: Int = 2,
                        activeCards: List[BananaCard] = Nil): Board = Board(
    "stompTest",
    List(),
    LayerGenerator.generateLayers(4),
    List(
      (for (i <- 0 to 6; monkey = Monkey(0, 10 + i)) yield monkey).toList,
      (for (i <- 0 to 6; monkey = Monkey(1, 20 + i)) yield monkey).toList,
      (for (i <- 0 to 6; monkey = Monkey(2, 30 + i)) yield monkey).toList,
      (for (i <- 0 to 6; monkey = Monkey(3, 40 + i)) yield monkey).toList),
    maxStack = maxStack,
    diceCount = 2,
    currentPlayer = 0,
    turnIndex = 0,
    playerCount = 4,
    bananaCards = BananaCards(Nil, activeCards, Nil))

  private def boardWith(maxStack: Int = 2,
                        activeCards: List[BananaCard] = Nil)
                       (placements: ((Int, Int, List[Monkey]))*): Board = {
    val board = baseBoard(maxStack, activeCards)
    val layers = placements.foldLeft(board.layers) {
      case (acc, (layerIndex, placeIndex, monkeys)) =>
        acc.updated(layerIndex,
          acc(layerIndex).updated(placeIndex, acc(layerIndex)(placeIndex).addMonkeys(monkeys)))
    }
    val placedIds = placements.flatMap(_._3.map(_.monkeyId)).toSet
    val monkeyStarts = board.monkeyStarts.map(ms => ms.filterNot(m => placedIds.contains(m.monkeyId)))
    board.copy(layers = layers, monkeyStarts = monkeyStarts)
  }

  private def stackMove: Move =
    Move(0, Some(1), Some(0), 2, List(2, 2))

  private def handBoard(maxStack: Int = 2)(placements: ((Int, Int, List[Monkey]))*): Board =
    boardWith(maxStack, List(bunchUp.copy(owner = Some(0))))(placements: _*)

  "General stomp legality for grouped moves" should {

    "allow a two-monkey stack to stomp a full space containing an own monkey and an opponent" in {
      val board = boardWith()(
        (1, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (1, 4, List(Monkey(0, 12), Monkey(1, 20))))
      val moved = board.applyMovesStrict(List(stackMove))
      (moved.layers(1)(4).monkeys.map(_.monkeyId).toSet must equalTo(Set(10, 11))) and
        (moved.layers(1)(0).monkeys must beEmpty) and
        (moved.layers(0)(4).monkeys.map(_.monkeyId).toSet must equalTo(Set(12, 20)))
    }

    "block a two-monkey stack from overflowing onto only own monkeys" in {
      val board = boardWith()(
        (1, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (1, 4, List(Monkey(0, 12))))
      board.applyMovesStrict(List(stackMove)) must throwAn[IllegalArgumentException]
    }

    "still block a two-monkey stack when only one of two opponents could not be stomped" in {
      val board = boardWith()(
        (1, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (1, 4, List(Monkey(1, 20), Monkey(1, 21))))
      board.applyMovesStrict(List(stackMove)) must throwAn[IllegalArgumentException]
    }

    "generalise the one-fits-plus-opponent rule to maxStack 3" in {
      val board = boardWith(maxStack = 3)(
        (1, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (1, 4, List(Monkey(0, 12), Monkey(1, 20))))
      val moved = board.applyMovesStrict(List(stackMove))
      (moved.layers(1)(4).monkeys.map(_.monkeyId).toSet must equalTo(Set(10, 11, 12))) and
        (moved.layers(0)(4).monkeys.map(_.monkeyId).toSet must equalTo(Set(20)))
    }

    "allow a group stomp into one free slot over two opponents on maxStack 3" in {
      val board = boardWith(maxStack = 3)(
        (1, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (1, 4, List(Monkey(1, 20), Monkey(1, 21))))
      val moved = board.applyMovesStrict(List(stackMove))
      val landed = moved.layers(1)(4).monkeys.map(_.monkeyId).toSet
      (landed must equalTo(Set(10, 11, 21))) and
        (moved.layers(0)(4).monkeys.map(_.monkeyId) must equalTo(List(20)))
    }

    "block a group move when no moving monkey could fit even with an opponent present" in {
      val board = boardWith(maxStack = 3)(
        (1, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (1, 4, List(Monkey(1, 20), Monkey(1, 21), Monkey(0, 12))))
      board.applyMovesStrict(List(stackMove)) must throwAn[IllegalArgumentException]
    }
  }

  "Bunch Up with two monkeys from the same space" should {

    "declare that same-place targets are allowed" in {
      (bunchUp.allowSamePlaceTargets must beTrue) and
        (BananaDeck.cards.find(_.name == "Switcheroo").get.allowSamePlaceTargets must beFalse) and
        (BananaDeck.cards.find(_.name == "Monkey See").get.allowSamePlaceTargets must beFalse)
    }

    "move both monkeys forward from the same source into an empty space" in {
      val board = handBoard()(
        (0, 0, List(Monkey(0, 10), Monkey(0, 11))))
      val played = board.playBananaCard(0, bunchUp.id, List(10, 11))
      (played.layers(0)(2).monkeys.map(_.monkeyId).toSet must equalTo(Set(10, 11))) and
        (played.layers(0)(0).monkeys must beEmpty) and
        (played.bananaCards.hand(0) must beEmpty) and
        (played.bananaCards.discard.map(_.id) must equalTo(List(bunchUp.id)))
    }

    "stomp an opponent when both land on the same target" in {
      val board = handBoard()(
        (0, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (0, 2, List(Monkey(1, 20))))
      val played = board.playBananaCard(0, bunchUp.id, List(10, 11))
      (played.layers(0)(2).monkeys.map(_.monkeyId).toSet must equalTo(Set(10, 11))) and
        (played.layers(0)(0).monkeys must beEmpty) and
        (played.monkeyStarts(1).exists(_.monkeyId == 20) must beTrue)
    }

    "stomp and clear a full target containing an own monkey and an opponent" in {
      val board = handBoard()(
        (0, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (0, 2, List(Monkey(0, 12), Monkey(1, 20))))
      val played = board.playBananaCard(0, bunchUp.id, List(10, 11))
      (played.layers(0)(2).monkeys.map(_.monkeyId).toSet must equalTo(Set(10, 11))) and
        (played.monkeyStarts(0).exists(_.monkeyId == 12) must beTrue) and
        (played.monkeyStarts(1).exists(_.monkeyId == 20) must beTrue)
    }

    "reject the pair when no moving monkey could fit on a full opponent stack" in {
      val board = handBoard()(
        (0, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (0, 2, List(Monkey(1, 20), Monkey(1, 21))))
      (board.playBananaCard(0, bunchUp.id, List(10, 11)) must throwAn[IllegalArgumentException]) and
        (board.bananaCards.hand(0).map(_.id) must equalTo(List(bunchUp.id))) and
        (board.layers(0)(2).monkeys.map(_.monkeyId).toSet must equalTo(Set(20, 21)))
    }

    "work on a maxStack 3 board with one free slot and an opponent present" in {
      val board = handBoard(maxStack = 3)(
        (0, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (0, 2, List(Monkey(0, 12), Monkey(1, 20))))
      val played = board.playBananaCard(0, bunchUp.id, List(10, 11))
      (played.layers(0)(2).monkeys.map(_.monkeyId).toSet must equalTo(Set(10, 11, 12))) and
        (played.layers(0)(0).monkeys must beEmpty) and
        (played.monkeyStarts(1).exists(_.monkeyId == 20) must beTrue)
    }
  }
}
