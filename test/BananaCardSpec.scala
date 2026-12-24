import model._
import org.specs2.mutable.Specification

import scala.util.Try

class BananaCardSpec extends Specification {

  private def testBoard(cards: BananaCards = BananaCards(Nil, Nil, Nil)): Board =
    Board(
      gameId = "testGame",
      playerTokens = List(),
      layers = LayerGenerator.generateLayers(4),
      monkeyStarts = List(
        (for (i <- 0 until 7) yield Monkey(0, 10 + i)).toList,
        (for (i <- 0 until 7) yield Monkey(1, 20 + i)).toList,
        (for (i <- 0 until 7) yield Monkey(2, 30 + i)).toList,
        (for (i <- 0 until 7) yield Monkey(3, 40 + i)).toList),
      maxStack = 2,
      diceCount = 2,
      currentPlayer = 0,
      turnIndex = 0,
      playerCount = 4,
      bananaCards = cards)

  private def boardWith(currentPlayer: Int,
                        cards: BananaCards = BananaCards(Nil, Nil, Nil))
                       (placements: ((Int, Int, List[Monkey]))*): Board = {
    val board = testBoard(cards).copy(currentPlayer = currentPlayer)
    val layers = placements.foldLeft(board.layers) {
      case (acc, (layerIndex, placeIndex, monkeys)) =>
        acc.updated(layerIndex, acc(layerIndex).updated(placeIndex, acc(layerIndex)(placeIndex).addMonkeys(monkeys)))
    }
    val placedIds = placements.flatMap(_._3.map(_.monkeyId)).toSet
    val monkeyStarts = board.monkeyStarts.map(_.filterNot(m => placedIds.contains(m.monkeyId)))
    board.copy(layers = layers, monkeyStarts = monkeyStarts)
  }

  private def card(id: Int,
                   name: String = "Test Card",
                   text: String = "Test text",
                   monkeyTalk: String = "roll again",
                   targets: Int = 0,
                   targetFilter: String = BananaCardTargetFilter.None,
                   owner: Option[Int] = None): BananaCard =
    BananaCard(id, name, text, monkeyTalk, targets, targetFilter, owner)

  private def drawCards(count: Int, from: Int = 100): List[BananaCard] =
    (from until from + count).map(id => card(id)).toList

  private def heldCards(playerId: Int, count: Int, from: Int = 200): List[BananaCard] =
    drawCards(count, from).map(_.copy(owner = Some(playerId)))

  private def swapCard(id: Int = 7): BananaCard =
    card(
      id = id,
      name = "Switcheroo",
      monkeyTalk = "swap targetPlayer:targetLayer:targetPlace:1 with otherPlayer:otherLayer:otherPlace:1",
      targets = 2,
      targetFilter = BananaCardTargetFilter.TwoAny)

  "LayerGenerator.bananaCardSpaces" should {
    "place the first banana space immediately after the furthest starting entrance" in {
      val layers = LayerGenerator.generateLayers(4)
      val spaces4 = LayerGenerator.bananaCardSpaces(4)
      val first4 = LayerGenerator.placeAtPathIndex(4 * (4 - 1) + 1, layers)
      val indices4 = spaces4.map { case (layer, place) =>
        LayerGenerator.pathIndex(layer, place, layers)
      }.toList.sorted
      (first4 must beSome((0, 13))) and
        (spaces4 must contain((0, 13))) and
        (indices4 must equalTo(List(13, 19, 25, 31, 37, 43, 49, 55))) and
        (spaces4 must not(contain((5, 0)))) and
        (LayerGenerator.pathLength(layers) must equalTo(57))
    }

    "place banana spaces on a fixed path cadence for different player counts" in {
      val expected2 = Set((0, 5), (1, 3), (2, 1), (3, 1))
      val layers6 = LayerGenerator.generateLayers(6)
      val spaces6 = LayerGenerator.bananaCardSpaces(6)
      val indices6 = spaces6.map { case (layer, place) =>
        LayerGenerator.pathIndex(layer, place, layers6)
      }.toList.sorted
      (LayerGenerator.bananaCardSpaces(2) must equalTo(expected2)) and
        (indices6 must equalTo(List(21, 27, 33, 39, 45, 51, 57, 63, 69, 75, 81))) and
        (spaces6 must not(contain((5, 0))))
    }

    "match Board.isBananaCardSpace" in {
      val board = testBoard()
      val expected = LayerGenerator.bananaCardSpaces(4)
      val actual = for {
        (layer, layerIndex) <- board.layers.zipWithIndex
        (_, placeIndex) <- layer.zipWithIndex
        if board.isBananaCardSpace(layerIndex, placeIndex)
      } yield (layerIndex, placeIndex)
      actual.toSet must equalTo(expected)
    }
  }

