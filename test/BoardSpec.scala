import model._
import org.specs2.mutable.Specification

/**
 * Created by greg.rubino on 10/9/15.
 */
class BoardSpec extends Specification {

  def testBoard: Board = {
    model.Board(
      "testGame",
      List(),
      LayerGenerator.generateLayers(4),
      List(
        (for(i <- 0 to 6; monkey = Monkey(0, 10+i)) yield monkey).toList,
        (for(i <- 0 to 6; monkey = Monkey(1, 20+i)) yield monkey).toList,
        (for(i <- 0 to 6; monkey = Monkey(2, 30+i)) yield monkey).toList,
        (for(i <- 0 to 6; monkey = Monkey(3, 40+i)) yield monkey).toList),
      maxStack = 2, diceCount = 2, currentPlayer = 0, turnIndex = 0, playerCount = 4,
      BananaCards(List(), List(), List()))
  }

  def boardWith(currentPlayer: Int)(placements: ((Int, Int, List[Monkey]))*): Board = {
    val board = testBoard
    val layers = placements.foldLeft(board.layers) {
      case (acc, (layerIndex, placeIndex, monkeys)) =>
        acc.updated(layerIndex, acc(layerIndex).updated(placeIndex, acc(layerIndex)(placeIndex).addMonkeys(monkeys)))
    }
    val placedIds = placements.flatMap(_._3.map(_.monkeyId)).toSet
    val monkeyStarts = board.monkeyStarts.map(_.filterNot(m => placedIds.contains(m.monkeyId)))
    board.copy(layers = layers, monkeyStarts = monkeyStarts, currentPlayer = currentPlayer)
  }

