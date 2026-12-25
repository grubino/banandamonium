import agent._
import model._
import org.specs2.mutable.Specification

class PlayerAgentSpec extends Specification {

  private def baseBoard(playerCount: Int = 2,
                        maxStack: Int = 2,
                        active: List[BananaCard] = Nil,
                        deck: List[BananaCard] = List(BananaCard(900, "Deck Card", "Deck", "roll again"))): Board =
    Board(
      gameId = "agent-test",
      playerTokens = Nil,
      layers = LayerGenerator.generateLayers(playerCount),
      monkeyStarts = MonkeyStartGenerator.generateMonkeyStarts(playerCount, 7),
      maxStack = maxStack,
      diceCount = 2,
      currentPlayer = 0,
      turnIndex = 0,
      playerCount = playerCount,
      bananaCards = BananaCards(deck, active, Nil))

  private def place(board: Board, placements: ((Int, Int, List[Monkey]))*): Board = {
    val layers = placements.foldLeft(board.layers) {
      case (acc, (layer, place, monkeys)) =>
        acc.updated(layer, acc(layer).updated(place, acc(layer)(place).addMonkeys(monkeys)))
    }
    val placedIds = placements.flatMap(_._3.map(_.monkeyId)).toSet
    val starts = board.monkeyStarts.map(ms => ms.filterNot(m => placedIds.contains(m.monkeyId)))
    board.copy(layers = layers, monkeyStarts = starts)
  }

  private def own(id: Int): Monkey = Monkey(0, id)
  private def opponent(id: Int): Monkey = Monkey(1, id)

  private def card(id: Int, name: String, talk: String,
                   targets: Int = 0, filter: String = BananaCardTargetFilter.None,
                   samePlace: Boolean = false): BananaCard =
    BananaCard(id, name, name, talk, targets, filter, Some(0), samePlace)

  private val config = AgentConfig(maxExpansions = 600, maxDepth = 12, timeBudgetMs = 5000L)

  private def simulate(board: Board, playerId: Int, dice: List[Int], plan: AgentPlan): Board =
    plan.actions.foldLeft(board) { (current, action) =>
      AgentTransitions.applyAction(current, playerId, Some(dice), action).getOrElse(current)
    }