  "Banana card awards" should {
    "seed a starter deck when a legacy board has no card state at all" in {
      val empty = BananaCards(Nil, Nil, Nil)
      val awarded = empty.award(0, new scala.util.Random(42))
      (awarded.active.length mustEqual 1) and
        (awarded.hand(0).length mustEqual 1) and
        (awarded.hand(0).head.owner must beSome(0)) and
        (awarded.deck.length mustEqual BananaDeck.cards.length - 1) and
        (awarded.discard must beEmpty)
    }

    "not fabricate a deck when every existing card is held in a hand" in {
      val held = BananaCards(Nil, List(card(1).copy(owner = Some(0))), Nil)
      val awarded = held.award(1, new scala.util.Random(1))
      (awarded.deck must beEmpty) and
        (awarded.hand(1) must beEmpty) and
        (awarded.hand(0).length mustEqual 1)
    }

    "award one card per piece landing on a banana space" in {
      val deck = drawCards(5)
      val board = boardWith(0, BananaCards(deck, Nil, Nil))(
        (0, 12, List(Monkey(0, 10))),
        (0, 12, List(Monkey(0, 11))))
      val moved = board.consumeDice(
        List(
          Move(0, Some(0), Some(12), 1, List(1)),
          Move(0, Some(0), Some(12), 1, List(1))),
        List(1, 1))
      (moved.bananaCards.hand(0).map(_.id) must equalTo(List(100, 101))) and
        (moved.pendingBananaAwards must beEmpty) and
        (moved.currentPlayer must equalTo(1))
    }

    "award a card to the owner of a monkey stomped down onto a banana space" in {
      val deck = drawCards(3)
      val board = boardWith(0, BananaCards(deck, Nil, Nil))(
        (1, 13, List(Monkey(1, 20))),
        (1, 12, List(Monkey(0, 10), Monkey(0, 11))))
      val moved = board.consumeDice(
        List(
          Move(0, Some(1), Some(12), 1, List(1)),
          Move(0, Some(1), Some(12), 1, List(1))),
        List(1, 1))
      (moved.bananaCards.hand(0) must beEmpty) and
        (moved.bananaCards.hand(1).map(_.id) must equalTo(List(100))) and
        (moved.layers(0)(13).monkeys.map(_.playerId) must equalTo(List(1)))
    }

    "award two cards when swapping two own pieces already on banana spaces" in {
      val deck = drawCards(5)
      val cards = BananaCards(deck, List(swapCard().copy(owner = Some(0))), Nil)
      val board = boardWith(0, cards)(
        (0, 13, List(Monkey(0, 10))),
        (1, 3, List(Monkey(0, 11))))
      val played = board.playBananaCard(0, 7, List(10, 11))
      (played.pendingBananaAwards must beEmpty) and
        (played.layers(0)(13).monkeys.map(_.monkeyId) must equalTo(List(11))) and
        (played.layers(1)(3).monkeys.map(_.monkeyId) must equalTo(List(10))) and
        (played.bananaCards.discard.map(_.id) must equalTo(List(7))) and
        (played.bananaCards.hand(0).map(_.id) must equalTo(List(100, 101)))
      val ended = played.finishTurn()
      (ended.bananaCards.hand(0).map(_.id) must equalTo(List(100, 101))) and
        (ended.bananaCards.hand(1) must beEmpty)
    }

    "award one card to each owner when swapping pieces from different players on banana spaces" in {
      val deck = drawCards(4)
      val cards = BananaCards(deck, List(swapCard().copy(owner = Some(0))), Nil)
      val board = boardWith(0, cards)(
        (0, 13, List(Monkey(0, 10))),
        (1, 3, List(Monkey(1, 20))))
      val played = board.playBananaCard(0, 7, List(10, 20))
      (played.pendingBananaAwards must beEmpty) and
        (played.bananaCards.hand(0).map(_.id) must equalTo(List(100))) and
        (played.bananaCards.hand(1).map(_.id) must equalTo(List(101)))
      val ended = played.finishTurn()
      (ended.bananaCards.hand(0).map(_.id) must equalTo(List(100))) and
        (ended.bananaCards.hand(1).map(_.id) must equalTo(List(101)))
    }

    "award only the piece arriving on a banana space when swapping banana with normal" in {
      val deck = drawCards(4)
      val cards = BananaCards(deck, List(swapCard().copy(owner = Some(0))), Nil)
      val board = boardWith(0, cards)(
        (0, 13, List(Monkey(0, 10))),
        (0, 1, List(Monkey(1, 20))))
      val played = board.playBananaCard(0, 7, List(10, 20))
      (played.bananaCards.hand(0) must beEmpty) and
        (played.bananaCards.hand(1).map(_.id) must equalTo(List(100)))
      val ended = played.finishTurn()
      (ended.bananaCards.hand(0) must beEmpty) and
        (ended.bananaCards.hand(1).map(_.id) must equalTo(List(100)))
    }

    "award cards immediately for slides onto banana spaces" in {
      val deck = drawCards(5)
      val board = boardWith(0, BananaCards(deck, Nil, Nil))(
        (0, 3, List(Monkey(0, 10))),
        (0, 13, List(Monkey(0, 11))))
      val slid = board.slideMonkeysUp((0, 0, 3, 1))
      (slid.pendingBananaAwards must beEmpty) and
        (slid.bananaCards.hand(0).map(_.id) must equalTo(List(100))) and
        (slid.finishTurn().bananaCards.hand(0).map(_.id) must equalTo(List(100)))
    }

    "not award when a piece moves off a banana space or stays parked" in {
      val deck = drawCards(5)
      val board = boardWith(0, BananaCards(deck, Nil, Nil))(
        (0, 13, List(Monkey(0, 10))))
      val moved = board.consumeDice(
        List(Move(0, Some(0), Some(13), 1, List(1))),
        List(1))
      (moved.pendingBananaAwards must beEmpty) and
        (moved.finishTurn().bananaCards.hand(0) must beEmpty)
    }

    "cap a hand at seven and discard excess awards" in {
      val held = heldCards(0, 6)
      val deck = drawCards(3, 100)
      val cards = BananaCards(deck, held, Nil)
      val board = boardWith(0, cards)(
        (0, 3, List(Monkey(0, 10), Monkey(0, 11))))
      // Sliding a two-monkey stack onto banana space (1,3) awards two cards:
      // the first fills the hand to 7, the second goes to discard.
      val afterSlide = board.slideMonkeysUp((0, 0, 3, 2))
      (afterSlide.bananaCards.hand(0) must haveLength(7)) and
        (afterSlide.bananaCards.deck.map(_.id) must equalTo(List(102))) and
        (afterSlide.bananaCards.discard.map(_.id) must equalTo(List(101)))
    }

    "draw from the discard pile when the deck runs out" in {
      val held = heldCards(0, 7)
      val discard = List(card(300), card(301))
      val board = boardWith(0, BananaCards(Nil, held, discard))(
        (0, 3, List(Monkey(0, 10))))
      // Hand full: the award still draws from the shuffled discard and the
      // drawn card goes straight back to discard.
      val afterSlide = board.slideMonkeysUp((0, 0, 3, 1))
      (afterSlide.bananaCards.hand(0) must haveLength(7)) and
        (afterSlide.bananaCards.deck.length + afterSlide.bananaCards.discard.length must equalTo(2))
      // With hand space, the reshuffled card goes into the hand.
      val fresh = BananaCards(Nil, Nil, List(card(300), card(301))).award(0)
      (fresh.hand(0) must haveLength(1)) and
        (fresh.hand(0).head.id must beOneOf(300, 301)) and
        (fresh.deck.length must equalTo(1)) and
        (fresh.discard must beEmpty)
    }

    "isolate hands when taking a card from hand" in {
      val hand0 = List(card(1).copy(owner = Some(0)))
      val hand1 = List(card(2).copy(owner = Some(1)))
      val cards = BananaCards(Nil, hand0 ++ hand1, Nil)
      (cards.takeFromHand(0, 2) must beNone) and
        (cards.takeFromHand(1, 2).map(_._1.id) must beSome(2)) and
        (cards.takeFromHand(1, 2).map(_._2.active.map(_.id)) must beSome(List(1))) and
        (cards.takeFromHand(1, 2).map(_._2.discard.map(_.id)) must beSome(List(2)))
    }
  }