  "Board" should {
    "allow valid moves and return correct board" in {
      val board = testBoard.consumeDice(List(Move(0, None, None, 1, List(2, 2))), List(2, 2))
      (board.layers(0)(3).monkeys must haveLength(1)) and
        (board.monkeyStarts.head.length must equalTo(6))
    }
    "prevent players from moving out of turn" in {
      testBoard.consumeDice(List(Move(1, None, None, 1, List(2, 2))), List(2, 2)) must throwAn[IllegalArgumentException]
    }
    "move the specific monkey requested in monkeyIds" in {
      val board = testBoard.consumeDice(
        List(Move(0, None, None, 1, List(2, 2), Some(List(15)))),
        List(2, 2))
      (board.layers(0)(3).monkeys.map(_.monkeyId) must equalTo(List(15))) and
        (board.monkeyStarts.head.map(_.monkeyId) must not(contain(15)))
    }
    "prevent moving of non existent monkeys" in {
      testBoard.consumeDice(List(Move(0, Some(0), Some(0), 1, List(2, 2))), List(2, 2)) must throwAn[IllegalArgumentException]
    }
    "prevent monkeys from moving more than the dice values" in {
      testBoard.consumeDice(List(Move(0, None, None, 1, List(4, 4))), List(2, 2)) must throwAn[IllegalStateException]
    }
    "prevent monkeys from move to positions that are already at capacity when no bump is possible" in {
      (testBoard.
        consumeDice(List(Move(0, None, None, 2, List(1, 1))), List(1, 1)).
        consumeDice(List(Move(1, None, None, 1, List(6, 6, 1))), List(6, 6, 1)) must throwAn[IllegalStateException]) and
        (testBoard.consumeDice(List(
          Move(0, None, None, 1, List(1)), Move(0, None, None, 1, List(1)),
          Move(0, None, None, 1, List(1))), List(1, 1, 1)) must throwAn[IllegalStateException])
    }
    "allow monkeys to bump other monkeys out of positions that are at capacity" in {
      val board = testBoard.
        consumeDice(List(Move(0, None, None, 1, List(2, 3))), List(2, 3)).
        consumeDice(List(Move(1, None, None, 1, List(1)), Move(1, None, None, 1, List(1))), List(1, 1))
      (board.layers(0)(4).monkeys must haveLength(2)) and
        (board.layers(0)(4).monkeys.forall(_.playerId == 1)) and
        (board.monkeyStarts.head.length must equalTo(7)) and
        (board.monkeyStarts(1).length must equalTo(5))
    }
    "allow monkeys to bump other monkeys down a layer" in {
      val board = boardWith(1)(
        (1, 4, List(Monkey(0, 10))),
        (1, 3, List(Monkey(1, 20), Monkey(1, 21)))
      ).consumeDice(
        List(Move(1, Some(1), Some(3), 1, List(1)), Move(1, Some(1), Some(3), 1, List(1))),
        List(1, 1))
      (board.layers(1)(4).monkeys must haveLength(2)) and
        (board.layers(1)(4).monkeys.forall(_.playerId == 1)) and
        (board.layers(0)(4).monkeys.headOption.map(_.playerId) must beSome(0))
    }
    "start each player at a different entrance on the outermost layer" in {
      val entrances = (0 until 4).map { playerId =>
        val moved = testBoard.copy(currentPlayer = playerId)
          .consumeDice(List(Move(playerId, None, None, 1, List(1))), List(1))
        (moved.layers(0).indexWhere(_.monkeys.exists(_.playerId == playerId)),
          moved.monkeyStarts(playerId).length)
      }
      entrances must equalTo(List((0, 6), (4, 6), (8, 6), (12, 6)))
    }
    "advance to the next layer at the same seam for every player" in {
      val lastPlace = testBoard.layers(0).length - 1
      val results = (0 until 4).map { playerId =>
        val monkey = testBoard.monkeyStarts(playerId).head
        val moved = boardWith(playerId)((0, lastPlace, List(monkey))).consumeDice(
          List(Move(playerId, Some(0), Some(lastPlace), 1, List(1))), List(1))
        (moved.layers(1)(0).monkeys.exists(_.playerId == playerId),
          moved.layers(0)(0).monkeys.isEmpty)
      }
      results must equalTo(List.fill(4)((true, true)))
    }
    "preserve the relative lower-layer position when a monkey is stomped down" in {
      val board = boardWith(1)(
        (2, 5, List(Monkey(0, 10))),
        (2, 4, List(Monkey(1, 20), Monkey(1, 21)))
      ).consumeDice(
        List(Move(1, Some(2), Some(4), 1, List(1)), Move(1, Some(2), Some(4), 1, List(1))),
        List(1, 1))
      (board.layers(2)(5).monkeys.map(_.playerId) must equalTo(List(1, 1))) and
        (board.layers(1)(7).monkeys.map(_.playerId) must equalTo(List(0)))
    }
    "allow monkey stacking when doubles are rolled" in {
      testBoard.consumeDice(List(Move(0, None, None, 2, List(2, 2))), List(2, 2)).layers(0)(3).monkeys must haveLength(2)
    }
    "prevent monkey stacking when doubles are not rolled" in {
      testBoard.consumeDice(List(Move(0, None, None, 2, List(2, 3))), List(2, 3)) must throwAn[IllegalStateException]
    }
    "prevent monkey stacking higher than maxStack" in {
      testBoard.consumeDice(List(Move(0, None, None, 3, List(2, 2, 2))), List(2, 2, 2)) must throwAn[IllegalStateException]
    }
    "enumerate legal options for a normal roll" in {
      val options = testBoard.possibleTurnOptions(0, List(3, 4))
      val sumMove = Move(0, None, None, 1, List(3, 4))
      val threeThenFour = List(Move(0, None, None, 1, List(3)), Move(0, None, None, 1, List(4)))
      val fourThenThree = List(Move(0, None, None, 1, List(4)), Move(0, None, None, 1, List(3)))
      (options.kind must equalTo("normal")) and
        (options.advanceAll must beFalse) and
        (options.options.map(_.moves).toSet must equalTo(Set(List(sumMove), threeThenFour, fourThenThree))) and
        (options.options.find(_.moves == List(sumMove)).get.steps must equalTo(List(
          MoveStep(None, PlaceRef(0, 6), 1, 7, None)))) and
        (options.options.find(_.moves == threeThenFour).get.steps must equalTo(List(
          MoveStep(None, PlaceRef(0, 2), 1, 3, Some(3)),
          MoveStep(None, PlaceRef(0, 3), 1, 4, Some(4))))) and
        (options.options.find(_.moves == fourThenThree).get.steps must equalTo(List(
          MoveStep(None, PlaceRef(0, 3), 1, 4, Some(4)),
          MoveStep(None, PlaceRef(0, 2), 1, 3, Some(3)))))
    }
    "enumerate legal options for a double" in {
      val options = testBoard.possibleTurnOptions(0, List(2, 2))
      val stackMove = Move(0, None, None, 2, List(2, 2))
      val twoSingles = List(Move(0, None, None, 1, List(2)), Move(0, None, None, 1, List(2)))
      (options.kind must equalTo("double")) and
        (options.advanceAll must beFalse) and
        (options.options.map(_.moves).toSet must equalTo(Set(List(stackMove), twoSingles))) and
        (options.options.find(_.moves == List(stackMove)).get.steps must equalTo(List(
          MoveStep(None, PlaceRef(0, 3), 2, 4, None)))) and
        (options.options.find(_.moves == twoSingles).get.steps must equalTo(List(
          MoveStep(None, PlaceRef(0, 1), 1, 2, Some(2)),
          MoveStep(None, PlaceRef(0, 1), 1, 2, Some(2)))))
    }
    "enumerate legal options for double ones" in {
      val options = testBoard.possibleTurnOptions(0, List(1, 1))
      val onePieceTwo = Move(0, None, None, 1, List(1, 1))
      val twoPieceTwo = Move(0, None, None, 2, List(1, 1))
      val twoSingles = List(Move(0, None, None, 1, List(1)), Move(0, None, None, 1, List(1)))
      (options.kind must equalTo("doubleOnes")) and
        (options.advanceAll must beTrue) and
        (options.options.map(_.moves).toSet must equalTo(Set(List(onePieceTwo), List(twoPieceTwo), twoSingles))) and
        (options.options.find(_.moves == List(onePieceTwo)).get.steps must equalTo(List(
          MoveStep(None, PlaceRef(0, 1), 1, 2, None)))) and
        (options.options.find(_.moves == List(twoPieceTwo)).get.steps must equalTo(List(
          MoveStep(None, PlaceRef(0, 1), 2, 2, None)))) and
        (options.options.find(_.moves == twoSingles).get.steps must equalTo(List(
          MoveStep(None, PlaceRef(0, 0), 1, 1, Some(1)),
          MoveStep(None, PlaceRef(0, 0), 1, 1, Some(1)))))
    }
    "advance all monkeys on double ones, skipping blocked advances" in {
      val board = boardWith(0)(
        (0, 0, List(Monkey(0, 10))),
        (0, 1, List(Monkey(1, 20), Monkey(1, 21))),
        (0, 5, List(Monkey(0, 11)))
      ).consumeDice(Nil, List(1, 1))
      (board.layers(0)(0).monkeys.map(_.monkeyId).toSet must equalTo(Set(10, 12))) and
        (board.layers(0)(1).monkeys.map(_.monkeyId) must equalTo(List(20, 21))) and
        (board.layers(0)(5).monkeys must beEmpty) and
        (board.layers(0)(6).monkeys.map(_.monkeyId) must equalTo(List(11))) and
        (board.monkeyStarts(0).length must equalTo(4)) and
        (board.currentPlayer must equalTo(1)) and
        (board.turnIndex must equalTo(1))
    }
    "keep advancing after skipping a blocked advance on double ones" in {
      val board = boardWith(0)(
        (0, 0, List(Monkey(0, 10))),
        (0, 2, List(Monkey(0, 11))),
        (0, 3, List(Monkey(1, 20), Monkey(1, 21)))
      ).consumeDice(Nil, List(1, 1))
      (board.layers(0)(0).monkeys.map(_.monkeyId) must equalTo(List(12))) and
        (board.layers(0)(1).monkeys.map(_.monkeyId) must equalTo(List(10))) and
        (board.layers(0)(2).monkeys.map(_.monkeyId) must equalTo(List(11))) and
        (board.layers(0)(3).monkeys.map(_.monkeyId) must equalTo(List(20, 21))) and
        (board.monkeyStarts(0).length must equalTo(4))
    }
    "skip monkeys that cannot advance past the fig tree on double ones" in {
      val board = boardWith(0)(
        (5, 0, List(Monkey(0, 10))),
        (0, 5, List(Monkey(0, 11)))
      ).consumeDice(Nil, List(1, 1))
      (board.layers(5)(0).monkeys.map(_.monkeyId) must equalTo(List(10))) and
        (board.layers(0)(6).monkeys.map(_.monkeyId) must equalTo(List(11))) and
        (board.layers(0)(0).monkeys.map(_.monkeyId) must equalTo(List(12))) and
        (board.currentPlayer must equalTo(1)) and
        (board.turnIndex must equalTo(1))
    }
    "omit illegal stack options but allow stomping a smaller stack" in {
      val stackMove = List(Move(0, Some(1), Some(0), 2, List(2, 2)))
      val blocked = boardWith(0)(
        (1, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (1, 4, List(Monkey(1, 20), Monkey(2, 30)))
      ).possibleTurnOptions(0, List(2, 2))
      val stomp = boardWith(0)(
        (1, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (1, 4, List(Monkey(1, 20)))
      ).possibleTurnOptions(0, List(2, 2))
      (blocked.options.map(_.moves).contains(stackMove) must beFalse) and
        (stomp.options.map(_.moves).contains(stackMove) must beTrue) and
        (stomp.options.find(_.moves == stackMove).get.steps must equalTo(List(
          MoveStep(Some(PlaceRef(1, 0)), PlaceRef(1, 4), 2, 4, None))))
    }
    "allow monkeytalk to move a single monkey forward" in {
      val lingo = new MonkeyTalk(
        testBoard.consumeDice(List(Move(0, None, None, 1, List(2, 3))), List(2, 3)),
        Map("aColor" -> 0, "layer" -> 0, "place" -> 4))
      val newBoard = lingo.parseAll(lingo.monkeyExpr, "move (aColor:layer:place:1, 3)")
      newBoard.map {
        b =>
          b.layers(0)(4).monkeys must haveLength(0)
          b.layers(0)(7).monkeys must haveLength(1)
      }.getOrElse(throw new IllegalStateException("parser did not return a board"))
    }
    "allow monkeytalk to move several monkeys forward" in {
      val lingo = new MonkeyTalk(
        testBoard.consumeDice(List(Move(0, None, None, 1, List(1)), Move(0, None, None, 1, List(1))), List(1, 1)),
        Map("aColor" -> 0, "layer" -> 0, "place" -> 0))
      val newBoard = lingo.parseAll(lingo.monkeyExpr, "move (aColor:layer:place:1, 3), (aColor:layer:place:1, 3)")
      newBoard.map {
        b =>
          b.layers(0)(3).monkeys must haveLength(2)
      }.getOrElse(throw new IllegalStateException("parser did not return a board"))
    }
    "allow monkeytalk to move all monkeys forward" in {
      val lingo = new MonkeyTalk(
        testBoard.consumeDice(List(Move(0, None, None, 1, List(2)), Move(0, None, None, 1, List(1))), List(2, 1)),
        Map("aColor" -> 0, "layer" -> 0, "place" -> 0))
      val newBoard = lingo.parseAll(lingo.monkeyExpr, "move (aColor:*:*:1, 3)")
      newBoard.map {
        b =>
          b.layers(0)(1).monkeys must haveLength(0)
          b.layers(0)(0).monkeys must haveLength(0)
          b.layers(0)(3).monkeys must haveLength(1)
          b.layers(0)(4).monkeys must haveLength(1)
      }.getOrElse(throw new IllegalStateException("parser did not return a board"))
    }
    "allow monkeytalk to swap two monkeys" in {
      val lingo = new MonkeyTalk(
        testBoard.consumeDice(List(Move(0, None, None, 1, List(1)), Move(0, None, None, 1, List(5))), List(1, 5)).
          consumeDice(List(Move(1, None, None, 1, List(1))), List(1)),
        Map("aColor" -> 0, "aLayer" -> 0, "aPlace" -> 0, "bColor" -> 1, "bLayer" -> 0, "bPlace" -> 4))
      val newBoard = lingo.parseAll(lingo.monkeyExpr, "swap aColor:aLayer:aPlace:1 with bColor:bLayer:bPlace:1")
      newBoard.map {
        b =>
          b.layers(0)(0).monkeys must haveLength(1)
          b.layers(0)(0).monkeys.head.playerId must equalTo(1)
          b.layers(0)(4).monkeys must haveLength(2)
          b.layers(0)(4).monkeys.filter(_.playerId == 0) must haveLength(2)
      }.getOrElse(throw new IllegalStateException("parser did not return a board"))
    }
    "allow monkeytalk to slide monkeys" in {
      val lingoUp = new MonkeyTalk(
          testBoard.consumeDice(List(Move(0, None, None, 1, List(1))), List(1)),
          Map("aColor" -> 0, "aLayer" -> 0, "aPlace" -> 0))
      val newBoardUp = lingoUp.parseAll(lingoUp.monkeyExpr, "slide aColor:aLayer:aPlace:1 up")
      newBoardUp.map {
          b =>
            b.layers(0)(0).monkeys must haveLength(0)
            b.layers(1)(0).monkeys must haveLength(1)
        }.getOrElse(throw new IllegalStateException("parser did not return a board"))
      val lingoDown = new MonkeyTalk(
          boardWith(0)((1, 0, List(Monkey(0, 10)))),
          Map("aColor" -> 0, "aLayer" -> 1, "aPlace" -> 0))
      val newBoardDown = lingoDown.parseAll(lingoDown.monkeyExpr, "slide aColor:aLayer:aPlace:1 down")
      newBoardDown.map {
          b =>
            b.layers(1)(0).monkeys must haveLength(0)
            b.layers(0)(0).monkeys must haveLength(1)
        }.getOrElse(throw new IllegalStateException("parser did not return a board"))
    }
  }

  "LayerGenerator" should {
    "generate reduced upper layers" in {
      LayerGenerator.generateLayers(4).map(_.length) must
        equalTo(Vector(16, 16, 12, 8, 4, 1))
    }
  }
}