  "PlayerAgent" should {

    "win with Bunch Up when two own monkeys near the summit can land together" in {
      val bunchUp = card(12, "Bunch Up",
        "move (your:targetLayer:targetPlace:1, 2), (your:otherLayer:otherPlace:1, 2)",
        targets = 2, filter = BananaCardTargetFilter.TwoOwn, samePlace = true)
      val board = place(baseBoard(active = List(bunchUp)),
        (4, 0, List(own(1000), own(1001))))
      val plan = PlayerAgent.planTurn(board, 0, List(1, 2), config)
      val after = simulate(board, 0, List(1, 2), plan)
      (plan.actions.exists {
        case AgentPlayCard(12, targets) => targets.toSet == Set(1000, 1001)
        case _ => false
      } must beTrue) and
        (after.winningPlayer must beSome(0))
    }

    "win with Quick Step by moving a monkey onto the summit" in {
      val quickStep = card(2, "Quick Step", "move (your:targetLayer:targetPlace:1, 1)",
        targets = 1, filter = BananaCardTargetFilter.Own)
      val board = place(baseBoard(active = List(quickStep)),
        (5, 0, List(own(1000))),
        (4, 1, List(own(1001))))
      val plan = PlayerAgent.planTurn(board, 0, List(2, 2), config)
      val after = simulate(board, 0, List(2, 2), plan)
      (plan.actions.exists {
        case AgentPlayCard(2, List(1001)) => true
        case _ => false
      } must beTrue) and
        (after.winningPlayer must beSome(0))
    }

    "prefer a stomp that knocks an opponent back to camp" in {
      val board = place(baseBoard(),
        (0, 2, List(own(1000))),
        (0, 7, List(own(1001), opponent(2000))))
      val plan = PlayerAgent.planTurn(board, 0, List(2, 3), config)
      val after = simulate(board, 0, List(2, 3), plan)
      (after.monkeyStarts(1).exists(_.monkeyId == 2000) must beTrue) and
        (plan.actions must not(beEmpty))
    }

    "use Banana Peel to suppress a leading opponent near the summit" in {
      val peel = card(5, "Banana Peel", "slide targetPlayer:targetLayer:targetPlace:1 down",
        targets = 1, filter = BananaCardTargetFilter.Any)
      val board = place(baseBoard(active = List(peel)),
        (4, 1, List(opponent(2000))))
      val plan = PlayerAgent.planTurn(board, 0, List(2, 2), config)
      (plan.actions.exists {
        case AgentPlayCard(5, List(2000)) => true
        case _ => false
      } must beTrue)
    }

    "play an extra-roll card and retain the turn" in {
      val lucky = card(11, "Lucky Banana", "roll again")
      val board = place(baseBoard(active = List(lucky)),
        (0, 0, List(own(1000))))
      val plan = PlayerAgent.planTurn(board, 0, List(2, 3), config)
      val after = simulate(board, 0, List(2, 3), plan)
      (plan.actions.exists {
        case AgentPlayCard(11, Nil) => true
        case _ => false
      } must beTrue) and
        (after.currentPlayer mustEqual 0) and
        (after.turnIndex mustEqual 1)
    }

    "claim the stuck banana card when no legal move exists" in {
      val lucky = card(11, "Lucky Banana", "roll again")
      val boardWithNoMoves = place(
        baseBoard(deck = List(lucky)).copy(monkeyStarts = List(Nil, Nil)),
        (5, 0, List(own(1000))))
      val plan = PlayerAgent.planTurn(boardWithNoMoves, 0, List(2, 2), config)
      (plan.actions.headOption must beSome(AgentClaimStuck)) and
        (simulate(boardWithNoMoves, 0, List(2, 2), plan).turnIndex mustEqual 1)
    }

    "never play an untargetable card" in {
      val quickStep = card(2, "Quick Step", "move (your:targetLayer:targetPlace:1, 1)",
        targets = 1, filter = BananaCardTargetFilter.Own)
      val lucky = card(11, "Lucky Banana", "roll again").copy(owner = None)
      val board = place(
        baseBoard(active = List(quickStep), deck = List(lucky)).copy(monkeyStarts = List(Nil, Nil)),
        (5, 0, List(own(1000))))
      val plan = PlayerAgent.planTurn(board, 0, List(2, 2), config)
      (plan.actions.exists {
        case AgentPlayCard(2, _) => true
        case _ => false
      } must beFalse) and
        (plan.actions.headOption must beSome(AgentClaimStuck))
    }

    "respect the different-spaces rule for Monkey See but allow Bunch Up stacking" in {
      val monkeySee = card(7, "Monkey See",
        "swap targetPlayer:targetLayer:targetPlace:1 with otherPlayer:otherLayer:otherPlace:1",
        targets = 2, filter = BananaCardTargetFilter.TwoOwn, samePlace = false)
      val board = place(
        baseBoard(maxStack = 3, active = List(monkeySee)).copy(monkeyStarts = List(Nil, Nil)),
        (5, 0, List(own(1000), own(1001))))
      val plan = PlayerAgent.planTurn(board, 0, List(2, 2), config)
      (plan.actions.exists {
        case AgentPlayCard(7, _) => true
        case _ => false
      } must beFalse)
    }

    "score advancement, suppression, stomping and cards in the expected direction" in {
      val weights = AgentWeights()
      val far = place(baseBoard(), (0, 0, List(own(1000))))
      val near = place(baseBoard(), (4, 0, List(own(1000))))
      val farScore = BoardEvaluator.evaluate(far, 0, far, weights)
      val nearScore = BoardEvaluator.evaluate(near, 0, near, weights)
      val threat = place(baseBoard(), (4, 1, List(opponent(2000))))
      val threatScore = BoardEvaluator.evaluate(threat, 0, threat, weights)
      val withCard = place(baseBoard(active = List(card(11, "Lucky Banana", "roll again"))),
        (0, 0, List(own(1000))))
      val cardScore = BoardEvaluator.evaluate(withCard, 0, withCard, weights)
      val stompStart = place(baseBoard(),
        (0, 2, List(own(1000))),
        (0, 7, List(own(1001), opponent(2000))))
      val stompAfter = stompStart.applyMovesStrict(
        List(Move(0, Some(0), Some(2), 1, List(5))))
      val stompScore = BoardEvaluator.evaluate(stompAfter, 0, stompStart, weights)
      (nearScore.advance must beGreaterThan(farScore.advance)) and
        (threatScore.suppression must beLessThan(farScore.suppression)) and
        (cardScore.cards must beGreaterThan(0.0)) and
        (stompScore.stomp must beGreaterThan(0.0)) and
        ((stompScore.suppression + stompScore.stomp) must beGreaterThan(farScore.suppression))
    }

    "respect the expansion budget and return deterministic plans" in {
      val board = place(baseBoard(), (0, 0, List(own(1000))))
      val small = AgentConfig(maxExpansions = 1, maxDepth = 4, timeBudgetMs = 5000L)
      val first = PlayerAgent.planTurn(board, 0, List(2, 3), small)
      val second = PlayerAgent.planTurn(board, 0, List(2, 3), small)
      (first.expandedNodes must beLessThanOrEqualTo(1)) and
        (first.actions mustEqual second.actions) and
        (first.actions must not(beEmpty))
    }
  }
}