  "Banana deck" should {
    "make Switcheroo and Monkey See rarer than common cards" in {
      val cards = BananaDeck.cards
      val byName = cards.groupBy(_.name)
      val names = cards.map(_.name).distinct
      val commonNames = names.filterNot(name => Set("Switcheroo", "Monkey See").contains(name))
      (cards.map(_.id).distinct.length must equalTo(cards.length)) and
        (cards must haveLength(22)) and
        (byName.getOrElse("Switcheroo", Nil) must haveLength(1)) and
        (byName.getOrElse("Monkey See", Nil) must haveLength(1)) and
        (commonNames.forall(name => byName(name).length == 2) must beTrue) and
        (names.forall(name => byName(name).forall(_.allowSamePlaceTargets ==
          (name == "Bunch Up"))) must beTrue)
    }
  }

  "Banana card play" should {
    "execute a card effect without ending the turn or changing dice state" in {
      val quickStep = card(
        id = 2,
        name = "Quick Step",
        monkeyTalk = "move (your:targetLayer:targetPlace:1, 1)",
        targets = 1,
        targetFilter = BananaCardTargetFilter.Own)
      val cards = BananaCards(Nil, List(quickStep.copy(owner = Some(0))), Nil)
      val board = boardWith(0, cards)((0, 0, List(Monkey(0, 10))))
      val played = board.playBananaCard(0, 2, List(10))
      (played.layers(0)(1).monkeys.map(_.monkeyId) must equalTo(List(10))) and
        (played.layers(0)(0).monkeys must beEmpty) and
        (played.currentPlayer must equalTo(0)) and
        (played.turnIndex must equalTo(0)) and
        (played.bananaCards.hand(0) must beEmpty) and
        (played.bananaCards.discard.map(_.id) must equalTo(List(2)))
    }

    "draw earned cards immediately and allow playing them on the same turn" in {
      val earned = card(id = 501, name = "Earned", monkeyTalk = "roll again")
      val cards = BananaCards(List(earned), Nil, Nil)
      val board = boardWith(0, cards)((0, 3, List(Monkey(0, 10))))
      val afterSlide = board.slideMonkeysUp((0, 0, 3, 1))
      (afterSlide.bananaCards.hand(0).map(_.id) must equalTo(List(501))) and
        (afterSlide.turnIndex must equalTo(0))
      val played = afterSlide.playBananaCard(0, 501, Nil)
      (played.extraRoll must beTrue) and
        (played.bananaCards.hand(0) must beEmpty) and
        (played.bananaCards.discard.map(_.id) must equalTo(List(501)))
    }

    "withhold the played card until after awards and discard excess draws immediately" in {
      val deck = drawCards(5)
      val hand = swapCard().copy(owner = Some(0)) :: heldCards(0, 6)
      val cards = BananaCards(deck, hand, Nil)
      val board = boardWith(0, cards)(
        (0, 13, List(Monkey(0, 10))),
        (1, 3, List(Monkey(0, 11))))
      val played = board.playBananaCard(0, 7, List(10, 11))
      // 7 cards -> play 1 (6 left) -> earn 2: one fills to 7, one discards
      // immediately, then the played card joins the discard pile last.
      (played.bananaCards.hand(0) must haveLength(7)) and
        (played.bananaCards.hand(0).map(_.id) must not(contain(7))) and
        (played.bananaCards.discard.map(_.id) must equalTo(List(101, 7))) and
        (played.bananaCards.deck.map(_.id) must equalTo(List(102, 103, 104)))
    }

    "not reshuffle a played card back into its own effect draws" in {
      val hand = swapCard().copy(owner = Some(0)) :: heldCards(0, 6)
      val cards = BananaCards(Nil, hand, List(card(300)))
      val board = boardWith(0, cards)(
        (0, 13, List(Monkey(0, 10))),
        (1, 3, List(Monkey(0, 11))))
      val played = board.playBananaCard(0, 7, List(10, 11))
      // Deck empty, one other card in discard: swap awards two draws, but the
      // played card must stay out of the shuffle while its effect resolves.
      (played.bananaCards.hand(0) must haveLength(7)) and
        (played.bananaCards.hand(0).map(_.id) must not(contain(7))) and
        (played.bananaCards.hand(0).map(_.id) must contain(300)) and
        (played.bananaCards.deck must beEmpty) and
        (played.bananaCards.discard.map(_.id) must equalTo(List(7)))
    }

    "discard the second effect draw immediately when the hand is full" in {
      val hand = swapCard().copy(owner = Some(0)) :: heldCards(0, 6)
      val cards = BananaCards(Nil, hand, List(card(300), card(301)))
      val board = boardWith(0, cards)(
        (0, 13, List(Monkey(0, 10))),
        (1, 3, List(Monkey(0, 11))))
      val played = board.playBananaCard(0, 7, List(10, 11))
      val discarded = played.bananaCards.discard.map(_.id)
      (played.bananaCards.hand(0) must haveLength(7)) and
        (played.bananaCards.hand(0).map(_.id) must not(contain(7))) and
        (played.bananaCards.hand(0).count(c => c.id == 300 || c.id == 301) must equalTo(1)) and
        (played.bananaCards.deck must beEmpty) and
        (discarded must contain(7)) and
        (discarded.count(id => id == 300 || id == 301) must equalTo(1)) and
        (discarded must haveLength(2))
    }

    "leave the board and hand untouched when a card is illegal" in {
      val quickStep = card(
        id = 2,
        name = "Quick Step",
        monkeyTalk = "move (your:targetLayer:targetPlace:1, 1)",
        targets = 1,
        targetFilter = BananaCardTargetFilter.Own)
      val cards = BananaCards(Nil, List(quickStep.copy(owner = Some(0))), Nil)
      val board = boardWith(0, cards)(
        (0, 0, List(Monkey(0, 10))),
        (0, 1, List(Monkey(1, 20))))
      (board.playBananaCard(0, 2, List(20)) must throwAn[IllegalArgumentException]) and
        (board.playBananaCard(0, 2, Nil) must throwAn[IllegalArgumentException]) and
        (board.playBananaCard(0, 99, List(10)) must throwAn[IllegalArgumentException]) and
        (board.playBananaCard(1, 2, List(10)) must throwAn[IllegalArgumentException]) and
        (board.bananaCards.hand(0) must haveLength(1)) and
        (board.layers(0)(0).monkeys must haveLength(1))
    }

    "end the turn on roll again but keep the same player" in {
      val lucky = card(id = 11, name = "Lucky Banana", monkeyTalk = "roll again")
      val cards = BananaCards(Nil, List(lucky.copy(owner = Some(0))), Nil)
      val board = boardWith(0, cards)((0, 0, List(Monkey(0, 10))))
      val played = board.playBananaCard(0, 11, Nil)
      val ended = played.finishTurn()
      (played.extraRoll must beTrue) and
        (ended.currentPlayer must equalTo(0)) and
        (ended.turnIndex must equalTo(1)) and
        (ended.extraRoll must beFalse)
    }

    "resolve a move plus roll again sequence" in {
      val secondWind = card(
        id = 10,
        name = "Second Wind",
        monkeyTalk = "move (your:targetLayer:targetPlace:1, 2); roll again",
        targets = 1,
        targetFilter = BananaCardTargetFilter.Own)
      val cards = BananaCards(Nil, List(secondWind.copy(owner = Some(0))), Nil)
      val board = boardWith(0, cards)((0, 0, List(Monkey(0, 10))))
      val played = board.playBananaCard(0, 10, List(10))
      (played.layers(0)(2).monkeys.map(_.monkeyId) must equalTo(List(10))) and
        (played.finishTurn().currentPlayer must equalTo(0))
    }

    "execute every starter deck card through its target metadata" in {
      var failures: List[String] = Nil
      for (deckCard <- BananaDeck.cards) {
        val cards = BananaCards(Nil, List(deckCard.copy(owner = Some(0))), Nil)
        val board = boardWith(0, cards)(
          (0, 0, List(Monkey(0, 10))),
          (0, 1, List(Monkey(0, 11))))
        val targets = deckCard.targets match {
          case 0 => Nil
          case 1 => List(10)
          case 2 => List(10, 11)
        }
        Try(board.playBananaCard(0, deckCard.id, targets)) match {
          case scala.util.Success(played) =>
            if (played.bananaCards.discard.map(_.id) != List(deckCard.id) ||
              played.bananaCards.hand(0).nonEmpty) {
              failures = failures :+ s"${deckCard.name}: card did not move hand -> discard"
            }
          case scala.util.Failure(error) =>
            failures = failures :+ s"${deckCard.name}: ${error.getMessage}"
        }
      }
      failures must beEmpty
    }
  }

