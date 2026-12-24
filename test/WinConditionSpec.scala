import model._
import org.specs2.mutable.Specification

class WinConditionSpec extends Specification {

  private def baseBoard(maxStack: Int = 2,
                        activeCards: List[BananaCard] = Nil): Board = Board(
    "winTest",
    List(),
    LayerGenerator.generateLayers(4),
    List(
      (for (i <- 0 until 7) yield Monkey(0, 10 + i)).toList,
      (for (i <- 0 until 7) yield Monkey(1, 20 + i)).toList,
      (for (i <- 0 until 7) yield Monkey(2, 30 + i)).toList,
      (for (i <- 0 until 7) yield Monkey(3, 40 + i)).toList),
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

  private def swapCard: BananaCard =
    BananaCard(
      id = 7,
      name = "Switcheroo",
      text = "Swap two monkeys.",
      monkeyTalk = "swap targetPlayer:targetLayer:targetPlace:1 with otherPlayer:otherLayer:otherPlace:1",
      targets = 2,
      targetFilter = BananaCardTargetFilter.TwoAny)

  private def updraftCard: BananaCard =
    BananaCard(
      id = 4,
      name = "Updraft",
      text = "Slide up.",
      monkeyTalk = "slide targetPlayer:targetLayer:targetPlace:1 up",
      targets = 1,
      targetFilter = BananaCardTargetFilter.Own)

  "Summit win condition" should {

    "declare a winner only once the summit is full of one player's pieces" in {
      val board = boardWith()(
        (4, 3, List(Monkey(0, 10), Monkey(0, 11))))
      val first = board.applyMovesStrict(
        List(Move(0, Some(4), Some(3), 1, List(1))))
      val second = first.applyMovesStrict(
        List(Move(0, Some(4), Some(3), 1, List(1))))
      (first.layers(5)(0).monkeys.map(_.playerId) must equalTo(List(0))) and
        (first.hasWinner must beFalse) and
        (first.winnerId must beNone) and
        (second.layers(5)(0).monkeys.map(_.playerId) must equalTo(List(0, 0))) and
        (second.hasWinner must beTrue) and
        (second.winnerId must beSome(0)) and
        (second.winner() must equalTo(0))
    }

    "not declare a winner for a summit holding mixed ownership" in {
      val board = boardWith()(
        (5, 0, List(Monkey(0, 10), Monkey(1, 20))))
      (board.hasWinner must beFalse) and
        (board.winnerId must beNone) and
        (board.winner() must equalTo(-1))
    }

    "block other players from landing on a full own summit" in {
      val board = boardWith()(
        (5, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (4, 3, List(Monkey(1, 20))))
      (board.hasWinner must beTrue) and
        (board.winner() must equalTo(0)) and
        (board.applyMovesStrict(
          List(Move(1, Some(4), Some(3), 1, List(1)))) must throwAn[IllegalArgumentException])
    }

    "detect a win created by a bump clearing the summit" in {
      val board = boardWith()(
        (5, 0, List(Monkey(0, 10), Monkey(1, 20))),
        (4, 3, List(Monkey(0, 11))))
      val won = board.applyMovesStrict(
        List(Move(0, Some(4), Some(3), 1, List(1))))
      (won.layers(5)(0).monkeys.map(_.monkeyId).toSet must equalTo(Set(10, 11))) and
        (won.layers(4)(0).monkeys.map(_.monkeyId) must equalTo(List(20))) and
        (won.winnerId must beSome(0))
    }

    "require capacity three on a larger maxStack board" in {
      val board = boardWith(maxStack = 3)(
        (5, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (4, 3, List(Monkey(0, 12))))
      val won = board.applyMovesStrict(
        List(Move(0, Some(4), Some(3), 1, List(1))))
      (board.winnerId must beNone) and
        (won.layers(5)(0).monkeys.map(_.playerId) must equalTo(List(0, 0, 0))) and
        (won.winnerId must beSome(0))
    }

    "win immediately when a card moves the filling piece onto the summit" in {
      val board = boardWith(activeCards = List(updraftCard.copy(owner = Some(0))))(
        (5, 0, List(Monkey(0, 10))),
        (4, 3, List(Monkey(0, 11))))
      val played = board.playBananaCard(0, 4, List(11))
      (played.layers(5)(0).monkeys.map(_.playerId) must equalTo(List(0, 0))) and
        (played.winnerId must beSome(0)) and
        (played.awaitingEndTurn must beFalse) and
        (played.extraRoll must beFalse) and
        (played.pieceMotions.map(_.style) must contain("slideUp"))
    }

    "win when a swap fills the summit with own pieces" in {
      val board = boardWith(activeCards = List(swapCard.copy(owner = Some(0))))(
        (5, 0, List(Monkey(0, 10), Monkey(1, 20))),
        (0, 0, List(Monkey(0, 11))))
      val played = board.playBananaCard(0, 7, List(11, 20))
      (played.layers(5)(0).monkeys.map(_.playerId) must equalTo(List(0, 0))) and
        (played.winnerId must beSome(0)) and
        (played.pieceMotions.map(_.style) must contain("swap"))
    }

    "win via a dice move when the filling move uses the roll" in {
      val board = boardWith()(
        (5, 0, List(Monkey(0, 10))),
        (4, 3, List(Monkey(0, 11))))
      val won = board.consumeDiceOrPause(
        List(Move(0, Some(4), Some(3), 1, List(1))), List(1))
      (won.winnerId must beSome(0)) and
        (won.awaitingEndTurn must beFalse) and
        (won.currentPlayer must equalTo(0)) and
        (won.turnIndex must equalTo(0))
    }

    "treat a maxStack of one as filled by a single own piece" in {
      val board = boardWith(maxStack = 1)(
        (4, 3, List(Monkey(0, 10))))
      val won = board.applyMovesStrict(
        List(Move(0, Some(4), Some(3), 1, List(1))))
      (won.layers(5)(0).monkeys.map(_.playerId) must equalTo(List(0))) and
        (won.winnerId must beSome(0))
    }

    "lock the game once won" in {
      val board = boardWith()(
        (5, 0, List(Monkey(0, 10), Monkey(0, 11))))
      val ended = board.finishTurn()
      (board.consumeDiceOrPause(Nil, List(1, 1)) must throwAn[IllegalStateException]) and
        (board.playBananaCard(0, 1, Nil) must throwAn[IllegalStateException]) and
        (ended.turnIndex must equalTo(board.turnIndex)) and
        (ended.currentPlayer must equalTo(board.currentPlayer)) and
        (ended.winnerId must beSome(0)) and
        (ended.awaitingEndTurn must beFalse)
    }
  }
}