  "Piece motion hints" should {
    "mark both swapped monkeys as direct swap transitions" in {
      val board = boardWith(0)(
        (0, 0, List(Monkey(0, 10))),
        (1, 3, List(Monkey(1, 20))))
      val swapped = board.swapMonkeys((0, 0, 0), (1, 1, 3))
      swapped.pieceMotions must equalTo(List(
        PieceMotion(0, 10, PieceMotion.Swap),
        PieceMotion(1, 20, PieceMotion.Swap)))
    }

    "mark slide transitions direct and clear hints on normal forward moves" in {
      val board = boardWith(0)(
        (0, 0, List(Monkey(0, 10))),
        (1, 0, List(Monkey(0, 11))))
      val slidUp = board.slideMonkeysUp((0, 0, 0, 1))
      val slidDown = slidUp.slideMonkeysDown((0, 1, 0, 1))
      val walked = slidDown.makePossibleMoves(
        List(Move(0, Some(0), Some(0), 1, List(1))))
      (slidUp.pieceMotions must equalTo(List(PieceMotion(0, 10, PieceMotion.SlideUp)))) and
        (slidDown.pieceMotions must equalTo(List(PieceMotion(0, 11, PieceMotion.SlideDown)))) and
        (walked.pieceMotions must beEmpty)
    }
  }

  "MonkeyTalk" should {
    "honor distance for wildcard all-monkey moves" in {
      val board = boardWith(0)(
        (0, 0, List(Monkey(0, 10))),
        (0, 1, List(Monkey(0, 11))))
      val moved = new MonkeyTalk(board, Map.empty).execute("move (your:*:*:1, 2)")
      (moved.layers(0)(2).monkeys.map(_.monkeyId) must equalTo(List(10))) and
        (moved.layers(0)(3).monkeys.map(_.monkeyId) must equalTo(List(11))) and
        (moved.layers(0)(0).monkeys must beEmpty) and
        (moved.layers(0)(1).monkeys must beEmpty)
    }

    "move only the requested number of monkeys from a stack" in {
      val board = boardWith(0)((0, 0, List(Monkey(0, 10), Monkey(0, 11))))
      val sym = Map("layer" -> 0, "place" -> 0)
      val one = new MonkeyTalk(board, sym).execute("move (your:layer:place:1, 1)")
      val two = new MonkeyTalk(board, sym).execute("move (your:layer:place:2, 1)")
      (one.layers(0)(0).monkeys must haveLength(1)) and
        (one.layers(0)(1).monkeys must haveLength(1)) and
        (two.layers(0)(0).monkeys must beEmpty) and
        (two.layers(0)(1).monkeys must haveLength(2))
    }

    "reject unknown symbols, malformed code, zero distances, wildcard slides and bad swaps" in {
      val board = boardWith(0)(
        (0, 0, List(Monkey(0, 10))),
        (0, 1, List(Monkey(0, 11))),
        (1, 0, List(Monkey(1, 20))))
      val sym = Map("layer" -> 0, "place" -> 0, "place2" -> 1)
      def fails(code: String, symbols: Map[String, Int] = sym): Boolean =
        Try(new MonkeyTalk(board, symbols).execute(code)).isFailure
      (fails("move (your:layer:place:1, 0)") must beTrue) and
        (fails("move (missing:layer:place:1, 1)") must beTrue) and
        (fails("move (your:*:*:1, 1") must beTrue) and
        (fails("slide your:*:*:1 up") must beTrue) and
        (fails("swap your:layer:place:2 with your:layer:place2:1") must beTrue) and
        (fails("swap your:layer:place:1 with your:layer:place:1") must beTrue)
    }

    "support wildcard moves where one destination is blocked" in {
      val board = boardWith(0)(
        (0, 0, List(Monkey(0, 10))),
        (1, 0, List(Monkey(0, 11))))
      val moved = new MonkeyTalk(board, Map.empty).execute("move (your:*:*:1, 1)")
      (moved.layers(0)(1).monkeys.map(_.monkeyId) must equalTo(List(10))) and
        (moved.layers(1)(1).monkeys.map(_.monkeyId) must equalTo(List(11)))
    }

    "swap two full stacks atomically" in {
      val board = boardWith(0)(
        (0, 0, List(Monkey(0, 10), Monkey(0, 11))),
        (0, 1, List(Monkey(1, 20), Monkey(1, 21))))
      val swapped = board.swapMonkeys((0, 0, 0), (1, 0, 1))
      (swapped.layers(0)(0).monkeys.map(_.playerId).sorted must equalTo(List(0, 1))) and
        (swapped.layers(0)(1).monkeys.map(_.playerId).sorted must equalTo(List(0, 1)))
    }

    "move only the requested count on a slide" in {
      val board = boardWith(0)((0, 0, List(Monkey(0, 10), Monkey(0, 11))))
      val slid = board.slideMonkeysUp((0, 0, 0, 1))
      (slid.layers(0)(0).monkeys must haveLength(1)) and
        (slid.layers(1)(0).monkeys must haveLength(1))
    }
  }
}
